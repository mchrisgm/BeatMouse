const TEMP_LINK_TTL_MS = 3 * 60 * 60 * 1000; // Dropbox temporary links last 4 hours

// Songs are the folders directly under `root` in Dropbox. Folders starting with "_" hold app data.
function createCatalog({ dbx, root = '', log }) {
  let songs = new Map();
  let lastRefresh = null;
  const tempLinks = new Map();

  async function listAll() {
    let res = await dbx.filesListFolder({ path: root, recursive: true });
    const entries = [...res.result.entries];
    while (res.result.has_more) {
      res = await dbx.filesListFolderContinue({ cursor: res.result.cursor });
      entries.push(...res.result.entries);
    }
    return entries;
  }

  async function loadMeta(song, previous) {
    const infoName = [...song.files.keys()].find((f) => f.toLowerCase() === 'info.dat');
    if (!infoName) return null;
    const info = song.files.get(infoName);
    if (previous && previous.infoRev === info.rev) return previous.meta;
    try {
      const res = await dbx.filesDownload({ path: info.path });
      const dat = JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
      const difficulties = [];
      for (const set of dat._difficultyBeatmapSets || []) {
        if (set._beatmapCharacteristicName !== 'OneSaber') continue;
        for (const d of set._difficultyBeatmaps || []) difficulties.push(d._difficulty);
      }
      return {
        title: dat._songName,
        artist: dat._songAuthorName,
        mapper: dat._levelAuthorName,
        bpm: dat._beatsPerMinute,
        cover: dat._coverImageFilename,
        audio: dat._songFilename,
        difficulties,
      };
    } catch (err) {
      log.warn('could not read song info', { song: song.name, error: err.message });
      return null;
    }
  }

  async function refresh() {
    const entries = await listAll();
    const next = new Map();
    for (const e of entries) {
      if (e['.tag'] !== 'file') continue;
      const parts = e.path_display.slice(root.length + 1).split('/');
      if (parts.length !== 2 || parts[0].startsWith('_')) continue;
      const [name, file] = parts;
      if (!next.has(name)) next.set(name, { name, files: new Map(), meta: null, infoRev: null });
      next.get(name).files.set(file, { path: e.path_display, rev: e.rev });
    }
    for (const song of next.values()) {
      song.meta = await loadMeta(song, songs.get(song.name));
      const info = [...song.files.entries()].find(([f]) => f.toLowerCase() === 'info.dat');
      song.infoRev = info ? info[1].rev : null;
    }
    songs = next;
    tempLinks.clear(); // links can point at old revisions of re-uploaded files
    lastRefresh = new Date();
    log.info('song catalog refreshed', { songs: songs.size });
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

  function start(intervalMs) {
    safeRefresh();
    if (intervalMs > 0) setInterval(safeRefresh, intervalMs).unref();
  }

  function list() {
    return [...songs.values()].map((s) => ({
      name: s.name,
      filenames: [...s.files.keys()],
      revs: Object.fromEntries([...s.files].map(([f, v]) => [f, v.rev])),
      meta: s.meta,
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
    refresh: safeRefresh,
    list,
    tempLink,
    getSong: (name) => songs.get(name) || null,
    getFile: (name, file) => (songs.get(name) && songs.get(name).files.get(file)) || null,
    status: () => ({ songs: songs.size, lastRefresh }),
    filePath: (name, file) => `${root}/${name}/${file}`,
  };
}

module.exports = { createCatalog };
