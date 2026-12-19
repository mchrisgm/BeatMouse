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
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(-vViewPos);
  vec3 l = normalize(vec3(0.25, -0.75, 0.6)); // key light from above and behind the player
  float diff = max(dot(n, l), 0.0);
  float spec = pow(max(dot(n, normalize(l + v)), 0.0), 40.0);
  float rim = pow(1.0 - abs(dot(n, v)), 2.2);
  vec3 c = uColor * (0.28 + 0.72 * diff) + vec3(0.45 * spec) + uColor * rim * uRim;
  c = mix(c, uColor, uEmissive);
  if (uGrid.x > 0.5) {
    vec2 g = abs(fract(vLocal.xy / uGrid.y + 0.5) - 0.5) * uGrid.y;
    float line = 1.0 - smoothstep(0.0, uGrid.z, min(g.x, g.y));
    c += uGridColor * line * uGrid.w;
  }
  float fog = smoothstep(uFog.x, uFog.y, length(vViewPos)) * uFogAmount;
  gl_FragColor = vec4(mix(c, uFogColor, fog), uAlpha);
}`;

const FOG_COLOR = [0.02, 0.016, 0.05];
let sceneShader;
let cubeMesh, arrowMesh, dotMesh, ringMesh, halfCubeMesh;

function initRenderer() {
  sceneShader = createShader(SCENE_VERT, SCENE_FRAG);
  cubeMesh = roundedBox(1, 0.22, 3, 'cube');
  halfCubeMesh = roundedBox(1, 0.22, 3, 'half', [0.5, 1, 1]);
  arrowMesh = buildGeometry(() => {
    beginShape(TRIANGLES);
    normal(0, 0, 1);
    // A wide chevron pointing at -y (up on screen); Block rotates it to the cut direction.
    vertex(-0.62, 0.18, 0); vertex(0, -0.42, 0); vertex(0, -0.06, 0);
    vertex(0.62, 0.18, 0); vertex(0, -0.06, 0); vertex(0, -0.42, 0);
    vertex(-0.62, 0.18, 0); vertex(0, -0.06, 0); vertex(-0.36, 0.42, 0);
    vertex(0.62, 0.18, 0); vertex(0.36, 0.42, 0); vertex(0, -0.06, 0);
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
  ringMesh = buildGeometry(() => {
    const sides = 8, r = 1, t = 0.018;
    for (let i = 0; i < sides; i++) {
      const a = (i + 0.5) / sides * TWO_PI;
      push();
      rotateZ(a);
      translate(0, r * Math.cos(PI / sides), 0);
      box(2 * r * Math.sin(PI / sides) + t, t, t);
      pop();
    }
  });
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

// Draws a mesh with the scene shader. Options: emissive, rim, alpha, fog (0..1), grid.
function drawMesh(mesh, rgb, o = {}) {
  shader(sceneShader);
  sceneShader.setUniform('uColor', [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]);
  sceneShader.setUniform('uEmissive', o.emissive || 0);
  sceneShader.setUniform('uRim', o.rim || 0);
  sceneShader.setUniform('uAlpha', o.alpha == null ? 1 : o.alpha);
  sceneShader.setUniform('uFogAmount', o.fog == null ? 1 : o.fog);
  sceneShader.setUniform('uFog', [o.fogNear || 900, o.fogFar || 5200]);
  sceneShader.setUniform('uFogColor', FOG_COLOR);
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

function drawEnvironment() {
  const beat = currentBeat();
  const pulse = beatPulse(beat);
  const L = levelScheme.L, R = levelScheme.R;
  sceneFx.flash *= 0.9;
  noStroke();

  // Floor far below the track, with a faint grid that fades into the fog.
  push();
  translate(0, 420, -2000);
  rotateX(HALF_PI);
  scale(9000, 9000, 1);
  drawMesh('plane', [8, 8, 18], { grid: [1, 1 / 45, 0.0016, 0.5], gridColor: mixColor(L, R, 0.5).map((x) => x * 0.35), fogFar: 4200 });
  pop();

  // The track: a dark glossy runway.
  push();
  translate(0, TRACK_Y, -2550);
  scale(290, 20, 6900);
  drawMesh('box', [22, 24, 40], { rim: 0.3 });
  pop();

  // Lane guides on the track surface.
  for (const x of [-60, 0, 60]) {
    push();
    translate(x, TRACK_TOP - 0.6, -2550);
    scale(1.2, 0.5, 6900);
    drawMesh('box', [60, 70, 110], { emissive: 1, alpha: 0.6 });
    pop();
  }

  // Neon rails on both edges of the track: the left colour on the left, the right on the right.
  const railGlow = 0.65 + 0.35 * pulse + sceneFx.flash * 0.6;
  for (const [side, rgb] of [[-1, L], [1, R]]) {
    push();
    translate(side * 146, TRACK_TOP - 1, -2550);
    scale(4, 3, 6900);
    drawMesh('box', scaled(rgb, railGlow), { emissive: 1, fog: 0.6 });
    pop();
  }
  blendMode(ADD);
  for (const [side, rgb] of [[-1, L], [1, R]]) {
    push();
    translate(side * 146, TRACK_TOP - 1, -2550);
    scale(18, 10, 6900);
    drawMesh('box', scaled(rgb, 0.18 * railGlow), { emissive: 1, alpha: 0.5, fog: 0.6 });
    pop();
  }
  blendMode(BLEND);

  // Rings down the tunnel that light up on the beat, alternating colours.
  const spin = millis() / 9000;
  for (let i = 0; i < 9; i++) {
    const z = -1200 - i * 520;
    const rgb = i % 2 ? R : L;
    const glow = 0.15 + 0.7 * beatPulse(beat - i * 0.08);
    push();
    translate(0, -40, z);
    rotateZ(spin * (i % 2 ? 1 : -1) + i * 0.12);
    scale(520 + i * 10);
    drawMesh(ringMesh, scaled(rgb, glow), { emissive: 1, fog: 0.55, fogFar: 7000 });
    pop();
  }

  // Laser beams fanning up from the far end, flashing on alternate beats.
  const odd = Math.floor(beat) % 2;
  blendMode(ADD);
  for (let i = 0; i < 6; i++) {
    const side = i < 3 ? -1 : 1;
    const k = i % 3;
    const rgb = side < 0 ? L : R;
    const on = (k + odd) % 2 ? 0.25 : 0.25 + pulse;
    push();
    translate(side * (500 + k * 260), 300, -4200 - k * 300);
    rotateZ(side * (0.35 + k * 0.18) + Math.sin(millis() / 1400 + i) * 0.05);
    scale(10, 3600, 10);
    drawMesh('box', scaled(rgb, on), { emissive: 1, alpha: 0.85, fog: 0.35, fogFar: 9000 });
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
      vx: side * ax * 260 + (Math.random() - 0.5) * 60, vy: side * ay * 260 - 120, vz: noteSpeed * 0.35,
      rot: a, spin: side * (4 + Math.random() * 3), tilt: 0, side, rgb, life: 0.9,
    });
  }
  for (let i = 0; i < 14; i++) {
    const t = Math.random() * TWO_PI, s = 150 + Math.random() * 350;
    sparks.push({
      x: block.pos.x, y: block.pos.y, z: block.pos.z,
      vx: Math.cos(t) * s, vy: Math.sin(t) * s, vz: noteSpeed * 0.2 + Math.random() * 200,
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
    if (d.life <= 0) { debris.splice(i, 1); continue; }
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
    if (s.life <= 0) { sparks.splice(i, 1); continue; }
    s.vy += 600 * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    push();
    translate(s.x, s.y, s.z);
    scale(3.2);
    drawMesh('box', scaled(s.rgb, Math.min(1, s.life * 3)), { emissive: 1 });
    pop();
  }
  blendMode(BLEND);
}
