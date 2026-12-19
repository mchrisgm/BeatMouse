// True while the player is typing in a text box, so game keys don't fire.
function isTyping() {
  const el = document.activeElement;
  return Boolean(el && el.tagName == 'INPUT' && (el.type == 'search' || el.type == 'text'));
}

// The blade: the mouse, or the finger that is slicing. px/py is where it was last frame.
// Fingers on the joystick or HUD buttons (.touch-control) never slice.
const blade = { x: 0, y: 0, px: 0, py: 0, finger: null };

addEventListener('pointerdown', (event) => {
  if (event.pointerType == 'mouse' || event.target.closest('.touch-control')) return;
  blade.finger = event.pointerId;
  // Start the swipe where the finger lands, not from where the last one lifted.
  blade.x = blade.px = event.clientX;
  blade.y = blade.py = event.clientY;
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

// Where a world point lands on the canvas, relative to its centre (like p5's old screenPosition hack).
// Uses the current model, view and projection matrices, so call it inside draw().
function screenPosition(v) {
  const r = _renderer;
  const mvp = r.uModelMatrix.copy().mult(r.uViewMatrix).mult(r.uPMatrix).mat4;
  const x = mvp[0] * v.x + mvp[4] * v.y + mvp[8] * v.z + mvp[12];
  const y = mvp[1] * v.x + mvp[5] * v.y + mvp[9] * v.z + mvp[13];
  const w = mvp[3] * v.x + mvp[7] * v.y + mvp[11] * v.z + mvp[15];
  return createVector((0.5 * x / w) * width, (-0.5 * y / w) * height, 0);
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
