const KEEP_PER_BOARD = 100;
const MAX_POINTS_PER_NOTE = 130 * 8; // best cut (100 swing + 30 accuracy) at the 8x combo cap

// shortcut: leaderboards live in one JSON file in Dropbox, written by one server process.
// Last write wins, so move to a real database before running more than one instance.
function createScores({ dbx, path, log, saveDelayMs = 2000, retryDelayMs = 30000 }) {
  let boards = {};
  let saveTimer = null;
  let saving = Promise.resolve();

  let loading = null;
  let loaded = false;

  // Never start from empty after a failed read, or the next save would wipe the saved scores.
  function ensureLoaded() {
    if (loaded) return Promise.resolve();
    loading ||= (async () => {
      try {
        const res = await dbx.filesDownload({ path });
        boards = JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
      } catch (err) {
        const summary = err && err.error && err.error.error_summary;
        if (!(summary && summary.startsWith('path/not_found'))) {
          log.error('could not load scores', { error: err.message });
          throw Object.assign(new Error('Leaderboards are unavailable right now'), { status: 503, expose: true });
        }
        boards = {};
      }
      loaded = true;
    })().finally(() => { loading = null; });
    return loading;
  }
  ensureLoaded().catch(() => {});

  function save() {
    const contents = JSON.stringify(boards);
    saving = saving
      .then(() => dbx.filesUpload({ path, contents, mode: { '.tag': 'overwrite' } }))
      .catch((err) => {
        log.error('could not save scores, will retry', { error: err.message });
        scheduleSave(retryDelayMs);
      });
    return saving;
  }

  function scheduleSave(delay = saveDelayMs) {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, delay);
  }

  async function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); }
    await saving;
  }

  const key = (song, difficulty) => `${song}/${difficulty}`;

  async function top(song, difficulty, limit = 10) {
    await ensureLoaded();
    return (boards[key(song, difficulty)] || []).slice(0, limit).map(({ name, score, hit, notes, at }) => ({ name, score, hit, notes, at }));
  }

  // Keeps each player's best run per song and difficulty.
  async function submit({ song, difficulty, user, score, hit, notes }) {
    await ensureLoaded();
    const board = (boards[key(song, difficulty)] ||= []);
    const existing = board.find((e) => e.id === user.id);
    if (existing && existing.score >= score) return { improved: false, best: existing.score };
    const entry = { id: user.id, name: user.name, score, hit, notes, at: new Date().toISOString() };
    if (existing) board.splice(board.indexOf(existing), 1);
    board.push(entry);
    board.sort((a, b) => b.score - a.score);
    board.length = Math.min(board.length, KEEP_PER_BOARD);
    scheduleSave();
    return { improved: true, best: score };
  }

  return { top, submit, flush };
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
