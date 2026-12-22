const KEEP_PER_BOARD = 100;

const { createJsonStore } = require('./jsonstore');

function createScores(opts) {
  const store = createJsonStore({ ...opts, label: 'leaderboards' });

  // Scores from before cuts were worth 115 points have no max; they are on another scale, so they are dropped.
  let cleared = false;
  async function read() {
    const boards = await store.read();
    if (!cleared) for (const name of Object.keys(boards)) boards[name] = boards[name].filter((e) => e.max);
    cleared = true;
    return boards;
  }

  const key = (song, difficulty) => `${song}/${difficulty}`;

  async function top(song, difficulty, limit = 10) {
    const boards = await read();
    return (boards[key(song, difficulty)] || []).slice(0, limit).map(({ name, score, hit, notes, at }) => ({ name, score, hit, notes, at }));
  }

  // Same, with player ids, for admins removing a cheated score.
  async function topWithIds(song, difficulty) {
    const boards = await read();
    return (boards[key(song, difficulty)] || []).map(({ id, name, score, at }) => ({ id, name, score, at }));
  }

  // Keeps each player's best run per song and difficulty.
  async function submit({ song, difficulty, user, score, max, hit, notes }) {
    const boards = await read();
    const board = (boards[key(song, difficulty)] ||= []);
    const existing = board.find((e) => e.id === user.id);
    if (existing && existing.score >= score) return { improved: false, best: existing.score };
    const entry = { id: user.id, name: user.name, score, max, hit, notes, at: new Date().toISOString() };
    if (existing) board.splice(board.indexOf(existing), 1);
    board.push(entry);
    board.sort((a, b) => b.score - a.score);
    board.length = Math.min(board.length, KEEP_PER_BOARD);
    store.changed();
    return { improved: true, best: score };
  }

  // A guest's run belongs to the first account that sends it. True when that is this one.
  // shortcut: kept in memory, fine for the one local server this store is for; db.js saves it.
  const guestRuns = new Map();
  async function claimGuestRun(run, userId) {
    if (!guestRuns.has(run)) guestRuns.set(run, userId);
    return guestRuns.get(run) === userId;
  }

  // Puts a player's new name on the scores they already have.
  async function rename(userId, name) {
    for (const board of Object.values(await read())) for (const e of board) if (e.id === userId) e.name = name;
    store.changed();
  }

  async function rank(song, difficulty, userId) {
    const board = (await read())[key(song, difficulty)] || [];
    const i = board.findIndex((e) => e.id === userId);
    return i < 0 ? null : { rank: i + 1, score: board[i].score };
  }

  async function ofUser(userId) {
    const out = [];
    for (const [name, board] of Object.entries(await read())) {
      const e = board.find((entry) => entry.id === userId);
      const cut = name.lastIndexOf('/');
      if (e) out.push({ song: name.slice(0, cut), difficulty: name.slice(cut + 1), score: e.score, max: e.max, hit: e.hit, notes: e.notes });
    }
    return out;
  }

  // Admin clean-up: drops one player's entry from a board.
  async function remove(song, difficulty, userId) {
    const boards = await read();
    const board = boards[key(song, difficulty)] || [];
    const i = board.findIndex((e) => e.id === userId);
    if (i < 0) return false;
    board.splice(i, 1);
    store.changed();
    return true;
  }

  // Account deletion: drops the player from every board.
  async function removeUser(userId) {
    const boards = await read();
    for (const board of Object.values(boards)) {
      const i = board.findIndex((e) => e.id === userId);
      if (i >= 0) board.splice(i, 1);
    }
    store.changed();
  }

  return { top, topWithIds, rank, ofUser, submit, claimGuestRun, rename, remove, removeUser, flush: store.flush };
}

module.exports = { createScores };
