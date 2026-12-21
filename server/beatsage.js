// Makes a one-saber map for a player's own audio file with Beat Sage (beatsage.com). Its create and status
// calls don't allow other sites' pages, so they pass through here; the finished zip does, so browsers fetch it themselves.
const API = 'https://beatsage.com';
const JOB_ID = /^[0-9a-f]{32}$/;

function createBeatsage({ fetchImpl = fetch, log }) {
  async function call(path, opts) {
    try {
      const res = await fetchImpl(API + path, opts);
      if (!res.ok) throw new Error('status ' + res.status);
      return await res.json();
    } catch (err) {
      log.error('beatsage call failed', { path, error: err.message });
      return null;
    }
  }

  return {
    isJobId: (id) => JOB_ID.test(id),

    // The job id, or null when Beat Sage can't take the song.
    async create(audio, title, artist) {
      const form = new FormData();
      form.append('audio_file', new Blob([audio]), 'song');
      form.append('audio_metadata_title', title);
      form.append('audio_metadata_artist', artist);
      form.append('difficulties', 'Normal,Hard,Expert,ExpertPlus');
      form.append('modes', 'OneSaber');
      form.append('events', 'DotBlocks,Bombs,Obstacles');
      form.append('environment', 'DefaultEnvironment');
      form.append('system_tag', 'v2');
      const job = await call('/beatsaber_custom_level_create', { method: 'POST', body: form, signal: AbortSignal.timeout(90000) });
      return job && JOB_ID.test(job.id) ? job.id : null;
    },

    // PENDING, LOADING_AUDIO, CREATING_LEVEL, FORMATTING_LEVEL, DONE or an error name; null when unreachable.
    async status(id) {
      const job = await call('/beatsaber_custom_level_heartbeat/' + id, { signal: AbortSignal.timeout(15000) });
      return job && typeof job.status === 'string' ? job.status : null;
    },
  };
}

module.exports = { createBeatsage };
