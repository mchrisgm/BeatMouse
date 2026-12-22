// Reads Beat Saber map files into one shape, whatever their version:
// Info.dat v2 and v4, beatmaps v2, v3 and v4, and v4 AudioData (BPM regions).
// Field names follow https://bsmg.wiki/mapping/map-format.html. Times stay in beats; mapTimer() turns them into seconds.
// Plain functions with no browser globals, so the server and the tests load this file too.

// Only one-saber maps are played: they are made for a single blade.
const PLAYABLE_CHARACTERISTICS = ['OneSaber'];
const DIFFICULTY_RANK = { Easy: 1, Normal: 3, Hard: 5, Expert: 7, ExpertPlus: 9 };
// What the game uses when a map leaves NJS at 0.
const DEFAULT_NJS = { Easy: 10, Normal: 10, Hard: 10, Expert: 12, ExpertPlus: 16 };

const num = (v, fallback = 0) => (typeof v == 'number' && isFinite(v) ? v : fallback);

// The id a difficulty is saved and ranked under. OneSaber keeps the bare name, which is what leaderboards used before.
function difficultyId(characteristic, difficulty) {
  return characteristic == 'OneSaber' ? difficulty : `${characteristic} ${difficulty}`;
}

// With convert, a song that has no OneSaber difficulty offers its Standard ones, marked converted, for convertToOneSaber().
function readInfo(dat, { convert = false } = {}) {
  const v4 = String(dat.version || '').startsWith('4');
  let info, raw = [];
  if (v4) {
    const song = dat.song || {}, audio = dat.audio || {};
    const mappers = new Set();
    for (const d of dat.difficultyBeatmaps || []) for (const m of (d.beatmapAuthors || {}).mappers || []) mappers.add(m);
    info = {
      title: song.title || '', subTitle: song.subTitle || '', artist: song.author || '', mapper: [...mappers].join(', '),
      bpm: num(audio.bpm, 120), songFilename: audio.songFilename, coverFilename: dat.coverImageFilename,
      audioDataFilename: audio.audioDataFilename || null,
      previewStart: num(audio.previewStartTime), previewLength: num(audio.previewDuration),
    };
    for (const d of dat.difficultyBeatmaps || []) {
      raw.push({ characteristic: d.characteristic, difficulty: d.difficulty, file: d.beatmapDataFilename,
        njs: d.noteJumpMovementSpeed, offset: d.noteJumpStartBeatOffset, label: (d.customData || {}).difficultyLabel, customData: d.customData });
    }
  } else {
    info = {
      title: dat._songName || '', subTitle: dat._songSubName || '', artist: dat._songAuthorName || '', mapper: dat._levelAuthorName || '',
      bpm: num(dat._beatsPerMinute, 120), songFilename: dat._songFilename, coverFilename: dat._coverImageFilename,
      audioDataFilename: null,
      previewStart: num(dat._previewStartTime), previewLength: num(dat._previewDuration),
    };
    for (const set of dat._difficultyBeatmapSets || []) {
      for (const d of set._difficultyBeatmaps || []) {
        raw.push({ characteristic: set._beatmapCharacteristicName, difficulty: d._difficulty, file: d._beatmapFilename,
          njs: d._noteJumpMovementSpeed, offset: d._noteJumpStartBeatOffset, label: (d._customData || {})._difficultyLabel, customData: d._customData });
      }
    }
  }
  if (!(info.bpm > 0)) info.bpm = 120;

  let playable = raw.filter((d) => PLAYABLE_CHARACTERISTICS.includes(d.characteristic) && d.file);
  if (convert && !playable.length) playable = raw.filter((d) => d.characteristic == 'Standard' && d.file).map((d) => ({ ...d, converted: true }));
  info.difficulties = playable
    .map((d) => {
      const njs = num(d.njs) > 0 ? d.njs : DEFAULT_NJS[d.difficulty] || 10;
      const label = d.label || (d.difficulty == 'ExpertPlus' ? 'Expert+' : d.difficulty);
      return {
        id: difficultyId(d.characteristic, d.difficulty),
        characteristic: d.characteristic,
        difficulty: d.difficulty,
        label,
        file: d.file,
        njs,
        offset: num(d.offset),
        customData: d.customData || null,
        converted: !!d.converted,
      };
    })
    .sort((a, b) => (DIFFICULTY_RANK[a.difficulty] || 0) - (DIFFICULTY_RANK[b.difficulty] || 0));
  return info;
}

