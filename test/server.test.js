const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createCatalog } = require('../server/catalog');
const { createScores } = require('../server/scores');
const { createLikes } = require('../server/likes');
const { createApp } = require('../server/app');

const SECRET = 'test-secret';
const quiet = { info() {}, warn() {}, error() {} };

const info = {
  _songName: 'Lone Digger',
  _songAuthorName: 'Caravan Palace',
  _beatsPerMinute: 125,
  _songFilename: 'song.egg',
  _coverImageFilename: 'cover.jpg',
  _difficultyBeatmapSets: [
    { _beatmapCharacteristicName: 'OneSaber', _difficultyBeatmaps: [{ _difficulty: 'Expert', _beatmapFilename: 'Expert.dat' }] },
    { _beatmapCharacteristicName: 'Standard', _difficultyBeatmaps: [{ _difficulty: 'Easy', _beatmapFilename: 'Easy.dat' }] },
  ],
};

function fakeDropbox() {
  const files = new Map([
    ['/Lone_Digger/Info.dat', JSON.stringify(info)],
    ['/Lone_Digger/Expert.dat', '{"_notes":[]}'],
    ['/Lone_Digger/ExpertEasy.dat', 'other'],
    ['/Lone_Digger/song.egg', 'audio'],
    ['/Other/Info.dat', 'not json'],
  ]);
  const dbx = {
    files,
    uploads: [],
    failList: false,
    async filesListFolder() {
      if (dbx.failList) throw new Error('dropbox down');
      const entries = [...files.keys()].map((p) => ({ '.tag': 'file', path_display: p, rev: `rev-${p.length}` }));
      entries.push({ '.tag': 'folder', path_display: '/_beatmouse' }, { '.tag': 'file', path_display: '/_beatmouse/scores.json', rev: 'x' });
      return { result: { entries: entries.slice(0, 3), has_more: true, cursor: entries.slice(3) } };
    },
    async filesListFolderContinue({ cursor }) {
      return { result: { entries: cursor, has_more: false } };
    },
    async filesDownload({ path }) {
      if (!files.has(path)) {
        const err = new Error('not found');
        err.error = { error_summary: 'path/not_found/..' };
        throw err;
      }
      return { result: { fileBinary: Buffer.from(files.get(path)) } };
    },
    async filesGetTemporaryLink({ path }) {
      return { result: { link: `https://dl.example${path}` } };
    },
    async filesUpload(args) {
      dbx.uploads.push(args);
      files.set(args.path, args.contents);
    },
  };
  return dbx;
}

const fakeOauth = {
  generateAuthUrl: ({ state }) => `https://discord.com/oauth2/authorize?state=${state}`,
  async tokenRequest({ code }) {
    if (code !== 'good') throw new Error('bad code');
    return { access_token: 'tok' };
  },
  async getUser() {
    return { id: '42', username: 'chris', global_name: 'Chris </script>', avatar: 'abc' };
  },
};

let server, base, dbx, scores, likes, fetchCalls;

async function start({ failUpstream = false } = {}) {
  dbx = fakeDropbox();
  const catalog = createCatalog({ dbx, log: quiet });
  catalog.start(0);
  await catalog.whenReady(1000);
  scores = createScores({ dbx, path: '/_beatmouse/scores.json', log: quiet, saveDelayMs: 0 });
  likes = createLikes({ dbx, path: '/_beatmouse/likes.json', log: quiet, saveDelayMs: 0 });
  fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(url);
    if (failUpstream) return new Response('nope', { status: 500 });
    const body = Buffer.from(dbx.files.get(url.replace('https://dl.example', '')));
    return new Response(body, { headers: { 'content-length': String(body.length) } });
  };
  const app = createApp({ catalog, scores, likes, dbx, oauth: fakeOauth, jwtSecret: SECRET, adminIds: ['1'], log: quiet, fetchImpl });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

