// The game's look: one shader for every 3D object (soft key light, rim glow, distance fog),
// procedural meshes for the note cubes and arrows, and the neon environment around the track.

// Drawn instanced: each object's matrices and colours come in per instance (see drawMesh), and pass to
// the fragment shader as flat varyings under the old uniform names.
const SCENE_VERT = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute mat4 iModel;
attribute mat3 iNormal; // inverse transpose of the model matrix
attribute vec4 iA, iB, iC, iG;
attribute vec3 iGC;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
varying vec4 vA, vB, vC, vG;
varying vec3 vGC;
void main() {
  vec4 p = viewMatrix * iModel * vec4(position, 1.0);
  vViewPos = p.xyz;
  vLocal = position;
  // The view only rotates and moves, so its own 3x3 part turns normals correctly.
  vNormal = normalize(mat3(viewMatrix[0].xyz, viewMatrix[1].xyz, viewMatrix[2].xyz) * (iNormal * normal));
  vA = iA; vB = iB; vC = iC; vG = iG; vGC = iGC;
  gl_Position = projectionMatrix * p;
}`;

// One source, compiled into a few variants (EMIT, LIT, CANDY, FIELD) so each draw only runs the
// maths it needs: on phones the full shader's lighting was paid by every glowing light and haze pixel.
const SCENE_FRAG = `
precision highp float;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
varying vec4 vA, vB, vC, vG;
varying vec3 vGC;
uniform vec3 uFogColor;
uniform float uTime;
#define uColor vA.rgb
#define uAlpha vA.a
#define uFogAmount vB.x   // 1 fades fully into the dark at uFog.y
#define uFog vB.yz
#define uRadial vB.w      // 1: a soft round glow that fades out from the centre of a plane
#define uSelfLit vC.x     // 0 lit, 1 glows its own colour
#define uRim vC.y         // fresnel edge glow
#define uGloss vC.z       // fake sky reflection, for glossy candy-like cubes
#define uSize vC.xyz      // FIELD: the box's size in world units
#define uGrid vG          // x: on, y: cell size, z: line width, w: brightness
#define uGridColor vGC

// A sin-free hash: cheaper on phone GPUs and stable at any precision.
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
#ifdef FIELD
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; }
  return s;
}
#endif

