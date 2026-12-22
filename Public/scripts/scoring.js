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
// from its centre, screen axes), the swing heading in radians, and how far the swing reached before and after
// the note's middle, in cube sizes.
// Rounded so the game scores exactly the numbers the server will see.
const round = (v, step) => Math.round(v / step) * step;
function roundCut({ t, u, v, heading, before, after }) {
  return { t: round(t, 1e-4), u: round(u, 1e-4), v: round(v, 1e-4), heading: round(heading, 1e-4), before: round(before, 1e-3), after: round(after, 1e-3) };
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
  if (note.link) return config.linkPoints; // links score a flat amount, as in the original game
  const share = (reached, needed) => Math.min(1, Math.max(0, reached / needed));
  return Math.round(config.preSwingPoints * share(cut.before, config.preSwingLength))
    + Math.round(config.followPoints * share(cut.after, config.followLength))
    + Math.round(config.centerPoints * centered(cut.heading, cut.u / box, cut.v / box));
}

// 1 for a cut through the note's middle, down to 0 at the hitbox's edge: how far the line of the cut passes
// from the centre, in hitbox half sizes.
const centered = (heading, x, y) => Math.max(0, 1 - Math.abs(-Math.sin(heading) * x + Math.cos(heading) * y));

const MAX_COMBO_MULTIPLIER = 8;

// What the nth note of a run is worth when it and every note before it are cut perfectly.
const perfectPoints = (link, n, config) =>
  (link ? config.linkPoints : config.preSwingPoints + config.followPoints + config.centerPoints) * Math.min(n, MAX_COMBO_MULTIPLIER);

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
  const change = points >= 0 ? config.energyPerCut : -config.energyPerMiss;
  return Math.max(0, Math.min(100, energy + change));
}

function modifiedHeading(heading, modifiers) {
  if (heading == null || modifiers.includes('dots')) return null;
  return modifiers.includes('mirror') ? Math.PI - heading : heading;
}

if (typeof module != 'undefined') module.exports = { MAX_COMBO_MULTIPLIER, judgeCut, perfectPoints, roundCut, noteHeading, validModifiers, scoreMultiplier, songSpeed, modifiedConfig, modifiedHeading, nextEnergy };
