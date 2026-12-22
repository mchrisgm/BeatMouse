// How a cut is judged and scored. The game and the server's score check both run this file, each with its
// own CONFIG, so a run played with an edited hitbox, timing window or cut angle fails on the server.
// Plain functions with no browser globals.

// Screen headings (y points down) of each cut direction: 0 up, 1 down, 2 left, 3 right, 4 up-left, 5 up-right,
// 6 down-left, 7 down-right. 8 (dot) has none.
const CUT_HEADINGS = [-Math.PI / 2, Math.PI / 2, Math.PI, 0, -3 * Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, Math.PI / 4];
const CUT_EPSILON = 1e-3; // covers the rounding in roundCut

// angle is the map's extra counter-clockwise turn in degrees; counter-clockwise on screen is a smaller heading.
function noteHeading(cutDirection, angle) {
  return cutDirection in CUT_HEADINGS ? CUT_HEADINGS[cutDirection] - (angle || 0) * Math.PI / 180 : null;
}

// A cut as the run log carries it: song time t, where the blade crossed the note (u, v, in half cube sizes
// from its centre, screen axes), the swing heading in radians and the swing speed.
// Rounded so the game scores exactly the numbers the server will see.
const round = (v, step) => Math.round(v / step) * step;
function roundCut({ t, u, v, heading, speed }) {
  return { t: round(t, 1e-4), u: round(u, 1e-4), v: round(v, 1e-4), heading: round(heading, 1e-4), speed: round(speed, 0.1) };
}

// Points for a cut on note { t, heading, link }, or null when the cut doesn't count under these settings.
function judgeCut(note, cut, config) {
  const dt = cut.t - note.t;
  if (dt < -config.hitEarlySeconds - CUT_EPSILON || dt > config.hitLateSeconds + CUT_EPSILON) return null;
  const box = config.hitboxScale;
  if (Math.abs(cut.u) > box + CUT_EPSILON || Math.abs(cut.v) > box + CUT_EPSILON) return null;
  if (note.heading != null) {
    const off = Math.abs((((cut.heading - note.heading) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    if (off > config.cutAngleDegrees * Math.PI / 180 + CUT_EPSILON) return null;
  }
  if (note.link) return 20; // links score a flat amount, as in the original game
  const swing = Math.min(100, Math.max(0, (cut.speed / config.fullSwingSpeed) * 100));
  return Math.floor(Math.min(130, swing + accuracyPoints(note.heading, cut.u / box, cut.v / box)));
}

// Up to 30 for cutting through the middle: how far the cut point sits from the line through the note's
// centre along its arrow, in hitbox half sizes. Dots get none, as before.
function accuracyPoints(heading, x, y) {
  if (heading == null) return 0;
  const offLine = Math.abs(-Math.sin(heading) * x + Math.cos(heading) * y);
  return 30 * Math.max(0, 1 - offLine);
}

// ---- gameplay modifiers: a list of CONFIG.scoreMultipliers names ----

// Pairs that contradict each other, or would pay twice for the same thing.
const MODIFIER_CLASHES = [['noFail', 'oneLife'], ['dots', 'vanish'], ['ghost', 'vanish'], ['slow', 'fast'], ['slow', 'faster'], ['fast', 'faster'],
  ['bigHitbox', 'strict'], ['bigHitbox', 'smallNotes']];
const clashesWith = (name) => MODIFIER_CLASHES.filter((pair) => pair.includes(name)).map(([a, b]) => (a == name ? b : a));

function validModifiers(list, config) {
  return Array.isArray(list) && new Set(list).size == list.length
    && list.every((m) => typeof m == 'string' && Object.hasOwn(config.scoreMultipliers, m) && !clashesWith(m).some((c) => list.includes(c)));
}

// Rounded to two decimals, so the number on screen is exactly the one applied.
const scoreMultiplier = (modifiers, config) => Math.round(modifiers.reduce((x, m) => x * config.scoreMultipliers[m], 1) * 100) / 100;

const songSpeed = (modifiers, config) => (modifiers.includes('slow') ? config.slowSpeed : modifiers.includes('fast') ? config.fastSpeed
  : modifiers.includes('faster') ? config.fasterSpeed : 1);

// CONFIG as a run with these modifiers plays it.
function modifiedConfig(modifiers, config) {
  const out = { ...config };
  if (modifiers.includes('bigHitbox')) out.hitboxScale = config.bigHitboxScale;
  if (modifiers.includes('strict')) { out.hitboxScale = config.strictHitboxScale; out.cutAngleDegrees = config.strictCutAngleDegrees; }
  if (modifiers.includes('smallNotes')) out.noteSize = config.smallNoteSize;
  if (modifiers.includes('late')) out.noteAhead = config.lateNoteAhead;
  return out;
}

// Energy after one run log entry: points for a cut, -1 for a miss, -2 for a bomb or a wall. At 0 the song is failed.
// With One life only a miss counts, and the first one takes it all.
function nextEnergy(energy, points, modifiers, config) {
  if (modifiers.includes('noFail')) return energy;
  if (modifiers.includes('oneLife')) return points == -1 ? 0 : energy;
  const change = points > 0 ? config.energyPerCut : points < 0 ? -config.energyPerMiss : 0;
  return Math.max(0, Math.min(100, energy + change));
}

function modifiedHeading(heading, modifiers) {
  if (heading == null || modifiers.includes('dots')) return null;
  return modifiers.includes('mirror') ? Math.PI - heading : heading;
}

if (typeof module != 'undefined') module.exports = { judgeCut, roundCut, noteHeading, validModifiers, scoreMultiplier, songSpeed, modifiedConfig, modifiedHeading, nextEnergy };