void main() {
  float fog = smoothstep(uFog.x, uFog.y, length(vViewPos)) * uFogAmount;
#ifdef FIELD
  // A see-through force-field wall: dark tinted glass, a white-hot outline with a coloured halo,
  // and crackling energy lines that drift across each face and gather near the edges.
  // Fade right next to the camera, so a wall sliding past the player never floods the screen.
  float k = smoothstep(80.0, 450.0, length(vViewPos)) * (1.0 - fog);
  // Fully faded pixels draw nothing, so they skip the noise below (the costliest part, and a
  // passing wall covers most of the screen right where it is faded out).
  if (k <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec3 n = normalize(vNormal);
  vec3 v = normalize(-vViewPos);
  vec3 d = (0.5 - abs(vLocal)) * uSize;  // world distance to each pair of faces
  float face = min(d.x, min(d.y, d.z));
  float edge = d.x + d.y + d.z - face - max(d.x, max(d.y, d.z)); // to the nearest edge of this face
  vec3 wp = vLocal * uSize;
  vec2 uv = face == d.x ? wp.zy : (face == d.y ? wp.xz : wp.xy);
  vec2 q = uv / 38.0 + vec2(0.0, uTime * 0.35);
  float f = fbm(q + 0.6 * vec2(fbm(q * 1.3 + uTime * 0.2), fbm(q * 1.3 - 3.1)));
  float crackle = (1.0 - smoothstep(0.0, 0.018, abs(f - 0.5))) + 0.6 * (1.0 - smoothstep(0.0, 0.012, abs(f - 0.62)));
  crackle *= 0.35 + 0.65 * exp(-edge / 22.0);
  float core = 1.0 - smoothstep(1.2, 3.2, edge);
  float halo = exp(-edge / 9.0);
  float fres = pow(1.0 - abs(dot(n, v)), 2.0);
  vec3 glow = uColor * (0.1 + 0.15 * fres + 0.9 * halo + 0.9 * crackle) + mix(uColor, vec3(1.0), 0.75) * core;
  // Drawn with p5's premultiplied BLEND: alpha dims what is behind, the colour adds on top.
  gl_FragColor = vec4(glow * k, 0.45 * k);
#else
#if defined(LIT) || defined(CANDY)
  vec3 n = normalize(vNormal);
  vec3 v = normalize(-vViewPos);
  vec3 l = normalize(vec3(0.25, -0.75, 0.6)); // key light from above and behind the player
  float diff = max(dot(n, l), 0.0);
  float spec = pow(max(dot(n, normalize(l + v)), 0.0), 60.0);
  vec3 r = reflect(-v, n);
#endif
#ifdef LIT
  float rim = pow(1.0 - abs(dot(n, v)), 2.2);
  vec3 c = uColor * (0.28 + 0.72 * diff) + vec3(0.9 * spec) + uColor * rim * uRim;
  float sky = smoothstep(-0.1, 0.9, -r.y);
  // A bright sky band and a sharp studio highlight make lit surfaces look like polished plastic.
  float band = smoothstep(0.55, 0.75, -r.y) * (1.0 - smoothstep(0.85, 0.98, -r.y));
  c += uGloss * (sky * 0.35 + band * 0.9 + pow(max(-r.y, 0.0), 20.0) * 0.8) * mix(vec3(1.0), uColor, 0.3);
  c = mix(c, uColor, uSelfLit);
#endif
#ifdef CANDY
  // Note cubes: satin faces with a light gloss, and polished, mirror-bright rounded edges and corners.
  vec3 ap = abs(vLocal);
  float mx = max(ap.x, max(ap.y, ap.z)), mn = min(ap.x, min(ap.y, ap.z));
  float edge = smoothstep(0.6, 0.82, ap.x + ap.y + ap.z - mx - mn);  // 1 on the bevels, 0 on the flat faces
  float grain = hash(floor(vLocal.xy * 140.0) + floor(vLocal.z * 140.0)) - 0.5;
  float up = -r.y;
  vec3 l2 = normalize(vec3(-0.45, -0.55, 1.0));
  float h2 = max(dot(n, normalize(l2 + v)), 0.0);
  // Faces: soft diffuse colour, darker towards the bottom, a broad dull sheen and a faint reflection.
  vec3 faceC = uColor * (0.24 + 0.46 * diff) * (1.05 - 0.25 * clamp(vLocal.y, -1.0, 1.0) * step(0.0, abs(n.z) - 0.6));
  faceC += mix(uColor, vec3(1.0), 0.4) * (pow(h2, 8.0) * 0.16 + smoothstep(0.3, 1.0, up) * 0.1);
  faceC *= 1.0 + grain * 0.03;
  // Edges: a sharp mirror of the scene, coloured by the metal, with white light strips and glints.
  vec3 env = uColor * mix(0.1, 1.5, smoothstep(-0.1, 0.5, up));
  env += vec3(1.0) * smoothstep(0.55, 0.62, up) * (1.0 - smoothstep(0.82, 0.88, up));
  env += mix(uColor, vec3(1.0), 0.3) * smoothstep(0.6, 0.85, abs(r.x)) * 0.45;
  env += vec3(pow(h2, 60.0) * 1.3 + spec * 1.2);
  vec3 c = mix(faceC, env, edge);
#endif
#ifdef EMIT
  vec3 c = uColor;
#endif
  float alpha = uAlpha;
  if (uRadial > 0.5) {
    float dr = 1.0 - min(1.0, length(vLocal.xy) * 2.0);
    alpha *= dr * dr;
    c *= dr * dr; // additive blending ignores alpha
  }
#ifdef LIT
  if (uGrid.x > 0.5) {
    vec2 g = abs(fract(vLocal.xy / uGrid.y + 0.5) - 0.5) * uGrid.y;
    float line = 1.0 - smoothstep(0.0, uGrid.z, min(g.x, g.y));
    c += uGridColor * line * uGrid.w;
  }
#endif
  gl_FragColor = vec4(mix(c, uFogColor, fog), alpha);
#endif
}`;

let fogColor = [0.03, 0.025, 0.07]; // tinted by the song's colours each frame
const SCENE_FRAGS = Object.fromEntries(['EMIT', 'LIT', 'CANDY', 'FIELD'].map((k) => [k, `#define ${k}\n` + SCENE_FRAG]));
const sceneUniforms = { uFogColor: { value: fogColor }, uTime: { value: 0 } };
// Sparks: glowing streaks coloured per vertex, so a whole shower is one draw. Same fog as drawMesh.
const SPARK_VERT = `
precision highp float;
attribute vec3 position;
attribute vec3 color;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
varying vec3 vColor;
varying vec3 vViewPos;
void main() {
  vec4 p = viewMatrix * vec4(position, 1.0);
  vViewPos = p.xyz;
  vColor = color;
  gl_Position = projectionMatrix * p;
}`;
const SPARK_FRAG = `
precision highp float;
varying vec3 vColor;
varying vec3 vViewPos;
uniform vec2 uFog;
uniform vec3 uFogColor;
void main() {
  gl_FragColor = vec4(mix(vColor, uFogColor, smoothstep(uFog.x, uFog.y, length(vViewPos))), 1.0);
}`;
let cubeMesh, arrowMesh, arrowOutlineMesh, arrowGlowMesh, dotMesh, dotOutlineMesh, dotGlowMesh, halfCubeMesh;

function initRenderer() {
  cubeMesh = roundedBox(1, 0.36, 5);
  halfCubeMesh = roundedBox(1, 0.22, 3, [0.5, 1, 1]);
  // A wide, flat wedge for an "up" cut: a bar near the bottom edge with a short point aiming
  // up (-y). Block rotates it to the cut direction, so it always sits on the side you swing from.
  const wedge = [[-0.7, 0.62], [0.7, 0.62], [0.7, 0.5], [0, 0.18], [-0.7, 0.5]];
  arrowMesh = polygonMesh(wedge);
  // The same wedge grown by a thin rim, drawn black behind the arrow so it reads on pale cubes.
  arrowOutlineMesh = polygonMesh(growPolygon(wedge, 0.035));
  // Rings of light around the arrow, drawn additively, so it looks lit from within like a light panel.
  // All five rings are one mesh (one draw): additive blending adds them up the same in any order.
  const glowSizes = [0.03, 0.06, 0.09, 0.12, 0.15];
  arrowGlowMesh = polygonMesh(...glowSizes.map((d) => growPolygon(wedge, d)));
  const circle = (r) => Array.from({ length: 20 }, (_, i) => [Math.cos(i / 20 * TWO_PI) * r, Math.sin(i / 20 * TWO_PI) * r]);
  dotMesh = polygonMesh(circle(0.3));
  dotOutlineMesh = polygonMesh(circle(0.335));
  dotGlowMesh = polygonMesh(...glowSizes.map((d) => circle(0.3 + d)));
}

// A flat mesh facing +z from convex polygons' points (in order), each a triangle fan.
// Several polygons are stacked 0.002 apart in z, in the order given.
function polygonMesh(...polygons) {
  return buildGeometry(() => {
    beginShape(TRIANGLES);
    normal(0, 0, 1);
    polygons.forEach((points, k) => {
      for (let i = 1; i < points.length - 1; i++) {
        for (const [x, y] of [points[0], points[i], points[i + 1]]) vertex(x, y, k * 0.002);
      }
    });
    endShape();
  });
}

// A convex polygon pushed out by d on every side (mitred corners).
function growPolygon(points, d) {
  const n = points.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const [a, b] = [points[i], points[(i + 1) % n]]; area += a[0] * b[1] - b[0] * a[1]; }
  const s = area > 0 ? 1 : -1; // outward normal side depends on winding
  const normalOf = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return [s * dy / l, -s * dx / l]; };
  return points.map((p, i) => {
    const n1 = normalOf(points[(i + n - 1) % n], p), n2 = normalOf(p, points[(i + 1) % n]);
    const m = [n1[0] + n2[0], n1[1] + n2[1]], k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + m[0] * k, p[1] + m[1] * k];
  });
}

