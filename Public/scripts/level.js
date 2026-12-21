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

  noteCount = 0;
  beats = [];
  obstacles = [];
  const notes = [...mapData.notes];
  for (const chain of mapData.chains) {
    // The chain's head is a normal note; add it when the map did not list it on its own.
    const head = notes.find((n) => Math.abs(n.b - chain.b) < 1e-3 && n.x == chain.x && n.y == chain.y && n.c == chain.c);
    if (!head) notes.push({ b: chain.b, x: chain.x, y: chain.y, c: chain.c, d: chain.d, a: 0 });
    // Links run from head to tail; the squish factor shortens the path.
    for (let i = 1; i < chain.sc; i++) {
      const f = i / (chain.sc - 1);
      const x = chain.x + (chain.tx - chain.x) * f * chain.s;
      const y = chain.y + (chain.ty - chain.y) * f * chain.s;
      beats.push(new Block(seconds(chain.b + (chain.tb - chain.b) * f), x, y, chain.c, 8, 0, true));
      noteCount += 1;
    }
  }
  for (const n of notes) beats.push(new Block(seconds(n.b), n.x, n.y, n.c, n.d, n.a));
  for (const n of mapData.bombs) beats.push(new Block(seconds(n.b), n.x, n.y, 3, 8, 0));
  noteCount += notes.length;
  beats.sort((a, b) => a.time - b.time);
  // Light events play in song seconds, so they follow BPM changes like the notes do.
  const lights = parseLightEvents(beatmap).concat(mapData.lightshow ? parseLightEvents(mapData.lightshow) : []);
  lightShow = new LightShow(lights.map((e) => ({ ...e, t: seconds(e.t) })).sort((a, b) => a.t - b.t));
  firstActive = 0;

  for (const w of mapData.obstacles) {
    const start = seconds(w.b);
    const o = new Obstacle(start, seconds(w.b + w.d) - start, w.x, w.y, w.w, w.h);
    if (o.length > 0 && o.width > 0 && o.h > 0) obstacles.push(o);
  }
}

function resetStats() {
  combo = 0;
  hit = 0;
  score = 0;
  intro = true;
  intro_time = 0;
  comboMulti = 0;
  scoreSubmitted = false;
  song_audio.setVolume(options.song_Volume.value / 100);
}

function stopMusic() {
  song_audio.stop();
  sp = false;
  canvasState = ENDSCREEN;
  submitScore();
}

// Where the song is in what the player hears: the audio clock runs ahead of the speakers by the
// output latency (large on phones and Bluetooth headphones), so notes are placed against the delayed sound.
function songTime() {
  if (!song_audio) return 0;
  const latency = audioCtx.outputLatency || audioCtx.baseLatency || 0;
  return Math.max(0, song_audio.time() - latency);
}

function displayMap() {
  comboMulti = Math.min(combo, 8);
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
      continue;
    }
    if (block.score > 0) {
      combo += 1;
      hit += 1;
      score = Math.floor(score + block.score * Math.min(combo, 8));
    }
  }

  // Layer by layer (cubes, glows, outlines, arrows), so each layer of every note is one draw call.
  for (let pass = 0; pass < 4; pass++) {
    for (const block of shown) block.display(pass);
  }

  for (const obstacle of obstacles) {
    obstacle.move(t);
    if (!obstacle.isVisible()) continue;
    obstacle.display();
    // The blade is the player's body here: moving it into a wall breaks the combo, like walls hurt in VR.
    if (sp && !paused && obstacle.bladeEntered()) {
      combo = 0;
      showPopup("Wall", width / 2, height * 0.7, "rgb(255, 60, 90)", true);
    }
  }
}

async function startMap() {
  if (downloadingSong) return;
  try {
    await loadAudio(selected_Song);
  } catch (e) {
    console.error("Could not load the song audio", e);
    return;
  }
  resetStats();
  setEnvironmentSettings();
  generateNotes();
  clearEffects();
  resetCamera();
  canvasState = GAME;
}
