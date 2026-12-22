// Touch play: a joystick in the bottom-left corner moves the player, any other finger slices
// (see the blade in functions.js), and the HUD has a pause button.

// Joystick tilt as x and y from -1 to 1. Inside the dead zone it reads 0, so a resting thumb doesn't drift.
// held is true while a thumb is on the stick, dead zone included.
const joystick = { x: 0, y: 0, held: false };

// Offset of the thumb from the stick's centre, in px, to a tilt clamped to the unit circle.
function joystickVector(dx, dy, radius, deadZone = 0.15) {
  const length = Math.hypot(dx, dy) / radius;
  if (length < deadZone) return { x: 0, y: 0 };
  const scale = Math.min(length, 1) / length / radius;
  return { x: dx * scale, y: dy * scale };
}

function initTouchControls() {
  const base = document.getElementById('joystick');
  const knob = document.getElementById('joystick-knob');
  let finger = null;

  const move = (event) => {
    const rect = base.getBoundingClientRect();
    const radius = rect.width / 2;
    const v = joystickVector(event.clientX - rect.left - radius, event.clientY - rect.top - radius, radius);
    joystick.x = v.x;
    joystick.y = v.y;
    knob.style.transform = `translate(${v.x * radius}px, ${v.y * radius}px)`;
  };
  const release = (event) => {
    if (event.pointerId != finger) return;
    finger = null;
    joystick.held = false;
    joystick.x = joystick.y = 0;
    knob.style.transform = '';
  };

  base.addEventListener('pointerdown', (event) => {
    if (finger != null) return;
    finger = event.pointerId;
    joystick.held = true;
    base.setPointerCapture(finger);
    move(event);
  });
  base.addEventListener('pointermove', (event) => { if (event.pointerId == finger) move(event); });
  base.addEventListener('pointerup', release);
  base.addEventListener('pointercancel', release);

  document.getElementById('pause-button').addEventListener('click', () => {
    if (canvasState == GAME && !intro) paused = true;
  });

  // Show the joystick once the player touches the screen; a mouse player never sees it.
  const useTouch = () => document.body.classList.add('touch');
  if (matchMedia('(pointer: coarse)').matches) useTouch();
  addEventListener('pointerdown', (event) => { if (event.pointerType == 'touch') useTouch(); });

  // iOS mutes Web Audio with the ring/silent switch unless the page says it plays media.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
}

const isTouch = () => document.body.classList.contains('touch');

// On phones, play in fullscreen where the browser allows it (Android; iOS has no page fullscreen).
// Either orientation plays, so the screen is not locked.
function enterGameScreen() {
  if (!isTouch() || document.fullscreenElement || matchMedia('(display-mode: fullscreen)').matches) return;
  const el = document.documentElement;
  if (!el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}); // refused is fine, the game still plays
}

// Keeps the screen from dimming during a song, pauses included. Safe to call every frame.
let wakeLock = null; // a promise of the lock while we hold or ask for one
let wakeLockRefused = false;

function keepAwake(on) {
  if (!('wakeLock' in navigator) || wakeLockRefused) return;
  if (on && !wakeLock && !document.hidden) {
    const request = navigator.wakeLock.request('screen').then((lock) => {
      // The browser drops the lock when the tab hides; ask again on the next frame back.
      lock.addEventListener('release', () => { if (wakeLock == request) wakeLock = null; });
      return lock;
    }, () => { wakeLockRefused = true; wakeLock = null; return null; });
    wakeLock = request;
  } else if (!on && wakeLock) {
    wakeLock.then((lock) => lock && lock.release());
    wakeLock = null;
  }
}
