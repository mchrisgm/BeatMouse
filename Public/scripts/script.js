let mineModel;

let userInfo;

p5.disableFriendlyErrors = true;

// The camera sits where p5's old default put it for a 1080p window, so hit zones and note
// distances are the same at every window size. Only the field of view changes with the screen.
const DESIGN_EYE_Z = 540 / Math.tan(Math.PI / 6);

// 55 degrees tall on landscape screens. Narrow (portrait) screens widen it just enough that the
// four lanes, plus room to dodge, still fit across at the distance where notes are cut.
function fieldOfView() {
  const halfWidthNeeded = 230;
  const cutDistance = DESIGN_EYE_Z - 300;
  return Math.max(Math.PI * 55 / 180, 2 * Math.atan(halfWidthNeeded / (cutDistance * (width / height))));
}

function applyPerspective() {
  perspective(fieldOfView(), width / height, 10, 12000);
}

function resetCamera() {
  cam = createCamera();
  cam.camera(0, 0, DESIGN_EYE_Z, 0, 0, 0, 0, 1, 0);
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

  songs = list.sort((a, b) => a.name.localeCompare(b.name));
  // Fall back to the first song when the saved one was removed or renamed.
  selected_Song = songs.find((s) => s.name == options['song_Name']) || songs[0];
  options['song_Name'] = selected_Song ? selected_Song.name : '';
  renderSongList();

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
