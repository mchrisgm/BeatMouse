// The small part of p5 the game was written against, rebuilt on three.js: the frame loop, the matrix
// stack, shapes and buildGeometry, blend and depth state, a p5-style camera and a few helpers.
// The scene code keeps its push/translate/drawMesh style. Draws of the same mesh and state in a row
// go to the GPU as one instanced draw, so a stage's repeated lights and every note layer cost one call each.

const PI = Math.PI, TWO_PI = Math.PI * 2, HALF_PI = Math.PI / 2;
const ADD = 'add', BLEND = 'blend', TRIANGLES = 'triangles';
let width = innerWidth, height = innerHeight, deltaTime = 0, frameCount = 0, keyCode = 0;

THREE.ColorManagement.enabled = false; // colours go to the screen as written, like p5

// ---------- helpers ----------

class Vec {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  mult(k) { this.x *= k; this.y *= k; this.z *= k; return this; }
  mag() { return Math.hypot(this.x, this.y, this.z); }
  heading() { return Math.atan2(this.y, this.x); }
}
const createVector = (x, y, z) => new Vec(x, y, z);
const color = (r, g, b) => ({ levels: [r, g, b, 255] });
const map = (v, a, b, c, d) => c + (v - a) * (d - c) / (b - a);

let _startTime = performance.now();
function millis() { return performance.now() - _startTime; }
function frameRate() { return deltaTime ? 1000 / deltaTime : 0; }

// p5's seeded generator, so stage layouts land exactly where they always have.
let _seed = null;
function randomSeed(s) { _seed = s >>> 0; }
function random(min, max) {
  let r = Math.random();
  if (_seed != null) { _seed = (1664525 * _seed + 1013904223) % 4294967296; r = _seed / 4294967296; }
  if (min === undefined) return r;
  if (max === undefined) return r * min;
  if (min > max) [min, max] = [max, min];
  return r * (max - min) + min;
}

// ---------- matrix stack ----------

const _stack = [new THREE.Matrix4()];
let _top = 0, _model = _stack[0];
const _tmp = new THREE.Matrix4();

function push() {
  if (!_stack[_top + 1]) _stack.push(new THREE.Matrix4());
  _model = _stack[++_top].copy(_model);
}
function pop() { _model = _stack[--_top]; }
function translate(x, y, z = 0) { _model.multiply(_tmp.makeTranslation(x, y, z)); }
function rotateX(a) { _model.multiply(_tmp.makeRotationX(a)); }
function rotateY(a) { _model.multiply(_tmp.makeRotationY(a)); }
function rotateZ(a) { _model.multiply(_tmp.makeRotationZ(a)); }
function scale(x, y, z) {
  if (y === undefined) y = z = x;
  else if (z === undefined) z = 1;
  _model.multiply(_tmp.makeScale(x, y, z));
}

// ---------- meshes ----------

// Positions, normals and triangle indices; the GPU copy is shared by every batch that draws it.
class GMesh {
  constructor(pos, nrm, idx) {
    this.pos = pos; this.nrm = nrm; this.idx = idx;
    this.pool = []; this.used = 0;
  }
  geometry() {
    if (!this.base) {
      this.base = {
        position: new THREE.BufferAttribute(new Float32Array(this.pos), 3),
        normal: new THREE.BufferAttribute(new Float32Array(this.nrm), 3),
        index: new THREE.BufferAttribute(new Uint32Array(this.idx), 1),
      };
    }
    return this.base;
  }
}

function boxMesh() {
  const pos = [], nrm = [], idx = [];
  // Each face: its normal axis and sign, as two triangles over corners at +-0.5.
  for (let axis = 0; axis < 3; axis++) {
    for (const s of [-1, 1]) {
      const u = (axis + 1) % 3, w = (axis + 2) % 3, start = pos.length / 3;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = [0, 0, 0], n = [0, 0, 0];
        p[axis] = s * 0.5; p[u] = a * 0.5; p[w] = b * 0.5; n[axis] = s;
        pos.push(...p); nrm.push(...n);
      }
      idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
  }
  return new GMesh(pos, nrm, idx);
}

