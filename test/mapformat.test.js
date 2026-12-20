// Map files of every version should read into the same shape (Public/scripts/mapformat.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readInfo, readBeatmap, mapTimer, halfJump, gridPos } = require('../Public/scripts/mapformat.js');

test('reads a v2 Info.dat, keeping only OneSaber difficulties', () => {
  const info = readInfo({
    _version: '2.1.0', _songName: 'Song', _songAuthorName: 'Artist', _levelAuthorName: 'Me', _beatsPerMinute: 128,
    _songFilename: 'song.egg', _coverImageFilename: 'cover.jpg',
    _difficultyBeatmapSets: [
      { _beatmapCharacteristicName: 'Standard', _difficultyBeatmaps: [
        { _difficulty: 'ExpertPlus', _beatmapFilename: 'EP.dat', _noteJumpMovementSpeed: 18, _noteJumpStartBeatOffset: 0.5 },
        { _difficulty: 'Easy', _beatmapFilename: 'E.dat', _noteJumpMovementSpeed: 0, _customData: { _difficultyLabel: 'Chill' } },
      ] },
      { _beatmapCharacteristicName: '360Degree', _difficultyBeatmaps: [{ _difficulty: 'Hard', _beatmapFilename: '360.dat' }] },
      { _beatmapCharacteristicName: 'OneSaber', _difficultyBeatmaps: [
        { _difficulty: 'ExpertPlus', _beatmapFilename: 'OSEP.dat', _noteJumpMovementSpeed: 18, _noteJumpStartBeatOffset: 0.5 },
        { _difficulty: 'Easy', _beatmapFilename: 'OSE.dat', _noteJumpMovementSpeed: 0, _customData: { _difficultyLabel: 'Chill' } },
      ] },
    ],
  });
  assert.equal(info.title, 'Song');
  assert.equal(info.bpm, 128);
  assert.deepEqual(info.difficulties.map((d) => d.id), ['Easy', 'ExpertPlus'], 'sorted by rank');
  assert.deepEqual(info.difficulties.map((d) => d.label), ['Chill', 'Expert+']);
  assert.equal(info.difficulties[0].njs, 10, 'NJS 0 falls back to the default');
  assert.equal(info.difficulties[1].njs, 18);
  assert.equal(info.difficulties[1].offset, 0.5);
});

test('reads a v4 Info.dat', () => {
  const info = readInfo({
    version: '4.0.1',
    song: { title: 'New', author: 'Band' },
    audio: { songFilename: 'song.ogg', bpm: 150, audioDataFilename: 'BPMInfo.dat' },
    coverImageFilename: 'cover.png',
    difficultyBeatmaps: [{ characteristic: 'Standard', difficulty: 'Easy', beatmapDataFilename: 'Std.dat' }, { characteristic: 'OneSaber', difficulty: 'Hard', beatmapAuthors: { mappers: ['A', 'B'] },
      noteJumpMovementSpeed: 14, noteJumpStartBeatOffset: -0.25, beatmapDataFilename: 'Hard.dat' }],
  });
  assert.equal(info.title, 'New');
  assert.equal(info.artist, 'Band');
  assert.equal(info.mapper, 'A, B');
  assert.equal(info.bpm, 150);
  assert.equal(info.songFilename, 'song.ogg');
  assert.equal(info.audioDataFilename, 'BPMInfo.dat');
  assert.deepEqual(info.difficulties.map((d) => [d.id, d.label, d.file, d.njs, d.offset]), [['Hard', 'Hard', 'Hard.dat', 14, -0.25]]);
});

