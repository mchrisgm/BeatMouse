let mineModel;
let blockModelDir;
let blockModelCen;

let userInfo;

p5.disableFriendlyErrors = true;

// The game was laid out for 1920x1080 with p5's old default camera. Keep that camera at
// every window size, so hit zones and note distances are the same for everyone.
const DESIGN_EYE_Z = 540 / Math.tan(Math.PI / 6);

function applyPerspective() {
  perspective(Math.PI / 3, width / height, DESIGN_EYE_Z / 10, DESIGN_EYE_Z * 10);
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
  blockModelDir = loadModel('assets/block-directional.obj');
  blockModelCen = loadModel('assets/block-center.obj');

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
  pixelDensity(Math.min(window.devicePixelRatio || 1, 2));
  canvas = createCanvas(innerWidth, innerHeight, WEBGL);
  resetCamera();

  smooth();
  background(0);

  fpsCounter = document.getElementById('fps');
  resizeTrail();
  initUi();
  initTouchControls();

}

function draw() {
  background(0);
  player_movement();

  if (frameCount % 30 == 0) fpsCounter.textContent = Math.round(frameRate());

  // The camera already scales with height; stretch x so the 16:9 layout fills wider or narrower windows.
  scale((width / 1920) / (height / 1080), 1, 1);

  pointLight(255, 255, 255, 0, 0, 800);

  //Floor
  push();
  specularMaterial(10, 93, 171);
  shininess(5);
  translate(0, 200, 800);
  rotateX(PI / 2);
  plane(600, 650, 2, 2);
  pop();

  if (canvasState == GAME) {
    game();
  } else {
    hideTrail();
  }

  // The lanes are laid out for landscape; turning the phone mid-song pauses until it turns back.
  if (canvasState == GAME && sp && isPortrait()) paused = true;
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

  platform();
  displayMap();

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
