// The game's look: one shader for every 3D object (soft key light, rim glow, distance fog),
// procedural meshes for the note cubes and arrows, and the neon environment around the track.

const SCENE_VERT = `
precision highp float;
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uModelViewMatrix;
uniform mat4 uProjectionMatrix;
uniform mat3 uNormalMatrix;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  vec4 p = uModelViewMatrix * vec4(aPosition, 1.0);
  vViewPos = p.xyz;
  vLocal = aPosition;
  vNormal = normalize(uNormalMatrix * aNormal);
  gl_Position = uProjectionMatrix * p;
}`;

const SCENE_FRAG = `
precision highp float;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
uniform vec3 uColor;
uniform float uEmissive;  // 0 lit, 1 glows its own colour
uniform float uRim;       // fresnel edge glow
uniform float uAlpha;
uniform float uFogAmount; // 1 fades fully into the dark at uFog.y
uniform vec2 uFog;
uniform vec3 uFogColor;
uniform vec4 uGrid;       // x: on, y: cell size, z: line width, w: brightness
uniform vec3 uGridColor;
uniform float uGloss;     // fake sky reflection, for glossy candy-like cubes
uniform float uRadial;    // 1: a soft round glow that fades out from the centre of a plane
uniform float uField;     // 1: a see-through force-field wall (drawn additively, see drawMesh)
uniform vec3 uSize;       // the box's size in world units, for uField
uniform float uTime;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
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

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(-vViewPos);
  vec3 l = normalize(vec3(0.25, -0.75, 0.6)); // key light from above and behind the player
  float diff = max(dot(n, l), 0.0);
  float spec = pow(max(dot(n, normalize(l + v)), 0.0), 60.0);
  float rim = pow(1.0 - abs(dot(n, v)), 2.2);
  vec3 c = uColor * (0.28 + 0.72 * diff) + vec3(0.9 * spec) + uColor * rim * uRim;
  vec3 r = reflect(-v, n);
  float sky = smoothstep(-0.1, 0.9, -r.y);
  // A bright sky band and a sharp studio highlight make lit surfaces look like polished plastic.
  float band = smoothstep(0.55, 0.75, -r.y) * (1.0 - smoothstep(0.85, 0.98, -r.y));
  c += uGloss * (sky * 0.35 + band * 0.9 + pow(max(-r.y, 0.0), 20.0) * 0.8) * mix(vec3(1.0), uColor, 0.3);
  c = mix(c, uColor, uEmissive);
  float alpha = uAlpha;
  if (uRadial > 0.5) {
    float d = 1.0 - min(1.0, length(vLocal.xy) * 2.0);
    alpha *= d * d;
    c *= d * d; // additive blending ignores alpha
  }
  if (uGrid.x > 0.5) {
    vec2 g = abs(fract(vLocal.xy / uGrid.y + 0.5) - 0.5) * uGrid.y;
    float line = 1.0 - smoothstep(0.0, uGrid.z, min(g.x, g.y));
    c += uGridColor * line * uGrid.w;
  }
  float fog = smoothstep(uFog.x, uFog.y, length(vViewPos)) * uFogAmount;
  if (uField > 0.5) {
    // Dark tinted glass, a white-hot outline with a coloured halo, and crackling energy lines
    // that drift across each face and gather near the edges.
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
    // Fade right next to the camera, so a wall sliding past the player never floods the screen.
    float k = smoothstep(80.0, 450.0, length(vViewPos)) * (1.0 - fog);
    // Drawn with p5's premultiplied BLEND: alpha dims what is behind, the colour adds on top.
    gl_FragColor = vec4(glow * k, 0.45 * k);
    return;
  }
  gl_FragColor = vec4(mix(c, uFogColor, fog), alpha);
}`;

let fogColor = [0.03, 0.025, 0.07]; // tinted by the song's colours each frame
let sceneShader;
let cubeMesh, arrowMesh, dotMesh, frameMesh, frameLightMesh, streakMesh, streakGlowMesh, halfCubeMesh;

