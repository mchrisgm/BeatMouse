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

const getAudio = async (song) => {
  const files = new Map();
  for (const file of song.filenames.filter(isAudioFile)) {
    files.set(file, await fetchBlob(songFileUrl(song, file)));
  }
  return files;
};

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

let uploading = false;

$(() => {
  $("#file-selector").on('change', async () => {
    try {
      await getCustomSong();
      loadSong();
    } catch (e) {
      console.error("Could not open that song zip", e);
    }
  });
})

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

	if (songFiles.has('Info.dat')) {
		song_infoDat = JSON.parse(await songFiles.get('Info.dat').text());
	} else if (songFiles.has('info.dat')) {
		song_infoDat = JSON.parse(await songFiles.get('info.dat').text());
	}

	song_cover = songFiles.get(song_infoDat['_coverImageFilename']);
	song_cover = await loadImage(URL.createObjectURL(song_cover));

	difficulties = [];
	beatmap = null;
	selected_difficulty = options['song_Difficulty'] || null;
	let beatMapSets = song_infoDat['_difficultyBeatmapSets'];
	for (let mapset of beatMapSets) {
		if (mapset['_beatmapCharacteristicName'] == 'OneSaber') {
			for (let diffs of mapset['_difficultyBeatmaps']) {
				let flnm = diffs['_beatmapFilename'];
				let diffName = diffs['_difficulty'];
				difficulties.push(
					new clickText(
						createVector(),
						createVector(),
						50,
						diffName,
						async function() {
							selected_difficulty = this.txt;
							beatmap = JSON.parse(await songFiles.get(flnm).text());
							options['song_Difficulty'] = selected_difficulty;
							saveOptions();
						},
						false
					)
				);
				if (diffName == selected_difficulty) {
					beatmap = JSON.parse(await songFiles.get(flnm).text());
				}
			}
		}
	}

	bpm = song_infoDat['_beatsPerMinute'];

	loading = false;
	loaded = true;
}

async function loadAudio(sng) {
	downloadingSong = true;

	if (sng) {
		song_audio = (await getAudio(sng)).get(song_infoDat['_songFilename']);
	} else {
		song_audio = await songFiles.get(song_infoDat['_songFilename']);
	}
  try{
    song_audio = new Sound(URL.createObjectURL(song_audio));
  }catch(E){
    downloadingSong = false;
    throw E;
  }

	songDuration = await new Promise((resolve, reject) => {
		setTimeout(function() {
			if (!isNaN(song_audio.duration())) {
				resolve(song_audio.duration());
			}
		}, 1000);
	});
	if (isNaN(songDuration)) {
		songDuration = 1000;
	}
	beatLength = songDuration * (bpm / 60);
	song_audio.setVolume(options.song_Volume.value / 100);
	song_audio.onended(stopMusic);
	downloadingSong = false;
}