// A cube of half-size `half` with rounded edges of radius `r`, `m` segments per rounded edge.
// Built face by face: each face point is pulled onto the rounded surface, so normals are exact.
function roundedBox(half, r, m, stretch = [1, 1, 1]) {
  const pos = [], nrm = [], idx = [];
  const inner = half - r;
  const ts = [];
  for (let k = m; k >= 1; k--) ts.push(-(inner + r * Math.tan((Math.PI / 4) * k / m)));
  ts.push(-inner, inner);
  for (let k = 1; k <= m; k++) ts.push(inner + r * Math.tan((Math.PI / 4) * k / m));
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      const u = (axis + 1) % 3, w = (axis + 2) % 3;
      const start = pos.length / 3;
      for (const a of ts) {
        for (const b of ts) {
          const p = [0, 0, 0];
          p[axis] = sign * half; p[u] = a; p[w] = b;
          const c = p.map((x) => Math.max(-inner, Math.min(inner, x)));
          const d = p.map((x, i) => x - c[i]);
          const len = Math.hypot(d[0], d[1], d[2]) || 1;
          const n = d.map((x) => x / len);
          pos.push(...c.map((x, i) => (x + n[i] * r) * stretch[i]));
          nrm.push(...n);
        }
      }
      const n = ts.length;
      for (let i = 0; i < n - 1; i++) {
        for (let j = 0; j < n - 1; j++) {
          const a = start + i * n + j, b = a + 1, c = a + n, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
    }
  }
  return new GMesh(pos, nrm, idx);
}

