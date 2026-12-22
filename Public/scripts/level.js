function setEnvironmentSettings() {
  const diff = difficulties.find((d) => d.id == selected_difficulty);
  const envName = song_infoDat ? songEnvironmentName(song_infoDat, diff) : null;
  currentStage = stageFor(envName, options.stage.value);
  levelScheme = { L: hexRgb(currentStage.L), R: hexRgb(currentStage.R), W: hexRgb(currentStage.W) };
  const auto = document.querySelector('#stage-select option[value=auto]');
  if (auto) auto.textContent = `Song's choice: ${stageFor(envName, 'auto').name}`;

  const customData = diff && diff.customData;
  if (customData) {
    const rgb = (c) => [Math.floor(c['r'] * 255), Math.floor(c['g'] * 255), Math.floor(c['b'] * 255)];
    if (customData['_colorLeft']) levelScheme['L'] = rgb(customData['_colorLeft']);
    if (customData['_colorRight']) levelScheme['R'] = rgb(customData['_colorRight']);
    if (customData['_obstacleColor']) levelScheme['W'] = rgb(customData['_obstacleColor']);
  }

  let c = levelScheme;

  trailColor = `rgb(${c['R'][0]}, ${c['R'][1]}, ${c['R'][2]})`;
}

// Lane centres in world units: a lane is 60 wide and a row 50 tall, row 0 at the bottom (y grows downwards).
const laneX = (x) => -90 + 60 * gridPos(x);
const laneY = (y) => 55 - 50 * gridPos(y);

function generateNotes() {
  const diff = difficulties.find((d) => d.id == selected_difficulty);
  const seconds = mapTimer(bpm, mapData.bpmEvents, mapData.audioData);

  // The map's own note speed (NJS, metres per second; a lane is 0.6 m).
  noteSpeed = diff.njs * UNITS_PER_METRE;
  HIT_EARLY = HIT_EARLY_SECONDS * noteSpeed;
  HIT_LATE = HIT_LATE_SECONDS * noteSpeed;

  noteAhead = runConfig.noteAhead;
  const mirror = runModifiers.includes('mirror');
  const lane = (x) => (mirror ? 3 - gridPos(x) : x);

  beats = [];
  obstacles = [];
  runEvents = [];
  const from = practice ? practice.from : 0;
  const notes = scoringNotes(mapData, seconds).filter((n) => n.t >= from);
  noteCount = notes.length;
  for (const n of notes) beats.push(new Block(n.t, lane(n.x), n.y, n.c, n.d, n.a, n.link));
  if (!runModifiers.includes('noBombs')) for (const n of mapData.bombs) if (seconds(n.b) >= from) beats.push(new Block(seconds(n.b), lane(n.x), n.y, 3, 8, 0));
  beats.sort((a, b) => a.time - b.time);
  // Light events play in song seconds, so they follow BPM changes like the notes do.
  const lights = parseLightEvents(beatmap).concat(mapData.lightshow ? parseLightEvents(mapData.lightshow) : []);
  lightShow = new LightShow(lights.map((e) => ({ ...e, t: seconds(e.t) })).sort((a, b) => a.t - b.t));
  firstActive = 0;

  for (const w of runModifiers.includes('noWalls') ? [] : mapData.obstacles) {
    const start = seconds(w.b);
    const o = new Obstacle(start, seconds(w.b + w.d) - start, mirror ? 4 - gridPos(w.x) - w.w : w.x, w.y, w.w, w.h);
    if (o.length > 0 && o.width > 0 && o.h > 0) obstacles.push(o);
  }
}

function resetStats() {
  combo = 0;
  hit = judged = 0;
  score = rawScore = rawMax = 0;
  swings = [];
  intro = true;
  intro_time = 0;
  comboMulti = 0;
  scoreSubmitted = false;
  energy = CONFIG.energyStart;
  runFailed = false;
  saveStatus = '';
  song_audio.setVolume(options.song_Volume.value / 100);
}

// The song ended, or the player ran out of energy (runFailed).
function stopMusic() {
  updateSwings(true);
  song_audio.stop();
  sp = false;
  // Notes the song ended on before they passed the beat line count as missed, as the server expects every note.
  if (!runFailed) for (const b of beats) if (b.type != 3 && !b.hit && !b.missed) logRun(b.time, RUN_MISS, b);
  if (!endless || runFailed) canvasState = ENDSCREEN;
  if (practice) {
    if (practice.builtIn == 'calibration') finishCalibration();
    if (practice && !practice.builtIn) saveStatus = "Practice runs aren't saved.";
    return;
  }
  if (endless) return runFailed ? finishEndless() : nextEndlessSong();
  if (runFailed) {
    saveStatus = "Failed songs aren't saved. No fail in Settings > Gameplay lets you play to the end.";
    return;
  }
  reportRun({ score, hit, notes: noteCount, grade: gradeFor(runAccuracy()) });
  submitScore();
}

// How long after the audio clock the player hears the song: the output latency plus the Bluetooth mode and Song timing settings.
function soundDelay() {
  const latency = audioCtx.outputLatency || audioCtx.baseLatency || 0;
  return latency + (options.bluetooth.value ? CONFIG.bluetoothSeconds : 0) + options.song_Timing.value / 1000;
}

// Where the song is in what the player hears, so notes are placed against the delayed sound. Below 0 until the sound arrives.
function songTime() {
  return song_audio ? song_audio.time() - soundDelay() * song_audio.rate : 0;
}

