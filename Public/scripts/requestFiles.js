const isAudioFile = (file) => file.endsWith(".ogg") || file.endsWith(".egg");

// The rev in the URL lets the browser cache each file version for good.
const songFileUrl = (song, file) =>
  apiUrl(`/api/songs/${encodeURIComponent(song.name)}/files/${encodeURIComponent(file)}?rev=${encodeURIComponent((song.revs || {})[file] || "")}`);

async function fetchBlob(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.blob();
}

const getSong = async (song) => {
  const names = song.filenames.filter((f) => !isAudioFile(f));
  maxFilesLoaded = names.length;
  filesLoaded = 0;
  const files = new Map();
  await Promise.all(names.map(async (file) => {
    files.set(file, await songFile(song, file));
    filesLoaded++;
  }));
  return files;
};

// The app keeps every song file it downloads, so played songs work offline.
const songFile = (song, file) => (Native ? cachedSongFile(song, file, songFileUrl(song, file)) : fetchBlob(songFileUrl(song, file)));
const getAudio = songFile;

let songListText = "";

const fetchList = async () => {
  const res = await apiFetch("/api/songs");
  if (!res.ok) throw new Error(`Could not load the song list (${res.status})`);
  const list = await res.json();
  songListText = JSON.stringify(list);
  if (Native) localStorage.setItem("songList", songListText);
  return list;
};

const getList = async () => {
  try {
    return await fetchList();
  } catch (e) {
    if (Native) return offlineSongs();
    throw e;
  }
};

// Songs with no one-saber difficulty can't be played here, so they are not listed.
const playableSongs = (list) => list.filter((s) => !s.meta || s.meta.difficulties.length > 0).sort(byTitle);

// Picks up songs added to Dropbox while the menu is open.
async function refreshSongs() {
  const busy = () => document.hidden || !prld || canvasState != MENU || loading || downloadingSong;
  if (busy()) return;
  const before = songListText;
  let list;
  try {
    list = await fetchList();
  } catch (e) {
    return; // offline or a hiccup: keep the list, the next check may work
  }
  if (songListText == before) return;
  if (busy()) {
    songListText = before; // a song started meanwhile, so apply it on a later check
    return;
  }
  songs = playableSongs(list);
  const old = selected_Song;
  const selected = old ? songs.find((s) => s.name == old.name) : songs[0];
  if (selected) selected_Song = selected;
  renderSongViews();
  renderSongList();
  if (selected && !customSong && (!old || JSON.stringify(old.revs) != JSON.stringify(selected.revs))) await loadSong(selected);
}
setInterval(refreshSongs, 10000);
document.addEventListener("visibilitychange", refreshSongs);

// { user, providers } from the server; nobody logged in when it can't be reached.
const getMe = async () => {
  try {
    const res = await apiFetch("/api/me");
    return res.ok ? await res.json() : {};
  } catch (e) {
    return {};
  }
};

// Reads a Beat Saber song zip (from disk, BeatSaver or Beat Sage) into songFiles; nothing is uploaded.
const openSongZip = async (blob) => {
  const zip = await JSZip.loadAsync(blob);
  songFiles = new Map();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    songFiles.set(entry.name.split("/").pop(), await entry.async("blob"));
  }
  customSong = true;
  beatsage.selected = null;
};

// A zip picked here, or opened in the app from Files, AirDrop or another app.
async function playZipBlob(blob) {
  await openSongZip(blob);
  beatsaver.selected = null;
  await loadSong();
}

document.getElementById("file-selector").addEventListener("change", async () => {
  try {
    await playZipBlob(document.getElementById("file-selector").files[0]);
  } catch (e) {
    console.error("Could not open that song zip", e);
    songError = "That zip can't be read. Pick another one.";
  }
});

async function loadSong(sng) {
  loading = true;
  loaded = false;
  songError = "";
  try {
    await readSong(sng);
  } catch (e) {
    console.error("Could not read this song", e);
    songError = "This song can't be read. Pick another one.";
    loading = false;
  }
}

async function readSong(sng) {
  if (sng) {
    songFiles = await getSong(sng);
    customSong = false;
  }

  const infoName = [...songFiles.keys()].find((f) => f.toLowerCase() == "info.dat");
  if (!infoName) throw new Error("The song has no Info.dat");
  song_infoDat = JSON.parse(await songFiles.get(infoName).text());

  songInfo = readInfo(song_infoDat, { convert: customSong }); // the Dropbox list stays OneSaber-only
  difficulties = songInfo.difficulties;
  beatmap = null;
  mapData = null;
  selected_difficulty = null;
  bpm = songInfo.bpm;
  // The last difficulty played, else the easiest one, so Play is ready straight away.
  const saved = difficulties.find((d) => d.id == options["song_Difficulty"]) || difficulties[0];
  if (saved) await selectDifficulty(saved.id);
  setEnvironmentSettings(); // the menu shows the song's stage

  loading = false;
  loaded = true;
  renderSongInfo();
  playPreview();
}

async function selectDifficulty(id) {
  const diff = difficulties.find((d) => d.id == id);
  if (!diff) return;
  try {
    beatmap = JSON.parse(await songFiles.get(diff.file).text());
    mapData = readBeatmap(beatmap);
    // v4 keeps its BPM changes in a separate AudioData file; a broken one just means one steady BPM.
    const audioData = songFiles.get(songInfo.audioDataFilename);
    mapData.audioData = audioData ? await audioData.text().then(JSON.parse).catch(() => null) : null;
    if (diff.converted) mapData = convertToOneSaber(mapData, mapTimer(bpm, mapData.bpmEvents, mapData.audioData));
    // v4 keeps the light show in its own file too; without one the stage just pulses on the beat.
    const rawDiff = (song_infoDat.difficultyBeatmaps || []).find((d) => d.characteristic == diff.characteristic && d.difficulty == diff.difficulty);
    const lightshow = rawDiff && songFiles.get(rawDiff.lightshowDataFilename);
    mapData.lightshow = lightshow ? await lightshow.text().then(JSON.parse).catch(() => null) : null;
  } catch (e) {
    console.error("Could not read this difficulty", e);
    songError = "This difficulty can't be read. Pick another one.";
    return;
  }
  songError = "";
  selected_difficulty = id;
  options["song_Difficulty"] = id;
  saveOptions();
  renderDifficulties();
}

const songBuffers = new WeakMap(); // a song's files -> promise of its decoded audio

// Downloads and decodes the selected song's audio, once: the preview, practice and playing share it.
function songBuffer(sng) {
  const files = songFiles, name = songInfo.songFilename;
  if (!songBuffers.has(files)) {
    const load = async () => decodeAudio(files.get(name) || await getAudio(sng, name));
    const buffer = load();
    songBuffers.set(files, buffer);
    buffer.catch(() => songBuffers.delete(files)); // so the next try downloads again
  }
  return songBuffers.get(files);
}

async function loadAudio(sng) {
  downloadingSong = true;
  try {
    const buffer = await songBuffer(sng);
    if (song_audio) song_audio.stop();
    song_audio = new Track(buffer);
  } finally {
    downloadingSong = false;
  }
  songDuration = song_audio.duration();
  song_audio.setVolume(options.song_Volume.value / 100);
  // Heard late, the last notes are still playable after the audio clock ends.
  song_audio.tail = () => Math.max(0, soundDelay() * song_audio.rate + HIT_LATE_SECONDS + 0.05);
  song_audio.onended(stopMusic);
}
