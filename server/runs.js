// Server-checked scores. The browser can be edited, so it never reports a score: it asks for a signed
// ticket when a run starts, then sends a log of what happened to each note. The server replays that log
// against its own copy of the map and works the score out itself.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { readInfo, readBeatmap, mapTimer, scoringNotes } = require('../Public/scripts/mapformat.js');
const { MAX_COMBO_MULTIPLIER, judgeCut, perfectPoints, noteHeading, scoreMultiplier, songSpeed, modifiedConfig, modifiedHeading, nextEnergy } = require('../Public/scripts/scoring.js');
const { CONFIG } = require('../Public/scripts/config.js');
const { createBeatsaver, isBeatsaverSong } = require('./beatsaver');

const MISS = -1, BREAK = -2;
const SAME_NOTE = 1e-3; // the log rounds times to 0.1 ms
// Notes are cut up to 0.15 s early and missed 0.25 s late, so the log can run this far out of time order.
const ORDER_SLACK = 0.5;
const TICKET_TTL = '3h';
// A guest's run waits in their browser until they log in, then counts for the first account that sends it.
const GUEST = { id: 'guest' };
const GUEST_TICKET_TTL = '7d';
// Leeway for audio start-up and latency, so a run can't finish sooner than its last note minus this.
const START_SLACK_SECONDS = 3;

// What a run is checked against: each scoring note's time, kind and direction.
const toNotes = (mapData, seconds) => scoringNotes(mapData, seconds).map((n) => ({ t: n.t, link: n.link, heading: n.link ? null : noteHeading(n.d, n.a) }));

function createRuns({ catalog, dbx, secret, log, fetchImpl }) {
  const beatsaver = createBeatsaver({ fetchImpl, toNotes });
  const charts = new Map(); // "song/difficulty" -> { revs, notes }

  async function download(song, file) {
    const entry = catalog.getFile(song, file);
    if (!entry) return null;
    const res = await dbx.filesDownload({ path: entry.path });
    return JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
  }

  // The scoring notes of one difficulty, as the game builds them. Cached until a file changes.
  async function chart(songName, difficulty) {
    const song = catalog.getSong(songName);
    const infoName = song && [...song.files.keys()].find((f) => f.toLowerCase() === 'info.dat');
    if (!infoName) return null;
    const key = `${songName}/${difficulty}`;
    const revsOf = (files) => files.map((f) => (catalog.getFile(songName, f) || {}).rev).join('|');
    const cached = charts.get(key);
    if (cached && cached.revs === revsOf(cached.files)) return cached;
    const info = readInfo(await download(songName, infoName));
    const diff = info.difficulties.find((d) => d.id === difficulty);
    if (!diff) return null;
    const mapData = readBeatmap(await download(songName, diff.file));
    const audioData = info.audioDataFilename ? await download(songName, info.audioDataFilename).catch(() => null) : null;
    const notes = toNotes(mapData, mapTimer(info.bpm, mapData.bpmEvents, audioData));
    const files = [infoName, diff.file, info.audioDataFilename].filter(Boolean);
    const result = { files, revs: revsOf(files), notes };
    if (charts.size > 200) charts.clear();
    charts.set(key, result);
    return result;
  }

  const notesOf = async (song, difficulty, hash) => (isBeatsaverSong(song) ? beatsaver.notes(hash, difficulty) : ((await chart(song, difficulty)) || {}).notes);

  // hash names the zip of a BeatSaver map; our own songs have none.
  async function start(user, songName, difficulty, modifiers, hash) {
    const iat = Math.floor(Date.now() / 1000); // the song is already playing while a BeatSaver map is fetched below
    if (isBeatsaverSong(songName) && !(await beatsaver.isCurrent(songName, hash))) return null;
    if (!(await notesOf(songName, difficulty, hash))) return null;
    return jwt.sign({ song: songName, difficulty, modifiers, hash, iat }, secret,
      { subject: user.id, expiresIn: user === GUEST ? GUEST_TICKET_TTL : TICKET_TTL, audience: 'run', jwtid: crypto.randomUUID() });
  }

  // Returns { error } or { song, difficulty, score, max, hit, notes }, plus guestRun: the ticket's id when a guest played it.
  async function check(user, ticket, events) {
    let run;
    try {
      run = jwt.verify(String(ticket), secret, { audience: 'run' });
    } catch {
      return { error: 'Run ticket is missing or expired' };
    }
    if (run.sub !== user.id && run.sub !== GUEST.id) return { error: 'Run ticket belongs to someone else' };
    const chartNotes = await notesOf(run.song, run.difficulty, run.hash);
    if (!chartNotes) return { error: 'Unknown song' };
    const modifiers = run.modifiers || [];
    const notes = chartNotes.map((n) => ({ ...n, heading: modifiedHeading(n.heading, modifiers) }));
    const result = replay(notes, events, modifiedConfig(modifiers, CONFIG), modifiers);
    if (result.error) return result;
    for (const k of ['score', 'max']) result[k] = Math.floor(result[k] * scoreMultiplier(modifiers, CONFIG));
    const end = notes.length ? notes[notes.length - 1].t : 0;
    if (Date.now() / 1000 - run.iat < end / songSpeed(modifiers, CONFIG) - START_SLACK_SECONDS) {
      log.warn('score rejected: run finished too fast', { userId: user.id, song: run.song });
      return { error: 'Run finished faster than the song' };
    }
    return { song: run.song, difficulty: run.difficulty, ...result, ...(run.sub === GUEST.id && { guestRun: run.jti }) };
  }

  return { start, check };
}