function initRenderer() {
  sceneShader = createShader(SCENE_VERT, SCENE_FRAG);
  cubeMesh = roundedBox(1, 0.22, 3, 'cube');
  halfCubeMesh = roundedBox(1, 0.22, 3, 'half', [0.5, 1, 1]);
  arrowMesh = buildGeometry(() => {
    beginShape(TRIANGLES);
    normal(0, 0, 1);
    // A wide, flat wedge for an "up" cut: a bar near the bottom edge with a short point aiming
    // up (-y). Block rotates it to the cut direction, so it always sits on the side you swing from.
    vertex(-0.7, 0.62, 0); vertex(0.7, 0.62, 0); vertex(0.7, 0.5, 0);
    vertex(-0.7, 0.62, 0); vertex(0.7, 0.5, 0); vertex(-0.7, 0.5, 0);
    vertex(-0.7, 0.5, 0); vertex(0.7, 0.5, 0); vertex(0, 0.18, 0);
    endShape();
  });
  dotMesh = buildGeometry(() => {
    beginShape(TRIANGLES);
    normal(0, 0, 1);
    const n = 20;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TWO_PI, b = ((i + 1) / n) * TWO_PI;
      vertex(0, 0, 0); vertex(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0); vertex(Math.cos(b) * 0.3, Math.sin(b) * 0.3, 0);
    }
    endShape();
  });
  // A square frame of dark beams, and the neon strip along its inner edge, for the tunnel.
  const frame = (t, inset) => buildGeometry(() => {
    for (let i = 0; i < 4; i++) {
      push();
      rotateZ(i * HALF_PI);
      translate(0, 1 - inset, 0);
      box(2 + t, t, t);
      pop();
    }
  });
  frameMesh = frame(0.06, 0);
  frameLightMesh = frame(0.02, 0.045);
  // Thin light streaks scattered through the space, drawn in one call.
  // Laser lines criss-crossing the space around the tunnel, in one mesh (a thick copy is the glow).
  const streaks = (thickness) => {
    randomSeed(7);
    return buildGeometry(() => {
      // Long straight beams in a few shared directions, so they read as rigs of lasers, not clutter.
      const angles = [0.18, 0.42, 0.75, 1.15];
      for (let i = 0; i < 72; i++) {
        const side = i % 2 ? 1 : -1;
        push();
        translate(side * random(500, 2400), random(-1400, 300), random(-6500, -900));
        rotateZ(side * (angles[i % 4] + random(-0.04, 0.04)));
        rotateY(side * random(0.1, 0.5));
        box(random(1800, 5000), thickness, thickness);
        pop();
      }
    });
  };
  streakMesh = streaks(2.4);
  streakGlowMesh = streaks(12);
}

// A cube of half-size `half` with rounded edges of radius `r`, `m` segments per rounded edge.
// Built face by face: each face point is pulled onto the rounded surface, so normals are exact.
function roundedBox(half, r, m, id, stretch = [1, 1, 1]) {
  const g = new p5.Geometry(1, 1);
  g.gid = 'roundedBox-' + id;
  const inner = half - r;
  const ts = [];
  for (let k = m; k >= 1; k--) ts.push(-(inner + r * Math.tan((Math.PI / 4) * k / m)));
  ts.push(-inner, inner);
  for (let k = 1; k <= m; k++) ts.push(inner + r * Math.tan((Math.PI / 4) * k / m));
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      const u = (axis + 1) % 3, w = (axis + 2) % 3;
      const start = g.vertices.length;
      for (const a of ts) {
        for (const b of ts) {
          const p = [0, 0, 0];
          p[axis] = sign * half; p[u] = a; p[w] = b;
          const c = p.map((x) => Math.max(-inner, Math.min(inner, x)));
          const d = p.map((x, i) => x - c[i]);
          const len = Math.hypot(d[0], d[1], d[2]) || 1;
          const nrm = d.map((x) => x / len);
          g.vertices.push(createVector(...c.map((x, i) => (x + nrm[i] * r) * stretch[i])));
          g.vertexNormals.push(createVector(...nrm));
          g.uvs.push(0, 0);
        }
      }
      const n = ts.length;
      for (let i = 0; i < n - 1; i++) {
        for (let j = 0; j < n - 1; j++) {
          const a = start + i * n + j, b = a + 1, c = a + n, d = c + 1;
          g.faces.push([a, b, d], [a, d, c]);
        }
      }
    }
  }
  return g;
}

// Draws a mesh with the scene shader. Options: emissive, rim, alpha, fog (0..1), grid,
// field: [w, h, d] to draw a box as a force field.
function drawMesh(mesh, rgb, o = {}) {
  shader(sceneShader);
  sceneShader.setUniform('uColor', [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]);
  sceneShader.setUniform('uEmissive', o.emissive || 0);
  sceneShader.setUniform('uRim', o.rim || 0);
  sceneShader.setUniform('uAlpha', o.alpha == null ? 1 : o.alpha);
  sceneShader.setUniform('uFogAmount', o.fog == null ? 1 : o.fog);
  sceneShader.setUniform('uFog', [o.fogNear || 700, o.fogFar || 4200]);
  sceneShader.setUniform('uFogColor', fogColor);
  sceneShader.setUniform('uGloss', o.gloss || 0);
  sceneShader.setUniform('uRadial', o.radial ? 1 : 0);
  sceneShader.setUniform('uField', o.field ? 1 : 0);
  if (o.field) {
    sceneShader.setUniform('uSize', o.field);
    sceneShader.setUniform('uTime', millis() / 1000);
  }
  if (o.grid) {
    sceneShader.setUniform('uGrid', o.grid);
    sceneShader.setUniform('uGridColor', o.gridColor.map((x) => x / 255));
  } else {
    sceneShader.setUniform('uGrid', [0, 1, 1, 0]);
  }
  if (mesh === 'box') box(1);
  else if (mesh === 'plane') plane(1, 1);
  else model(mesh);
}

// ---------- beat-driven lighting ----------

