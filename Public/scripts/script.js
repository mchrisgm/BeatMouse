let mineModel;

let userInfo;

// How far behind the beat line the camera sits, from the Camera distance setting (0 near, 100 far).
// Near is the old close-up view; far is the view from before the beat line moved closer.
function cameraDistance() {
  return CONFIG.cameraNear + CONFIG.cameraStep * options.camera_Distance.value;
}

// 55 degrees tall on landscape screens. Narrow (portrait) screens widen it so the four lanes,
// plus room to dodge, fit across 635 units away; the camera distance then sets how big they look.
function fieldOfView() {
  const halfWidthNeeded = 230;
  const referenceDistance = 635;
  return Math.max(Math.PI * 55 / 180, 2 * Math.atan(halfWidthNeeded / (referenceDistance * (width / height))));
}

function applyPerspective() {
  perspective(fieldOfView(), width / height, 10, 12000);
}

function resetCamera() {
  cam = createCamera();
  // Up is -y: the eye sits CONFIG.eyeHeight above the middle row and looks straight down the track.
  cam.camera(0, -CONFIG.eyeHeight, BEAT_Z + cameraDistance(), 0, -CONFIG.eyeHeight, 0, 0, 1, 0);
  applyPerspective();
  tiltRotation = 0;
}

async function preload() {
  loadOptions();

  mineModel = loadModel('assets/mine.obj');

  localStorage.removeItem('userData'); // old login data, the session is a cookie now
  const [me, list] = await Promise.all([
    getMe(),
    getList().catch((e) => { console.error(e); return []; }),
  ]);
  userInfo = me.user || null;
  loginProviders = me.providers || [];
  loggedIn = Boolean(userInfo);
  if (loggedIn) await loadAccountOptions().then(showOptions);
  renderAccount();

  songs = playableSongs(list);
  // Fall back to the first song when the saved one was removed or renamed.
  selected_Song = songs.find((s) => s.name == options['song_Name']) || songs[0];
  options['song_Name'] = selected_Song ? selected_Song.name : '';
  renderSongViews();
  renderSongList();
  loadLikes().then(renderSongList);
  sendGuestRuns().then(loadBests).then(() => { renderSongList(); if (loaded) renderDifficulties(); });

  try {
    sliceBuffer = await loadSoundBuffer('sounds/HitShortRight2.ogg');
  } catch (e) {
    console.error(e);
  }

  if (selected_Song) await loadSong(selected_Song);
  await openChallenge();

  prld = true;
}

const FPS_IN_URL = new URLSearchParams(location.search).has('fps');

// Battery saver draws one pixel per CSS pixel; the menus and HUD are HTML, so they stay sharp.
const drawDensity = () => Math.min(window.devicePixelRatio || 1, options.battery_Saver.value ? 1 : matchMedia('(pointer: coarse)').matches ? 1.5 : 2);

function setup() {
  document.oncontextmenu = function() {
    return false;
  };

  // Phones report 3x; drawing that many pixels in WebGL costs more frames than it is worth.
  canvas = createCanvas(innerWidth, innerHeight, drawDensity());
  resetCamera();
  initRenderer();

  fpsCounter = document.getElementById('fps');
  resizeTrail();
  initUi();
  initTouchControls();

}

function draw() {
  background(sceneBackground());
  player_movement();

  fpsCounter.hidden = !options.show_Fps.value && !FPS_IN_URL;
  if (frameCount % 30 == 0 && !fpsCounter.hidden) fpsCounter.textContent = Math.round(frameRate());

  drawEnvironment();

  if (canvasState == GAME) {
    game();
  } else {
    hideTrail();
  }

  keepAwake(canvasState == GAME);
  setNativeInGame(canvasState == GAME);

  syncUi();
  endBladeFrame();
}

function windowResized() {
  resizeCanvas(innerWidth, innerHeight);
  applyPerspective();
  resizeTrail();
}

function game() {
  if (intro) {
    intro_time += deltaTime / 1000;
    if (intro_time >= 3) {
      intro = false;
      sp = true;
    }
  }

  if (tutorial && sp && !paused) updateTutorial();
  displayMap();
  drawEffects(sp && !paused);

  if (canvasState != GAME) return; // the map can end inside displayMap

  if (sp && !paused) {
    if (tutorialWaits()) song_audio.pause();
    else if (!song_audio.isPlaying()) song_audio.play();
    drawTrail();
  } else {
    if (song_audio && song_audio.isPlaying()) song_audio.pause(); // none yet while an endless run's first song loads
    hideTrail();
  }
}

function keyPressed(event) {
  if (event.code == options.keys.pause && canvasState == GAME && !isTyping() && $('lesson').hidden) { // Space presses the lesson's button
    paused = true;
    return false;
  }
}

// Installable app: caches the game, and each song once it is downloaded, for offline play.
if ('serviceWorker' in navigator && !IS_APP) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch((e) => console.error(e)));
}

// A hidden tab stops draw(), but the song keeps playing, so pause right away. The app also calls this when it is switched away from.
function pauseForBackground() {
  if (canvasState == GAME && sp) {
    paused = true;
    if (song_audio.isPlaying()) song_audio.pause();
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { pauseForBackground(); stopPreview(); } });