// Draws a mesh with the scene shader. Options: emissive, rim, alpha, fog (0..1), grid,
// field: [w, h, d] to draw a box as a force field.
// One instance's shader values: colour and alpha, fog amount/near/far and radial, then emissive, rim, gloss
// (or the force field's size), the grid and its colour.
const meshValues = new Float32Array(19);
let meshLight = 1; // below 1 while the background is drawn with Background dim on

function drawMesh(mesh, rgb, o = {}) {
  const kind = o.field ? 'FIELD' : o.candy ? 'CANDY' : o.emissive == 1 && !o.grid ? 'EMIT' : 'LIT';
  const v = meshValues;
  const light = meshLight / 255;
  v[0] = rgb[0] * light; v[1] = rgb[1] * light; v[2] = rgb[2] * light;
  v[3] = o.alpha == null ? 1 : o.alpha;
  v[4] = o.fog == null ? 1 : o.fog;
  v[5] = o.fogNear || 700;
  v[6] = o.fogFar || 4200;
  v[7] = o.radial ? 1 : 0;
  if (o.field) v.set(o.field, 8);
  else { v[8] = o.emissive || 0; v[9] = o.rim || 0; v[10] = o.gloss || 0; }
  if (o.grid) {
    v.set(o.grid, 12);
    v[16] = o.gridColor[0] * light; v[17] = o.gridColor[1] * light; v[18] = o.gridColor[2] * light;
  } else {
    v[12] = 0; v[13] = 1; v[14] = 1; v[15] = 0;
  }
  sceneUniforms.uFogColor.value = fogColor;
  sceneUniforms.uTime.value = millis() / 1000;
  const m = mesh === 'box' ? BOX : mesh === 'plane' ? PLANE : mesh;
  if (m.idx.length) submit(m, material(kind, SCENE_VERT, SCENE_FRAGS[kind], sceneUniforms, _blend, _depthWrite), v);
}

