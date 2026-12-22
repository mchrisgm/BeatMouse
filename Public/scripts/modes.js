// Endless mode and challenge links.

// ---- endless: songs back to back on one energy bar, until it runs out ----

const ENDLESS_BEST_KEY = 'endlessBest115';
let endless = null; // the run going on: { difficulty, songs, queue, cleared, totals, picked, title }
let betweenSongs = false; // true while the next song loads

const difficultyName = (id) => String(id || '').split(' ').pop(); // a converted map's is "Standard Hard"

// The songs an endless run plays: those in the open list that have the picked difficulty, else any of ours that do.
function endlessSongs(difficulty) {
  const has = (list) => list.filter((s) => s.filenames && s.meta && matchesFilter(s, difficulty));
  const inView = ['liked'].includes(options.song_View) || options.song_View.startsWith('album:') ? has(songsInView()) : [];
  return inView.length ? inView : has(songs);
}

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function startEndless() {
  if (loading || downloadingSong) return;
  const difficulty = difficultyName(selected_difficulty);
  const list = endlessSongs(difficulty);
  if (!list.length) {
    songError = 'No songs have this difficulty. Pick another one for Endless.';
    return;
  }
  unlockAudio();
  stopPreview();
  enterGameScreen();
  endless = { difficulty, songs: list, queue: [], cleared: 0, totals: null, picked: endless ? endless.picked : pickedSong(), title: '' };
  return playEndlessSong();
}

const upcomingSong = () => {
  // Every song plays once before any repeats, and none plays twice running.
  if (!endless.queue.length) endless.queue = shuffled(endless.songs.length > 1 ? endless.songs.filter((s) => s != selected_Song) : endless.songs);
  return endless.queue[0];
};

async function playEndlessSong() {
  const run = endless;
  betweenSongs = true;
  sp = intro = false;
  beats = [];
  obstacles = [];
  canvasState = GAME;
  // A song that can't be loaded is skipped; when none can, the run ends with what it has.
  for (let tries = 0; tries < Math.min(5, run.songs.length + 1); tries++) {
    const song = upcomingSong();
    run.queue.shift();
    run.title = songTitle(song);
    selected_Song = song;
    options.song_Difficulty = run.difficulty;
    await loadSong(song);
    if (endless == run && !songError) await startMap();
    if (endless != run) { // left while it loaded
      if (canvasState == MENU && !endless) restorePicked(run.picked);
      return;
    }
    if (betweenSongs) continue; // startMap didn't get to the notes
    // Downloaded now, so the browser has it ready when this song ends.
    const next = upcomingSong();
    for (const file of next.filenames) songFile(next, file).catch(() => {});
    return;
  }
  betweenSongs = false;
  canvasState = ENDSCREEN;
  finishEndless("The next song couldn't be loaded.");
}

// Called when a song's notes are ready: carries on from where the last song left the player.
function resumeEndless() {
  betweenSongs = false;
  if (endless.totals) ({ rawScore, rawMax, score, combo, hit, judged, energy } = endless.totals);
}

function nextEndlessSong() {
  endless.cleared++;
  endless.totals = { rawScore, rawMax, score, combo, hit, judged, energy };
  return playEndlessSong();
}

function finishEndless(problem = '') {
  const bests = JSON.parse(localStorage.getItem(ENDLESS_BEST_KEY) || '{}');
  const old = bests[endless.difficulty];
  const better = !old || score > old.score;
  if (better) localStorage.setItem(ENDLESS_BEST_KEY, JSON.stringify({ ...bests, [endless.difficulty]: { score, cleared: endless.cleared } }));
  saveStatus = [problem, better ? 'Your best endless run!' : `Your best: ${formatScore(old.score)}, ${songCount(old.cleared)}`].filter(Boolean).join(' ');
}

const songCount = (n) => `${n} song${n == 1 ? '' : 's'} cleared`;

// ---- challenge links: a song, a difficulty and a score to beat ----

let challenge = null; // { song, difficulty, score, name }

// The link for the run on the results screen, or the game's address when others can't open the song.
function challengeUrl() {
  const run = rankedSong();
  if (!run || endless) return SITE;
  const params = new URLSearchParams({ song: run.song, difficulty: selected_difficulty, score });
  if (loggedIn) params.set('from', userInfo.name);
  return `${SITE}/?${params}`;
}

function readChallenge(search) {
  const params = new URLSearchParams(search);
  const song = params.get('song'), difficulty = params.get('difficulty'), points = Number(params.get('score'));
  if (!song || !difficulty || !Number.isSafeInteger(points) || points <= 0) return null;
  return { song, difficulty, score: points, name: (params.get('from') || 'A friend').slice(0, 64) };
}

// Picks the song of the link the game was opened with. The dialog shows once the player presses start.
async function openChallenge() {
  const wanted = readChallenge(location.search);
  if (!wanted) return;
  try {
    if (/^beatsaver:[0-9a-f]{1,8}$/.test(wanted.song)) {
      const map = await findBeatsaverMap(wanted.song);
      if (map) await playBeatsaverMap(map);
    } else {
      const song = songs.find((s) => s.name == wanted.song);
      if (song) {
        selected_Song = song;
        options.song_Name = song.name;
        await loadSong(song);
      }
    }
    const run = loaded && runSong();
    if (!run || run.song != wanted.song || !difficulties.some((d) => d.id == wanted.difficulty)) throw new Error('not here any more');
    await selectDifficulty(wanted.difficulty);
    challenge = wanted;
  } catch (e) {
    console.error('Could not open the challenge', e);
    songError = "That challenge's song isn't available.";
  }
}

// The challenge this run is played for, or null.
function activeChallenge() {
  const run = challenge && !practice && !endless && runSong();
  return run && run.song == challenge.song && selected_difficulty == challenge.difficulty ? challenge : null;
}

function showChallenge() {
  $('challenge-title').textContent = `${challenge.name} challenges you`;
  $('challenge-song').textContent = `${songInfo.title} · ${selectedDifficultyLabel()}`;
  $('challenge-score').textContent = formatScore(challenge.score);
  $('challenge').showModal();
}

function challengeResult() {
  const c = activeChallenge();
  if (!c) return '';
  if (runFailed) return `${c.name}'s ${formatScore(c.score)} still stands.`;
  if (score == c.score) return `You tied with ${c.name}!`;
  return score > c.score ? `You beat ${c.name} by ${formatScore(score - c.score)}!` : `${formatScore(c.score - score)} short of ${c.name}'s ${formatScore(c.score)}.`;
}

function initModes() {
  $('endless-button').addEventListener('click', startEndless);
  $('challenge-play').addEventListener('click', () => {
    $('challenge').close();
    unlockAudio();
    enterGameScreen();
    startMap();
  });
}
