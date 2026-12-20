const KEEP_PER_BOARD = 100;
const MAX_POINTS_PER_NOTE = 130 * 8; // best cut (100 swing + 30 accuracy) at the 8x combo cap

const { createJsonStore } = require('./jsonstore');

function createScores(opts) {
  const store = createJsonStore({ ...opts, label: 'leaderboards' });

  const key = (song, difficulty) => `${song}/${difficulty}`;

  async function top(song, difficulty, limit = 10) {
    const boards = await store.read();
    return (boards[key(song, difficulty)] || []).slice(0, limit).map(({ name, score, hit, notes, at }) => ({ name, score, hit, notes, at }));
  }

  // Keeps each player's best run per song and difficulty.
  async function submit({ song, difficulty, user, score, hit, notes }) {
    const boards = await store.read();
    const board = (boards[key(song, difficulty)] ||= []);
    const existing = board.find((e) => e.id === user.id);
    if (existing && existing.score >= score) return { improved: false, best: existing.score };
    const entry = { id: user.id, name: user.name, score, hit, notes, at: new Date().toISOString() };
    if (existing) board.splice(board.indexOf(existing), 1);
    board.push(entry);
    board.sort((a, b) => b.score - a.score);
    board.length = Math.min(board.length, KEEP_PER_BOARD);
    store.changed();
    return { improved: true, best: score };
  }

  return { top, submit, flush: store.flush };
}

function validateRun(body) {
  const { song, difficulty, score, hit, notes } = body || {};
  const isCount = (n) => Number.isInteger(n) && n >= 0;
  if (typeof song !== 'string' || typeof difficulty !== 'string') return 'song and difficulty are required';
  if (!isCount(score) || !isCount(hit) || !isCount(notes)) return 'score, hit and notes must be whole numbers';
  if (notes > 100000 || hit > notes) return 'hit cannot be more than notes';
  // shortcut: the client reports its own score, so this only rejects impossible numbers, not cheating.
  if (score > hit * MAX_POINTS_PER_NOTE) return 'score is higher than possible';
  return null;
}

module.exports = { createScores, validateRun };