const sceneFx = { flash: 0, flashColor: [255, 255, 255], beat: 0 };

function currentBeat() {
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
  const beat = currentBeat();
  const pulse = beatPulse(beat);
  const L = levelScheme.L, R = levelScheme.R;
  const mid = mixColor(L, R, 0.5);
  sceneFx.flash *= 0.9;
  // Thick coloured fog, lifted on every beat and cut, so the whole scene glows in the song's colours.
  const lift = 1 + 0.25 * pulse + 0.35 * sceneFx.flash;
  fogColor = [0.025 + mid[0] / 255 * 0.26 * lift, 0.03 + mid[1] / 255 * 0.2 * lift, 0.06 + mid[2] / 255 * 0.3 * lift];
  noStroke();

  // Coloured haze behind everything: the left colour on the left, the right on the right.
  blendMode(ADD);
  for (const [x, y, size, rgb, k] of [[-2200, -400, 7000, L, 0.8], [2200, -400, 7000, R, 0.8], [0, 0, 4500, mid, 0.45]]) {
    push();
    translate(x, y, -6200);
    scale(size, size, 1);
    drawMesh('plane', scaled(rgb, k * (0.8 + 0.4 * pulse + 0.4 * sceneFx.flash)), { emissive: 1, radial: true, fog: 0 });
    pop();
  }
  {
    push();
    const laser = mixColor(mid, [255, 255, 255], 0.55);
    drawMesh(streakGlowMesh, scaled(laser, 0.12 + 0.12 * pulse), { emissive: 1, fog: 0.4, fogFar: 9000 });
    drawMesh(streakMesh, scaled(laser, 0.95 + 0.3 * pulse), { emissive: 1, fog: 0.4, fogFar: 9000 });
    pop();
  }
  blendMode(BLEND);

  // Floor far below the track, with a faint grid that fades into the fog.
  push();
  translate(0, 420, -2000);
  rotateX(HALF_PI);
  scale(9000, 9000, 1);
  drawMesh('plane', [10, 10, 22], { grid: [1, 1 / 45, 0.0016, 0.45], gridColor: scaled(mid, 0.45), fogNear: 1, fogFar: 3600 });
  pop();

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

  // A tunnel of square frames, each with a neon strip that flashes on the beat, slowly twisting.
  const twist = Math.sin(millis() / 6000) * 0.25;
  for (let i = 0; i < 9; i++) {
    const z = -900 - i * 620;
    const rgb = i % 2 ? R : L;
    const glow = 0.2 + 0.9 * beatPulse(beat - i * 0.06);
    push();
    translate(0, -60, z);
    rotateZ(PI / 4 * 0 + twist * (i + 1) * 0.12);
    scale(640);
    drawMesh(frameMesh, [26, 26, 44], { rim: 0.8, fog: 0.9, fogFar: 6500 });
    drawMesh(frameLightMesh, scaled(rgb, glow), { emissive: 1, fog: 0.55, fogFar: 7000 });
    pop();
  }

  // Tall light pillars on both sides, alternating with the beat.
  const odd = Math.floor(beat) % 2;
  for (let i = 0; i < 6; i++) {
    for (const side of [-1, 1]) {
      const rgb = side < 0 ? L : R;
      const on = (i + odd) % 2 ? 0.3 : 0.4 + pulse * 0.9;
      push();
      translate(side * 760, -300, -1300 - i * 800);
      scale(6, 1800, 6);
      drawMesh('box', scaled(rgb, on), { emissive: 1, fog: 0.5, fogFar: 8000 });
      pop();
    }
  }

  // Laser beams fanning up from the far end.
  blendMode(ADD);
  for (let i = 0; i < 6; i++) {
    const side = i < 3 ? -1 : 1;
    const k = i % 3;
    const rgb = side < 0 ? L : R;
    const on = (k + odd) % 2 ? 0.2 : 0.25 + pulse;
    push();
    translate(side * (500 + k * 260), 300, -4600 - k * 300);
    rotateZ(side * (0.35 + k * 0.18) + Math.sin(millis() / 1400 + i) * 0.06);
    scale(6, 4200, 6);
    drawMesh('box', scaled(rgb, on), { emissive: 1, alpha: 0.85, fog: 0.3, fogFar: 9000 });
    pop();
  }
  blendMode(BLEND);
}

// ---------- cut debris and sparks ----------

const debris = [];
const sparks = [];

function spawnCut(block) {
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
  sceneFx.flash = 1;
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
  blendMode(ADD);
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    if (s.life <= 0 || s.z > BEAT_Z + 280) { sparks.splice(i, 1); continue; }
    s.vy += 600 * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    push();
    translate(s.x, s.y, s.z);
    // Each spark is a thin streak pointing along its flight.
    rotateZ(Math.atan2(s.vy, s.vx));
    scale(4 + Math.hypot(s.vx, s.vy) * 0.035, 1.6, 1.6);
    drawMesh('box', scaled(s.rgb, Math.min(1, s.life * 3)), { emissive: 1 });
    pop();
  }
  blendMode(BLEND);
}