// Notes {b,x,y,c,d,a}, bombs {b,x,y}, walls {b,d,x,y,w,h}, chains {b,x,y,c,d,tb,tx,ty,sc,s}, BPM changes {b,m}.
// Arcs are left out: they only join notes that are already in the list and score nothing of their own.
function readBeatmap(dat) {
  const version = String(dat.version || dat._version || '');
  if (Array.isArray(dat._notes) || version.startsWith('2')) return readV2(dat);
  if (Array.isArray(dat.colorNotesData) || version.startsWith('4')) return readV4(dat);
  return readV3(dat);
}

function readV2(dat) {
  const notes = [], bombs = [], obstacles = [], bpmEvents = [];
  for (const n of dat._notes || []) {
    const o = { b: num(n._time), x: num(n._lineIndex), y: num(n._lineLayer) };
    if (n._type == 3) bombs.push(o);
    else if (n._type == 0 || n._type == 1) notes.push({ ...o, c: n._type, d: num(n._cutDirection, 8), a: 0 });
  }
  for (const w of dat._obstacles || []) {
    // 0 full height, 1 crouch, 2 free (has its own layer and height).
    const [y, h] = w._type == 1 ? [2, 3] : w._type == 2 ? [num(w._lineLayer), num(w._height, 5)] : [0, 5];
    obstacles.push({ b: num(w._time), d: num(w._duration), x: num(w._lineIndex), y, w: num(w._width, 1), h });
  }
  for (const e of dat._events || []) if (e._type == 100) bpmEvents.push({ b: num(e._time), m: num(e._floatValue) });
  // Older editors kept BPM changes in custom data instead.
  const custom = dat._customData || {};
  for (const e of custom._BPMChanges || dat._BPMChanges || []) bpmEvents.push({ b: num(e._time), m: num(e._BPM || e._bpm) });
  return { notes, bombs, obstacles, chains: [], bpmEvents };
}

function readV3(dat) {
  return {
    notes: (dat.colorNotes || []).map((n) => ({ b: num(n.b), x: num(n.x), y: num(n.y), c: num(n.c), d: num(n.d), a: num(n.a) })),
    bombs: (dat.bombNotes || []).map((n) => ({ b: num(n.b), x: num(n.x), y: num(n.y) })),
    obstacles: (dat.obstacles || []).map((w) => ({ b: num(w.b), d: num(w.d), x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h) })),
    chains: (dat.burstSliders || []).map((s) => ({ b: num(s.b), x: num(s.x), y: num(s.y), c: num(s.c), d: num(s.d),
      tb: num(s.tb), tx: num(s.tx), ty: num(s.ty), sc: num(s.sc, 1), s: num(s.s, 1) })),
    bpmEvents: (dat.bpmEvents || []).map((e) => ({ b: num(e.b), m: num(e.m) })),
  };
}

// v4 keeps the beat in one list and the rest in a shared data list that `i` points into.
function readV4(dat) {
  const data = (list, i) => (list || [])[num(i)] || {};
  const notes = (dat.colorNotes || []).map((n) => {
    const d = data(dat.colorNotesData, n.i);
    return { b: num(n.b), x: num(d.x), y: num(d.y), c: num(d.c), d: num(d.d), a: num(d.a) };
  });
  const bombs = (dat.bombNotes || []).map((n) => {
    const d = data(dat.bombNotesData, n.i);
    return { b: num(n.b), x: num(d.x), y: num(d.y) };
  });
  const obstacles = (dat.obstacles || []).map((n) => {
    const d = data(dat.obstaclesData, n.i);
    return { b: num(n.b), d: num(d.d), x: num(d.x), y: num(d.y), w: num(d.w), h: num(d.h) };
  });
  const chains = (dat.chains || []).map((n) => {
    const head = data(dat.colorNotesData, n.i), d = data(dat.chainsData, n.ci);
    return { b: num(n.hb), x: num(head.x), y: num(head.y), c: num(head.c), d: num(head.d),
      tb: num(n.tb), tx: num(d.tx), ty: num(d.ty), sc: num(d.c, 1), s: num(d.s, 1) };
  });
  return { notes, bombs, obstacles, chains, bpmEvents: (dat.bpmEvents || []).map((e) => ({ b: num(e.b), m: num(e.m) })) };
}

