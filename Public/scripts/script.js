let mineModel;

let userInfo;

p5.disableFriendlyErrors = true;

// How far behind the beat line the camera sits, from the Camera distance setting (0 near, 100 far).
// Near is the old close-up view; far is the view from before the beat line moved closer.
function cameraDistance() {
  return 335 + 3 * options.camera_Distance.value;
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
  cam.camera(0, 0, BEAT_Z + cameraDistance(), 0, 0, 0, 0, 1, 0);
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
  userInfo = me;
  loggedIn = Boolean(userInfo);
  renderAccount();

  // Songs with no one-saber difficulty can't be played here, so they are not listed.
  songs = list.filter((s) => !s.meta || s.meta.difficulties.length > 0).sort(byTitle);
  // Fall back to the first song when the saved one was removed or renamed.
  selected_Song = songs.find((s) => s.name == options['song_Name']) || songs[0];
  options['song_Name'] = selected_Song ? selected_Song.name : '';
  renderSongViews();
  renderSongList();
  loadLikes().then(renderSongList);

  try {
    sliceBuffer = await loadSoundBuffer('sounds/HitShortRight2.ogg');
  } catch (e) {
    console.error(e);
  }

  if (selected_Song) await loadSong(selected_Song);

  prld = true;
}

function setup() {
  document.oncontextmenu = function() {
    return false;
  };

  // Phones report 3x; drawing that many pixels in WebGL costs more frames than it is worth.
  pixelDensity(Math.min(window.devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.5 : 2));
  canvas = createCanvas(innerWidth, innerHeight, WEBGL);
  // p5 keeps the last frame (preserveDrawingBuffer), which costs phones a full-screen copy every
  // frame; nothing reads the canvas back. Every frame is opaque, so no alpha channel either.
  setAttributes({ preserveDrawingBuffer: false, alpha: false, stencil: false });
  resetCamera();
  initRenderer();
  noStroke();

  fpsCounter = document.getElementById('fps');
  fpsCounter.hidden = !new URLSearchParams(location.search).has('fps');
  resizeTrail();
  initUi();
  initTouchControls();

}

function draw() {
  background(sceneBackground());
  player_movement();

  if (frameCount % 30 == 0 && !fpsCounter.hidden) fpsCounter.textContent = Math.round(frameRate());

  drawEnvironment();

  if (canvasState == GAME) {
    game();
  } else {
    hideTrail();
  }

  keepAwake(canvasState == GAME);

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

  displayMap();
  drawEffects(sp && !paused);

  if (canvasState != GAME) return; // the map can end inside displayMap

  if (sp && !paused) {
    if (!song_audio.isPlaying()) song_audio.play();
    drawTrail();
  } else {
    if (song_audio.isPlaying()) song_audio.pause();
    hideTrail();
  }
}

function keyPressed() {
  if (keyCode == 32 && canvasState == GAME && !isTyping()) {
    paused = true;
    return false;
  }
}

// Installable app: caches the game, and each song once it is downloaded, for offline play.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch((e) => console.error(e)));
}

// A hidden tab stops draw(), but the song keeps playing, so pause right away.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && canvasState == GAME && sp) {
    paused = true;
    if (song_audio.isPlaying()) song_audio.pause();
  }
});