// ---------- beat-driven lighting ----------

const sceneFx = { flash: 0, flashColor: [255, 255, 255], beat: 0 };

function currentBeat() {
  if (practice && practice.builtIn == 'calibration') return 0.5; // no visual beat: the player must go by ear
  if (canvasState == GAME && bpm) {
    const t = intro ? intro_time - 3 : songTime();
    return t * bpm / 60;
  }
  return millis() / 1000 * 2; // the menu idles at 120 bpm
}

// 1 on the beat, fading quickly until the next one.
const beatPulse = (beat) => Math.exp(-(beat - Math.floor(beat)) * 5);

function scaled(rgb, k) {
  return [Math.min(255, rgb[0] * k), Math.min(255, rgb[1] * k), Math.min(255, rgb[2] * k)];
}

// A tinted colour pushed to full, candy-like saturation and brightness, so pale map or stage
// colours still read as clearly coloured notes. Greys (and white or black) are left alone.
function vivid(rgb) {
  const max = Math.max(...rgb), min = Math.min(...rgb);
  if (max == 0 || (max - min) / max < 0.12) return rgb;
  const v = Math.max(max, 230), sat = Math.max((max - min) / max, 0.85);
  // Keep the hue: scale each channel's place between min and max onto the new range.
  return rgb.map((c) => v * (1 - sat * (max - c) / (max - min)));
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// ---------- environment ----------

const TRACK_Y = 110;
const TRACK_TOP = TRACK_Y - 10;

// The canvas clear colour, matching the fog so the far end melts into it.
function sceneBackground() {
  return fogColor.map((x) => x * 255);
}

function drawEnvironment() {
  const steady = !options.light_Show.value;
  const beat = steady ? 0 : currentBeat();
  const pulse = steady ? 0 : beatPulse(beat);
  const L = levelScheme.L, R = levelScheme.R;
  const stage = currentStage;
  const A = hexRgb(stage.A), B = hexRgb(stage.B);
  const mid = mixColor(A, B, 0.5);
  const dt = Math.min(deltaTime, 50) / 1000;
  sceneFx.flash = steady ? 0 : sceneFx.flash * 0.9;
  if (canvasState == GAME && !paused) lightShow.update(intro ? -1 : songTime(), dt);
  // Menus, and maps without a light show, use the stage's own beat-driven lights.
  const lights = steady ? steadyLights : canvasState == GAME && lightShow.active ? lightShow : idleLights;
  const ctx = { t: millis() / 1000, beat, pulse, odd: Math.floor(beat) % 2, A, B, mid, dim: 1, lights };
  stageCtx = ctx;
  // Thick coloured fog, lifted with the centre lights (or the beat) and on every cut.
  const bright = 1 - options.background_Dim.value / 100;
  const centre = lights.active ? Math.min(1.3, 0.35 + 0.65 * lightLevel(4)) : 1 + 0.25 * pulse;
  const lift = (centre + 0.35 * sceneFx.flash) * (stage.night || 1);
  fogColor = [0.025 + mid[0] / 255 * 0.26 * lift, 0.03 + mid[1] / 255 * 0.2 * lift, 0.06 + mid[2] / 255 * 0.3 * lift].map((x) => x * bright);
  meshLight = bright;

  // Coloured haze behind everything: the left lights on the left, the right on the right.
  // It writes no depth, so suns and stars further back still show through it.
  blendMode(ADD);
  drawingContext.depthMask(false);
  for (const [x, size, group, base, k] of [[-2200, 7000, 2, A, 0.8], [2200, 7000, 3, B, 0.8], [0, 4500, 4, mid, 0.45]]) {
    push();
    translate(x, -400, -6200);
    scale(size, size, 1);
    const rgb = lit(group, k).map((v, i) => Math.min(255, v * 0.8 + base[i] * k * 0.2));
    drawMesh('plane', rgb, { emissive: 1, radial: true, fog: 0 });
    pop();
  }
  drawingContext.depthMask(true);
  blendMode(BLEND);

  drawStage(stage, ctx);
  meshLight = 1;
  drawTrack(L, R, mid, pulse);
}

const idleLights = new LightShow();
// Light show off: every light on at one level, whatever the map says.
const steadyLights = new LightShow();
steadyLights.active = true;
steadyLights.groups = ['A', 'B', 'A', 'B', 'A'].map((color) => ({ color, rgb: null, level: 0.6 }));

function drawTrack(L, R, mid, pulse) {
  // The runway, ending at the beat line.
  const runway = 6300;
  push();
  translate(0, TRACK_Y, BEAT_Z - runway / 2);
  scale(290, 20, runway);
  drawMesh('box', [20, 22, 38], { rim: 0.3, gloss: 0.25 });
  pop();

  for (const x of [-60, 0, 60]) {
    push();
    translate(x, TRACK_TOP - 0.6, BEAT_Z - runway / 2);
    scale(1.2, 0.5, runway);
    drawMesh('box', [70, 80, 120], { emissive: 1, alpha: 0.5 });
    pop();
  }

  // Neon rails on both edges of the runway.
  const railGlow = 0.65 + 0.35 * pulse + sceneFx.flash * 0.6;
  const rails = [[-146, L], [146, R]];
  for (const [x, rgb] of rails) {
    push();
    translate(x, TRACK_TOP - 1, BEAT_Z - runway / 2);
    scale(4, 3, runway);
    drawMesh('box', scaled(rgb, railGlow), { emissive: 1, fog: 0.6 });
    pop();
  }

  // The beat line: a note crossing it is exactly on the beat.
  const lineGlow = 0.75 + 0.25 * pulse + sceneFx.flash * 0.5;
  push();
  translate(0, TRACK_TOP - 1, BEAT_Z);
  scale(296, 3, 4);
  drawMesh('box', scaled([255, 255, 255], lineGlow), { emissive: 1 });
  pop();

  blendMode(ADD);
  for (const [x, rgb] of rails) {
    push();
    translate(x, TRACK_TOP - 1, BEAT_Z - runway / 2);
    scale(18, 10, runway);
    drawMesh('box', scaled(rgb, 0.18 * railGlow), { emissive: 1, alpha: 0.5, fog: 0.6 });
    pop();
  }
  push();
  translate(0, TRACK_TOP - 2, BEAT_Z);
  scale(310, 12, 22);
  drawMesh('box', scaled(mid, 0.35 * lineGlow).map((x) => x + 30), { emissive: 1, alpha: 0.6 });
  pop();
  blendMode(BLEND);
}

// ---------- cut debris and sparks ----------

const debris = [];
// The six faces of a unit box, back first (so the front still adds over it), as corners (+-1 along the streak, across it, and in depth).
const SPARK_FACES = [
  [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
  [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]],
  [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]],
];
const sparks = [];

