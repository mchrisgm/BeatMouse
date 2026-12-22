// Ways to get better that never save a score: practice from anywhere at any speed, the tutorial, and slicing to
// a beat to set Song timing. `practice` is null for a normal run, else { from (seconds), speed, builtIn }, where
// builtIn is 'tutorial' or 'calibration' for the songs made here.

let practice = null;

const PRACTICE_IGNORES = ['slow', 'fast', 'faster', 'oneLife', 'noFail']; // practice has its own speed and can't be failed

async function openPractice() {
  stopPreview();
  const start = $('practice-start');
  start.disabled = true;
  start.textContent = 'Loading…';
  $('practice-song').textContent = `${songInfo.title} · ${selectedDifficultyLabel()}`;
  $('practice').showModal();
  try {
    const { duration } = await songBuffer(selected_Song);
    const from = $('practice-from');
    from.max = Math.max(0, Math.floor(duration) - 5);
    from.dispatchEvent(new Event('input'));
    start.disabled = false;
    start.textContent = 'Start practice';
  } catch (e) {
    console.error(e);
    start.textContent = "Couldn't load the song";
  }
}

function initTraining() {
  const from = $('practice-from'), speed = $('practice-speed');
  const show = () => {
    $('practice-from-value').textContent = formatTime(Number(from.value));
    $('practice-speed-value').textContent = speed.value + '%';
  };
  from.addEventListener('input', show);
  speed.addEventListener('input', show);
  show();
  $('practice-button').addEventListener('click', openPractice);
  $('practice-start').addEventListener('click', () => {
    unlockAudio();
    $('practice').close();
    enterGameScreen();
    startMap({ from: Number(from.value), speed: Number(speed.value) / 100 });
  });

  $('tutorial-button').addEventListener('click', playTutorial);
  $('welcome-play').addEventListener('click', playTutorial);
  $('calibrate-button').addEventListener('click', () => {
    stopPreview();
    showCalibration('Slice', 'Use the speakers or headphones you play with. A song plays and one block stays in front of you. Slice it once on every beat you hear.');
  });
  $('calibrate-start').addEventListener('click', playCalibration);
  for (const button of document.querySelectorAll('dialog [data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
}

// ---- tutorial ----

const TUTORIAL_BPM = 100;
const TUTORIAL_BEATS = 76;
// [beat it appears on, text for a mouse, text for a finger when it differs]
const TUTORIAL_TIPS = [
  [0, 'Swing the mouse through each block, the way its arrow points', 'Swipe through each block, the way its arrow points'],
  [17, 'Arrows change. Follow each one'],
  [33, 'Dots can be cut from any side'],
  [45, "Don't touch the spiky bombs"],
  [55, 'Keep the cursor out of walls', 'Keep your finger out of walls'],
  [65, 'Cuts in a row build your combo. Misses drain your energy'],
];

function tutorialMap() {
  const note = (b, x, y, d) => ({ _time: b, _lineIndex: x, _lineLayer: y, _type: 1, _cutDirection: d });
  const bomb = (b, x, y) => ({ _time: b, _lineIndex: x, _lineLayer: y, _type: 3, _cutDirection: 8 });
  const UP = 0, DOWN = 1, LEFT = 2, RIGHT = 3, ANY = 8;
  return {
    _version: '2.0.0',
    _notes: [
      note(8, 1, 0, DOWN), note(10, 2, 0, DOWN), note(12, 1, 0, DOWN), note(14, 2, 0, DOWN),
      note(20, 2, 1, UP), note(22, 2, 0, DOWN), note(24, 1, 1, LEFT), note(26, 2, 1, RIGHT), note(28, 1, 1, UP), note(30, 1, 0, DOWN),
      note(36, 1, 1, ANY), note(38, 2, 1, ANY), note(40, 1, 0, ANY), note(42, 2, 0, ANY),
      bomb(48, 1, 1), note(50, 3, 0, DOWN), bomb(52, 2, 1), note(54, 0, 0, DOWN),
      note(60, 3, 0, DOWN), note(62, 3, 1, UP), note(64, 3, 0, DOWN),
      note(68, 1, 0, DOWN), note(69, 1, 1, UP), note(70, 2, 0, DOWN), note(71, 2, 1, UP), note(72, 1, 0, DOWN),
    ],
    _obstacles: [{ _time: 59, _lineIndex: 0, _type: 0, _duration: 5, _width: 2 }],
    _events: [],
  };
}

// A kick with a sharp click on every beat, a quiet hat between beats and a four-note bass line.
function beatMusic(bpm, beats) {
  const rate = 22050, beat = 60 / bpm;
  const buffer = audioCtx.createBuffer(1, Math.ceil(beats * beat * rate), rate);
  const out = buffer.getChannelData(0);
  const add = (at, seconds, wave) => {
    const start = Math.floor(at * rate);
    for (let i = 0; i < seconds * rate && start + i < out.length; i++) out[start + i] += wave(i / rate);
  };
  for (let b = 0; b < beats; b++) {
    const hz = [55, 55, 65.4, 49][Math.floor(b / 4) % 4];
    add(b * beat, 0.25, (t) => 0.7 * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 14));
    add(b * beat, 0.03, (t) => 0.25 * (Math.random() * 2 - 1) * Math.exp(-t * 150));
    add((b + 0.5) * beat, 0.05, (t) => 0.12 * (Math.random() * 2 - 1) * Math.exp(-t * 80));
    for (const step of [0, 0.5]) add((b + step) * beat, 0.28, (t) => 0.22 * Math.sin(2 * Math.PI * hz * (step ? 4 : 2) * t) * Math.exp(-t * 7));
  }
  return buffer;
}

// Plays a song made here through the same path as a song zip. The song picked in the menu comes back after it.
async function playBuiltIn(builtIn, { title, bpm, beats, map }) {
  if (loading || downloadingSong) return;
  unlockAudio();
  stopPreview();
  enterGameScreen();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const picked = pickedSong();
  const info = {
    _version: '2.0.0', _songName: title, _songAuthorName: 'BeatMouse', _beatsPerMinute: bpm, _songFilename: 'song.ogg',
    _difficultyBeatmapSets: [{ _beatmapCharacteristicName: 'OneSaber', _difficultyBeatmaps: [{ _difficulty: 'Easy', _beatmapFilename: 'Easy.dat', _noteJumpMovementSpeed: 11 }] }],
  };
  const json = (data) => new Blob([JSON.stringify(data)]);
  songFiles = new Map([['Info.dat', json(info)], ['Easy.dat', json(map)]]);
  songBuffers.set(songFiles, Promise.resolve(beatMusic(bpm, beats)));
  customSong = true;
  beatsaver.selected = beatsage.selected = null;
  practice = { from: 0, speed: 1, builtIn, picked };
  await loadSong();
  options.song_Difficulty = picked.difficulty; // loading it picked Easy
  saveOptions();
  await startMap(practice);
}

// What is picked in the menu, to put back after a tutorial, calibration or endless run.
const pickedSong = () => ({ song: selected_Song, songFiles, customSong, difficulty: options.song_Difficulty, beatsaver: beatsaver.selected, beatsage: beatsage.selected });

function restorePicked(picked) {
  ({ song: selected_Song, songFiles, customSong } = picked);
  options.song_Difficulty = picked.difficulty;
  beatsaver.selected = picked.beatsaver;
  beatsage.selected = picked.beatsage;
  if (songFiles) loadSong();
}

const playTutorial = () => playBuiltIn('tutorial', { title: 'Tutorial', bpm: TUTORIAL_BPM, beats: TUTORIAL_BEATS, map: tutorialMap() });

// The line shown above the track during a built-in song.
function builtInTip(t) {
  if (practice.builtIn == 'calibration') return 'Slice the block once on every beat you hear';
  const beat = t * TUTORIAL_BPM / 60;
  const tip = TUTORIAL_TIPS.filter(([b]) => b <= beat).pop() || TUTORIAL_TIPS[0];
  return isTouch() && tip[2] || tip[1];
}

// Offers the tutorial once, to players who have not finished a song yet.
function welcomeNewPlayer() {
  if (localStorage.getItem('welcomed') || Object.keys(bests).length) return;
  localStorage.setItem('welcomed', '1');
  $('welcome').showModal();
}

// ---- calibration: a block stays put while a song plays, and the player slices it on each beat they hear.
// Nothing on screen moves to the beat, so how late the slices land is the sound's delay plus the player's swing. ----

const CALIBRATION_BPM = 90;
const CALIBRATION_BEATS = 28;
const BEATS_TO_SETTLE = 4; // the first slices are the player finding the beat
const SLICE_GAP = 0.35; // seconds before the block is back, so the swing's way back doesn't count
let calibration = null; // { slices (seconds into the song), block }

function showCalibration(button, text) {
  $('calibrate-start').textContent = button;
  $('calibrate-status').textContent = text;
  if (!$('calibrate').open) $('calibrate').showModal();
}

function playCalibration() {
  calibration = { slices: [], block: null };
  return playBuiltIn('calibration', { title: 'Calibration', bpm: CALIBRATION_BPM, beats: CALIBRATION_BEATS, map: { _version: '2.0.0', _notes: [], _obstacles: [], _events: [] } });
}

// Draws the block and logs each slice. Called every frame of the calibration song.
function drawCalibration() {
  const now = song_audio.time(); // what was sent to the speaker, before any delay the game allows for
  const last = calibration.slices[calibration.slices.length - 1];
  if (last > now) calibration.slices = []; // restarted from the pause menu
  else if (now - last < SLICE_GAP) return;
  const block = calibration.block ||= new Block(0, 1.5, 1, 1, 8);
  for (let pass = 0; pass < 4; pass++) block.display(pass);
  if (!sp || paused) return;
  const { left, right, top, bottom } = block.screenBox(runConfig.hitboxScale);
  const inside = (x, y) => x > left && x < right && y > top && y < bottom;
  const cut = swipePointInBox(blade.px, blade.py, blade.x, blade.y, left, right, top, bottom);
  // Only a blade coming in from outside counts, not one resting on the block. No slice sound: it would come late too.
  if (inside(blade.px, blade.py) || !inside(cut.x, cut.y)) return;
  calibration.slices.push(now);
  spawnCut(block);
  buzz(false);
}

// How late the slices are in seconds, or null when they are too few or too uneven. Up to a quarter beat early
// counts as early; anything else as late, since sound can only arrive late.
function beatDelay(slices, interval = 60 / CALIBRATION_BPM, skip = BEATS_TO_SETTLE) {
  const early = interval / 4;
  const delays = slices.filter((t) => t + early >= skip * interval).map((t) => ((t + early) % interval) - early);
  if (delays.length < 8) return null;
  const median = (list) => { const s = [...list].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2; };
  const middle = median(delays);
  return median(delays.map((d) => Math.abs(d - middle))) > 0.06 ? null : middle;
}

function finishCalibration() {
  const delay = beatDelay(calibration.slices);
  returnMenu();
  if (delay == null) return showCalibration('Try again', "Those slices were too few or too uneven to measure, so nothing changed. Slice once on every beat you hear.");
  // soundDelay() without Song timing is what the game already allows for; the slider makes up the rest.
  const slider = $('song-timing');
  slider.value = Math.round((delay - (soundDelay() - options.song_Timing.value / 1000)) * 1000);
  slider.dispatchEvent(new Event('input'));
  showCalibration('Try again', `Done. Song timing is now ${$('song-timing-value').textContent}.`);
}
