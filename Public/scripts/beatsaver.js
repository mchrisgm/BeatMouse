// Custom maps from BeatSaver (beatsaver.com), like https://beatsaver.com/?order=Curated. OneSaber maps play
// as they are; maps with only two-saber (Standard) difficulties play converted (onesaber.js). The browser talks to BeatSaver
// directly: its API and its zip CDN both allow any origin, and each player's requests count
// against their own rate limit instead of our server's.

// JSZip yields between 16 KB chunks with setImmediate, else setTimeout(0), which browsers clamp
// to 4 ms or more and the render loop delays further: a 12 MB song took over a minute to unzip.
// A MessageChannel yields without the clamp. Loaded before jszip.js, which picks it up.
if (typeof setImmediate != 'function') {
  const queue = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = () => queue.shift()();
  window.setImmediate = (fn, ...args) => { queue.push(() => fn(...args)); channel.port2.postMessage(0); };
}

const BEATSAVER_API = 'https://api.beatsaver.com';
const BEATSAVER_PAGE_SIZE = 20;

const beatsaver = { query: null, maps: [], page: -1, pages: 0, loading: false, error: '', selected: null };
const beatsaverPages = new Map(); // "query|page" -> promise, so browsing back and forth asks BeatSaver once
const beatsaverZips = new Map(); // version hash -> zip blob, the last few played
let beatsaverRequest = 0;

// Liked maps are saved as "beatsaver:<map id>" only; their details come from BeatSaver when the Liked view opens.
const BEATSAVER_LIKE = 'beatsaver:';
const BEATSAVER_IDS_PER_REQUEST = 50; // the API's limit
const beatsaverKnown = new Map(); // like name -> map, or null when BeatSaver no longer has it
const beatsaverLiked = { loading: false, error: '' };

function fetchBeatsaverPage(query, page) {
  const key = query + '|' + page;
  if (!beatsaverPages.has(key)) {
    // Curated is BeatSaver's own pick; a search ranks every map by relevance instead.
    const params = new URLSearchParams({ order: query ? 'Relevance' : 'Curated', pageSize: BEATSAVER_PAGE_SIZE });
    if (query) params.set('q', query);
    const req = fetch(`${BEATSAVER_API}/search/text/${page}?${params}`).then((res) => {
      if (!res.ok) throw new Error('BeatSaver search failed (' + res.status + ')');
      return res.json();
    });
    beatsaverPages.set(key, req);
    req.catch(() => beatsaverPages.delete(key));
  }
  return beatsaverPages.get(key);
}

// Only what the menu needs from one BeatSaver map, or null if it has nothing playable.
function beatsaverMap(doc) {
  const versions = doc.versions || [];
  const version = versions.find((v) => v.state == 'Published') || versions[0];
  if (!version || !isBeatsaverUrl(version.downloadURL)) return null;
  const characteristics = (version.diffs || []).map((d) => d.characteristic);
  const native = characteristics.includes('OneSaber');
  if (!native && !characteristics.includes('Standard')) return null; // 360/90 degree and lightshow-only maps

  const meta = doc.metadata || {};
  const map = {
    name: BEATSAVER_LIKE + doc.id, // name and meta as on Dropbox songs, so both share list rows, search and likes
    id: doc.id,
    hash: version.hash,
    zipUrl: version.downloadURL,
    meta: { title: meta.songName || doc.name || '', artist: meta.songAuthorName || '', bpm: meta.bpm, length: meta.duration,
      difficulties: (version.diffs || []).filter((d) => d.characteristic == (native ? 'OneSaber' : 'Standard')).map((d) => d.difficulty) },
    mapper: meta.levelAuthorName || (doc.uploader && doc.uploader.name) || '',
    converted: !native,
  };
  beatsaverKnown.set(map.name, map);
  return map;
}

function isBeatsaverUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol == 'https:' && (url.hostname == 'beatsaver.com' || url.hostname.endsWith('.beatsaver.com'));
  } catch (e) {
    return false;
  }
}