function planeMesh() {
  return new GMesh([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 1, 2, 0, 2, 3]);
}

// p5's sphere: a unit ellipsoid of detailX by detailY quads.
function ellipsoidMesh(dx, dy) {
  const pos = [], idx = [];
  for (let i = 0; i <= dy; i++) {
    const phi = Math.PI * (i / dy) - Math.PI / 2;
    for (let j = 0; j <= dx; j++) {
      const th = 2 * Math.PI * (j / dx);
      pos.push(Math.cos(phi) * Math.sin(th), Math.sin(phi), Math.cos(phi) * Math.cos(th));
    }
  }
  for (let i = 0; i < dy; i++) {
    for (let j = 0; j < dx; j++) {
      const a = i * (dx + 1) + j, b = a + 1, c = a + dx + 1, d = c + 1;
      idx.push(a, b, c, c, b, d);
    }
  }
  return new GMesh(pos, pos.slice(), idx);
}

const BOX = boxMesh(), PLANE = planeMesh();
const _spheres = new Map();

// buildGeometry: shapes drawn inside `fn` are merged into one mesh, placed by the matrix stack.
let _builder = null;
const _nmat = new THREE.Matrix3();

function buildGeometry(fn) {
  const outer = _builder;
  push();
  _model.identity();
  _builder = { pos: [], nrm: [], idx: [] };
  try { fn(); } finally { pop(); }
  const b = _builder;
  _builder = outer;
  return new GMesh(b.pos, b.nrm, b.idx);
}

// Adds a mesh to the geometry being built: points by the current matrix, normals by its inverse transpose.
function _addMesh(mesh) {
  const b = _builder, e = _model.elements, start = b.pos.length / 3;
  const n = _nmat.getNormalMatrix(_model).elements;
  for (let i = 0; i < mesh.pos.length; i += 3) {
    const x = mesh.pos[i], y = mesh.pos[i + 1], z = mesh.pos[i + 2];
    b.pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    const nx = mesh.nrm[i], ny = mesh.nrm[i + 1], nz = mesh.nrm[i + 2];
    b.nrm.push(n[0] * nx + n[3] * ny + n[6] * nz, n[1] * nx + n[4] * ny + n[7] * nz, n[2] * nx + n[5] * ny + n[8] * nz);
  }
  for (const k of mesh.idx) b.idx.push(start + k);
}

function _addScaled(mesh, sx, sy, sz) {
  push();
  scale(sx, sy, sz);
  _addMesh(mesh);
  pop();
}

function box(w = 50, h = w, d = h) { _addScaled(BOX, w, h, d); }
function plane(w = 50, h = w) { _addScaled(PLANE, w, h, 1); }
function sphere(r = 50, dx = 24, dy = 16) {
  const key = dx + '|' + dy;
  if (!_spheres.has(key)) _spheres.set(key, ellipsoidMesh(dx, dy));
  _addScaled(_spheres.get(key), r, r, r);
}

let _shape = null, _normal = [0, 0, 1];
function beginShape() { _shape = { pos: [], nrm: [] }; }
function normal(x, y, z) { _normal = [x, y, z]; }
function vertex(x, y, z = 0) { _shape.pos.push(x, y, z); _shape.nrm.push(..._normal); }
function endShape() {
  const s = _shape;
  _shape = null;
  _addMesh({ pos: s.pos, nrm: s.nrm, idx: Array.from({ length: s.pos.length / 3 }, (_, i) => i) });
}

