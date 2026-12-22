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
      const source = { playbackRate: {}, connect() {}, start(when, offset) { source.startedWith = offset; }, stop() { source.stopped = true; } };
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

test('the clock runs on after the last sample until late sound has been heard', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audio = fakeAudio();
  const { Track } = load('sound.js', { window: { AudioContext: function () { return audio; } }, setTimeout }, 'Track');
  const track = new Track({ duration: 100 });
  track.tail = () => 0.5;
  let ended = 0;
  track.onended(() => { ended++; });
  track.play();
  audio.currentTime = 100;
  audio.sources[0].onended();
  audio.currentTime = 100.3;
  assert.equal(track.time(), 100.3);

  track.pause(); // pausing in the tail calls off the pending end
  audio.currentTime = 200;
  t.mock.timers.tick(500);
  assert.equal(ended, 0);
  track.play();
  assert.equal(audio.sources[1].startedWith, 100);
  audio.sources[1].onended();
  audio.currentTime = 200.3;
  t.mock.timers.tick(201);
  assert.equal(ended, 1);
});

test('a sped-up track counts song seconds and resumes in place', () => {
  const audio = fakeAudio();
  const { Track } = load('sound.js', { window: { AudioContext: function () { return audio; } } }, 'Track');
  const track = new Track({ duration: 100 });
  track.rate = 1.2;
  track.play();
  audio.currentTime = 10;
  assert.equal(track.time(), 12);
  track.pause();
  track.play();
  assert.equal(audio.sources[1].startedWith, 12);
  audio.currentTime = 20;
  assert.ok(Math.abs(track.time() - 24) < 1e-9);
});