// Loads the next page of results, or the first page when the search text changed.
async function loadBeatsaverMaps(query) {
  const fresh = query !== beatsaver.query;
  if (!fresh && (beatsaver.loading || beatsaver.page + 1 >= beatsaver.pages && beatsaver.page >= 0)) return;
  const request = ++beatsaverRequest;
  if (fresh) Object.assign(beatsaver, { query: query, maps: [], page: -1, pages: 0 });
  beatsaver.loading = true;
  beatsaver.error = '';
  renderSongList();
  try {
    const page = beatsaver.page + 1;
    const data = await fetchBeatsaverPage(query, page);
    if (request != beatsaverRequest) return;
    const seen = new Set(beatsaver.maps.map((m) => m.id));
    beatsaver.maps.push(...(data.docs || []).map(beatsaverMap).filter((m) => m && !seen.has(m.id)));
    beatsaver.page = page;
    beatsaver.pages = (data.info && data.info.pages) || 0;
  } catch (e) {
    if (request != beatsaverRequest) return;
    console.error(e);
    beatsaver.error = "Couldn't reach BeatSaver. Try again.";
  }
  beatsaver.loading = false;
  renderSongList();
}

// Looks up one map by its list name ("beatsaver:<id>"); null when BeatSaver doesn't have it.
async function findBeatsaverMap(name) {
  if (beatsaverKnown.get(name)) return beatsaverKnown.get(name);
  const res = await fetch(`${BEATSAVER_API}/maps/id/${encodeURIComponent(name.slice(BEATSAVER_LIKE.length))}`);
  return res.ok ? beatsaverMap(await res.json()) : null;
}

const likedBeatsaverMaps = () => [...likedSongs].map((name) => beatsaverKnown.get(name)).filter(Boolean);

// Fetches the details of liked maps not seen yet. Does nothing when all are known.
async function loadLikedBeatsaverMaps() {
  const missing = [...likedSongs].filter((name) => name.startsWith(BEATSAVER_LIKE) && !beatsaverKnown.has(name));
  if (!missing.length || beatsaverLiked.loading) return;
  beatsaverLiked.loading = true;
  beatsaverLiked.error = '';
  try {
    for (let i = 0; i < missing.length; i += BEATSAVER_IDS_PER_REQUEST) {
      const names = missing.slice(i, i + BEATSAVER_IDS_PER_REQUEST);
      const res = await fetch(`${BEATSAVER_API}/maps/ids/${names.map((name) => name.slice(BEATSAVER_LIKE.length)).join(',')}`);
      if (!res.ok) throw new Error('BeatSaver maps failed (' + res.status + ')');
      Object.values(await res.json()).filter(Boolean).forEach(beatsaverMap);
      for (const name of names) if (!beatsaverKnown.has(name)) beatsaverKnown.set(name, null);
    }
  } catch (e) {
    console.error(e);
    beatsaverLiked.error = "Couldn't load your BeatSaver songs. Try again.";
  }
  beatsaverLiked.loading = false;
  renderSongList();
}

async function playBeatsaverMap(map) {
  downloadingSong = true;
  songError = '';
  try {
    let zip = beatsaverZips.get(map.hash);
    if (!zip) {
      const res = await fetch(map.zipUrl);
      if (!res.ok) throw new Error('BeatSaver download failed (' + res.status + ')');
      zip = await res.blob();
      beatsaverZips.set(map.hash, zip);
      if (beatsaverZips.size > 3) beatsaverZips.delete(beatsaverZips.keys().next().value);
    }
    await openSongZip(zip);
  } catch (e) {
    console.error('Could not download that BeatSaver map', e);
    songError = "That map couldn't be downloaded. Pick another one.";
    return;
  } finally {
    downloadingSong = false;
  }
  beatsaver.selected = map;
  await loadSong();
}

const beatsaverMapUrl = (map) => 'https://beatsaver.com/maps/' + encodeURIComponent(map.id);
