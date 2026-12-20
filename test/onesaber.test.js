// The two-saber to one-saber converter (Public/scripts/onesaber.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { convertToOneSaber } = require('../Public/scripts/onesaber.js');
const { readInfo } = require('../Public/scripts/mapformat.js');

const seconds = (b) => b * 0.5; // 120 BPM
const note = (b, x, y, c, d) => ({ b, x, y, c, d, a: 0 });
const map = (notes, extra = {}) => ({ notes, bombs: [], obstacles: [], chains: [], bpmEvents: [], ...extra });
const convert = (notes, extra) => convertToOneSaber(map(notes, extra), seconds).notes;

test('every note becomes the one saber colour and keeps its beat', () => {
  const out = convert([note(0, 1, 0, 0, 1), note(2, 2, 0, 1, 0), note(4, 1, 0, 0, 1)]);
  assert.deepEqual(out.map((n) => [n.b, n.c]), [[0, 1], [2, 1], [4, 1]]);
});

test('two hands on one beat collapse to the note that keeps the swing flowing', () => {
  // After a down swing, the up note fits; the other hand's down note would need a reset.
  const out = convert([note(0, 1, 1, 1, 1), note(1, 0, 0, 0, 1), note(1, 3, 0, 1, 0)]);
  assert.equal(out.length, 2);
  assert.deepEqual([out[1].x, out[1].d], [3, 0]);
});

test("a one-hand stack on one beat stays whole and shares the swing", () => {
  const out = convert([note(0, 1, 0, 1, 0), note(1, 2, 2, 1, 1), note(1, 2, 1, 1, 1), note(1, 0, 0, 0, 0)]);
  assert.deepEqual(out.slice(1).map((n) => [n.x, n.y, n.d]), [[2, 2, 1], [2, 1, 1]]);
});

test('arrows that would need a reset flip, and sideways ones turn back against the last swing', () => {
  const out = convert([note(0, 1, 0, 0, 1), note(1, 2, 0, 1, 1), note(2, 2, 0, 1, 2), note(3, 2, 0, 1, 7)]);
  // down, (down -> up), (left after up -> down-left), (down-right after down-left -> right)
  assert.deepEqual(out.map((n) => n.d), [1, 0, 6, 3]);
});

test('after a dot the player is expected to swing back the other way', () => {
  const out = convert([note(0, 1, 0, 0, 1), note(1, 2, 0, 1, 8), note(2, 2, 0, 1, 0)]);
  assert.deepEqual(out.map((n) => n.d), [1, 8, 1]); // down, dot (an up swing), then down fits
});

test('after a long pause any direction is fine again', () => {
  const out = convert([note(0, 1, 0, 0, 1), note(8, 1, 0, 1, 1)]); // 4 seconds apart
  assert.deepEqual(out.map((n) => n.d), [1, 1]);
});

test('fast two-hand streams keep every other note', () => {
  // Quarter beats at 120 BPM are 0.125 s apart, under the 0.15 s limit.
  const stream = Array.from({ length: 8 }, (_, i) => note(i / 4, i % 2 ? 2 : 1, 0, i % 2, i % 2 ? 0 : 1));
  assert.deepEqual(convert(stream).map((n) => n.b), [0, 0.5, 1, 1.5]);
});

test('a note too far to reach in time slides toward the last one, or is dropped', () => {
  const slid = convertToOneSaber(map([note(0, 0, 0, 0, 1), note(0.3, 3, 0, 1, 0)]), seconds, { minGap: 0.1, maxSpeed: 800, flowReset: 1 }).notes;
  assert.deepEqual(slid.map((n) => n.x), [0, 2]); // 0.15 s * 800 = 120 units: two lanes away at most
  const dropped = convertToOneSaber(map([note(0, 0, 0, 0, 1), note(0.3, 0, 2, 1, 0)]), seconds, { minGap: 0.1, maxSpeed: 500, flowReset: 1 }).notes;
  assert.equal(dropped.length, 1, 'two rows up is out of reach and cannot slide sideways');
});

test("a slide never lands a note on a bomb", () => {
  const out = convertToOneSaber(map([note(0, 0, 0, 0, 1), note(0.3, 3, 0, 1, 0)], { bombs: [{ b: 0.3, x: 2, y: 0 }] }),
    seconds, { minGap: 0.1, maxSpeed: 800, flowReset: 1 }).notes;
  assert.equal(out.length, 1);
});

test('chains keep their links only while the head keeps its arrow', () => {
  const chain = { b: 1, x: 1, y: 0, c: 0, d: 1, tb: 1.25, tx: 1, ty: 2, sc: 4, s: 1 };
  const kept = convertToOneSaber(map([note(0, 1, 2, 1, 0)], { chains: [chain] }), seconds);
  assert.equal(kept.chains.length, 1);
  assert.equal(kept.chains[0].c, 1);
  assert.equal(kept.notes.length, 2, 'the head is listed as a note');
  const flipped = convertToOneSaber(map([note(0, 1, 2, 1, 1)], { chains: [chain] }), seconds);
  assert.equal(flipped.chains.length, 0);
  assert.equal(flipped.notes[1].d, 0);
});

test('readInfo offers Standard difficulties as converted only when asked and there is no OneSaber', () => {
  const dat = (sets) => ({ _version: '2.0.0', _beatsPerMinute: 120, _difficultyBeatmapSets: sets });
  const std = { _beatmapCharacteristicName: 'Standard', _difficultyBeatmaps: [{ _difficulty: 'Expert', _beatmapFilename: 'E.dat' }] };
  const one = { _beatmapCharacteristicName: 'OneSaber', _difficultyBeatmaps: [{ _difficulty: 'Hard', _beatmapFilename: 'H.dat' }] };
  assert.deepEqual(readInfo(dat([std])).difficulties, []);
  const converted = readInfo(dat([std]), { convert: true }).difficulties;
  assert.deepEqual(converted.map((d) => [d.id, d.converted]), [['Standard Expert', true]]);
  assert.deepEqual(readInfo(dat([std, one]), { convert: true }).difficulties.map((d) => [d.id, d.converted]), [['Hard', false]]);
});
