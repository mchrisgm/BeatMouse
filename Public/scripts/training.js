// Ways to get better that never save a score: practice from anywhere at any speed, the tutorial, and tapping to
// a beat to set Song timing. `practice` is null for a normal run, else { from (seconds), speed, tutorial }.

let practice = null;

const PRACTICE_IGNORES = ['slow', 'fast', 'oneLife', 'noFail']; // practice has its own speed and can't be failed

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
  $('calibrate-button').addEventListener('click', openCalibration);
  $('calibrate-tap').addEventListener('pointerdown', calibrationTap);
  $('calibrate-tap').addEventListener('keydown', (e) => {
    if (e.repeat || (e.code != 'Space' && e.code != 'Enter')) return;
    e.preventDefault();
    calibrationTap();
  });
  $('calibrate').addEventListener('close', stopCalibration);
  for (const button of document.querySelectorAll('dialog [data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
}

// ---- tutorial: a short made-up song that goes through the same path as a song zip ----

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

const TUTORIAL_INFO = {
  _version: '2.0.0', _songName: 'Tutorial', _songAuthorName: 'BeatMouse', _beatsPerMinute: TUTORIAL_BPM, _songFilename: 'song.ogg',
  _difficultyBeatmapSets: [{ _beatmapCharacteristicName: 'OneSaber',
    _difficultyBeatmaps: [{ _difficulty: 'Easy', _beatmapFilename: 'Tutorial.dat', _noteJumpMovementSpeed: 11 }] }],
};

// A kick on every beat, a hat between beats and a four-note bass line.
function tutorialMusic() {
  const rate = 22050, beat = 60 / TUTORIAL_BPM;
  const buffer = audioCtx.createBuffer(1, Math.ceil(TUTORIAL_BEATS * beat * rate), rate);
  const out = buffer.getChannelData(0);
  const add = (at, seconds, wave) => {
    const start = Math.floor(at * rate);
    for (let i = 0; i < seconds * rate && start + i < out.length; i++) out[start + i] += wave(i / rate);
  };
  for (let b = 0; b < TUTORIAL_BEATS; b++) {
    const hz = [55, 55, 65.4, 49][Math.floor(b / 4) % 4];
    add(b * beat, 0.25, (t) => 0.7 * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 14));
    add((b + 0.5) * beat, 0.05, (t) => 0.12 * (Math.random() * 2 - 1) * Math.exp(-t * 80));
    for (const step of [0, 0.5]) add((b + step) * beat, 0.28, (t) => 0.22 * Math.sin(2 * Math.PI * hz * (step ? 4 : 2) * t) * Math.exp(-t * 7));
  }
  return buffer;
}

async function playTutorial() {
  if (loading || downloadingSong) return;
  unlockAudio();
  stopPreview();
  enterGameScreen();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const json = (data) => new Blob([JSON.stringify(data)]);
  const difficulty = options.song_Difficulty;
  songFiles = new Map([['Info.dat', json(TUTORIAL_INFO)], ['Tutorial.dat', json(tutorialMap())]]);
  songBuffers.set(songFiles, Promise.resolve(tutorialMusic()));
  customSong = true;
  beatsaver.selected = beatsage.selected = null;
  practice = { from: 0, speed: 1, tutorial: true };
  await loadSong();
  options.song_Difficulty = difficulty; // loading it picked the tutorial's
  saveOptions();
  startMap(practice);
}

function tutorialTip(t) {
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

// ---- calibration: the player taps to a steady click, and how late the taps land is how late they hear it ----

const CLICK_SECONDS = 0.7;
const CLICKS = 24;
const CLICKS_TO_SETTLE = 4; // the first taps are the player finding the beat
let calibration = null; // { start, taps, sources }

// How late the taps are in seconds, or null when they are too few or too uneven. Up to a quarter beat early
// counts as early; anything else as late, since sound can only arrive late.
function tapDelay(taps, start, interval = CLICK_SECONDS, skip = CLICKS_TO_SETTLE) {
  const early = interval / 4;
  const delays = taps.filter((t) => t - start + early >= skip * interval)
    .map((t) => ((t - start + early) % interval) - early);
  if (delays.length < 8) return null;
  const median = (list) => { const s = [...list].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2; };
  const middle = median(delays);
  return median(delays.map((d) => Math.abs(d - middle))) > 0.06 ? null : middle;
}

function openCalibration() {
  unlockAudio();
  stopPreview();
  $('calibrate').showModal();
  startCalibration();
}

function startCalibration() {
  stopCalibration();
  const start = audioCtx.currentTime + 0.5;
  const sources = Array.from({ length: CLICKS }, (_, i) => {
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    const at = start + i * CLICK_SECONDS;
    osc.frequency.value = 1000;
    gain.gain.setValueAtTime(0.5, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.07);
    return osc;
  });
  calibration = { start, taps: [], sources };
  sources[CLICKS - 1].onended = () => setTimeout(finishCalibration, 600); // room for a late last tap
  $('calibrate-status').textContent = 'Listen, then tap on every click.';
  $('calibrate-tap').textContent = 'Tap';
  $('calibrate-tap').focus();
}

function stopCalibration() {
  if (!calibration) return;
  const { sources } = calibration;
  calibration = null;
  for (const osc of sources) { osc.onended = null; osc.stop(); }
}

function calibrationTap() {
  if (!calibration) return startCalibration();
  calibration.taps.push(audioCtx.currentTime);
  $('calibrate-status').textContent = `${calibration.taps.length} taps. Keep going until the clicks stop.`;
}

function finishCalibration() {
  if (!calibration) return;
  const delay = tapDelay(calibration.taps, calibration.start);
  calibration = null;
  $('calibrate-tap').textContent = 'Try again';
  if (delay == null) {
    $('calibrate-status').textContent = 'Those taps were too uneven to measure. Try again, tapping on every click.';
    return;
  }
  // soundDelay() without Song timing is what the game already allows for; the slider makes up the rest.
  const slider = $('song-timing');
  slider.value = Math.round((delay - (soundDelay() - options.song_Timing.value / 1000)) * 1000);
  slider.dispatchEvent(new Event('input'));
  $('calibrate-status').textContent = `Done. Song timing is now ${$('song-timing-value').textContent}.`;
}
