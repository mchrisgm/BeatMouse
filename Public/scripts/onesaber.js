// Turns a two-saber (Standard) map into one a single blade can play, for songs with no OneSaber difficulty.
// Notes never move in time: they are only dropped, recoloured, turned or shifted sideways.
// Works on readBeatmap()'s shape; seconds(beat) is mapTimer()'s result. No browser globals, so tests load it.

const ONE_SABER = {
  minGap: 0.15, // seconds between swings; faster two-hand streams keep every other note (about 6.5 a second)
  maxSpeed: 1500, // world units a second the blade can travel between notes (a lane is 60, a row 50)
  flowReset: 1, // seconds after which the player has time to reset, so any direction is fine
};

// Swing vectors per cut direction, y up: 0 up, 1 down, 2 left, 3 right, 4 up-left, 5 up-right, 6 down-left, 7 down-right.
const SWING = [[0, 1], [0, -1], [-1, 0], [1, 0], [-1, 1], [1, 1], [-1, -1], [1, -1]];
const OPPOSITE = [1, 0, 3, 2, 7, 6, 5, 4];
const isArrow = (d) => d >= 0 && d < 8;
const SAME_BEAT = 1e-3;

function convertToOneSaber(mapData, seconds, limits = ONE_SABER) {
  // A chain's head is a note too; list it so it takes part, and keep the chain only if its head survives unturned.
  const notes = mapData.notes.map((n) => ({ ...n }));
  for (const chain of mapData.chains || []) {
    let head = notes.find((n) => Math.abs(n.b - chain.b) < SAME_BEAT && n.x == chain.x && n.y == chain.y && n.c == chain.c);
    if (!head) notes.push(head = { b: chain.b, x: chain.x, y: chain.y, c: chain.c, d: chain.d, a: 0 });
    head.chain = chain;
  }
  notes.sort((a, b) => a.b - b.b);

  // Notes on the same beat: two hands, or one hand's stack that a single swing passes through.
  const groups = [];
  for (const n of notes) {
    const last = groups[groups.length - 1];
    if (last && n.b - last[0].b < SAME_BEAT) last.push(n);
    else groups.push([n]);
  }

  const bombAt = new Set((mapData.bombs || []).map((o) => `${o.b.toFixed(3)}|${o.x}|${o.y}`));
  const kept = [];
  let prev = null; // { t, x, y, swing: [x, y] or null }
  for (const group of groups) {
    const t = seconds(group[0].b);
    const gap = prev ? t - prev.t : Infinity;
    if (gap < limits.minGap) continue; // thin the stream
    const swing = gap > limits.flowReset ? null : prev && prev.swing;

    // Keep the hand whose note flows best from the last swing, then the closest one.
    const fit = (n) => (!swing || !isArrow(n.d) ? 0 : dot(SWING[n.d], swing) < 0 ? 0 : 1);
    const dist = (n) => (prev ? Math.hypot((n.x - prev.x) * 60, (n.y - prev.y) * 50) : 0);
    const best = group.reduce((a, b) => (fit(b) < fit(a) || fit(b) == fit(a) && dist(b) < dist(a) ? b : a));
    const stack = group.filter((n) => n.c == best.c);

    // Out of reach: slide the stack sideways toward the last note, else drop it.
    if (prev) {
      const reach = gap * limits.maxSpeed;
      let shift = 0;
      while (Math.hypot((best.x + shift - prev.x) * 60, (best.y - prev.y) * 50) > reach && Math.abs(prev.x - best.x - shift) >= 1) {
        shift += Math.sign(prev.x - best.x - shift);
      }
      if (Math.hypot((best.x + shift - prev.x) * 60, (best.y - prev.y) * 50) > reach) continue;
      if (shift && stack.some((n) => bombAt.has(`${n.b.toFixed(3)}|${n.x + shift}|${n.y}`))) continue;
      for (const n of stack) n.x += shift;
    }

    // Swing flow: one hand goes down then up. Flip an arrow that would need a reset, and turn a sideways one
    // 45 degrees back against the last swing.
    const arrow = stack.find((n) => isArrow(n.d));
    let d = arrow ? arrow.d : 8;
    if (arrow && swing) {
      const along = dot(SWING[d], swing);
      if (along > 0) d = OPPOSITE[d];
      else if (along == 0) d = direction(SWING[d][0] - swing[0], SWING[d][1] - swing[1]);
    }
    for (const n of stack) {
      if (isArrow(n.d) || d == 8) n.d = d;
      n.c = 1;
    }
    // After a dot the player still swings, most naturally the opposite way.
    const next = isArrow(d) ? SWING[d] : swing ? [-swing[0], -swing[1]] : null;
    prev = { t, x: best.x, y: best.y, swing: next };
    kept.push(...stack);
  }

  // Every head stays as a note (generateNotes matches chains to them); its links stay only if the head kept its place and arrow.
  const chains = [];
  const outNotes = kept.map(({ chain, ...note }) => {
    if (chain && note.d == chain.d && note.x == chain.x) chains.push({ ...chain, c: 1 });
    return note;
  });
  return { ...mapData, notes: outNotes, chains };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const direction = (x, y) => SWING.findIndex((v) => v[0] == Math.sign(x) && v[1] == Math.sign(y));

if (typeof module != 'undefined') module.exports = { convertToOneSaber, ONE_SABER };
