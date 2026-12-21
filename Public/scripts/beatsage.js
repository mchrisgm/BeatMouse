// Beat Sage (beatsage.com): the player picks an audio file, Beat Sage maps it for one saber, and it plays like a song zip.
// Our server passes on the upload and the progress checks (server/beatsage.js); the finished zip comes straight from Beat Sage.

const BEATSAGE_MAX_MB = 30; // Beat Sage takes 32 MB; our host stops requests at about the same size
const BEATSAGE_MAX_SECONDS = 600; // Beat Sage's limit for free users
const BEATSAGE_KEEP = 20; // songs kept on this device
const BEATSAGE_POLL_MS = 3000;
const BEATSAGE_GIVE_UP_MS = 15 * 60 * 1000; // as beatsage.com does
const BEATSAGE_STEPS = { PENDING: 'Waiting for Beat Sage', LOADING_AUDIO: 'Listening to the song', CREATING_LEVEL: 'Placing the notes', FORMATTING_LEVEL: 'Finishing the map' };

// songs: { id, title, artist }, newest first. making: the song being mapped now, or null.
const beatsage = { songs: JSON.parse(localStorage.getItem('beatsageSongs') || '[]'), making: null, step: '', error: '', selected: null };

const beatsageZipUrl = (id) => 'https://beatsage.com/beatsaber_custom_level_download/' + id;

// "Artist - Title.mp3" is how most music files are named.
function songFromFileName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const dash = base.indexOf(' - ');
  return dash > 0 ? { artist: base.slice(0, dash).trim(), title: base.slice(dash + 3).trim() } : { artist: 'Unknown artist', title: base || 'My song' };
}

// Seconds, or 0 when this browser can't read the file (Beat Sage may still).
function audioSeconds(file) {
  return new Promise((resolve) => {
    const audio = new Audio();
    const done = (seconds) => { URL.revokeObjectURL(audio.src); resolve(seconds); };
    audio.onloadedmetadata = () => done(audio.duration || 0);
    audio.onerror = () => done(0);
    audio.preload = 'metadata';
    audio.src = URL.createObjectURL(file);
  });
}

function setBeatsage(change) {
  Object.assign(beatsage, change);
  if (options.song_View == 'beatsage') renderSongList();
}

async function makeBeatsageMap(file) {
  if (beatsage.making) return;
  if (file.size > BEATSAGE_MAX_MB * 1024 * 1024) return setBeatsage({ error: `That file is over ${BEATSAGE_MAX_MB} MB. Pick a smaller one, such as an MP3.` });
  const song = songFromFileName(file.name);
  setBeatsage({ making: song, step: 'Uploading the song', error: '' });
  try {
    if (await audioSeconds(file) >= BEATSAGE_MAX_SECONDS) return setBeatsage({ error: 'That song is over 10 minutes. Pick a shorter one.' });
    const res = await apiFetch('/api/beatsage?' + new URLSearchParams(song), { method: 'POST', body: file });
    if (res.status == 429) return setBeatsage({ error: "That's a lot of songs at once. Try again in 10 minutes." });
    if (!res.ok) throw new Error('Beat Sage upload failed (' + res.status + ')');
    song.id = (await res.json()).id;
    await waitForBeatsage(song.id);
    await beatsageZip(song.id); // saved now, so it plays later even if Beat Sage drops it
    const songs = [song, ...beatsage.songs];
    for (const old of songs.splice(BEATSAGE_KEEP)) forgetBeatsageZip(old.id);
    localStorage.setItem('beatsageSongs', JSON.stringify(songs));
    setBeatsage({ songs });
    // Show it ready to play, unless the player went on to something else meanwhile.
    if (canvasState == MENU && options.song_View == 'beatsage' && !loading && !downloadingSong) await playBeatsageSong(song);
  } catch (e) {
    console.error('Beat Sage could not map this song', e);
    setBeatsage({ error: "Beat Sage couldn't map that song. Try again, or pick another file." });
  } finally {
    setBeatsage({ making: null });
  }
}

async function waitForBeatsage(id) {
  const giveUp = Date.now() + BEATSAGE_GIVE_UP_MS;
  let fails = 0;
  while (Date.now() < giveUp) {
    const res = await apiFetch('/api/beatsage/' + id).catch(() => null);
    const status = res && res.ok ? (await res.json()).status : null;
    if (status == 'DONE') return;
    if (status in BEATSAGE_STEPS) {
      fails = 0;
      if (beatsage.step != BEATSAGE_STEPS[status]) setBeatsage({ step: BEATSAGE_STEPS[status] });
    } else if (status || ++fails >= 5) throw new Error('Beat Sage stopped: ' + status); // a few lost checks are fine
    await new Promise((resolve) => setTimeout(resolve, BEATSAGE_POLL_MS));
  }
  throw new Error('Beat Sage took too long');
}

// The map zip, kept on this device where the browser allows it.
const beatsageCache = () => (window.caches ? caches.open('beatmouse-beatsage').catch(() => null) : Promise.resolve(null));

async function beatsageZip(id) {
  const url = beatsageZipUrl(id);
  const cache = await beatsageCache();
  const saved = cache && await cache.match(url);
  if (saved) return saved.blob();
  const res = await fetch(url);
  if (!res.ok) throw new Error('Beat Sage download failed (' + res.status + ')');
  const zip = await res.blob();
  if (cache) await cache.put(url, new Response(zip)).catch((e) => console.error(e)); // full storage must not stop play
  return zip;
}

const forgetBeatsageZip = async (id) => { const cache = await beatsageCache(); if (cache) await cache.delete(beatsageZipUrl(id)); };

async function playBeatsageSong(song) {
  downloadingSong = true;
  songError = '';
  try {
    await openSongZip(await beatsageZip(song.id));
  } catch (e) {
    console.error('Could not open that Beat Sage map', e);
    songError = "That map couldn't be loaded. Make it again from the song file.";
    return;
  } finally {
    downloadingSong = false;
  }
  beatsaver.selected = null;
  beatsage.selected = song.id;
  await loadSong();
}

document.getElementById('beatsage-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // so the same file can be picked again
  if (file) makeBeatsageMap(file);
});
