const { readInfo } = require('../Public/scripts/mapformat.js');
const { fetchOggSeconds } = require('./ogglength');

const isInfo = (file) => file.toLowerCase() === 'info.dat';
const hasInfo = (song) => [...song.files.keys()].some(isInfo);

const TEMP_LINK_TTL_MS = 3 * 60 * 60 * 1000; // Dropbox temporary links last 4 hours

// Songs are the folders directly under `root` in Dropbox, or one level down inside an album
// folder (named "Album/Song"). Folders starting with "_" hold app data.
// Pass fetchImpl to have each song's length looked up in the background.
function createCatalog({ dbx, root = '', log, minSyncGapMs = 1000, fetchImpl = null }) {
  let songs = new Map();
  let lastRefresh = null;
  let stale = false; // files changed since `songs` was built
  let entries = new Map(); // every file under root, by lowercase path
  let cursor = null; // where Dropbox's list of changes continues from
  const tempLinks = new Map();
  const lengths = new Map(); // audio file revision -> seconds, or null when it can't be read

  // Brings `entries` up to date, reading only what changed since last time. True if anything did.
  async function readChanges() {
    let res;
    let next = entries;
    if (cursor) {
      try {
        res = await dbx.filesListFolderContinue({ cursor });
      } catch (err) {
        if (err.status !== 409) throw err;
        log.warn('dropbox cursor expired, reading the whole folder again');
      }
    }
    if (!res) {
      res = await dbx.filesListFolder({ path: root, recursive: true });
      next = new Map();
    }
    const changes = [...res.result.entries];
    while (res.result.has_more) {
      res = await dbx.filesListFolderContinue({ cursor: res.result.cursor });
      changes.push(...res.result.entries);
    }
    for (const e of changes) {
      if (e['.tag'] === 'file') next.set(e.path_lower, e);
      else if (e['.tag'] === 'deleted') {
        // A deleted folder is one entry that stands for everything in it.
        for (const p of next.keys()) if (p === e.path_lower || p.startsWith(`${e.path_lower}/`)) next.delete(p);
      }
    }
    const changed = changes.length > 0 || next !== entries;
    entries = next;
    cursor = res.result.cursor;
    return changed;
  }

  async function loadMeta(song, previous) {
    const infoName = [...song.files.keys()].find(isInfo);
    if (!infoName) return;
    const info = song.files.get(infoName);
    if (previous && previous.infoRev === info.rev) {
      song.meta = previous.meta;
      song.infoRev = info.rev;
      return;
    }
    let res;
    try {
      res = await dbx.filesDownload({ path: info.path });
    } catch (err) {
      log.warn('could not download song info', { song: song.name, error: err.message });
      song.retry = true; // may work next time, unlike a file that can't be read
      return;
    }
    song.infoRev = info.rev;
    try {
      const dat = JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
      const parsed = readInfo(dat);
      song.meta = {
        title: parsed.title,
        artist: parsed.artist,
        mapper: parsed.mapper,
        bpm: parsed.bpm,
        cover: parsed.coverFilename,
        audio: parsed.songFilename,
        difficulties: parsed.difficulties.map((d) => d.id),
      };
    } catch (err) {
      log.warn('could not read song info', { song: song.name, error: err.message });
    }
  }

  async function refresh() {
    const changed = await readChanges();
    stale ||= changed; // kept if building the list fails below
    if (!stale && ![...songs.values()].some((s) => s.retry)) {
      lastRefresh = new Date();
      return;
    }
    const next = new Map();
    for (const e of entries.values()) {
      const parts = e.path_display.slice(root.length + 1).split('/');
      if (parts.length < 2 || parts.length > 3 || parts.slice(0, -1).some((p) => p.startsWith('_'))) continue;
      const file = parts.pop();
      const name = parts.join('/');
      const album = parts.length === 2 ? parts[0] : null;
      if (!next.has(name)) next.set(name, { name, album, files: new Map(), meta: null, infoRev: null });
      next.get(name).files.set(file, { path: e.path_display, rev: e.rev });
    }
    // A folder holding song folders is an album. If it has its own Info.dat it is a song
    // with stray subfolders instead, so those are dropped.
    for (const song of [...next.values()]) {
      const parent = song.album && next.get(song.album);
      if (!parent) continue;
      if (hasInfo(parent)) next.delete(song.name);
      else next.delete(song.album);
    }
    const all = [...next.values()];
    for (let i = 0; i < all.length; i += 10) {
      await Promise.all(all.slice(i, i + 10).map((song) => loadMeta(song, songs.get(song.name))));
    }
    songs = next;
    stale = false;
    tempLinks.clear(); // links can point at old revisions of re-uploaded files
    lastRefresh = new Date();
    log.info('song catalog refreshed', { songs: songs.size });
    fillLengths();
  }

  const audioOf = (song) => (song.meta && song.files.get(song.meta.audio)) || null;

  // Looks up the lengths not known yet, a few at a time, without holding up the song list.
  // shortcut: kept in memory, so every server start asks Dropbox again; store them in the database if that gets slow.
  let filling = false;
  async function fillLengths() {
    if (!fetchImpl || filling) return;
    filling = true;
    const next = () => [...songs.values()].map(audioOf).filter((a) => a && !lengths.has(a.rev)).slice(0, 4);
    for (let batch = next(); batch.length; batch = next()) {
      await Promise.all(batch.map(async (audio) => {
        try {
          lengths.set(audio.rev, await fetchOggSeconds(await tempLink(audio.path), fetchImpl));
        } catch (err) {
          lengths.set(audio.rev, null);
          log.warn('could not read a song length', { path: audio.path, error: err.message });
        }
      }));
    }
    filling = false;
  }

  // Catches up with Dropbox. Callers share one check, and at most one starts per `minSyncGapMs`.
  let running = null;
  let lastSync = -Infinity;
  function sync() {
    if (!running && Date.now() - lastSync >= minSyncGapMs) {
      running = safeRefresh().finally(() => { running = null; lastSync = Date.now(); });
    }
    return running || Promise.resolve(true);
  }

  // Always starts a new check, so it sees everything uploaded before the call.
  async function refreshNow() {
    await running;
    lastSync = -Infinity;
    return sync();
  }

  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });

  async function safeRefresh() {
    try {
      await refresh();
      markReady();
      return true;
    } catch (err) {
      log.error('song catalog refresh failed', { error: err.message });
      return false;
    }
  }

  // Resolves true once the catalog has loaded, or false after `ms` if Dropbox is still failing.
  function whenReady(ms = 10000) {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); });
    return Promise.race([ready.then(() => true), timeout]).finally(() => clearTimeout(timer));
  }

  // Catches up with Dropbox, but a slow Dropbox holds a request for 3 seconds at most.
  function catchUp() {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 3000); });
    return Promise.race([sync(), timeout]).finally(() => clearTimeout(timer));
  }

  function start(intervalMs) {
    sync();
    if (intervalMs > 0) setInterval(sync, intervalMs).unref();
  }

  // A song whose Info.dat or audio has not arrived yet is still uploading, so it is left out.
  const isUploaded = (song) => hasInfo(song) && (!song.meta || song.files.has(song.meta.audio));

  function list() {
    return [...songs.values()].filter(isUploaded).map((s) => ({
      name: s.name,
      album: s.album,
      filenames: [...s.files.keys()],
      revs: Object.fromEntries([...s.files].map(([f, v]) => [f, v.rev])),
      meta: s.meta && { ...s.meta, length: (audioOf(s) && lengths.get(audioOf(s).rev)) || undefined },
    }));
  }

  async function tempLink(path) {
    const cached = tempLinks.get(path);
    if (cached && cached.expires > Date.now()) return cached.link;
    const res = await dbx.filesGetTemporaryLink({ path });
    tempLinks.set(path, { link: res.result.link, expires: Date.now() + TEMP_LINK_TTL_MS });
    return res.result.link;
  }

  return {
    start,
    whenReady,
    sync,
    catchUp,
    refresh: refreshNow,
    list,
    tempLink,
    getSong: (name) => songs.get(name) || null,
    getFile: (name, file) => (songs.get(name) && songs.get(name).files.get(file)) || null,
    status: () => ({ songs: songs.size, lastRefresh }),
    filePath: (name, file) => `${root}/${name}/${file}`,
  };
}

module.exports = { createCatalog };
