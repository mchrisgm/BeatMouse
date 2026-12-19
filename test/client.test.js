// Loads browser scripts into a bare VM with small fakes, to test their logic without a browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(file, globals, names) {
  const code = fs.readFileSync(path.join(__dirname, '../Public/scripts', file), 'utf8');
  return vm.runInNewContext(`${code}\n;({ ${names} })`, globals);
}

function fakeAudio() {
  const ctx = {
    currentTime: 0,
    state: 'running',
    destination: {},
    createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createBufferSource: () => {
      const source = { connect() {}, start(when, offset) { source.startedWith = offset; }, stop() { source.stopped = true; } };
      ctx.sources.push(source);
      return source;
    },
    sources: [],
  };
  return ctx;
}

test('a track keeps its place across pause and resume', () => {
  const audio = fakeAudio();
  const window = { AudioContext: function () { return audio; } };
  const { Track } = load('sound.js', { window }, 'Track');
  const track = new Track({ duration: 100 });

  track.play();
  audio.currentTime = 10;
  assert.equal(track.time(), 10);
  track.pause();
  assert.equal(track.isPlaying(), false);
  audio.currentTime = 50; // time passes while paused
  assert.equal(track.time(), 10);

  track.play();
  assert.equal(audio.sources[1].startedWith, 10);
  audio.currentTime = 55;
  assert.equal(track.time(), 15);
  audio.currentTime = 500;
  assert.equal(track.time(), 100, 'never past the end');

  let ended = false;
  track.onended(() => { ended = true; });
  audio.sources[0].onended && audio.sources[0].onended(); // the old source ending must not count
  assert.equal(ended, false);
  audio.sources[1].onended();
  assert.equal(ended, true);
  assert.equal(track.time(), 0);
});

test('a fast swipe across a note still hits it', () => {
  const { swipePointInBox } = load('functions.js', { addEventListener() {} }, 'swipePointInBox');
  const swipe = (...args) => ({ ...swipePointInBox(...args) }); // copy out of the VM's realm
  const box = [100, 200, 100, 200];

  // Inside now: use the current point.
  assert.deepEqual(swipe(0, 0, 150, 120, ...box), { x: 150, y: 120 });
  // Jumped from left of the box to right of it in one frame: hit in the middle.
  assert.deepEqual(swipe(50, 150, 250, 150, ...box), { x: 150, y: 150 });
  // Passed beside the box: the point stays outside, so it misses.
  const miss = swipe(50, 50, 250, 50, ...box);
  assert.ok(miss.y < 100);
  // Did not move and outside.
  assert.deepEqual(swipe(300, 300, 300, 300, ...box), { x: 300, y: 300 });
});

test('the joystick reads 0 in its dead zone and never past the edge', () => {
  const { joystickVector } = load('touch.js', {}, 'joystickVector');
  const v = (...args) => ({ ...joystickVector(...args) });
  assert.deepEqual(v(5, 5, 100), { x: 0, y: 0 });
  assert.deepEqual(v(50, 0, 100), { x: 0.5, y: 0 });
  const past = v(0, -300, 100); // thumb dragged past the rim
  assert.ok(past.x === 0 && Math.abs(past.y + 1) < 1e-9);
  const diagonal = v(300, 300, 100);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-9);
});