test('Bluetooth mode moves the notes 200 ms earlier and song timing adds to it', () => {
  const audioCtx = { outputLatency: 0.02 };
  const options = { bluetooth: { value: false }, song_Timing: { value: 0 } };
  const { songTime } = load('level.js', { audioCtx, options, CONFIG: { bluetoothSeconds: -0.2 }, song_audio: { time: () => 10, rate: 1 } }, 'songTime');
  const near = (v) => assert.ok(Math.abs(songTime() - v) < 1e-9, songTime() + ' vs ' + v);
  near(9.98);
  options.bluetooth.value = true;
  near(10.18);
  options.song_Timing.value = -50;
  near(10.23);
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

const MOVE_OPTIONS = { move_Speed: { value: 100 }, keys: { left: 'KeyA', right: 'KeyD', halfLeft: 'KeyQ', halfRight: 'KeyE', duck: 'ShiftLeft', lookUp: 'KeyW', lookDown: 'KeyS' } };

test('letting go of the joystick eases the player back to the middle', () => {
  for (const fps of [30, 60, 120]) {
    const cam = { eyeX: 0, eyeY: -25, eyeZ: 0, setPosition(x, y) { this.eyeX = x; this.eyeY = y; } };
    const joystick = { x: 1, y: 1, held: true };
    const { player_movement } = load('movement.js', {
      cam, joystick, CONFIG: { eyeHeight: 25, sideStep: 50, joystickSpeed: 600, joystickReturnSeconds: 0.4 }, canvasState: 1, GAME: 1, deltaTime: 1000 / fps, isTouch: () => true, options: MOVE_OPTIONS,
    }, 'player_movement');
    for (let i = 0; i < fps * 0.1; i++) player_movement(); // full tilt gets there within 0.1 s
    assert.deepEqual([cam.eyeX, cam.eyeY], [50, 25]);

    joystick.x = joystick.y = 0;
    joystick.held = false;
    const xs = [50];
    for (let i = 0; i < fps * 0.4; i++) { player_movement(); xs.push(cam.eyeX); }
    const steps = xs.slice(1).map((x, i) => xs[i] - x);
    assert.ok(steps.every((s) => s > 0), 'always heads back, never past the middle');
    assert.ok(steps[0] < Math.max(...steps) && steps.at(-1) < Math.max(...steps) / 2, `eases in and out at ${fps} fps`);
    assert.ok(Math.abs(cam.eyeX - 2.5) < 0.05, `back after 0.4 s at ${fps} fps`);
    assert.ok(Math.abs(cam.eyeY + 25 - cam.eyeX) < 1e-9, 'height eases the same way');
  }
});

test('the keys move the player like the joystick, at any frame rate', () => {
  const run = (fps, touch) => {
    const cam = { eyeX: 0, eyeY: -25, eyeZ: 0, turned: 0, tilt(a) { this.turned += a; }, setPosition(x, y) { this.eyeX = x; this.eyeY = y; } };
    const joystick = { x: 1, y: 1, held: true };
    let keys = ['KeyD', 'ShiftLeft', 'KeyW'];
    const { player_movement } = load('movement.js', {
      cam, joystick, CONFIG: { eyeHeight: 25, sideStep: 50, joystickSpeed: 360, joystickReturnSeconds: 0.4 }, canvasState: 1, GAME: 1, deltaTime: 1000 / fps, tiltRotation: 0, options: MOVE_OPTIONS,
      isTouch: () => touch, isTyping: () => false, keycodeIsDown: (k) => keys.includes(k),
    }, 'player_movement');
    const path = [];
    const frames = (seconds) => { for (let i = 0; i < Math.round(fps * seconds); i++) { player_movement(); path.push([cam.eyeX, cam.eyeY]); } };
    frames(0.1);
    const early = cam.eyeX;
    frames(0.4);
    const tilted = cam.turned;
    keys = [];
    joystick.held = false;
    frames(0.4);
    return { path, early, tilted, tiltLeft: cam.turned };
  };
  for (const fps of [30, 60, 120]) {
    const keys = run(fps, false);
    assert.deepEqual(keys.path, run(fps, true).path, `same path as the joystick at ${fps} fps`);
    assert.ok(Math.abs(keys.early - 36) < 1e-9);
    assert.ok(Math.abs(keys.tilted + 0.4) < 0.02 && Math.abs(keys.tiltLeft) < 0.025, `tilts and returns at ${fps} fps`);
    assert.ok(Math.abs(keys.tilted - run(60, false).tilted) < 1e-6, 'tilt does not depend on fps');
  }
});

test('every Info.dat environment name gets its own stage', () => {
  const { STAGES, stageFor } = load('environments.js', {}, 'STAGES, stageFor');
  const envs = STAGES.map((s) => s.env);
  assert.equal(new Set(envs).size, STAGES.length);
  assert.equal(new Set(STAGES.map((s) => s.name)).size, STAGES.length);
  assert.equal(stageFor('KDAEnvironment', 'auto').id, 'holo-stage');
  assert.equal(stageFor('KDAEnvironment', 'aurora').id, 'aurora', 'the player can pick a stage');
  assert.equal(stageFor('SomeNewEnvironment', 'auto'), STAGES[0]);
});

test('a light show plays on, flash, fade, boost and ring events in order', () => {
  const { LightShow, parseLightEvents } = load('lights.js', {}, 'LightShow, parseLightEvents');
  const show = new LightShow(parseLightEvents({
    _events: [
      { _time: 1, _type: 2, _value: 5 },
      { _time: 2, _type: 3, _value: 2, _floatValue: 0.5 },
      { _time: 3, _type: 1, _value: 11 },
      { _time: 4, _type: 2, _value: 0 },
      { _time: 4, _type: 8, _value: 0 },
      { _time: 5, _type: 5, _value: 1 },
    ],
  }));
  assert.equal(show.active, true);
  show.update(1, 0);
  assert.equal(show.groups[2].color, "A");
  assert.equal(show.groups[2].level, 1);
  show.update(2, 0);
  assert.equal(show.groups[3].color, 'B');
  assert.ok(show.groups[3].level > 0.5, 'a flash starts brighter');
  show.update(2.5, 2);
  assert.ok(Math.abs(show.groups[3].level - 0.5) < 0.01, 'then settles at its brightness');
  show.update(3, 0);
  show.update(3.5, 2);
  assert.equal(show.groups[1].color, 'W');
  assert.ok(show.groups[1].level < 0.01, 'a fade goes dark');
  show.update(5, 0.1);
  assert.equal(show.groups[2].level, 0);
  assert.ok(show.spinSpeed > 0);
  assert.equal(show.boost, true);
  show.update(0, 0); // restart
  assert.equal(show.boost, false);

  const v3 = parseLightEvents({ basicBeatmapEvents: [{ b: 1, et: 4, i: 1, f: 1, customData: { color: [1, 0, 0] } }], colorBoostBeatmapEvents: [{ b: 2, o: true }] });
  assert.equal(JSON.stringify(v3.map((e) => e.type)), "[4,5]");
  assert.equal(JSON.stringify(v3[0].rgb), "[255,0,0]");
  assert.equal(new LightShow([]).active, false);
});

test('v4 light shows and environment names are read', () => {
  const { parseLightEvents } = load('lights.js', {}, 'parseLightEvents');
  const ev = parseLightEvents({ basicEvents: [{ b: 2, i: 0 }], basicEventsData: [{ t: 3, i: 6, f: 1 }], colorBoostEvents: [{ b: 3, i: 0 }], colorBoostEventsData: [{ b: 1 }] });
  assert.equal(JSON.stringify(ev.map((e) => [e.t, e.type, e.value])), '[[2,3,6],[3,5,1]]');
  const { songEnvironmentName } = load('environments.js', {}, 'songEnvironmentName');
  assert.equal(songEnvironmentName({ _environmentName: 'NiceEnvironment' }), 'NiceEnvironment');
  const v4 = { environmentNames: ['WeaveEnvironment', 'EDMEnvironment'], difficultyBeatmaps: [{ characteristic: 'Standard', difficulty: 'Hard', environmentNameIdx: 1 }] };
  assert.equal(songEnvironmentName(v4, { characteristic: 'Standard', difficulty: 'Hard' }), 'EDMEnvironment');
  assert.equal(songEnvironmentName(v4, null), 'WeaveEnvironment');
});

test('the three.js drawing layer keeps p5 camera maths and seeded layouts', () => {
  const g = { addEventListener() {}, innerWidth: 400, innerHeight: 800, performance, document: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Public/lib/three.min.js'), 'utf8') + ';this.THREE = THREE;', g);
  const { createCamera, screenPosition, createVector, randomSeed, random } = load('gfx.js', g, 'createCamera, screenPosition, createVector, randomSeed, random');
  const cam = createCamera();
  cam.camera(0, 0, 935, 0, 0, 0, 0, 1, 0);
  cam.perspective(Math.PI / 3, 0.5, 10, 12000);
  const at = (x, y, z) => { const v = screenPosition(createVector(x, y, z)); return [Math.round(v.x) + 0, Math.round(v.y) + 0]; };
  assert.deepEqual(at(0, 0, 0), [0, 0]);
  assert.ok(at(100, 0, 0)[0] > 0 && at(0, 100, 0)[1] > 0, 'x right and y down on screen, like p5');
  cam.tilt(0.3);
  cam.tilt(-0.3);
  assert.deepEqual(at(100, 50, 0), [Math.round(100 / (935 * Math.tan(Math.PI / 6)) * 400), Math.round(50 / (935 * Math.tan(Math.PI / 6)) * 400)]);
  // p5's LCG: the same seed always gives the same stage layout.
  randomSeed(7);
  const first = [random(), random(10, 20)];
  randomSeed(7);
  assert.deepEqual([random(), random(10, 20)], first);
  assert.equal(first[0], ((1664525 * 7 + 1013904223) % 4294967296) / 4294967296);
});

test('Beat Sage song names come from the file name', () => {
  const el = { addEventListener() {} };
  const { songFromFileName } = load('beatsage.js', { localStorage: { getItem: () => null }, document: { getElementById: () => el } }, 'songFromFileName');
  const name = (f) => ({ ...songFromFileName(f) });
  assert.deepEqual(name('Caravan Palace - Lone_Digger.v2.mp3'), { artist: 'Caravan Palace', title: 'Lone Digger.v2' });
  assert.deepEqual(name('demo.wav'), { artist: 'Unknown artist', title: 'demo' });
});

test('the open menu picks up new songs and keeps the selected one', async () => {
  const song = (name, rev = '1') => ({ name, filenames: ['Info.dat'], revs: { 'Info.dat': rev }, meta: { title: name, difficulties: ['Expert'] } });
  let served = [song('A'), song('B')];
  let renders = 0;
  const globals = {
    document: { getElementById: () => ({ addEventListener() {} }), addEventListener() {}, hidden: false },
    setInterval() {}, console: { error() {} }, Native: null,
    apiFetch: async () => { if (!served) throw new Error('offline'); return { ok: true, json: async () => JSON.parse(JSON.stringify(served)) }; },
    byTitle: (a, b) => (a.name < b.name ? -1 : 1),
    renderSongViews() {}, renderSongList() { renders++; },
    prld: true, canvasState: 'menu', MENU: 'menu', loading: false, downloadingSong: false, customSong: false, songs: [], options: {},
  };
  const { getList, playableSongs, refreshSongs } = load('requestFiles.js', globals, 'getList, playableSongs, refreshSongs');
  const loadedSongs = [];
  globals.loadSong = async (s) => { loadedSongs.push(s.name + s.revs['Info.dat']); };
  globals.songs = playableSongs(await getList());
  globals.selected_Song = globals.songs[1];

  await refreshSongs();
  assert.equal(renders, 0, 'nothing changed, nothing redrawn');

  served = [song('C'), song('A'), song('B')];
  await refreshSongs();
  assert.deepEqual([...globals.songs.map((s) => s.name)], ['A', 'B', 'C']);
  assert.equal(globals.selected_Song, globals.songs[1]);
  assert.deepEqual(loadedSongs, [], 'an unchanged selected song is not reloaded');

  served = [song('A'), song('B', '2')];
  await refreshSongs();
  assert.deepEqual(loadedSongs, ['B2'], 'a re-uploaded selected song is reloaded');

  served = null;
  await refreshSongs();
  assert.equal(globals.songs.length, 2, 'a failed check keeps the list');

  served = [];
  globals.canvasState = 'game';
  await refreshSongs();
  assert.equal(globals.songs.length, 2, 'never during a song');
});

test('accuracy is rounded down and picks the grade', () => {
  const { accuracyOf, gradeFor } = load('UI.js', { localStorage: { getItem: () => null }, document: { getElementById: () => null } }, 'accuracyOf, gradeFor');
  assert.deepEqual([accuracyOf(0, 0), accuracyOf(1, 3), accuracyOf(99999, 100000), accuracyOf(7, 7)], [0, 33.33, 99.99, 100]);
  assert.equal([100, 99.99, 90, 89.99, 80, 79.99, 65, 64.99, 50, 49.99, 35, 34.99, 20, 19.99, 0].map(gradeFor).join(), 'SSS,SS,SS,S,S,A,A,B,B,C,C,D,D,E,E');
});

test('a swing is measured from the note\'s middle back to where the blade turned', () => {
  const { swingBefore, alongCut } = load('functions.js', { addEventListener() {} }, 'swingBefore, alongCut');
  const down = { x: 100, y: 100, heading: Math.PI / 2, unit: 50 };
  const path = (...ys) => ys.map((y) => ({ x: 100, y }));
  assert.equal(swingBefore(down, path(200, 100, 20, 0, 40, 90)), 2, 'the upward move before it does not count');
  assert.equal(swingBefore(down, path(0, 40, 35, 90)), 2, 'a small wobble does not end it');
  assert.equal(swingBefore(down, path(110)), 0);
  assert.equal(alongCut(down, { x: 130, y: 160 }), 1.2);
});

test('near a screen edge the room there is counts as a full swing', () => {
  const { edgeStretch } = load('functions.js', { addEventListener() {}, CONFIG: { edgeMargin: 0.35 }, width: 390, height: 844 }, 'edgeStretch');
  const right = { x: 88, y: 420, heading: 0, unit: 65 }; // the left lane on a phone held upright
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, a + ' vs ' + b);
  near(edgeStretch(right, 2, -1), 2 / (88 / 65 - 0.35)); // swinging in from the edge
  assert.equal(edgeStretch(right, 1.2, 1), 1, 'plenty of room towards the middle');
  assert.equal(edgeStretch({ ...right, x: 195 }, 2, -1), 1, 'and in the middle');
  near(edgeStretch({ ...right, x: 5 }, 2, -1), 2 / 0.3);
});

test('the follow-through adds to a cut until the swing turns back', () => {
  const { CONFIG } = require('../Public/scripts/config.js');
  const scoring = require('../Public/scripts/scoring.js');
  const { alongCut, SWING_WOBBLE } = load('functions.js', { addEventListener() {} }, 'alongCut, SWING_WOBBLE');
  const run = (...ys) => {
    const blade = { x: 0, y: 0, path: [] };
    const note = { t: 0, heading: Math.PI / 2 };
    const cut = scoring.roundCut({ t: 0, u: 0, v: 0, heading: note.heading, before: 2, after: 0 });
    const block = { note, cut, swing: { x: 0, y: 0, heading: note.heading, unit: 50, stretch: 1 }, score: 85 };
    const g = { ...scoring, CONFIG, alongCut, SWING_WOBBLE, blade, performance, paused: false, runConfig: CONFIG, runModifiers: [], rawScore: 170, score: 170,
      swings: [{ block, entry: [0, 85, 0, 0, 0, 0, 2, 0], multiplier: 2, path: blade.path, furthest: -Infinity, ends: Infinity }] };
    const { updateSwings } = load('level.js', g, 'updateSwings');
    for (const y of ys) { blade.y = y; updateSwings(); }
    return [block.score, g.score, g.swings.length];
  };
  assert.deepEqual(run(-30, 0, 30), [100, 200, 1], 'seen before the middle, still going');
  assert.deepEqual(run(-30, 30, 70), [115, 230, 0]);
  assert.deepEqual(run(30, 0, 70), [100, 200, 0], 'turned back');
});

test('calibration measures how late the slices land, and refuses uneven ones', () => {
  const { beatDelay } = load('training.js', {}, 'beatDelay');
  const slices = (delay, jitter = 0) => Array.from({ length: 20 }, (_, i) => i * 60 / 90 + 0.001 + delay + (i % 2 ? jitter : -jitter));
  const near = (a, b) => assert.ok(a != null && Math.abs(a - b) < 1e-6, a + ' vs ' + b);
  near(beatDelay(slices(0.2, 0.02)), 0.201);
  near(beatDelay(slices(-0.05)), -0.049);
  near(beatDelay(slices(0.45)), 0.451); // Bluetooth-sized
  assert.equal(beatDelay(slices(0.2, 0.12)), null);
  assert.equal(beatDelay(slices(0.1).slice(0, 9)), null, 'too few after settling in');
});

test('songs sort by length and tempo with unknown ones last, and filter by difficulty or not cleared', () => {
  const byTitle = (a, b) => a.name.localeCompare(b.name);
  const { SONG_SORTS, matchesFilter, profileStats } = load('progress.js', { byTitle, accuracyOf: (a, b) => a * 100 / b, gradeFor: (a) => (a >= 90 ? 'SS' : 'A') }, 'SONG_SORTS, matchesFilter, profileStats');
  const list = [{ name: 'c', meta: { length: 200, difficulties: ['Hard'] } }, { name: 'a', meta: null }, { name: 'b', meta: { length: 100, difficulties: ['Standard Expert'] } }];
  const order = (sort) => [...list].sort(SONG_SORTS[sort]).map((s) => s.name).join('');
  assert.equal(order('title'), 'abc');
  assert.equal(order('shortest'), 'bca');
  assert.equal(order('longest'), 'cba');
  assert.equal(order('fastest'), 'abc', 'no tempo known: A to Z');
  assert.deepEqual(list.map((s) => matchesFilter(s, 'Expert')), [false, false, true]);
  assert.ok(matchesFilter(list[1], 'unplayed'));
  const stats = profileStats({ a: { Hard: { score: 10, max: 10, hit: 4, notes: 4 }, Easy: { score: 5, max: 10, hit: 3, notes: 4 } }, b: { Easy: { score: 1, max: 100, hit: 0, notes: 4 }, Hard: { score: 95, max: 100, hit: 3, notes: 4 }, Expert: { score: 60, max: 100, hit: 4, notes: 4 } } });
  assert.deepEqual([stats.songs, stats.score, stats.fullCombos, stats.sGrades], [2, 171, 2, 2]);
  assert.equal(stats.achievements.map((a) => a[2]).join(), 'true,true,true,false');
});

test('a challenge link gives back the song, difficulty, score and name it was made with', () => {
  const globals = { URLSearchParams, SITE: 'https://bm.test', selected_difficulty: 'Standard Hard', score: 12345, loggedIn: true, userInfo: { name: 'Ana & Bo' },
    rankedSong: () => ({ song: "Album/It's On" }) };
  const { challengeUrl, readChallenge } = load('modes.js', globals, 'challengeUrl, readChallenge');
  const url = challengeUrl();
  assert.deepEqual({ ...readChallenge(new URL(url).search) }, { song: "Album/It's On", difficulty: 'Standard Hard', score: 12345, name: 'Ana & Bo' });
  for (const bad of ['', '?song=a&difficulty=b', '?song=a&difficulty=b&score=-5', '?song=a&difficulty=b&score=1e999', '?login=failed']) assert.equal(readChallenge(bad), null, bad);
  // A zip from the player's own disk.
  assert.equal(load('modes.js', { ...globals, rankedSong: () => null }, 'challengeUrl').challengeUrl(), 'https://bm.test');
});

test('an endless run plays every song once before repeating, never twice running', () => {
  const songs = ['a', 'b', 'c'].map((name) => ({ name, filenames: [], meta: { difficulties: ['Hard'] } }));
  const context = { songs, options: { song_View: 'all' }, selected_Song: null, matchesFilter: (s, d) => s.meta.difficulties.includes(d) };
  const { endlessSongs, upcomingSong, set } = load('modes.js', context, 'endlessSongs, upcomingSong, set: (e) => { endless = e; }');
  assert.equal(endlessSongs('Expert').length, 0);
  const run = { songs: endlessSongs('Hard'), queue: [] };
  set(run);
  const played = [];
  for (let i = 0; i < 60; i++) {
    context.selected_Song = upcomingSong();
    run.queue.shift();
    played.push(context.selected_Song.name);
  }
  assert.ok(played.every((name, i) => name != played[i - 1]));
  assert.equal(new Set(played.slice(0, 3)).size, 3);
});

test('the tutorial waits at every lesson, block, bomb and wall until the player has done it', () => {
  const g = { performance: { now: () => g.ms }, ms: 0, songTime: () => g.song_audio.offset, song_audio: { offset: 0, pause() {} }, blade: { x: 0, y: 0 }, cam: { eyeX: 0 }, width: 0, height: 0,
    createVector: (x, y, z) => ({ x, y, z }), screenPosition: (p) => p, laneX: (x) => -90 + 60 * x,
    beats: [{ type: 1, time: 3 }, { type: 1, time: 4 }, { type: 3, time: 5, lineIndex: 1, pos: { x: -30, y: 0, z: 0 } }], obstacles: [{ time: 6, length: 500 }], cameraDistance: () => 500, noteSpeed: 1000 };
  const t = load('training.js', g, 'startTutorial, updateTutorial, next: () => { tutorial.hold = null; }, tutorialWaits, waiting: () => tutorial.hold && tutorial.hold.kind');
  const at = (seconds) => { g.song_audio.offset = seconds; t.updateTutorial(); return t.waiting(); };
  t.startTutorial();
  assert.equal(at(-0.5), 'lesson', 'before the first sound');
  assert.equal(at(2), 'lesson', 'until its button is pressed');
  t.next();
  assert.equal(at(2.8), null);
  assert.equal(at(2.95), 'note');
  g.beats[0].hit = true;
  assert.equal(at(2.95), null);
  g.beats[1].hit = true;
  assert.equal(at(3.95), null, 'a block cut before the wait needs none');
  assert.equal(at(4.9), 'bomb');
  assert.ok(Math.abs(g.song_audio.offset - 4.75) < 1e-9, 'a late frame goes back to before the bomb can be hit');
  g.blade.x = 90;
  assert.equal(at(4.8), 'bomb', 'the hint stays up long enough to see');
  g.ms = 1500;
  assert.equal(at(4.8), null);
  assert.equal(at(5.75), 'wall');
  assert.equal(t.tutorialWaits(), true);
  g.cam.eyeX = 90;
  assert.equal(at(6.5), 'wall');
  assert.equal(t.tutorialWaits(), false, 'the song plays on while the player stands aside');
  g.cam.eyeX = 20;
  assert.equal(t.tutorialWaits(), true, 'and waits if they step back too soon');
  assert.equal(at(7.1), 'lesson', 'the next part starts once the wall has passed');
});

test('a wall hits the player standing in it, not the blade, and can be dodged', () => {
  const { CONFIG } = require('../Public/scripts/config.js');
  const eyeZ = CONFIG.beatZ + 455;
  const cam = {};
  const { Obstacle } = load('obstacle.js', {
    CONFIG, cam, BEAT_Z: CONFIG.beatZ, noteSpeed: 1000, levelScheme: { W: [255, 0, 0] }, color: () => ({}),
    laneX: (x) => -90 + 60 * x, laneY: (y) => 55 - 50 * y, createVector: (x, y, z) => ({ x, y, z }),
    blade: { x: 0, y: 0 }, width: 0, height: 0,
  }, 'Obstacle');
  // The song time a wall on beat time 1, a second long, first hits a player at x, y (offsets from standing), or null.
  const hitAt = (wall, x, y) => {
    Object.assign(cam, { eyeX: x, eyeY: y - CONFIG.eyeHeight, eyeZ });
    const o = new Obstacle(1, 1, ...wall);
    const hits = [];
    for (let t = 0; t < 4; t += 0.01) { o.move(t); if (o.playerEntered()) hits.push(t); }
    assert.ok(hits.length <= 1, 'one hit per visit');
    return hits.length ? hits[0] : null;
  };
  const middle = [1, 0, 2, 5], left3 = [0, 0, 3, 5], left2 = [0, 0, 2, 5], crouch = [0, 2, 4, 3];
  assert.ok(Math.abs(hitAt(middle, 0, 0) - 1.455) < 0.02, 'when it reaches the player, not the beat line');
  assert.equal(hitAt(middle, CONFIG.sideStep, 0), null);
  assert.equal(hitAt(middle, -CONFIG.sideStep, 0), null);
  assert.ok(hitAt(left3, 0, 0));
  assert.equal(hitAt(left3, CONFIG.sideStep, 0), null);
  assert.ok(CONFIG.sideStep >= 75, 'a full step goes well past the side of a wall, at 55');
  assert.equal(hitAt(left2, 0, 0), null, 'a wall beside the player is harmless');
  assert.ok(hitAt(left2, -CONFIG.sideStep, 0), 'until they step into it');
  assert.ok(hitAt(crouch, 0, 0));
  assert.equal(hitAt(crouch, 0, 50), null, 'ducking clears it');
});
