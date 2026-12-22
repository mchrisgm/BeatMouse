// Notes of BeatSaver maps, so runs on them can be checked like runs on our own songs.
// The map is named by its id; its zip by a hash of its contents, which the run ticket carries.
const JSZip = require('../Public/scripts/jszip.js');
const { readInfo, readBeatmap, mapTimer } = require('../Public/scripts/mapformat.js');
const { convertToOneSaber } = require('../Public/scripts/onesaber.js');

const MAX_ZIP_BYTES = 60 * 1024 * 1024;
const MAX_FILE_BYTES = 40 * 1024 * 1024; // one unzipped .dat file
const KEEP_MAPS = 50;
const SONG = /^beatsaver:([0-9a-f]{1,8})$/;
const HASH = /^[0-9a-f]{40}$/;

const isBeatsaverSong = (song) => SONG.test(song);
const isHash = (hash) => typeof hash === 'string' && HASH.test(hash);
const unavailable = (message) => Object.assign(new Error(message), { status: 502, expose: true });

// toNotes(mapData, seconds) turns a difficulty into the notes a run is checked against.
function createBeatsaver({ fetchImpl = fetch, toNotes }) {
  const maps = new Map(); // hash -> promise of Map(difficulty id -> notes)

  // Whether this zip is the one BeatSaver offers for the song now, so nobody can rank a run on another map.
  async function isCurrent(song, hash) {
    if (!isHash(hash)) return false;
    const res = await fetchImpl(`https://api.beatsaver.com/maps/id/${SONG.exec(song)[1]}`, { signal: AbortSignal.timeout(15000) });
    if (res.status === 404) return false;
    if (!res.ok) throw unavailable('Could not reach BeatSaver');
    const versions = (await res.json()).versions || [];
    const version = versions.find((v) => v.state === 'Published') || versions[0]; // as the game picks it
    return Boolean(version) && String(version.hash).toLowerCase() === hash;
  }

  async function download(hash) {
    const res = await fetchImpl(`https://cdn.beatsaver.com/${hash}.zip`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok || !res.body) throw unavailable('Could not download the map from BeatSaver');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_ZIP_BYTES) throw unavailable('That map is too big to rank');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function load(hash) {
    const zip = await JSZip.loadAsync(await download(hash));
    const files = new Map(Object.values(zip.files).filter((f) => !f.dir).map((f) => [f.name.split('/').pop(), f]));
    const read = async (name) => {
      const file = files.get(name);
      if (!file || file._data.uncompressedSize > MAX_FILE_BYTES) throw new Error(`Cannot read ${name}`);
      return JSON.parse((await file.async('string')).replace(/^\uFEFF/, ''));
    };
    const info = readInfo(await read([...files.keys()].find((f) => f.toLowerCase() === 'info.dat')), { convert: true });
    const audioData = info.audioDataFilename ? await read(info.audioDataFilename).catch(() => null) : null;
    const charts = new Map();
    for (const diff of info.difficulties) {
      try {
        let mapData = readBeatmap(await read(diff.file));
        const seconds = mapTimer(info.bpm, mapData.bpmEvents, audioData);
        if (diff.converted) mapData = convertToOneSaber(mapData, seconds);
        charts.set(diff.id, toNotes(mapData, seconds));
      } catch { /* a broken difficulty can't be played either */ }
    }
    return charts;
  }

  // The notes of one difficulty, or null when the map doesn't have it.
  async function notes(hash, difficulty) {
    let map = maps.get(hash);
    if (!map) {
      map = load(hash);
      maps.set(hash, map);
      map.catch(() => maps.delete(hash));
      if (maps.size > KEEP_MAPS) maps.delete(maps.keys().next().value);
    }
    return (await map).get(difficulty) || null;
  }

  return { isCurrent, notes };
}

module.exports = { createBeatsaver, isBeatsaverSong };