// A Wavefront .obj (v, vn and f lines), as p5 loadModel reads it without normalising.
const _loading = [];
function loadModel(url) {
  const mesh = new GMesh([], [], []);
  _loading.push(fetch(url).then((r) => r.text()).then((text) => {
    const v = [], vn = [];
    for (const line of text.split('\n')) {
      const t = line.trim().split(/\s+/);
      if (t[0] == 'v') v.push(t.slice(1, 4).map(Number));
      else if (t[0] == 'vn') vn.push(t.slice(1, 4).map(Number));
      else if (t[0] == 'f') {
        const corners = t.slice(1).map((c) => c.split('/').map((x) => parseInt(x, 10) - 1));
        for (let i = 1; i < corners.length - 1; i++) {
          for (const [vi, , ni] of [corners[0], corners[i], corners[i + 1]]) {
            mesh.idx.push(mesh.pos.length / 3);
            mesh.pos.push(...v[vi]);
            mesh.nrm.push(...(vn[ni] || [0, 0, 1]));
          }
        }
      }
    }
  }));
  return mesh;
}

// ---------- blend and depth state ----------

let _blend = BLEND, _depthWrite = true;
function blendMode(mode) { _blend = mode; }
// The scene code turns depth writes off and on the way it did through p5's GL context.
const drawingContext = { depthMask(on) { _depthWrite = on; } };

// ---------- camera ----------

// p5's camera maths: eye, centre and up give the view; perspective flips y so y points down on screen.
class Cam {
  constructor() {
    this.view = new THREE.Matrix4();
    this.proj = new THREE.Matrix4();
  }
  axes() {
    let z0 = this.eyeX - this.centerX, z1 = this.eyeY - this.centerY, z2 = this.eyeZ - this.centerZ;
    const d = Math.hypot(z0, z1, z2);
    if (d) { z0 /= d; z1 /= d; z2 /= d; }
    let y0 = this.upX, y1 = this.upY, y2 = this.upZ;
    let x0 = y1 * z2 - y2 * z1, x1 = -y0 * z2 + y2 * z0, x2 = y0 * z1 - y1 * z0;
    y0 = z1 * x2 - z2 * x1; y1 = -z0 * x2 + z2 * x0; y2 = z0 * x1 - z1 * x0;
    const xm = Math.hypot(x0, x1, x2), ym = Math.hypot(y0, y1, y2);
    if (xm) { x0 /= xm; x1 /= xm; x2 /= xm; }
    if (ym) { y0 /= ym; y1 /= ym; y2 /= ym; }
    return { x: [x0, x1, x2], y: [y0, y1, y2], z: [z0, z1, z2] };
  }
  camera(eyeX, eyeY, eyeZ, centerX, centerY, centerZ, upX, upY, upZ) {
    Object.assign(this, { eyeX, eyeY, eyeZ, centerX, centerY, centerZ, upX, upY, upZ });
    const { x, y, z } = this.axes();
    this.view.set(
      x[0], x[1], x[2], -(x[0] * eyeX + x[1] * eyeY + x[2] * eyeZ),
      y[0], y[1], y[2], -(y[0] * eyeX + y[1] * eyeY + y[2] * eyeZ),
      z[0], z[1], z[2], -(z[0] * eyeX + z[1] * eyeY + z[2] * eyeZ),
      0, 0, 0, 1);
    return this;
  }
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    this.proj.set(f / aspect, 0, 0, 0, 0, -f, 0, 0, 0, 0, (far + near) * nf, 2 * far * near * nf, 0, 0, -1, 0);
  }
  setPosition(x, y, z) {
    this.camera(x, y, z, this.centerX + x - this.eyeX, this.centerY + y - this.eyeY, this.centerZ + z - this.eyeZ, this.upX, this.upY, this.upZ);
  }
  // Turns the view by `a` radians about the axis (x, y, z) through the eye.
  _rotateView(a, x, y, z) {
    const l = Math.hypot(x, y, z);
    const r = _tmp.makeRotationAxis({ x: x / l, y: y / l, z: z / l }, a).elements;
    const cx = this.centerX - this.eyeX, cy = this.centerY - this.eyeY, cz = this.centerZ - this.eyeZ;
    const rot = (px, py, pz) => [r[0] * px + r[4] * py + r[8] * pz, r[1] * px + r[5] * py + r[9] * pz, r[2] * px + r[6] * py + r[10] * pz];
    const c = rot(cx, cy, cz), u = rot(this.upX, this.upY, this.upZ);
    this.camera(this.eyeX, this.eyeY, this.eyeZ, c[0] + this.eyeX, c[1] + this.eyeY, c[2] + this.eyeZ, u[0], u[1], u[2]);
  }
  tilt(a) { const x = this.axes().x; this._rotateView(a, x[0], x[1], x[2]); }
}