function spawnCut(block) {
  sceneFx.flash = 1;
  if (!options.cut_Effects.value || options.battery_Saver.value) return;
  const rgb = block.color.levels.slice(0, 3);
  const a = block.rotation;
  // The halves fly apart across the cut line (local x after the cube's rotation).
  const ax = Math.cos(a), ay = Math.sin(a);
  for (const side of [-1, 1]) {
    debris.push({
      x: block.pos.x + side * ax * 9, y: block.pos.y + side * ay * 9, z: block.pos.z,
      vx: side * ax * 260 + (Math.random() - 0.5) * 60, vy: side * ay * 260 - 120, vz: noteSpeed * 0.12,
      rot: a, spin: side * (4 + Math.random() * 3), tilt: 0, side, rgb, life: 0.9,
    });
  }
  for (let i = 0; i < 36; i++) {
    const t = Math.random() * TWO_PI, s = 300 + Math.random() * 700;
    sparks.push({
      x: block.pos.x, y: block.pos.y, z: block.pos.z,
      vx: Math.cos(t) * s, vy: Math.sin(t) * s, vz: noteSpeed * 0.06 + Math.random() * 150,
      rgb: mixColor(rgb, [255, 255, 255], 0.5), life: 0.35 + Math.random() * 0.3,
    });
  }
}