// Beats to seconds, following BPM changes. AudioData regions (v4) win over BPM events when the song has them.
function mapTimer(bpm, bpmEvents, audioData) {
  const regions = readRegions(audioData);
  if (regions.length) {
    return (beat) => {
      let r = regions[0];
      for (const region of regions) if (beat >= region.sb) r = region;
      return r.s0 + (beat - r.sb) * r.spb;
    };
  }
  // Each segment: starts at beat b and second s, with seconds per beat spb.
  const segments = [{ b: 0, s: 0, spb: 60 / bpm }];
  for (const e of [...bpmEvents].filter((e) => e.m > 0).sort((a, b) => a.b - b.b)) {
    const last = segments[segments.length - 1];
    if (e.b <= last.b) { last.spb = 60 / e.m; continue; }
    segments.push({ b: e.b, s: last.s + (e.b - last.b) * last.spb, spb: 60 / e.m });
  }
  return (beat) => {
    let seg = segments[0];
    for (const s of segments) if (beat >= s.b) seg = s;
    return seg.s + (beat - seg.b) * seg.spb;
  };
}

function readRegions(audioData) {
  if (!audioData) return [];
  const freq = num(audioData.songFrequency || audioData._songFrequency, 44100);
  const list = audioData.bpmData || audioData._regions || [];
  return list
    .map((r) => ({
      si: num(r.si ?? r._startSampleIndex), ei: num(r.ei ?? r._endSampleIndex),
      sb: num(r.sb ?? r._startBeat), eb: num(r.eb ?? r._endBeat),
    }))
    .filter((r) => r.eb > r.sb && r.ei > r.si)
    .sort((a, b) => a.sb - b.sb)
    .map((r) => ({ sb: r.sb, s0: r.si / freq, spb: (r.ei - r.si) / freq / (r.eb - r.sb) }));
}

// Every note that counts towards the score, with its time in seconds, sorted by time: notes plus chain links.
// The game and the server's score check both build the note list here, so they always agree.
function scoringNotes(mapData, seconds) {
  const notes = [...mapData.notes];
  const out = [];
  for (const chain of mapData.chains) {
    // The chain's head is a normal note; add it when the map did not list it on its own.
    const head = notes.find((n) => Math.abs(n.b - chain.b) < 1e-3 && n.x == chain.x && n.y == chain.y && n.c == chain.c);
    if (!head) notes.push({ b: chain.b, x: chain.x, y: chain.y, c: chain.c, d: chain.d, a: 0 });
    // Links run from head to tail; the squish factor shortens the path.
    for (let i = 1; i < chain.sc; i++) {
      const f = i / (chain.sc - 1);
      out.push({ t: seconds(chain.b + (chain.tb - chain.b) * f), x: chain.x + (chain.tx - chain.x) * f * chain.s,
        y: chain.y + (chain.ty - chain.y) * f * chain.s, c: chain.c, d: 8, a: 0, link: true });
    }
  }
  for (const n of notes) out.push({ t: seconds(n.b), x: n.x, y: n.y, c: n.c, d: n.d, a: n.a, link: false });
  return out.sort((a, b) => a.t - b.t);
}

// Mapping Extensions writes off-grid positions as 1000+ (or -1000-) thousandths of a lane.
function gridPos(v) {
  if (v >= 1000) return v / 1000 - 1;
  if (v <= -1000) return v / 1000 + 1;
  return v;
}

if (typeof module != 'undefined') {
  module.exports = { readInfo, readBeatmap, mapTimer, scoringNotes, gridPos, difficultyId, PLAYABLE_CHARACTERISTICS };
}