const createCamera = () => (cam = new Cam());
const perspective = (fovy, aspect, near, far) => cam.perspective(fovy, aspect, near, far);

// Where a world point lands relative to the canvas centre, in pixels (y down), through the current matrices.
const _mvp = new THREE.Matrix4();
function screenPosition(v) {
  const m = _mvp.multiplyMatrices(cam.proj, cam.view).multiply(_model).elements;
  const x = m[0] * v.x + m[4] * v.y + m[8] * v.z + m[12];
  const y = m[1] * v.x + m[5] * v.y + m[9] * v.z + m[13];
  const w = m[3] * v.x + m[7] * v.y + m[11] * v.z + m[15];
  return createVector((0.5 * x / w) * width, (-0.5 * y / w) * height, 0);
}

// ---------- renderer and batching ----------

let _renderer, _scene, _camera;
const _clear = [0, 0, 0];

function createCanvas(w, h, density) {
  // Antialiased like p5's default canvas; no alpha, stencil or kept frame, which phones pay for every frame.
  _renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  _renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  _renderer.sortObjects = false; // draw in call order, as p5 did
  _renderer.setPixelRatio(density);
  _renderer.setSize(w, h);
  document.body.appendChild(_renderer.domElement);
  _scene = new THREE.Scene();
  _scene.matrixWorldAutoUpdate = false;
  _camera = new THREE.Camera();
  _camera.matrixWorldAutoUpdate = false;
  width = w; height = h;
  return _renderer.domElement;
}

// Changes how many pixels the scene is drawn with, at the same size on screen.
function setDensity(density) { if (_renderer) _renderer.setPixelRatio(density); }

function resizeCanvas(w, h) {
  _renderer.setSize(w, h);
  width = w; height = h;
}

function background(rgb) { _clear[0] = rgb[0] / 255; _clear[1] = rgb[1] / 255; _clear[2] = rgb[2] / 255; }

// Per instance: model matrix (16), normal matrix (9), then four vec4s and a vec3 of shader values.
const STRIDE = 44;
const _materials = new Map();
const _list = []; // this frame's draws, in order: batch entries or plain three.js objects
let _last = null;  // the batch the next draw may join

// A material for a shader built from `vert`/`frag` with blend mode and depth writes; uniforms shared.
function material(id, vert, frag, uniforms, blend, depthWrite) {
  const key = id + '|' + blend + '|' + depthWrite;
  let m = _materials.get(key);
  if (!m) {
    m = new THREE.RawShaderMaterial({
      vertexShader: vert, fragmentShader: frag, uniforms,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor,
      blendDst: blend == ADD ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      depthWrite, side: THREE.DoubleSide, transparent: false,
    });
    _materials.set(key, m);
  }
  return m;
}

function _entry(mesh) {
  let e = mesh.pool[mesh.used];
  if (!e) {
    const obj = new THREE.Mesh();
    obj.frustumCulled = false;
    obj.matrixAutoUpdate = false;
    e = { obj, cap: 0, data: null, mesh };
    mesh.pool.push(e);
  }
  mesh.used++;
  e.n = 0;
  return e;
}