test('v2, v3 and v4 beatmaps read the same', () => {
  const v2 = readBeatmap({
    _version: '2.6.0',
    _notes: [{ _time: 1, _lineIndex: 2, _lineLayer: 1, _type: 1, _cutDirection: 3 }, { _time: 2, _lineIndex: 0, _lineLayer: 0, _type: 3, _cutDirection: 0 }],
    _obstacles: [{ _time: 3, _duration: 2, _lineIndex: 1, _type: 1, _width: 2 }],
    _events: [{ _time: 8, _type: 100, _floatValue: 140 }, { _time: 0, _type: 1, _value: 3 }],
  });
  const v3 = readBeatmap({
    version: '3.3.0',
    colorNotes: [{ b: 1, x: 2, y: 1, c: 1, d: 3 }],
    bombNotes: [{ b: 2, x: 0, y: 0 }],
    obstacles: [{ b: 3, d: 2, x: 1, y: 2, w: 2, h: 3 }],
    bpmEvents: [{ b: 8, m: 140 }],
  });
  const v4 = readBeatmap({
    version: '4.0.0',
    colorNotes: [{ b: 1, i: 0 }], colorNotesData: [{ x: 2, y: 1, c: 1, d: 3 }],
    bombNotes: [{ b: 2, i: 0 }], bombNotesData: [{ x: 0, y: 0 }],
    obstacles: [{ b: 3, i: 0 }], obstaclesData: [{ d: 2, x: 1, y: 2, w: 2, h: 3 }],
  });
  const note = { b: 1, x: 2, y: 1, c: 1, d: 3, a: 0 };
  const wall = { b: 3, d: 2, x: 1, y: 2, w: 2, h: 3 };
  for (const map of [v2, v3, v4]) {
    assert.deepEqual(map.notes, [note]);
    assert.deepEqual(map.bombs, [{ b: 2, x: 0, y: 0 }]);
    assert.deepEqual(map.obstacles, [wall]);
  }
  assert.deepEqual(v2.bpmEvents, [{ b: 8, m: 140 }]);
  assert.deepEqual(v3.bpmEvents, [{ b: 8, m: 140 }]);
});

test('chains read from v3 and v4', () => {
  const v3 = readBeatmap({ version: '3.0.0', colorNotes: [], burstSliders: [{ b: 4, x: 1, y: 0, c: 0, d: 1, tb: 4.5, tx: 1, ty: 2, sc: 5, s: 0.8 }] });
  const v4 = readBeatmap({ version: '4.0.0', colorNotes: [], colorNotesData: [{ x: 1, y: 0, c: 0, d: 1 }],
    chains: [{ hb: 4, tb: 4.5, i: 0, ci: 0 }], chainsData: [{ tx: 1, ty: 2, c: 5, s: 0.8 }] });
  const chain = { b: 4, x: 1, y: 0, c: 0, d: 1, tb: 4.5, tx: 1, ty: 2, sc: 5, s: 0.8 };
  assert.deepEqual(v3.chains, [chain]);
  assert.deepEqual(v4.chains, [chain]);
});

test('a v2 map with no walls list still reads', () => {
  assert.deepEqual(readBeatmap({ _version: '2.0.0', _notes: [] }).obstacles, []);
});

test('beats become seconds across BPM changes', () => {
  const t = mapTimer(120, [{ b: 4, m: 60 }], null);
  assert.equal(t(2), 1);
  assert.equal(t(4), 2);
  assert.equal(t(5), 3, 'one beat at 60 BPM is a second');
  const steady = mapTimer(120, [], null);
  assert.equal(steady(5), 2.5);
});

test('v4 AudioData regions set the timing', () => {
  // 0-8 beats over 4 s, then 8-16 beats over 8 s (a slowdown), at 1000 samples per second.
  const t = mapTimer(120, [], { songFrequency: 1000, bpmData: [{ si: 0, ei: 4000, sb: 0, eb: 8 }, { si: 4000, ei: 12000, sb: 8, eb: 16 }] });
  assert.equal(t(4), 2);
  assert.equal(t(8), 4);
  assert.equal(t(12), 8);
});

test('half jump matches the wiki example', () => {
  // 120 BPM, NJS 16: base half jump 2 beats; offset -0.5 gives 1.5 beats = 0.75 s and 12 m.
  const j = halfJump(120, 16, -0.5);
  assert.equal(j.seconds, 0.75);
  assert.equal(j.metres, 12);
});

test('off-grid Mapping Extensions positions', () => {
  assert.equal(gridPos(2), 2);
  assert.equal(gridPos(2500), 1.5);
  assert.equal(gridPos(-1500), -0.5);
});