// Replays a run log. Every note must show up exactly once, as a cut or a miss ([time, -1]); [time, -2] is
// a combo break from a bomb or a wall. A cut [time, points, cutTime, u, v, heading, before, after] is judged again
// with the server's CONFIG (timing window, hitbox, cut angle, points), so a run played with edited
// settings fails. A run whose energy runs out failed the song, so it isn't ranked. Returns { error }
// or { score, max, hit, notes }, max being the score of a perfect run.
function replay(notes, events, config = CONFIG, modifiers = []) {
  if (!Array.isArray(events) || events.length > notes.length * 2 + 1000) return { error: 'Bad run log' };
  const used = new Uint8Array(notes.length);
  let score = 0, max = 0, hit = 0, combo = 0, latest = -Infinity, seen = 0, energy = config.energyStart;
  for (const e of events) {
    if (!Array.isArray(e) || !e.every(Number.isFinite) || !Number.isInteger(e[1])) return { error: 'Bad run log' };
    const [t, points] = e;
    const isBreak = points === BREAK && e.length === 2;
    if (isBreak || points >= MISS) energy = nextEnergy(energy, points, modifiers, config);
    if (energy <= 0) return { error: 'The song was failed' };
    if (isBreak) { combo = 0; continue; }
    const isMiss = points === MISS && e.length === 2;
    if (!isMiss && (points < 0 || e.length !== 8)) return { error: 'Bad run log' };
    const i = closestUnused(notes, used, t);
    if (i < 0) return { error: 'Run log does not match the map' };
    if (t < latest - ORDER_SLACK) return { error: 'Run log is out of order' };
    latest = Math.max(latest, t);
    used[i] = 1;
    max += perfectPoints(notes[i].link, ++seen, config);
    if (isMiss) { combo = 0; continue; }
    const [, , cutTime, u, v, heading, before, after] = e;
    const judged = judgeCut(notes[i], { t: cutTime, u, v, heading, before, after }, config);
    if (judged === null) return { error: 'A cut in the run log is outside the hitbox, timing window or cut angle' };
    if (judged !== points) return { error: 'A cut in the run log scored the wrong points' };
    combo++;
    hit++;
    score += points * Math.min(combo, MAX_COMBO_MULTIPLIER);
  }
  if (seen !== notes.length) return { error: 'Run log is incomplete' };
  return { score, max, hit, notes: notes.length };
}

// Notes are sorted by time; finds the nearest not-yet-used one within SAME_NOTE of t.
function closestUnused(notes, used, t) {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].t < t - SAME_NOTE) lo = mid + 1; else hi = mid;
  }
  let best = -1;
  for (let i = lo; i < notes.length && notes[i].t <= t + SAME_NOTE; i++) {
    if (!used[i] && (best < 0 || Math.abs(notes[i].t - t) < Math.abs(notes[best].t - t))) best = i;
  }
  return best;
}

module.exports = { createRuns, replay, GUEST };