const cookieFor = (id, name = 'Player') => `bm_session=${jwt.sign({ name }, SECRET, { subject: id, expiresIn: '1h' })}`;
const post = (path, body, cookie) => fetch(base + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

beforeEach(() => start());
afterEach(() => new Promise((r) => server.close(r)));

test('lists songs with metadata, across pages, without the data folder', async () => {
  const res = await fetch(`${base}/api/songs`);
  assert.equal(res.status, 200);
  const songs = await res.json();
  assert.deepEqual(songs.map((s) => s.name).sort(), ['Lone_Digger', 'Other']);
  const lone = songs.find((s) => s.name === 'Lone_Digger');
  assert.equal(lone.filenames.length, 4);
  assert.equal(lone.meta.title, 'Lone Digger');
  // OneSaber keeps its bare name (older leaderboards); other characteristics are prefixed.
  assert.deepEqual(lone.meta.difficulties, ['Expert', 'Standard Easy']);
  assert.equal(songs.find((s) => s.name === 'Other').meta, null);
});

test('serves the exact file asked for, with long caching when the rev matches', async () => {
  const rev = `rev-${'/Lone_Digger/Expert.dat'.length}`;
  const res = await fetch(`${base}/api/songs/Lone_Digger/files/Expert.dat?rev=${rev}`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"_notes":[]}');
  assert.match(res.headers.get('cache-control'), /immutable/);
  assert.equal(fetchCalls[0], 'https://dl.example/Lone_Digger/Expert.dat');

  const again = await fetch(`${base}/api/songs/Lone_Digger/files/Expert.dat`, { headers: { 'if-none-match': `"${rev}"` } });
  assert.equal(again.status, 304);
  assert.equal(fetchCalls.length, 1);

  const audio = await fetch(`${base}/api/songs/Lone_Digger/files/song.egg`);
  assert.equal(audio.headers.get('content-type'), 'audio/ogg');
});

test('unknown songs and files are 404s and do not crash the server', async () => {
  assert.equal((await fetch(`${base}/api/songs/Nope/files/Expert.dat`)).status, 404);
  assert.equal((await fetch(`${base}/api/songs/Lone_Digger/files/pert.dat`)).status, 404);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('a failed Dropbox download is a 502, and the server keeps running', async () => {
  await new Promise((r) => server.close(r));
  await start({ failUpstream: true });
  assert.equal((await fetch(`${base}/api/songs/Lone_Digger/files/Expert.dat`)).status, 502);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('song list waits for Dropbox and recovers after a failed first load', async () => {
  const down = fakeDropbox();
  down.failList = true;
  const catalog = createCatalog({ dbx: down, log: quiet });
  catalog.start(0);
  assert.equal(await catalog.whenReady(50), false);
  down.failList = false;
  assert.equal(await catalog.refresh(), true);
  assert.equal(await catalog.whenReady(50), true);
  assert.equal(catalog.list().length, 2);
});

test('login uses a state cookie and rejects a mismatched or missing state', async () => {
  const login = await fetch(`${base}/login`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  assert.match(login.headers.get('set-cookie'), new RegExp(`bm_oauth_state=${state}; .*HttpOnly`));

  const noCode = await fetch(`${base}/discord`, { redirect: 'manual' });
  assert.equal(noCode.headers.get('location'), '/?login=failed');
  const wrong = await fetch(`${base}/discord?code=good&state=other`, { redirect: 'manual', headers: { cookie: `bm_oauth_state=${state}` } });
  assert.equal(wrong.headers.get('location'), '/?login=failed');
});

test('a good login sets an httpOnly session cookie and /api/me reads it', async () => {
  const res = await fetch(`${base}/discord?code=good&state=s1`, { redirect: 'manual', headers: { cookie: 'bm_oauth_state=s1' } });
  assert.equal(res.headers.get('location'), '/');
  assert.doesNotMatch(await res.text(), /<script/i);
  const session = res.headers.getSetCookie().find((c) => c.startsWith('bm_session='));
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/);

  const me = await (await fetch(`${base}/api/me`, { headers: { cookie: session.split(';')[0] } })).json();
  assert.equal(me.user.id, '42');
  assert.equal(me.user.name, 'Chris </script>');
  assert.equal(me.user.avatarUrl, 'https://cdn.discordapp.com/avatars/42/abc.png?size=128');

  const forged = await (await fetch(`${base}/api/me`, { headers: { cookie: `bm_session=${jwt.sign({ name: 'x' }, 'wrong', { subject: '42' })}` } })).json();
  assert.equal(forged.user, null);
});

test('scores need a login, are validated, and keep each player best', async () => {
  const run = { song: 'Lone_Digger', difficulty: 'Expert', score: 1000, hit: 2, notes: 3 };
  assert.equal((await post('/api/scores', run)).status, 401);
  const me = cookieFor('7', 'Ana');
  assert.equal((await post('/api/scores', { ...run, difficulty: 'Easy' }, me)).status, 400);
  assert.equal((await post('/api/scores', { ...run, song: 'Nope' }, me)).status, 400);
  assert.equal((await post('/api/scores', { ...run, score: 999999 }, me)).status, 400);
  assert.equal((await post('/api/scores', { ...run, hit: 4 }, me)).status, 400);

  assert.deepEqual(await (await post('/api/scores', run, me)).json(), { improved: true, best: 1000 });
  assert.deepEqual(await (await post('/api/scores', { ...run, score: 500 }, me)).json(), { improved: false, best: 1000 });
  await post('/api/scores', { ...run, score: 1500 }, cookieFor('8', 'Ben'));

  const board = await (await fetch(`${base}/api/scores?song=Lone_Digger&difficulty=Expert`)).json();
  assert.deepEqual(board.scores.map((s) => [s.name, s.score]), [['Ben', 1500], ['Ana', 1000]]);
  assert.equal(board.scores[0].id, undefined);

  await scores.flush();
  const saved = JSON.parse(dbx.files.get('/_beatmouse/scores.json'));
  assert.equal(saved['Lone_Digger/Expert'].length, 2);
});

test('uploads are admin only and only take safe names', async () => {
  const put = (path, cookie) => fetch(base + path, { method: 'PUT', headers: cookie ? { cookie } : {}, body: 'data' });
  assert.equal((await put('/api/songs/New/files/Info.dat')).status, 401);
  assert.equal((await put('/api/songs/New/files/Info.dat', cookieFor('7'))).status, 403);
  const admin = cookieFor('1');
  assert.equal((await put('/api/songs/New/files/evil.js', admin)).status, 400);
  assert.equal((await put('/api/songs/_beatmouse/files/scores.json', admin)).status, 400);
  assert.equal((await put(`/api/songs/${encodeURIComponent('../x')}/files/Info.dat`, admin)).status, 400);

  assert.equal((await put('/api/songs/New Song/files/Info.dat', admin)).status, 201);
  assert.equal(dbx.uploads[0].path, '/New Song/Info.dat');
  assert.equal(dbx.uploads[0].contents.toString(), 'data');

  assert.equal((await put(`/api/songs/${encodeURIComponent('Album/Song')}/files/Info.dat`, admin)).status, 201);
  assert.equal(dbx.uploads[1].path, '/Album/Song/Info.dat');
  assert.equal((await put(`/api/songs/${encodeURIComponent('A/B/C')}/files/Info.dat`, admin)).status, 400);
  assert.equal((await put(`/api/songs/${encodeURIComponent('A/_x')}/files/Info.dat`, admin)).status, 400);

  const refreshed = await fetch(`${base}/api/songs/refresh`, { method: 'POST', headers: { cookie: admin } });
  assert.equal((await refreshed.json()).songs, 4);
});

test('song folders inside an album folder are listed with their album', async () => {
  const d = fakeDropbox();
  d.files.set('/Chill Mix/Lone_Digger/Info.dat', JSON.stringify(info));
  d.files.set('/Chill Mix/Lone_Digger/song.egg', 'audio');
  d.files.set('/Chill Mix/cover.jpg', 'img'); // album folder's own files are not a song
  d.files.set('/Lone_Digger/extras/readme.dat', 'x'); // a song's subfolder is not an album
  d.files.set('/_beatmouse/backup/old.dat', 'x');
  const catalog = createCatalog({ dbx: d, log: quiet });
  assert.equal(await catalog.refresh(), true);
  const list = catalog.list();
  assert.deepEqual(list.map((s) => [s.name, s.album]).sort(), [['Chill Mix/Lone_Digger', 'Chill Mix'], ['Lone_Digger', null], ['Other', null]]);
  assert.equal(list.find((s) => s.album).meta.title, 'Lone Digger');
  assert.equal(catalog.filePath('Chill Mix/Lone_Digger', 'song.egg'), '/Chill Mix/Lone_Digger/song.egg');
});

test('likes need a login, are kept per player and saved', async () => {
  const put = (song, liked, cookie) => fetch(`${base}/api/likes/${encodeURIComponent(song)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ liked }),
  });
  const get = (cookie) => fetch(`${base}/api/likes`, { headers: { cookie } }).then((r) => r.json());
  assert.equal((await fetch(`${base}/api/likes`)).status, 401);
  assert.equal((await put('Lone_Digger', true)).status, 401);

  const a = cookieFor('5'), b = cookieFor('6');
  assert.equal((await put('Lone_Digger', 'yes', a)).status, 400);
  assert.equal((await put('Nope', true, a)).status, 400);
  assert.deepEqual((await (await put('Lone_Digger', true, a)).json()).likes, ['Lone_Digger']);
  await put('Lone_Digger', true, a); // liking twice keeps one entry
  await put('Other', true, a);
  assert.deepEqual((await get(a)).likes, ['Lone_Digger', 'Other']);
  assert.deepEqual((await get(b)).likes, []);
  assert.deepEqual((await (await put('Lone_Digger', false, a)).json()).likes, ['Other']);
  assert.equal((await put('Gone', false, a)).status, 200); // unliking a removed song is fine

  await likes.flush();
  assert.deepEqual(JSON.parse(dbx.files.get('/_beatmouse/likes.json')), { 5: ['Other'] });
});

test('sends security headers', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self' https:\/\/cdnjs.cloudflare.com/);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('a failed scores read is a 503 and never overwrites the saved file', async () => {
  const flaky = fakeDropbox();
  flaky.files.set('/_beatmouse/scores.json', JSON.stringify({ 'Lone_Digger/Expert': [{ id: '9', name: 'Old', score: 5, hit: 1, notes: 1 }] }));
  const realDownload = flaky.filesDownload;
  let down = true;
  flaky.filesDownload = async (args) => {
    if (down && args.path.endsWith('scores.json')) throw new Error('dropbox down');
    return realDownload(args);
  };
  const s = createScores({ dbx: flaky, path: '/_beatmouse/scores.json', log: quiet, saveDelayMs: 0 });
  await assert.rejects(s.submit({ song: 'Lone_Digger', difficulty: 'Expert', user: { id: '1', name: 'A' }, score: 1, hit: 1, notes: 1 }), { status: 503 });
  assert.equal(flaky.uploads.length, 0);
  down = false;
  await s.submit({ song: 'Lone_Digger', difficulty: 'Expert', user: { id: '1', name: 'A' }, score: 1, hit: 1, notes: 1 });
  assert.deepEqual((await s.top('Lone_Digger', 'Expert')).map((e) => e.name), ['Old', 'A']);
});

test('a failed scores save is retried', async () => {
  const flaky = fakeDropbox();
  const realUpload = flaky.filesUpload;
  let failures = 1;
  flaky.filesUpload = async (args) => {
    if (failures-- > 0) throw new Error('dropbox down');
    return realUpload(args);
  };
  const s = createScores({ dbx: flaky, path: '/_beatmouse/scores.json', log: quiet, saveDelayMs: 0, retryDelayMs: 10 });
  await s.submit({ song: 'Lone_Digger', difficulty: 'Expert', user: { id: '1', name: 'A' }, score: 1, hit: 1, notes: 1 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await s.flush();
  assert.equal(JSON.parse(flaky.files.get('/_beatmouse/scores.json'))['Lone_Digger/Expert'][0].name, 'A');
});

test('login returns to a page on this site and nowhere else', async () => {
  const login = await fetch(`${base}/login?next=/upload.html`, { redirect: 'manual' });
  assert.ok(login.headers.getSetCookie().some((c) => c.startsWith('bm_login_next=%2Fupload.html')));
  const back = (next) => fetch(`${base}/discord?code=good&state=s1`, {
    redirect: 'manual',
    headers: { cookie: `bm_oauth_state=s1; bm_login_next=${encodeURIComponent(next)}` },
  }).then((res) => res.headers.get('location'));
  assert.equal(await back('/upload.html'), '/upload.html');
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/ x']) assert.equal(await back(bad), '/');
});