// The run log the server replays to check a score, one entry per note in the order they happened:
// [note time, points, cut time, u, v, swing heading, swing before, swing after] for a cut (see roundCut in scoring.js),
// [note time, -1] for a miss, and [song time, -2] for a combo break from a bomb or a wall.
const RUN_MISS = -1, RUN_BREAK = -2;
function logRun(time, points, block) {
  const entry = [Math.round(time * 1e4) / 1e4, points];
  if (block && block.cut) entry.push(block.cut.t, block.cut.u, block.cut.v, block.cut.heading, block.cut.before, block.cut.after);
  runEvents.push(entry);
  if (points != RUN_BREAK) rawMax += perfectPoints(block.link, ++judged, CONFIG);
  if (practice) return entry;
  energy = nextEnergy(energy, points, runModifiers, CONFIG);
  if (energy <= 0) runFailed = true;
  return entry;
}

const withMultiplier = (points) => Math.floor(points * scoreMultiplier(runModifiers, CONFIG));

function addPoints(points) {
  rawScore += points;
  score = withMultiplier(rawScore);
}

// A cut counts at once for its first part; the follow-through is added to its points as the blade carries on,
// until it has gone far enough, turns back, lifts off or runs out of time. finish ends them all now.
function updateSwings(finish = false) {
  swings = swings.filter((s) => {
    const { block, entry, multiplier } = s;
    const reached = s.path == blade.path ? alongCut(block.swing, blade) : -Infinity;
    s.furthest = Math.max(s.furthest, reached); // starts below 0 when the cut was seen before the note's middle
    const after = reached * block.swing.stretch;
    if (after > block.cut.after) {
      block.cut = roundCut({ ...block.cut, after: Math.min(after, CONFIG.followLength) });
      const points = judgeCut(block.note, block.cut, runConfig);
      addPoints((points - block.score) * multiplier);
      block.score = entry[1] = points;
      entry[7] = block.cut.after;
      if (block.popup) block.popup.textContent = points;
    }
    return !finish && !paused && performance.now() < s.ends && block.cut.after < CONFIG.followLength && reached >= s.furthest - SWING_WOBBLE;
  });
}

function displayMap() {
  comboMulti = Math.min(combo, MAX_COMBO_MULTIPLIER);
  const t = songTime();

  // Notes are sorted by time, so everything before firstActive is done and the loop
  // can stop at the first note that is still too far away to see.
  while (firstActive < beats.length && beats[firstActive].isDone()) firstActive++;
  const shown = [];
  for (let i = firstActive; i < beats.length; i++) {
    const block = beats[i];
    block.move(t);
    if (BEAT_Z - block.pos.z >= noteAhead) break;
    if (block.hit || block.missed || cam.centerZ - block.pos.z <= -2000) continue;

    shown.push(block);
    block.collision();
    if (block.hit && !block.missed) spawnCut(block);
    if (block.missed) {
      combo = 0;
      logRun(block.type == 3 ? songTime() : block.time, block.type == 3 ? RUN_BREAK : RUN_MISS, block);
      if (runFailed) return stopMusic();
      continue;
    }
    if (block.hit && block.type != 3) {
      const entry = logRun(block.time, block.score, block);
      combo += 1;
      hit += 1;
      const multiplier = Math.min(combo, MAX_COMBO_MULTIPLIER);
      addPoints(block.score * multiplier);
      if (!block.link) swings.push({ block, entry, multiplier, path: blade.path, furthest: -Infinity, ends: performance.now() + CONFIG.followSeconds * 1000 });
    }
  }
  updateSwings();

  // Layer by layer (cubes, glows, outlines, arrows), so each layer of every note is one draw call.
  for (let pass = 0; pass < 4; pass++) {
    for (const block of shown) block.display(pass);
  }

  if (practice && practice.builtIn == 'calibration') drawCalibration();

  for (const obstacle of obstacles) {
    obstacle.move(t);
    if (!obstacle.isVisible()) continue;
    obstacle.display();
    // The blade is the player's body here: moving it into a wall breaks the combo, like walls hurt in VR.
    if (sp && !paused && obstacle.bladeEntered()) {
      combo = 0;
      logRun(t, RUN_BREAK);
      showPopup("Wall", width / 2, height * 0.7, "rgb(255, 60, 90)", true);
      if (runFailed) return stopMusic();
    }
  }
}

// Pass { from, speed } to practise; see training.js.
async function startMap(practiceRun = null) {
  if (downloadingSong) return;
  stopPreview();
  practice = practiceRun;
  runModifiers = practice ? options.modifiers.value.filter((m) => !practice.builtIn && !PRACTICE_IGNORES.includes(m)) : [...options.modifiers.value];
  if (endless) runModifiers = runModifiers.filter((m) => m != 'noFail'); // or it would never end
  runConfig = modifiedConfig(runModifiers, CONFIG);
  const ranked = rankedSong();
  runTicket = practice || endless || !ranked || !loginProviders.length ? null : requestRunTicket({ ...ranked, difficulty: selected_difficulty, modifiers: runModifiers });
  try {
    await loadAudio(selected_Song);
  } catch (e) {
    console.error("Could not load the song audio", e);
    return;
  }
  song_audio.rate = practice ? practice.speed : songSpeed(runModifiers, CONFIG);
  song_audio.offset = practice ? practice.from : 0;
  resetStats();
  setEnvironmentSettings();
  generateNotes();
  if (endless) resumeEndless();
  tutorial = null;
  if (practice && practice.builtIn == 'tutorial') {
    startTutorial();
    intro_time = 3; // no countdown: the first lesson's card waits for the player
  }
  clearEffects();
  resetCamera();
  canvasState = GAME;
}
