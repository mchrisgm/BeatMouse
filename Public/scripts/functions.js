// True while the player is typing in a text box, so game keys don't fire.
function isTyping() {
  const el = document.activeElement;
  return Boolean(el && el.tagName == 'INPUT' && (el.type == 'search' || el.type == 'text'));
}

// The blade: the mouse, or the finger that is slicing. px/py is where it was last frame.
// Fingers on the joystick or HUD buttons (.touch-control) never slice.
// path is where it was over the last frames, oldest first; a finger landing starts a new one.
const blade = { x: 0, y: 0, px: 0, py: 0, finger: null, path: [] };

addEventListener('pointerdown', (event) => {
  if (event.pointerType == 'mouse' || event.target.closest('.touch-control')) return;
  blade.finger = event.pointerId;
  // Start the swipe where the finger lands, not from where the last one lifted.
  blade.x = blade.px = event.clientX;
  blade.y = blade.py = event.clientY;
  blade.path = [{ x: blade.x, y: blade.y, at: performance.now() }];
});

addEventListener('pointermove', (event) => {
  if (event.pointerType != 'mouse' && event.pointerId != blade.finger) return;
  blade.x = event.clientX;
  blade.y = event.clientY;
});

const liftFinger = (event) => { if (event.pointerId == blade.finger) blade.finger = null; };
addEventListener('pointerup', liftFinger);
addEventListener('pointercancel', liftFinger);

// Call once at the end of each frame.
function endBladeFrame() {
  blade.px = blade.x;
  blade.py = blade.y;
  const now = performance.now();
  blade.path.push({ x: blade.x, y: blade.y, at: now });
  while (blade.path[0].at < now - CONFIG.preSwingSeconds * 1000) blade.path.shift();
}

// How far point p is past the middle (x, y) of a cut note along the cut's heading, in cube sizes of unit pixels.
const alongCut = ({ x, y, heading, unit }, p) => ((p.x - x) * Math.cos(heading) + (p.y - y) * Math.sin(heading)) / unit;
const SWING_WOBBLE = 0.15; // moving back by more than this many cube sizes ends a swing

// Notes near a screen edge leave less room than a full swing needs. What to multiply a swing's reach by, so using
// the room there is counts as all of it. way is -1 for the side the swing comes from, 1 for the side it goes to.
function edgeStretch({ x, y, heading, unit }, needed, way) {
  const dx = Math.cos(heading) * way, dy = Math.sin(heading) * way;
  const across = dx > 0 ? (width - x) / dx : dx < 0 ? -x / dx : Infinity;
  const down = dy > 0 ? (height - y) / dy : dy < 0 ? -y / dy : Infinity;
  const room = Math.max(0.3, Math.min(across, down) / unit - CONFIG.edgeMargin); // 0.3: never a free swing
  return Math.max(1, needed / room);
}

// How far before the note's middle the swing began: back along the path until the blade was coming from the other way.
function swingBefore(cut, path) {
  let before = 0, furthest = -Infinity;
  for (let i = path.length - 1; i >= 0; i--) {
    const d = -alongCut(cut, path[i]);
    if (d < furthest - SWING_WOBBLE) break;
    furthest = Math.max(furthest, d);
    before = Math.max(before, d);
  }
  return before;
}

// Mouse trail: 40 dots that follow the blade, drawn on one 2D canvas over the game.
const TRAIL_DOTS = 40;
const trailDots = Array.from({ length: TRAIL_DOTS }, () => ({ x: 0, y: 0 }));
let trailColor = '#ffffff';
let trailVisible = false;
let trailCtx = null;

function resizeTrail() {
  const el = document.getElementById('trail');
  el.width = innerWidth;
  el.height = innerHeight;
  trailCtx = el.getContext('2d');
}

function drawTrail() {
  const ctx = trailCtx;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = trailColor;
  let x = blade.x;
  let y = blade.y;
  for (let i = 0; i < TRAIL_DOTS; i++) {
    const dot = trailDots[i];
    const next = trailDots[i + 1] || trailDots[0];
    dot.x = x;
    dot.y = y;
    ctx.globalAlpha = i == 0 ? 1 : Math.min(1, 15 / i);
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
    x += (next.x - dot.x) * 0.1;
    y += (next.y - dot.y) * 0.1;
  }
  trailVisible = true;
}

function hideTrail() {
  if (!trailVisible) return;
  trailCtx.clearRect(0, 0, trailCtx.canvas.width, trailCtx.canvas.height);
  trailVisible = false;
}

// Where the swipe from (x0,y0) to (x1,y1) is inside the box: the current point if it is inside,
// else the middle of the part of the segment that crosses the box (Liang-Barsky clip),
// else the current point (which is outside, so it misses).
function swipePointInBox(x0, y0, x1, y1, left, right, top, bottom) {
  const inside = (x, y) => x > left && x < right && y > top && y < bottom;
  if (inside(x1, y1)) return { x: x1, y: y1 };
  const dx = x1 - x0, dy = y1 - y0;
  let t0 = 0, t1 = 1;
  const edges = [[-dx, x0 - left], [dx, right - x0], [-dy, y0 - top], [dy, bottom - y0]];
  for (const [p, q] of edges) {
    if (p === 0) { if (q <= 0) return { x: x1, y: y1 }; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 >= t1) return { x: x1, y: y1 };
  }
  const t = (t0 + t1) / 2;
  return { x: x0 + t * dx, y: y0 + t * dy };
}
