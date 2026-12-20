// One JSON object kept in memory and saved to a Dropbox file shortly after each change.
// shortcut: one file written by one server process. Last write wins, so move to a real
// database before running more than one instance.
function createJsonStore({ dbx, path, log, label, saveDelayMs = 2000, retryDelayMs = 30000 }) {
  let data = {};
  let saveTimer = null;
  let saving = Promise.resolve();
  let loading = null;
  let loaded = false;

  // Never start from empty after a failed read, or the next save would wipe the saved file.
  function ensureLoaded() {
    if (loaded) return Promise.resolve();
    loading ||= (async () => {
      try {
        const res = await dbx.filesDownload({ path });
        data = JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
      } catch (err) {
        const summary = err && err.error && err.error.error_summary;
        if (!(summary && summary.startsWith('path/not_found'))) {
          log.error(`could not load ${label}`, { error: err.message });
          throw Object.assign(new Error(`${label[0].toUpperCase()}${label.slice(1)} are unavailable right now`), { status: 503, expose: true });
        }
        data = {};
      }
      loaded = true;
    })().finally(() => { loading = null; });
    return loading;
  }
  ensureLoaded().catch(() => {});

  function save() {
    const contents = JSON.stringify(data);
    saving = saving
      .then(() => dbx.filesUpload({ path, contents, mode: { '.tag': 'overwrite' } }))
      .catch((err) => {
        log.error(`could not save ${label}, will retry`, { error: err.message });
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

  // Resolves to the loaded object; call changed() after editing it.
  const read = async () => { await ensureLoaded(); return data; };

  return { read, changed: () => scheduleSave(), flush };
}

module.exports = { createJsonStore };
