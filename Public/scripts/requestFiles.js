const isAudioFile = (file) => file.endsWith(".ogg") || file.endsWith(".egg");

// The rev in the URL lets the browser cache each file version for good.
const songFileUrl = (song, file) =>
  `/api/songs/${encodeURIComponent(song.name)}/files/${encodeURIComponent(file)}?rev=${encodeURIComponent((song.revs || {})[file] || "")}`;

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
    files.set(file, await fetchBlob(songFileUrl(song, file)));
    filesLoaded++;
  }));
  return files;
};

const getAudio = (song, file) => fetchBlob(songFileUrl(song, file));

const getList = async () => {
  const res = await fetch("/api/songs");
  if (!res.ok) throw new Error(`Could not load the song list (${res.status})`);
  return res.json();
};

const getMe = async () => {
  try {
    const res = await fetch("/api/me");
    return res.ok ? (await res.json()).user : null;
  } catch (e) {
    return null;
  }
};

// Plays a Beat Saber song zip straight from disk, nothing is uploaded.
const getCustomSong = async () => {
  const zip = await JSZip.loadAsync(document.querySelector('[type="file"]').files[0]);
  songFiles = new Map();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    songFiles.set(entry.name.split("/").pop(), await entry.async("blob"));
  }
  customSong = true;
};

document.getElementById("file-selector").addEventListener("change", async () => {
  try {
    await getCustomSong();
    await loadSong();
  } catch (e) {
    console.error("Could not open that song zip", e);
  }
});

async function loadSong(sng) {
  loading = true;
  loaded = false;

  if (sng) {
    try {
      songFiles = await getSong(sng);
      customSong = false;
    } catch (e) {
      console.error(e);
      loading = false;
      return;
    }
  }

  const infoName = [...songFiles.keys()].find((f) => f.toLowerCase() == "info.dat");
  song_infoDat = JSON.parse(await songFiles.get(infoName).text());

  difficulties = [];
  beatmap = null;
  selected_difficulty = null;
  for (const mapset of song_infoDat["_difficultyBeatmapSets"]) {
    if (mapset["_beatmapCharacteristicName"] != "OneSaber") continue;
    for (const diff of mapset["_difficultyBeatmaps"]) {
      difficulties.push({ name: diff["_difficulty"], file: diff["_beatmapFilename"] });
    }
  }

  bpm = song_infoDat["_beatsPerMinute"];
  const saved = difficulties.find((d) => d.name == options["song_Difficulty"]);
  if (saved) await selectDifficulty(saved.name);

  loading = false;
  loaded = true;
  renderSongInfo();
}

async function selectDifficulty(name) {
  const diff = difficulties.find((d) => d.name == name);
  if (!diff) return;
  beatmap = JSON.parse(await songFiles.get(diff.file).text());
  selected_difficulty = name;
  options["song_Difficulty"] = name;
  saveOptions();
  renderDifficulties();
}

const decodedSongs = new WeakMap();

// Downloads (once) and decodes (once per file) the selected song's audio.
async function loadAudio(sng) {
  downloadingSong = true;
  try {
    const name = song_infoDat["_songFilename"];
    if (!songFiles.has(name)) songFiles.set(name, await getAudio(sng, name));
    const blob = songFiles.get(name);
    if (!decodedSongs.has(blob)) decodedSongs.set(blob, await decodeAudio(blob));
    if (song_audio) song_audio.stop();
    song_audio = new Track(decodedSongs.get(blob));
  } finally {
    downloadingSong = false;
  }
  songDuration = song_audio.duration();
  beatLength = songDuration * (bpm / 60);
  noteSpeed = 350000 / songDuration; // world units per second, same speed as before
  song_audio.setVolume(options.song_Volume.value / 100);
  song_audio.onended(stopMusic);
}
