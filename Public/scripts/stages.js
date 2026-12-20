// The set pieces stages are built from (environments.js lists which ones each stage uses).
// Static geometry is merged into a few meshes per piece and built the first time a stage shows,
// so a stage costs a few dozen draw calls. Lights come from the map's light show when it has one
// (lights.js), and otherwise pulse on the beat.

const FLOOR_Y = 420;
const WHITE = [255, 255, 255];
const stageMeshes = new Map();

// Builds (once) the meshes a piece needs; `make` returns an object of meshes.
function piecesMeshes(key, make) {
  if (!stageMeshes.has(key)) stageMeshes.set(key, make());
  return stageMeshes.get(key);
}

// ---------- lights ----------

let stageCtx = null; // this frame's beat, colours and time

function stageColor(key) {
  const s = stageCtx;
  if (key == 'W') return [235, 240, 255];
  const rgb = key == 'B' ? s.B : s.A;
  return stageCtx.lights.active && stageCtx.lights.boost ? mixColor(rgb, [255, 255, 255], 0.35) : rgb;
}

// A light of `group`, as a colour already scaled by its brightness. `i` staggers neighbours.
function lit(group, k = 1, i = 0, whiten = 0) {
  const s = stageCtx;
  let rgb, level;
  if (stageCtx.lights.active) {
    const g = stageCtx.lights.groups[group];
    rgb = g.rgb || stageColor(g.color);
    level = g.level;
  } else {
    rgb = group == 2 ? s.A : group == 3 ? s.B : group == 0 ? s.mid : (i % 2 ? s.B : s.A);
    level = group == 2 || group == 3
      ? ((i + s.odd) % 2 ? 0.3 : 0.4 + s.pulse * 0.9)
      : 0.25 + 0.9 * beatPulse(s.beat - i * 0.06);
  }
  if (whiten) rgb = mixColor(rgb, WHITE, whiten);
  return scaled(rgb, (level * k + sceneFx.flash * 0.25 * k) * s.dim);
}

// How bright a group is, 0 to ~1.5, for sizes that pump with the lights.
function lightLevel(group) {
  if (stageCtx.lights.active) return stageCtx.lights.groups[group].level;
  return stageCtx.pulse;
}

const laserSpeed = (side) => 1 + (stageCtx.lights.active ? stageCtx.lights.laserSpeed[side < 0 ? 0 : 1] * 0.6 : 0);

// ---------- geometry helpers ----------

// Beams along a regular polygon of radius 1 (with `inset`), from corner `from` to `to`.
function polyBeams(n, t, inset, rot = 0, from = 0, to = n) {
  const r = 1 - inset;
  for (let i = from; i < to; i++) {
    const a = rot + (i / n) * TWO_PI, b = rot + ((i + 1) / n) * TWO_PI;
    const x0 = Math.cos(a) * r, y0 = Math.sin(a) * r, x1 = Math.cos(b) * r, y1 = Math.sin(b) * r;
    push();
    translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    rotateZ(Math.atan2(y1 - y0, x1 - x0));
    box(Math.hypot(x1 - x0, y1 - y0) + t, t, t);
    pop();
  }
}

const FRAME_SHAPES = {
  square: { n: 4, rot: Math.PI / 4, r: Math.SQRT2 },
  diamond: { n: 4, rot: 0, r: 1.25 },
  hex: { n: 6, rot: 0, r: 1.1 },
  ring: { n: 32, rot: 0, r: 1.05 },
  arch: { n: 32, rot: 0, r: 1, arch: true },
};

// The outline of a frame shape: whole, or for an arch the top half plus two legs to the ground.
function shapeBeams(shape, t, inset) {
  const s = FRAME_SHAPES[shape];
  push();
  scale(s.r);
  if (s.arch) {
    polyBeams(s.n, t, inset, 0, s.n / 2, s.n);
    for (const side of [-1, 1]) {
      push();
      translate(side * (1 - inset), 0.6, 0);
      box(t, 1.2, t);
      pop();
    }
  } else {
    polyBeams(s.n, t, inset, s.rot);
  }
  pop();
}

function shapePoints(shape, count) {
  const s = FRAME_SHAPES[shape];
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = s.arch ? Math.PI + (i / (count - 1)) * Math.PI : s.rot + (i / count) * TWO_PI;
    // Corners of straight-sided shapes are blended towards the polygon so bulbs sit on the beams.
    pts.push([Math.cos(a) * s.r * (s.n < 8 ? 0.9 : 1), Math.sin(a) * s.r * (s.n < 8 ? 0.9 : 1)]);
  }
  return pts;
}

