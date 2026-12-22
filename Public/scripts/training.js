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
  $('lesson-next').addEventListener('click', () => { unlockAudio(); tutorial.hold = null; });
  $('lesson-leave').addEventListener('click', () => { leaveSong(); returnMenu(); });
  $('calibrate-button').addEventListener('click', () => {
    stopPreview();
    showCalibration('Slice', 'Use the speakers or headphones you play with. A song plays and one block stays in front of you. Slice it once on every beat you hear.');
  });
  $('calibrate-start').addEventListener('click', playCalibration);
  for (const button of document.querySelectorAll('dialog [data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
}

// ---- tutorial ----

const TUTORIAL_BPM = 100;
const TUTORIAL_BEATS = 58;
// A card the song waits on before each part: the beat it comes on, its title and its text (touch is true on phones).
const TUTORIAL_LESSONS = [
  [-Infinity, 'Slice the blocks', () => 'Blocks fly towards you. Slice each one the way its arrow points. The game waits before every block and shows you how, so take your time.'],
  [11, 'Follow the arrows', () => 'Arrows can point up, down, left or right. Always slice the way the arrow points.'],
  [23, 'Dots', () => 'A block with a dot has no arrow. Slice it in any direction.'],
  [32, 'Bombs', (touch) => `Never touch a spiky bomb. Keep ${touch ? 'your finger' : 'the mouse'} away from it.`],
  [40, 'Walls', (touch) => `You can't slice a wall. Step out of its way with ${touch ? 'the joystick' : `the ${keyName(options.keys.left)} and ${keyName(options.keys.right)} keys`}.`],
  [46, 'Your energy', () => 'Slicing blocks gives you energy. Missed blocks, bombs and walls take it away. The song ends if you run out. Now slice the last blocks!'],
];
// How many seconds before its beat the song waits for a block, bomb or wall. A block can already be cut then
// (hitEarlySeconds); a bomb or wall can't be hit yet, so the player can move away safely.
const WAIT_BEFORE = { note: 0.1, bomb: 0.25, wall: 0.3 };
const BOMB_LOOK_SECONDS = 1; // the bomb's hint stays up at least this long, for a blade that is already clear of it
const STEPPED_ASIDE = 60; // how far right the player has to be to clear the tutorial's wall, which ends at 55; they can reach CONFIG.sideStep

// The tutorial being played: { steps still to come, hold: the step the song is waiting on, or null }.
let tutorial = null;

function tutorialMap() {
  const note = (b, x, y, d) => ({ _time: b, _lineIndex: x, _lineLayer: y, _type: 1, _cutDirection: d });
  const bomb = (b, x, y) => ({ _time: b, _lineIndex: x, _lineLayer: y, _type: 3, _cutDirection: 8 });
  const UP = 0, DOWN = 1, LEFT = 2, RIGHT = 3, ANY = 8;
  return {
    _version: '2.0.0',
    _notes: [
      note(6, 1, 0, DOWN), note(10, 2, 0, DOWN),
      note(14, 2, 0, UP), note(18, 2, 1, LEFT), note(22, 1, 1, RIGHT),
      note(27, 1, 1, ANY), note(31, 2, 1, ANY),
      bomb(35, 1, 1), bomb(39, 2, 1),
      note(49, 1, 0, DOWN), note(51, 1, 1, UP), note(53, 2, 0, DOWN), note(55, 2, 1, UP),
    ],
    _obstacles: [{ _time: 44, _lineIndex: 0, _type: 0, _duration: 1, _width: 3 }],
    _events: [],
  };
}

function startTutorial() {
  const steps = TUTORIAL_LESSONS.map(([beat, title, text], i) => ({ kind: 'lesson', at: beat * 60 / TUTORIAL_BPM, number: i + 1, title, text }));
  for (const block of beats) {
    const kind = block.type == 3 ? 'bomb' : 'note';
    steps.push({ kind, at: block.time - WAIT_BEFORE[kind], block });
  }
  for (const wall of obstacles) steps.push({ kind: 'wall', at: wall.time - WAIT_BEFORE.wall, past: wall.time + (wall.length + cameraDistance()) / noteSpeed });
  tutorial = { steps: steps.sort((a, b) => a.at - b.at), hold: null };
}

// Where to move the blade for a bomb: a circle two lanes to its side, in screen pixels.
function safeSpot({ pos, lineIndex }) {
  const at = (x) => { const p = screenPosition(createVector(x, pos.y, pos.z)); return { x: p.x + width / 2, y: p.y + height / 2 }; };
  const x = laneX(lineIndex < 2 ? lineIndex + 2 : lineIndex - 2);
  return { ...at(x), radius: at(x + 32).x - at(x).x };
}

// Whether the player has done what the song is waiting for. A lesson is done when its button is pressed.
function stepDone({ kind, block, since, past }) {
  if (kind == 'note') return block.hit || block.missed;
  if (kind == 'wall') return songTime() > past;
  if (kind == 'lesson' || performance.now() - since < BOMB_LOOK_SECONDS * 1000) return false;
  const spot = safeSpot(block);
  return Math.hypot(blade.x - spot.x, blade.y - spot.y) < spot.radius;
}

// Whether the song stands still now. At the wall it plays while the player stands aside, and waits again if they step back too soon.
const tutorialWaits = () => Boolean(tutorial && tutorial.hold && !(tutorial.hold.kind == 'wall' && cam.eyeX >= STEPPED_ASIDE));

// Called every frame of the tutorial, before the song plays on.
function updateTutorial() {
  if (tutorial.hold && stepDone(tutorial.hold)) tutorial.hold = null;
  while (!tutorial.hold && tutorial.steps.length && tutorial.steps[0].at <= songTime()) {
    const step = tutorial.steps.shift();
    if (step.kind == 'note' && stepDone(step)) continue;
    tutorial.hold = { ...step, since: performance.now() };
    // A slow frame can overshoot into the time a bomb can be hit, so go back to where the wait belongs.
    song_audio.pause();
    if (step.at > 0) song_audio.offset -= songTime() - step.at;
  }
}

function tutorialTip() {
  const { kind, block } = tutorial.hold || {}, touch = isTouch();
  if (kind == 'note') {
    const way = ['up', 'down', 'left', 'right'][block.cutDirection];
    return `${touch ? 'Swipe' : 'Move the mouse'} ${way ? way + ' ' : ''}through the block${way ? '' : ', any way you like'}`;
  }
  if (kind == 'bomb') return `Move ${touch ? 'your finger' : 'the mouse'} away from the bomb, to the green circle`;
  if (kind == 'wall') return `${touch ? 'Hold the joystick right' : `Hold ${keyName(options.keys.right)}`} until the wall has passed`;
  return '';
}

// Copies what the song is waiting on to the screen: a lesson's card, or the moving hint over the block, bomb or wall.
function syncTutorial() {
  const hold = tutorial && canvasState == GAME ? tutorial.hold : null;
  setIfChanged('tutorialHold', hold, () => {
    const kind = hold && hold.kind;
    $('lesson').hidden = kind != 'lesson';
    if (kind == 'lesson') {
      $('lesson-step').textContent = `Part ${hold.number} of ${TUTORIAL_LESSONS.length}`;
      $('lesson-title').textContent = hold.title;
      $('lesson-text').textContent = hold.text(isTouch());
      $('lesson-next').focus({ preventScroll: true });
    }
    $('guide').hidden = kind != 'note' && kind != 'bomb';
    $('guide').classList.toggle('to-safety', kind == 'bomb');
    $('step-hint').hidden = kind != 'wall';
    $('joystick').classList.toggle('show-right', kind == 'wall');
  });
  if (!hold || !hold.block) return;
  const { x, y, left, right } = hold.block.screenBox(1);
  let from = { x, y }, length, heading = 0;
  if (hold.kind == 'bomb') {
    const spot = safeSpot(hold.block);
    length = Math.abs(spot.x - x);
    heading = spot.x > x ? 0 : Math.PI;
    $('guide').style.setProperty('--spot', spot.radius * 2 + 'px');
  } else {
    const cube = right - left;
    heading = hold.block.heading ?? 0;
    from = { x: x - Math.cos(heading) * cube * 1.6, y: y - Math.sin(heading) * cube * 1.6 };
    length = cube * 3.2;
  }
  $('guide').style.width = length + 'px';
  $('guide').style.transform = `translate(${from.x}px, ${from.y}px) rotate(${heading}rad)`;
  $('guide').style.setProperty('--upright', -heading + 'rad');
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
function builtInTip() {
  if (practice.builtIn == 'calibration') return 'Slice the block once on every beat you hear';
  return tutorialTip();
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