// A new geometry with twice the room for instances. The old one gives back its shared mesh buffers
// first, so disposing it frees only its own instance buffer on the GPU.
function _grow(e) {
  const cap = Math.max(4, e.cap * 2), data = new Float32Array(cap * STRIDE);
  if (e.data) data.set(e.data);
  if (e.g) {
    e.g.deleteAttribute('position');
    e.g.deleteAttribute('normal');
    e.g.setIndex(null);
    e.g.dispose();
  }
  const base = e.mesh.geometry();
  e.g = e.obj.geometry = new THREE.InstancedBufferGeometry();
  e.g.setAttribute('position', base.position);
  e.g.setAttribute('normal', base.normal);
  e.g.setIndex(base.index);
  e.cap = cap; e.data = data;
  e.buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
  const attr = (name, size, offset) => e.g.setAttribute(name, new THREE.InterleavedBufferAttribute(e.buf, size, offset));
  attr('iModel', 16, 0); attr('iNormal', 9, 16); attr('iA', 4, 25); attr('iB', 4, 29); attr('iC', 4, 33); attr('iG', 4, 37); attr('iGC', 3, 41);
}

// Queues one instance of `mesh` with material `mat` at the current matrix; `v` holds its 19 shader values.
function submit(mesh, mat, v) {
  if (!_last || _last.mesh !== mesh || _last.obj.material !== mat) {
    _last = _entry(mesh);
    _last.obj.material = mat;
    _list.push(_last);
  }
  const e = _last;
  if (e.n == e.cap) _grow(e);
  const d = e.data, o = e.n++ * STRIDE, m = _model.elements;
  for (let i = 0; i < 16; i++) d[o + i] = m[i];
  const n = _nmat.getNormalMatrix(_model).elements;
  for (let i = 0; i < 9; i++) d[o + 16 + i] = n[i];
  for (let i = 0; i < 19; i++) d[o + 25 + i] = v[i];
}

// Queues a plain three.js object (it draws as it is, in this place in the order).
function submitObject(obj) {
  _list.push(obj);
  _last = null;
}

function _render() {
  _camera.matrixWorldInverse.copy(cam.view);
  _camera.matrixWorld.copy(cam.view).invert();
  _camera.projectionMatrix.copy(cam.proj);
  _camera.projectionMatrixInverse.copy(cam.proj).invert();
  const kids = _scene.children;
  kids.length = 0;
  for (const item of _list) {
    if (item.obj) {
      item.g.instanceCount = item.n;
      item.buf.clearUpdateRanges();
      item.buf.addUpdateRange(0, item.n * STRIDE);
      item.buf.needsUpdate = true;
      item.mesh.used = 0;
      kids.push(item.obj);
    } else {
      kids.push(item);
    }
  }
  _renderer.setClearColor((Math.round(_clear[0] * 255) << 16) | (Math.round(_clear[1] * 255) << 8) | Math.round(_clear[2] * 255));
  _renderer.render(_scene, _camera);
  _list.length = 0;
  _last = null;
}

// ---------- frame loop and input ----------

// The sketch's own functions: preload(), setup(), draw(), windowResized(), keyPressed().
let _lastTarget = 0, _lastFrame = 0;
function _frame(now) {
  requestAnimationFrame(_frame);
  const target = 1000 / 60;
  if (now - _lastTarget < target - 5) return; // at most 60 fps, as p5 ran
  deltaTime = now - _lastFrame;
  _lastTarget = Math.max(_lastTarget + target, now);
  _lastFrame = now;
  frameCount++;
  _top = 0; _model = _stack[0].identity();
  _blend = BLEND; _depthWrite = true;
  try { draw(); } finally { _render(); } // a frame that throws still clears its queue
}

addEventListener('load', async () => {
  _startTime = performance.now();
  if (typeof preload == 'function') preload();
  await Promise.all(_loading);
  setup();
  _lastTarget = _lastFrame = performance.now();
  requestAnimationFrame(_frame);
});

addEventListener('resize', () => { if (_renderer && typeof windowResized == 'function') windowResized(); });

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keyCode = e.keyCode;
  if (typeof keyPressed == 'function' && keyPressed(e) === false) e.preventDefault();
});