function discMesh() {
  return piecesMeshes('disc', () => buildGeometry(() => {
    beginShape(TRIANGLES);
    normal(0, 0, 1);
    const n = 40;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TWO_PI, b = ((i + 1) / n) * TWO_PI;
      vertex(0, 0, 0); vertex(Math.cos(a), Math.sin(a), 0); vertex(Math.cos(b), Math.sin(b), 0);
    }
    endShape();
  }));
}

const sideOf = (i) => (i % 2 ? 1 : -1);
const sideGroup = (side) => (side < 0 ? 2 : 3);

// ---------- pieces ----------

const PIECES = {
  // Long laser lines criss-crossing the space, in shared directions so they read as rigs.
  lasers(p, key) {
    const m = piecesMeshes(key, () => {
      const streaks = (thickness) => {
        randomSeed(p.seed || 7);
        return buildGeometry(() => {
          const angles = [0.18, 0.42, 0.75, 1.15];
          for (let i = 0; i < (p.n || 72); i++) {
            const side = sideOf(i);
            push();
            translate(side * random(500, 2400), random(-1400, 300), random(-6500, -900));
            rotateZ(side * (angles[i % 4] + random(-0.04, 0.04)));
            rotateY(side * random(0.1, 0.5));
            box(random(1800, 5000), thickness, thickness);
            pop();
          }
        });
      };
      return { core: streaks(2.4), glow: streaks(12) };
    });
    blendMode(ADD);
    drawMesh(m.glow, lit(0, 0.25, 0, 0.55), { emissive: 1, fog: 0.4, fogFar: 9000 });
    drawMesh(m.core, lit(0, 1.1, 0, 0.55), { emissive: 1, fog: 0.4, fogFar: 9000 });
    blendMode(BLEND);
  },

  // A tunnel of frames around the track, slowly twisting; ring spin and zoom events move it.
  frames(p, key) {
    const shape = p.shape || 'square';
    const m = piecesMeshes(key, () => {
      const out = { dark: buildGeometry(() => shapeBeams(shape, 0.06, 0)) };
      if (p.bulbs) {
        const pts = shapePoints(shape, 24);
        for (const parity of [0, 1]) {
          out['bulbs' + parity] = buildGeometry(() => pts.forEach(([x, y], i) => {
            if (i % 2 != parity) return;
            push(); translate(x * 0.96, y * 0.96, 0.04); box(0.045); pop();
          }));
        }
      } else {
        out.light = buildGeometry(() => shapeBeams(shape, 0.02, 0.045));
      }
      return out;
    });
    const n = p.n || 9, gap = (p.gap || 620) * (1 - 0.3 * stageCtx.lights.zoom), size = p.size || 640;
    const twist = Math.sin(stageCtx.t / 6) * (p.twist == null ? 0.25 : p.twist);
    const arch = shape == 'arch';
    for (let i = 0; i < n; i++) {
      push();
      translate(0, arch ? FLOOR_Y - size * 1.2 : -60, -900 - i * gap);
      if (!arch) rotateZ(twist * (i + 1) * 0.12 + stageCtx.lights.spin * (i % 2 ? -0.5 : 1) * (1 + i * 0.1));
      scale(size);
      drawMesh(m.dark, [26, 26, 44], { rim: 0.8, fog: 0.9, fogFar: 6500 });
      if (p.bulbs) {
        drawMesh(m.bulbs0, lit(1, 1.2, i, 0.3), { emissive: 1, fog: 0.55, fogFar: 7000 });
        drawMesh(m.bulbs1, lit(4, 1.2, i + 1, 0.3), { emissive: 1, fog: 0.55, fogFar: 7000 });
      } else {
        drawMesh(m.light, lit(1, 1, i), { emissive: 1, fog: 0.55, fogFar: 7000 });
      }
      pop();
    }
  },

  // Tall light columns down both sides (or dark columns with a lit inner edge).
  pillars(p) {
    const n = p.n || 6, x = p.x || 760, gap = p.gap || 800, h = p.h || 1800, w = p.w || 6;
    const y = p.y == null ? FLOOR_Y - h / 2 : p.y;
    for (let i = 0; i < n; i++) {
      for (const side of [-1, 1]) {
        const z = (p.z0 || -1300) - i * gap;
        if (p.dark) {
          push();
          translate(side * x, y, z);
          scale(w, h, w);
          drawMesh('box', [24, 24, 36], { rim: 0.6, gloss: 0.4, fog: 0.9, fogFar: 7000 });
          pop();
          push();
          translate(side * (x - w / 2 - 2), y, z);
          scale(4, h, 4);
          drawMesh('box', lit(sideGroup(side), 1, i), { emissive: 1, fog: 0.5, fogFar: 8000 });
          pop();
        } else {
          push();
          translate(side * x, y, z);
          scale(w, h, w);
          drawMesh('box', lit(sideGroup(side), 1, i), { emissive: 1, fog: 0.5, fogFar: 8000 });
          pop();
        }
      }
    }
  },

  // Laser beams fanning up from the far end, sweeping at the map's laser speed.
  fans(p) {
    const n = p.n || 3;
    blendMode(ADD);
    for (let i = 0; i < n * 2; i++) {
      const side = i < n ? -1 : 1;
      const k = i % n;
      push();
      translate(side * (500 + k * 260), 300, -4600 - k * 300);
      rotateZ(side * (0.35 + k * (0.54 / n)) + Math.sin(stageCtx.t * 0.7 * laserSpeed(side) + i) * 0.08);
      scale(6, 4200, 6);
      drawMesh('box', lit(sideGroup(side), 1, k), { emissive: 1, alpha: 0.85, fog: 0.3, fogFar: 9000 });
      pop();
    }
    blendMode(BLEND);
  },

  // The ground far below the track: a grid, plain dark, wet glass, or rolling dunes.
  floor(p, key) {
    const kind = p.kind || 'grid';
    if (kind == 'dunes') {
      const m = piecesMeshes(key, () => buildGeometry(() => {
        const nx = 40, nz = 28, w = 14000, d = 9000;
        const h = (x, z) => 160 * Math.sin(x / 900 + Math.sin(z / 1300) * 2) + 90 * Math.sin(z / 600 + x / 2100);
        const P = (i, j) => {
          const x = -w / 2 + (i / nx) * w, z = 600 - (j / nz) * d;
          const flat = Math.min(1, Math.abs(x) / 900); // keep the ground under the track flat
          const y = FLOOR_Y - h(x, z) * flat - 60 * flat;
          const e = 40;
          const nxv = -(h(x + e, z) - h(x - e, z)) / (2 * e) * flat, nzv = -(h(x, z + e) - h(x, z - e)) / (2 * e) * flat;
          return [x, y, z, -nxv, -1, -nzv];
        };
        beginShape(TRIANGLES);
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < nz; j++) {
            for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
              const v = P(i + a, j + b);
              normal(v[3], v[4], v[5]);
              vertex(v[0], v[1], v[2]);
            }
          }
        }
        endShape();
      }));
      drawMesh(m, mixColor([34, 26, 40], stageCtx.mid, 0.2), { rim: 0.6, gloss: 0.1, fogNear: 1, fogFar: 6500 });
      return;
    }
    push();
    translate(0, FLOOR_Y, -2000);
    rotateX(HALF_PI);
    scale(9000, 9000, 1);
    if (kind == 'grid') {
      drawMesh('plane', [10, 10, 22], { grid: [1, p.cell || 1 / 45, 0.0016, 0.45], gridColor: lit(4, 0.45, 0, 0.1), fogNear: 1, fogFar: 3600 });
    } else {
      drawMesh('plane', kind == 'water' ? [6, 8, 18] : [14, 12, 22], { gloss: kind == 'water' ? 0.5 : 0, fogNear: 1, fogFar: 3600 });
    }
    pop();
    if (kind == 'water') {
      // Long smeared reflections of the side lights on the wet floor.
      blendMode(ADD);
      for (const side of [-1, 1]) {
        push();
        translate(side * 900, FLOOR_Y - 2, -2600);
        rotateX(HALF_PI);
        scale(900, 6000, 1);
        drawMesh('plane', lit(sideGroup(side), 0.35), { emissive: 1, radial: true, fog: 0.5 });
        pop();
      }
      blendMode(BLEND);
    }
  },

  // A big disc on the horizon, optionally cut by dark horizontal bands.
  sun(p) {
    const r = p.r || 1300, y = p.y == null ? -250 : p.y, z = p.z || -7400;
    const base = p.color == 'B' ? stageCtx.B : p.color == 'mix' ? stageCtx.mid : stageCtx.A;
    const glow = Math.max(0.55, Math.min(1.2, 0.5 + lightLevel(4) * 0.5)) * stageCtx.dim;
    blendMode(ADD);
    push();
    translate(0, y, z - 10);
    scale(r * 3.2, r * 3.2, 1);
    drawMesh('plane', scaled(base, 0.35 * glow), { emissive: 1, radial: true, fog: 0 });
    pop();
    blendMode(BLEND);
    push();
    translate(0, y, z);
    scale(r);
    drawMesh(discMesh(), scaled(mixColor(base, WHITE, 0.25), glow), { emissive: 1, fog: 0 });
    pop();
    if (p.bands === false) return;
    const bg = fogColor.map((x) => x * 255);
    for (let i = 0; i < 6; i++) {
      push();
      translate(0, y + r * (0.15 + i * 0.15), z + 20);
      scale(r * 2.2, r * (0.025 + i * 0.012), 1);
      drawMesh('box', bg, { emissive: 1, fog: 0 });
      pop();
    }
  },

  // Blocks of buildings down both sides, their windows lit by the side lights.
  skyline(p, key) {
    const m = piecesMeshes(key, () => {
      randomSeed(p.seed || 1);
      const blocks = [];
      for (let i = 0; i < (p.n || 44); i++) {
        const side = sideOf(i);
        const w = random(250, 600), d = random(250, 700), h = random(p.hmin || 400, p.hmax || 2200);
        blocks.push({ side, w, d, h, x: side * (random(750, 3200) + w / 2), z: random(-6800, -700) });
      }
      const windows = (side, parity) => buildGeometry(() => {
        for (const b of blocks) {
          if (b.side != side) continue;
          const face = b.x - side * b.w / 2 - side * 2; // the face towards the track
          for (let row = 0; row < b.h / 90 - 1; row++) {
            for (let col = 0; col < b.d / 110 - 1; col++) {
              if ((row * 7 + col * 3 + Math.floor(b.z)) % 5 == 0) continue;
              if ((row + col) % 2 != parity) continue;
              push();
              translate(face, FLOOR_Y - 60 - row * 90, b.z - b.d / 2 + 80 + col * 110);
              box(4, 34, 46);
              pop();
            }
          }
        }
      });
      return {
        dark: buildGeometry(() => blocks.forEach((b) => { push(); translate(b.x, FLOOR_Y - b.h / 2, b.z); box(b.w, b.h, b.d); pop(); })),
        w: [[windows(-1, 0), windows(-1, 1)], [windows(1, 0), windows(1, 1)]],
      };
    });
    drawMesh(m.dark, [16, 16, 28], { rim: 0.5, fog: 0.85, fogFar: 7500 });
    m.w.forEach((pair, s) => pair.forEach((mesh, parity) => {
      drawMesh(mesh, lit(sideGroup(s ? 1 : -1), 0.8, parity, 0.3), { emissive: 1, fog: 0.6, fogFar: 8000 });
    }));
  },

  // Layered ridges on the horizon, each with a glowing crest.
  mountains(p, key) {
    const layers = p.layers || 3;
    const m = piecesMeshes(key, () => {
      randomSeed(p.seed || 3);
      const out = [];
      for (let k = 0; k < layers; k++) {
        const pts = [];
        for (let x = -9000; x <= 9000; x += 450) {
          const edge = Math.min(1, Math.abs(x) / 1800); // a low pass in the middle, peaks to the sides
          pts.push([x, FLOOR_Y - (300 + random(200, 1400) * edge) * (1 - k * 0.2)]);
        }
        out.push(buildGeometry(() => {
          beginShape(TRIANGLES);
          normal(0, 0, 1);
          for (let i = 0; i < pts.length - 1; i++) {
            const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
            vertex(x0, y0, 0); vertex(x1, y1, 0); vertex(x1, FLOOR_Y + 200, 0);
            vertex(x0, y0, 0); vertex(x1, FLOOR_Y + 200, 0); vertex(x0, FLOOR_Y + 200, 0);
          }
          endShape();
        }));
      }
      return out;
    });
    for (let k = layers - 1; k >= 0; k--) {
      const z = -4200 - k * 900;
      push();
      translate(0, -10, z - 2);
      drawMesh(m[k], lit(4, 0.7, k, 0.2), { emissive: 1, fog: 0.5, fogFar: 9000 });
      pop();
      push();
      translate(0, 0, z);
      drawMesh(m[k], [14 + k * 4, 12 + k * 4, 24 + k * 6], { emissive: 1, fog: 0.7, fogFar: 9000 });
      pop();
    }
  },

  // Small lights in the air: rising embers or bubbles, rain, drifting motes, stars or a stream.
  particles(p, key) {
    const kind = p.kind || 'drift', n = p.n || 200, size = p.size || 4, H = 2600, D = 7000;
    const m = piecesMeshes(key, () => {
      randomSeed(n + size);
      return buildGeometry(() => {
        for (let i = 0; i < n; i++) {
          const side = sideOf(i);
          push();
          if (kind == 'stars') {
            translate(random(-7000, 7000), random(-3600, -200), random(-8500, -5000));
          } else {
            const x = kind == 'fall' || kind == 'drift' ? random(-3000, 3000) : side * random(260, 3000);
            translate(x, random(-H + FLOOR_Y, FLOOR_Y), kind == 'stream' ? random(-D, 0) : random(-6000, 200));
          }
          if (kind == 'fall' || kind == 'rise') box(size, size * (p.streak || 1), size);
          else if (kind == 'stream') box(size, size, size * (p.streak || 1));
          else box(size);
          pop();
        }
      });
    });
    const base = p.color == 'white' ? [200, 210, 230] : p.color == 'B' ? stageCtx.B : p.color == 'mix' ? stageCtx.mid : stageCtx.A;
    const level = kind == 'stars' ? 0.6 + 0.2 * Math.sin(stageCtx.t * 2) : 0.55 + 0.45 * Math.min(1, lightLevel(4));
    const rgb = scaled(base, level * stageCtx.dim);
    const t = stageCtx.t * (p.speed || 100);
    blendMode(ADD);
    if (kind == 'stars') {
      drawMesh(m, rgb, { emissive: 1, fog: 0 });
    } else if (kind == 'stream') {
      for (const o of [t % D, t % D - D]) { push(); translate(0, 0, o); drawMesh(m, rgb, { emissive: 1, fog: 0.6 }); pop(); }
    } else {
      const dir = kind == 'fall' ? 1 : -1;
      const sway = kind == 'drift' ? Math.sin(stageCtx.t * 0.4) * 120 : 0;
      for (const o of [t % H, t % H - H]) {
        push();
        translate(sway, dir * o, 0);
        drawMesh(m, rgb, { emissive: 1, fog: 0.6 });
        pop();
      }
    }
    blendMode(BLEND);
  },

  // Speaker cabinets beside the track; their cones kick with the side lights.
  stacks(p, key) {
    const n = p.n || 2, gap = 900;
    const spots = [];
    for (let k = 0; k < n; k++) for (const side of [-1, 1]) spots.push([side, k]);
    const m = piecesMeshes(key, () => ({
      dark: buildGeometry(() => spots.forEach(([side, k]) => {
        push(); translate(side * 640, FLOOR_Y - 330, -1100 - k * gap); box(260, 660, 220); pop();
      })),
      ring: buildGeometry(() => polyBeams(24, 0.12, 0)),
    }));
    drawMesh(m.dark, [20, 20, 30], { rim: 0.5, gloss: 0.3, fog: 0.9, fogFar: 7000 });
    for (const [side, k] of spots) {
      const kick = 1 + 0.15 * Math.min(1.5, lightLevel(sideGroup(side)));
      for (const [cy, r] of [[-470, 70], [-230, 95]]) {
        push();
        translate(side * 640, FLOOR_Y + cy, -1100 - k * gap + 112);
        scale(r * kick);
        drawMesh(discMesh(), [8, 8, 14], { emissive: 1, fog: 0.9 });
        translate(0, 0, 0.02);
        drawMesh(m.ring, lit(sideGroup(side), 1, k), { emissive: 1, fog: 0.6 });
        pop();
      }
    }
  },

  // Big rings: halos above the track or upright gates around it, spun by ring events.
  rings(p, key) {
    const n = p.n || 3, r = p.r || 900, gap = p.gap || 1400;
    const m = piecesMeshes(key, () => {
      const out = { dark: buildGeometry(() => polyBeams(40, 0.05, 0)) };
      if (p.bulbs) {
        for (const parity of [0, 1]) {
          out['l' + parity] = buildGeometry(() => {
            for (let i = parity; i < 40; i += 2) {
              const a = (i / 40) * TWO_PI;
              push(); translate(Math.cos(a) * 0.97, Math.sin(a) * 0.97, 0.03); box(0.035); pop();
            }
          });
        }
      } else {
        out.l0 = buildGeometry(() => polyBeams(40, 0.018, 0.04));
      }
      return out;
    });
    for (let i = 0; i < n; i++) {
      push();
      translate(0, p.y == null ? -700 : p.y, (p.z0 || -1600) - i * gap * (1 - 0.3 * stageCtx.lights.zoom));
      if (!p.upright) rotateX(HALF_PI);
      rotateZ(stageCtx.t * (p.spin || 0.1) * (i % 2 ? -1 : 1) + stageCtx.lights.spin * (i % 2 ? -1 : 1));
      scale(r);
      drawMesh(m.dark, [26, 26, 44], { rim: 0.8, fog: 0.9, fogFar: 7500 });
      drawMesh(m.l0, lit(1, 1.1, i), { emissive: 1, fog: 0.5, fogFar: 8000 });
      if (m.l1) drawMesh(m.l1, lit(4, 1.1, i + 1), { emissive: 1, fog: 0.5, fogFar: 8000 });
      pop();
    }
  },

  // Floodlight masts, each throwing a wide beam down towards the track.
  towers(p) {
    const n = p.n || 2;
    for (let k = 0; k < n; k++) {
      for (const side of [-1, 1]) {
        const x = side * 1500, z = -1600 - k * 1800, top = FLOOR_Y - 2200;
        push(); translate(x, (top + FLOOR_Y) / 2, z); scale(40, FLOOR_Y - top, 40);
        drawMesh('box', [24, 24, 36], { rim: 0.6, fog: 0.9, fogFar: 7500 }); pop();
        push(); translate(x - side * 30, top, z); scale(16, 120, 260);
        drawMesh('box', lit(sideGroup(side), 1.2, k, 0.4), { emissive: 1, fog: 0.5, fogFar: 8000 }); pop();
        blendMode(ADD);
        push();
        translate(x - side * 30, top, z);
        rotateZ(side * (0.75 + Math.sin(stageCtx.t * 0.5 * laserSpeed(side) + k) * 0.08));
        translate(0, 1300, 0);
        scale(50, 2600, 50);
        drawMesh('box', lit(sideGroup(side), 0.1, k), { emissive: 1, fog: 0.4 });
        pop();
        blendMode(BLEND);
      }
    }
  },

  // Spotlight beams from high up, swinging across the track.
  spots(p) {
    const n = p.n || 4;
    blendMode(ADD);
    for (let i = 0; i < n * 2; i++) {
      const side = i < n ? -1 : 1, k = i % n;
      push();
      translate(side * (420 + k * 220), -1100, -1400 - k * 1000);
      rotateZ(side * 0.35 + Math.sin(stageCtx.t * 0.9 * laserSpeed(side) + i * 1.7) * 0.35);
      rotateX(-0.25);
      translate(0, 1100, 0);
      scale(22, 2200, 22);
      drawMesh('box', lit(sideGroup(side), 0.55, k, 0.2), { emissive: 1, fog: 0.4 });
      scale(3, 1, 3);
      drawMesh('box', lit(sideGroup(side), 0.08, k), { emissive: 1, fog: 0.4 });
      pop();
    }
    blendMode(BLEND);
  },

  // An open scaffold of girders around the track, with lit joints.
  lattice(p, key) {
    const c = p.cell || 600;
    const m = piecesMeshes(key, () => {
      const xs = [];
      for (let x = 620; x < 3200; x += c) xs.push(x, -x);
      const ys = [];
      for (let y = FLOOR_Y; y > -2200; y -= c) ys.push(y);
      const zs = [];
      for (let z = -700; z > -7200; z -= c) zs.push(z);
      const joints = (side) => buildGeometry(() => {
        for (const x of xs) for (const y of ys) for (const z of zs) {
          if (Math.sign(x) != side || (Math.abs(x) + y + z) % 3 != 0) continue;
          push(); translate(x, y, z); box(26); pop();
        }
      });
      return {
        dark: buildGeometry(() => {
          for (const x of xs) for (const y of ys) { push(); translate(x, y, -3950); box(18, 18, 6500); pop(); }
          for (const x of xs) for (const z of zs) { push(); translate(x, FLOOR_Y - 1300, z); box(18, 2600, 18); pop(); }
          for (const y of ys) if (y < -400) for (const z of zs) { push(); translate(0, y, z); box(6400, 18, 18); pop(); }
        }),
        left: joints(-1),
        right: joints(1),
      };
    });
    drawMesh(m.dark, [30, 30, 46], { rim: 0.7, fog: 0.9, fogFar: 7000 });
    drawMesh(m.left, lit(2, 1, 0, 0.2), { emissive: 1, fog: 0.6, fogFar: 8000 });
    drawMesh(m.right, lit(3, 1, 1, 0.2), { emissive: 1, fog: 0.6, fogFar: 8000 });
  },

  // Glossy shapes floating around the track, slowly turning around it.
  shards(p, key) {
    const n = p.n || 40, shape = p.shape || 'cube';
    const m = piecesMeshes(key, () => {
      randomSeed(n * 13 + shape.length);
      const items = [];
      for (let i = 0; i < n; i++) {
        if (p.grid) {
          const side = sideOf(i);
          items.push([side * (700 + 450 * Math.floor(random(0, 6))), FLOOR_Y - 150 - 450 * Math.floor(random(0, 5)), -900 - 450 * Math.floor(random(0, 13)), 90, 0]);
        } else {
          const a = random(Math.PI * 1.08, Math.PI * 1.92); // above and to the sides
          const r = random(750, 2600);
          items.push([Math.cos(a) * r, Math.sin(a) * r * 0.8 + 100, random(-6500, -800), random(30, 120), random(TWO_PI)]);
        }
      }
      const build = (parity) => buildGeometry(() => items.forEach(([x, y, z, s, rot], i) => {
        if (i % 2 != parity) return;
        push();
        translate(x, y, z);
        rotateY(rot); rotateX(rot * 0.7);
        scale(s);
        if (shape == 'ball') sphere(0.6, 10, 8);
        else if (shape == 'diamond') {
          beginShape(TRIANGLES);
          const v = [[0, -1, 0], [0.5, 0, 0], [0, 0, 0.5], [-0.5, 0, 0], [0, 0, -0.5], [0, 1, 0]];
          for (let k = 1; k <= 4; k++) {
            const a = v[k], b = v[k % 4 + 1];
            for (const tip of [v[0], v[5]]) {
              const nrm = [(a[0] + b[0] + tip[0]), (a[1] + b[1] + tip[1]), (a[2] + b[2] + tip[2])];
              normal(...nrm);
              vertex(...tip); vertex(...a); vertex(...b);
            }
          }
          endShape();
        } else box(1);
        pop();
      }));
      return [build(0), build(1)];
    });
    push();
    if (p.grid) translate(0, Math.sin(stageCtx.t * 0.8) * 30, 0);
    else rotateZ(Math.sin(stageCtx.t * 0.05) * 0.2);
    m.forEach((mesh, parity) => {
      const base = parity ? stageCtx.B : stageCtx.A;
      const glow = Math.min(1.2, lightLevel(parity ? 3 : 2));
      drawMesh(mesh, scaled(base, 0.6 + 0.5 * glow), { rim: 1, gloss: 0.7, emissive: 0.15 + 0.45 * glow, fog: 0.8, fogFar: 7500 });
    });
    pop();
  },

  // Wavy curtains of light across the sky.
  ribbons(p, key) {
    const n = p.n || 3, height = p.height || 700;
    const strip = (h0, h1) => buildGeometry(() => {
      beginShape(TRIANGLES);
      normal(0, 0, 1);
      const seg = 60, w = 16000;
      const y = (x) => Math.sin(x / 1300) * 250, z = (x) => Math.sin(x / 2100) * 600;
      for (let i = 0; i < seg; i++) {
        const x0 = -w / 2 + (i / seg) * w, x1 = -w / 2 + ((i + 1) / seg) * w;
        vertex(x0, y(x0) + h0, z(x0)); vertex(x1, y(x1) + h0, z(x1)); vertex(x1, y(x1) + h1, z(x1));
        vertex(x0, y(x0) + h0, z(x0)); vertex(x1, y(x1) + h1, z(x1)); vertex(x0, y(x0) + h1, z(x0));
      }
      endShape();
    });
    const m = piecesMeshes(key, () => ({ curtain: strip(0, height), edge: strip(height - 30, height) }));
    blendMode(ADD);
    drawingContext.depthMask(false);
    for (let i = 0; i < n; i++) {
      const group = i % 2 ? 3 : 2;
      push();
      translate(Math.sin(stageCtx.t * 0.15 + i) * 600, (p.y == null ? -1500 : p.y) - i * 300, (p.z || -6000) - i * 500);
      drawMesh(m.curtain, lit(group, 0.3, i), { emissive: 1, fog: 0 });
      drawMesh(m.edge, lit(group, 0.7, i, 0.4), { emissive: 1, fog: 0 });
      pop();
    }
    drawingContext.depthMask(true);
    blendMode(BLEND);
  },

  // Bare branching trees on both sides, as silhouettes against the haze.
  trees(p, key) {
    const m = piecesMeshes(key, () => {
      randomSeed(p.seed || 6);
      const branch = (len, w, depth) => {
        box(w, len, w);
        if (depth == 0) return;
        for (const s of [-1, 1]) {
          push();
          translate(0, -len * 0.3, 0);
          rotateZ(s * random(0.4, 0.8));
          rotateY(random(TWO_PI));
          translate(0, -len * 0.3, 0);
          branch(len * 0.62, w * 0.6, depth - 1);
          pop();
        }
      };
      return buildGeometry(() => {
        for (let i = 0; i < (p.n || 28); i++) {
          const h = random(700, 1500);
          push();
          translate(sideOf(i) * random(700, 3400), FLOOR_Y - h / 2, random(-6500, -700));
          branch(h, random(28, 50), 3);
          pop();
        }
      });
    });
    drawMesh(m, [12, 10, 18], { rim: 0.4, fog: 0.8, fogFar: 7000 });
  },

  // Video walls beside the track, flashing with the side lights.
  screens(p) {
    const n = p.n || 2;
    for (let k = 0; k < n; k++) {
      for (const side of [-1, 1]) {
        push();
        translate(side * (900 + k * 150), -380, -1500 - k * 1500);
        rotateY(-side * 0.55);
        push(); translate(0, 0, -12); scale(760, 470, 16);
        drawMesh('box', [18, 18, 28], { rim: 0.5, fog: 0.9 }); pop();
        scale(720, 430, 1);
        drawMesh('plane', lit(sideGroup(side), 0.9, k, 0.15), {
          emissive: 1, fog: 0.6, grid: [1, 1 / 24, 0.012, -0.5], gridColor: [255, 255, 255],
        });
        pop();
      }
    }
  },

  // Blocks that jump to new places on every beat.
  glitch(p) {
    const n = p.n || 14, beat = Math.floor(stageCtx.beat);
    const rand = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < n; i++) {
      const side = sideOf(i), jump = rand(i, beat);
      push();
      translate(side * (650 + rand(i, 1) * 1800 + (jump - 0.5) * 300), -900 + rand(i, 2) * 1200, -1200 - rand(i, 3) * 5000);
      scale(80 + rand(i, 4) * 500, 20 + rand(i, 5) * 160 * (jump > 0.8 ? 3 : 1), 60);
      drawMesh('box', jump < 0.15 ? [20, 20, 30] : lit(sideGroup(side), 1, i), { emissive: 1, fog: 0.5, fogFar: 8000 });
      pop();
    }
  },

  // Light bars woven along both side walls: rows run along the track, columns cross them.
  strips(p, key) {
    const rows = p.rows || 0, cols = p.cols || 0;
    const m = piecesMeshes(key, () => {
      const build = (side, parity) => buildGeometry(() => {
        for (let r = 0; r < rows; r++) if (r % 2 == parity) { push(); translate(side * 860, -1100 + r * 260, -3900); box(8, 10, 6000); pop(); }
        for (let c = 0; c < cols; c++) if (c % 2 == parity) { push(); translate(side * 880, -500, -1000 - c * 420); box(8, 2000, 10); pop(); }
      });
      return [[build(-1, 0), build(-1, 1)], [build(1, 0), build(1, 1)]];
    });
    m.forEach((pair, s) => pair.forEach((mesh, parity) => {
      drawMesh(mesh, lit(sideGroup(s ? 1 : -1), 1, parity), { emissive: 1, fog: 0.5, fogFar: 8000 });
    }));
  },

  // A low ceiling of light tubes over the track.
  ceiling(p, key) {
    const m = piecesMeshes(key, () => [0, 1].map((parity) => buildGeometry(() => {
      for (let i = parity; i < 14; i += 2) { push(); translate(0, -520, -800 - i * 450); box(1300, 8, 30); pop(); }
    })));
    push(); translate(0, -560, -3500); rotateX(HALF_PI); scale(1500, 6000, 1);
    drawMesh('plane', [14, 14, 22], { fog: 0.9 }); pop();
    drawMesh(m[0], lit(0, 1, 0, 0.3), { emissive: 1, fog: 0.5 });
    drawMesh(m[1], lit(1, 1, 1, 0.3), { emissive: 1, fog: 0.5 });
  },

  // Spokes turning around the far end of the track, in two counter-rotating layers.
  petals(p, key) {
    const m = piecesMeshes(key, () => [0, 1].map((parity) => buildGeometry(() => {
      for (let i = parity; i < 16; i += 2) {
        push(); rotateZ((i / 16) * TWO_PI); translate(0.55, 0, 0); box(0.9, 0.04, 0.02); pop();
      }
    })));
    for (const [k, size, dir] of [[0, 2600, 1], [1, 1500, -1]]) {
      push();
      translate(0, -100, -4200 + k * 600);
      rotateZ(dir * (stageCtx.t * 0.15 + stageCtx.lights.spin));
      scale(size);
      drawMesh(m[0], lit(1, 1, k), { emissive: 1, fog: 0.4, fogFar: 9000 });
      drawMesh(m[1], lit(4, 1, k + 1, 0.3), { emissive: 1, fog: 0.4, fogFar: 9000 });
      pop();
    }
  },

  // Columns of fire beside the track that shoot up with the side lights.
  flames(p) {
    const n = p.n || 3;
    blendMode(ADD);
    for (let k = 0; k < n; k++) {
      for (const side of [-1, 1]) {
        const level = Math.min(1.5, lightLevel(sideGroup(side)));
        const h = 150 + 800 * level;
        push();
        translate(side * (700 + k * 120), FLOOR_Y - h / 2, -1200 - k * 1100);
        scale(70, h, 70);
        drawMesh('box', lit(sideGroup(side), 0.9, k, 0.35), { emissive: 1, fog: 0.5 });
        scale(3, 1.05, 3);
        drawMesh('box', lit(sideGroup(side), 0.15, k), { emissive: 1, fog: 0.5 });
        pop();
      }
    }
    blendMode(BLEND);
  },
};

// Draws the active stage's set pieces.
function drawStage(stage, ctx) {
  stageCtx = ctx;
  // The ground first, so see-through lights drawn later blend over it.
  const order = stage.pieces.map((piece, i) => [piece, i]).sort((a, b) => (b[0][0] == 'floor') - (a[0][0] == 'floor'));
  for (const [[type, params], i] of order) PIECES[type](params || {}, `${stage.id}:${i}`);
}