function clearEffects() {
  debris.length = 0;
  sparks.length = 0;
}

function drawEffects(running) {
  const dt = running ? Math.min(deltaTime, 50) / 1000 : 0;
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.life -= dt;
    if (d.life <= 0 || d.z > BEAT_Z + 280) { debris.splice(i, 1); continue; }
    d.vy += 900 * dt;
    d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    d.tilt += d.spin * dt;
    push();
    translate(d.x, d.y, d.z);
    rotateZ(d.rot);
    rotateY(d.tilt * 0.6);
    rotateX(d.tilt);
    translate(d.side * 8.75, 0, 0);
    scale(17.5);
    drawMesh(halfCubeMesh, d.rgb, { rim: 0.9, emissive: 0.15, alpha: Math.min(1, d.life * 2.5) });
    pop();
  }
  // All sparks go out as one mesh (one draw call): a busy song keeps a hundred or more alive.
  let n = 0;
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    if (s.life <= 0 || s.z > BEAT_Z + 280) { sparks.splice(i, 1); continue; }
    s.vy += 600 * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    // Each spark is a thin streak (a box 1.6 thick) pointing along its flight.
    const len = 4 + Math.hypot(s.vx, s.vy) * 0.035, a = Math.atan2(s.vy, s.vx);
    const ux = Math.cos(a) * len / 2, uy = Math.sin(a) * len / 2, vx = -Math.sin(a) * 0.8, vy = Math.cos(a) * 0.8;
    const c = scaled(s.rgb, Math.min(1, s.life * 3));
    // Only the faces turned towards the camera can show, plus the back one: the old per-spark
    // boxes added their front and back faces together, which is what makes sparks white-hot.
    const ex = cam.eyeX - s.x, ey = cam.eyeY - s.y;
    const along = (ex * ux + ey * uy) / (len / 2), across = (ex * vx + ey * vy) / 0.8;
    const facing = [true, true, across < -0.8, across > 0.8, along < -len / 2, along > len / 2];
    for (let f = 0; f < 6; f++) {
      if (!facing[f]) continue;
      const q = SPARK_FACES[f];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [i0, j0, k0] = q[k];
        if (n == sparkMesh.cap) growSparks();
        sparkMesh.pos.set([s.x + i0 * ux + j0 * vx, s.y + i0 * uy + j0 * vy, s.z + k0 * 0.8], n * 3);
        sparkMesh.col.set([c[0] / 255, c[1] / 255, c[2] / 255], n * 3);
        n++;
      }
    }
  }
  if (!n) return;
  const g = sparkMesh.obj.geometry;
  g.attributes.position.needsUpdate = true;
  g.attributes.color.needsUpdate = true;
  g.setDrawRange(0, n);
  sparkUniforms.uFogColor.value = fogColor;
  sparkMesh.obj.material = material('spark', SPARK_VERT, SPARK_FRAG, sparkUniforms, ADD, _depthWrite);
  submitObject(sparkMesh.obj);
}

const sparkUniforms = { uFog: { value: [700, 4200] }, uFogColor: { value: fogColor } };
const sparkMesh = { cap: 0, obj: new THREE.Mesh(new THREE.BufferGeometry()) };
sparkMesh.obj.frustumCulled = false;
sparkMesh.obj.matrixAutoUpdate = false;

// Room for twice as many spark vertices (a new GPU buffer; the old one is freed).
function growSparks() {
  const cap = Math.max(1024, sparkMesh.cap * 2), pos = new Float32Array(cap * 3), col = new Float32Array(cap * 3);
  if (sparkMesh.pos) { pos.set(sparkMesh.pos); col.set(sparkMesh.col); }
  sparkMesh.obj.geometry.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  Object.assign(sparkMesh, { cap, pos, col });
  sparkMesh.obj.geometry = g;
}
