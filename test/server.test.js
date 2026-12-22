const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createCatalog } = require('../server/catalog');
const { createScores } = require('../server/scores');
const { createLikes } = require('../server/likes');
const { createUsers } = require('../server/users');
const { createApp } = require('../server/app');
const { createRuns, replay } = require('../server/runs');
const { playerName } = require('../server/names');
const { modifiedHeading, noteHeading } = require('../Public/scripts/scoring.js');

const SECRET = 'test-secret';
const quiet = { info() {}, warn(...a) { if (process.env.DBG) console.error(...a); }, error() {} };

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

// Three notes at 125 BPM: 0 s, 0.48 s and 240 s (beat 500), so a run must last about four minutes.
const note = (b) => ({ _time: b, _lineIndex: 1, _lineLayer: 0, _type: 1, _cutDirection: 1 });
const EXPERT = JSON.stringify({ _version: '2.0.0', _notes: [note(0), note(1), note(500), { ...note(2), _type: 3 }] });

function fakeDropbox() {
  const files = new Map([
    ['/Lone_Digger/Info.dat', JSON.stringify(info)],
    ['/Lone_Digger/Expert.dat', EXPERT],
    ['/Lone_Digger/ExpertEasy.dat', 'other'],
    ['/Lone_Digger/song.egg', 'audio'],
    ['/Other/Info.dat', 'not json'],
  ]);
  const snapshot = () => [...files.keys(), '/_beatmouse/scores.json'].map((p) => [p, dbx.revs[p] || `rev-${p.length}`]);
  const fileEntry = ([p, rev]) => ({ '.tag': 'file', path_display: p, path_lower: p.toLowerCase(), rev });
  // Like Dropbox: pages of entries, and a final cursor that later returns only what changed since.
  const page = (entries, seen) => ({ result: { entries: entries.slice(0, 3), has_more: entries.length > 3, cursor: { rest: entries.slice(3), seen } } });
  const dbx = {
    files,
    revs: {},
    uploads: [],
    calls: { list: 0, changes: 0 },
    failList: false,
    failDownloads: false,
    resetCursor: false,
    async filesListFolder() {
      dbx.calls.list++;
      if (dbx.failList) throw new Error('dropbox down');
      const now = snapshot();
      return page([{ '.tag': 'folder', path_display: '/_beatmouse', path_lower: '/_beatmouse' }, ...now.map(fileEntry)], now);
    },
    async filesListFolderContinue({ cursor }) {
      dbx.calls.changes++;
      if (dbx.failList) throw new Error('dropbox down');
      if (dbx.resetCursor) {
        dbx.resetCursor = false;
        throw Object.assign(new Error('reset'), { status: 409, error: { error_summary: 'reset/..' } });
      }
      if (cursor.rest.length) return page(cursor.rest, cursor.seen);
      const now = snapshot();
      const before = new Map(cursor.seen);
      const paths = new Set(now.map(([p]) => p));
      // Deleting a whole folder is reported as one entry for the folder.
      const gone = [...before.keys()].filter((p) => !paths.has(p)).map((p) => {
        const dir = p.slice(0, p.lastIndexOf('/'));
        const path = [...paths].some((q) => q.startsWith(dir + '/')) ? p : dir;
        return { '.tag': 'deleted', path_display: path, path_lower: path.toLowerCase() };
      });
      return page([...gone, ...now.filter(([p, rev]) => before.get(p) !== rev).map(fileEntry)], now);
    },
    async filesDownload({ path }) {
      if (dbx.failDownloads) throw new Error('dropbox busy');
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

let server, base, dbx, scores, likes, users, fetchCalls;

async function start({ failUpstream = false } = {}) {
  dbx = fakeDropbox();
  const catalog = createCatalog({ dbx, log: quiet, minSyncGapMs: 0 });
  catalog.start(0);
  await catalog.whenReady(1000);
  scores = createScores({ dbx, path: '/_beatmouse/scores.json', log: quiet, saveDelayMs: 0 });
  likes = createLikes({ dbx, path: '/_beatmouse/likes.json', log: quiet, saveDelayMs: 0 });
  users = createUsers({ dbx, path: '/_beatmouse/users.json', log: quiet, saveDelayMs: 0 });
  fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(url);
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ id_token: 'google-token' });
    if (failUpstream) return new Response('nope', { status: 500 });
    const body = Buffer.from(dbx.files.get(url.replace('https://dl.example', '')));
    return new Response(body, { headers: { 'content-length': String(body.length) } });
  };
  // Stand-ins for Google's and Apple's key checks: the token text says who it is for.
  const fakeVerify = (who) => async (token, { audience, nonce }) => {
    if (token !== `${who}-token` || !audience) throw new Error('bad token');
    return { sub: `${who}-sub`, name: who === 'google' ? 'Gia' : undefined, picture: 'https://lh3.googleusercontent.com/a', nonce };
  };
  const app = createApp({ catalog, scores, likes, users, dbx, oauth: fakeOauth, google: { clientId: 'g', clientSecret: 's' }, apple: { servicesId: 'a' },
    baseUrl: 'http://bm.test', jwtSecret: SECRET, adminIds: ['1'], log: quiet, fetchImpl, verifiers: { google: fakeVerify('google'), apple: fakeVerify('apple') } });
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
  assert.deepEqual(lone.meta.difficulties, ['Expert'], 'only OneSaber maps are listed');
  assert.equal(songs.find((s) => s.name === 'Other').meta, null);
});

test('serves the exact file asked for, with long caching when the rev matches', async () => {
  const rev = `rev-${'/Lone_Digger/Expert.dat'.length}`;
  const res = await fetch(`${base}/api/songs/Lone_Digger/files/Expert.dat?rev=${rev}`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), EXPERT);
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

const addSong = (d, name) => {
  d.files.set(`/${name}/Info.dat`, JSON.stringify({ ...info, _songName: name }));
  d.files.set(`/${name}/Expert.dat`, EXPERT);
  d.files.set(`/${name}/song.egg`, 'audio');
};
const listedNames = async () => (await (await fetch(`${base}/api/songs`)).json()).map((s) => s.name).sort();

test('a song added to Dropbox is in the next song list, asking Dropbox only for changes', async () => {
  addSong(dbx, 'Fresh');
  assert.deepEqual(await listedNames(), ['Fresh', 'Lone_Digger', 'Other']);
  assert.equal(dbx.calls.list, 1);
});

test('a song deleted from Dropbox leaves the next song list', async () => {
  for (const p of [...dbx.files.keys()]) if (p.startsWith('/Lone_Digger/')) dbx.files.delete(p);
  assert.deepEqual(await listedNames(), ['Other']);
});

test('a server copy that has not seen a new song yet still serves its files, runs and likes', async () => {
  addSong(dbx, 'Fresh');
  assert.equal((await fetch(`${base}/api/songs/Fresh/files/Expert.dat`)).status, 200);
  addSong(dbx, 'Fresher');
  assert.equal((await post('/api/runs', { song: 'Fresher', difficulty: 'Expert' }, cookieFor('5'))).status, 200);
  addSong(dbx, 'Freshest');
  const like = await fetch(`${base}/api/likes/Freshest`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookieFor('5') }, body: '{"liked":true}' });
  assert.equal(like.status, 200);
});

test('a song still uploading is not listed until its audio is there', async () => {
  dbx.files.set('/Slow/Expert.dat', EXPERT);
  assert.ok(!(await listedNames()).includes('Slow'));
  dbx.files.set('/Slow/Info.dat', JSON.stringify(info));
  assert.ok(!(await listedNames()).includes('Slow'));
  dbx.files.set('/Slow/song.egg', 'audio');
  assert.ok((await listedNames()).includes('Slow'));
});

test('an Info.dat that failed to download is tried again', async () => {
  dbx.failDownloads = true;
  addSong(dbx, 'Fresh');
  await listedNames();
  dbx.failDownloads = false;
  const songs = await (await fetch(`${base}/api/songs`)).json();
  assert.equal(songs.find((s) => s.name === 'Fresh').meta.title, 'Fresh');
});

test('the song list survives a Dropbox outage and an expired cursor', async () => {
  dbx.failList = true;
  assert.deepEqual(await listedNames(), ['Lone_Digger', 'Other']);
  dbx.failList = false;
  dbx.resetCursor = true;
  addSong(dbx, 'Fresh');
  dbx.files.delete('/Other/Info.dat');
  assert.deepEqual(await listedNames(), ['Fresh', 'Lone_Digger']);
  assert.equal(dbx.calls.list, 2);
});

test('many players asking at once cost one Dropbox call', async () => {
  const d = fakeDropbox();
  const catalog = createCatalog({ dbx: d, log: quiet, minSyncGapMs: 60000 });
  await Promise.all([catalog.sync(), catalog.sync(), catalog.sync()]);
  await catalog.sync();
  assert.equal(d.calls.list, 1);
  addSong(d, 'Fresh');
  await catalog.refresh(); // the upload page's refresh never waits for the gap
  assert.ok(catalog.getSong('Fresh'));
});

// Starts a login and returns the provider's state plus the flow cookie to send back.
async function beginLogin(provider, query = '') {
  const res = await fetch(`${base}/login/${provider}${query}`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('bm_oauth='));
  assert.match(cookie, /HttpOnly/);
  return { state: new URL(res.headers.get('location')).searchParams.get('state'), cookie: cookie.split(';')[0], location: res.headers.get('location') };
}
const sessionOf = (res) => res.headers.getSetCookie().find((c) => c.startsWith('bm_session='));

test('login rejects a mismatched or missing state', async () => {
  const { state, cookie } = await beginLogin('discord');
  const noCode = await fetch(`${base}/discord`, { redirect: 'manual' });
  assert.equal(noCode.headers.get('location'), '/?login=failed');
  const wrong = await fetch(`${base}/discord?code=good&state=other`, { redirect: 'manual', headers: { cookie } });
  assert.equal(wrong.headers.get('location'), '/?login=failed');
  const noCookie = await fetch(`${base}/discord?code=good&state=${state}`, { redirect: 'manual' });
  assert.equal(noCookie.headers.get('location'), '/?login=failed');
  assert.equal((await fetch(`${base}/login/myspace`, { redirect: 'manual' })).status, 503);
});

test('a good Discord login sets an httpOnly session cookie, keeps the Discord id and /api/me reads it', async () => {
  const { state, cookie } = await beginLogin('discord', '?next=/upload.html');
  const res = await fetch(`${base}/discord?code=good&state=${state}`, { redirect: 'manual', headers: { cookie } });
  assert.equal(res.headers.get('location'), '/upload.html');
  assert.doesNotMatch(await res.text(), /<script/i);
  const session = sessionOf(res);
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/);

  const me = await (await fetch(`${base}/api/me`, { headers: { cookie: session.split(';')[0] } })).json();
  assert.equal(me.user.id, '42');
  assert.equal(me.user.name, 'Chris </script>');
  assert.equal(me.user.avatarUrl, 'https://cdn.discordapp.com/avatars/42/abc.png?size=128');
  assert.deepEqual(me.providers, ['discord', 'google', 'apple']);

  const forged = await (await fetch(`${base}/api/me`, { headers: { cookie: `bm_session=${jwt.sign({ name: 'x' }, 'wrong', { subject: '42' })}` } })).json();
  assert.equal(forged.user, null);
  const ticket = await (await fetch(`${base}/api/me`, { headers: { cookie: `bm_session=${ticketFor('42', 0)}` } })).json();
  assert.equal(ticket.user, null);
});

test('Google and Apple logins create accounts saved without emails or tokens', async () => {
  const g = await beginLogin('google');
  assert.match(g.location, /^https:\/\/accounts\.google\.com\/.*redirect_uri=http%3A%2F%2Fbm\.test%2Fauth%2Fgoogle%2Fcallback/);
  const gRes = await fetch(`${base}/auth/google/callback?code=c&state=${g.state}`, { redirect: 'manual', headers: { cookie: g.cookie } });
  assert.equal(gRes.headers.get('location'), '/');
  const gMe = await (await fetch(`${base}/api/me`, { headers: { cookie: sessionOf(gRes).split(';')[0] } })).json();
  assert.match(gMe.user.id, /^u[0-9a-f]{24}$/);
  assert.equal(gMe.user.name, 'Gia');

  // Apple posts the result back as a form, with the name only on the first login.
  const appleLogin = async (extra = {}) => {
    const a = await beginLogin('apple');
    return fetch(`${base}/auth/apple/callback`, { method: 'POST', redirect: 'manual', headers: { cookie: a.cookie },
      body: new URLSearchParams({ state: a.state, id_token: 'apple-token', ...extra }) });
  };
  const first = await appleLogin({ user: JSON.stringify({ name: { firstName: 'Ann', lastName: 'Lee' }, email: 'a@b.c' }) });
  const again = await appleLogin();
  const meA = await (await fetch(`${base}/api/me`, { headers: { cookie: sessionOf(first).split(';')[0] } })).json();
  const meB = await (await fetch(`${base}/api/me`, { headers: { cookie: sessionOf(again).split(';')[0] } })).json();
  assert.equal(meA.user.name, 'Ann Lee');
  assert.equal(meB.user.id, meA.user.id);
  assert.equal(meB.user.name, 'Ann Lee');
  const bad = await (async () => { const a = await beginLogin('apple'); return fetch(`${base}/auth/apple/callback`, { method: 'POST', redirect: 'manual', headers: { cookie: a.cookie }, body: new URLSearchParams({ state: a.state, id_token: 'forged' }) }); })();
  assert.equal(bad.headers.get('location'), '/?login=failed');

  await users.flush();
  const saved = dbx.files.get('/_beatmouse/users.json');
  assert.doesNotMatch(saved, /a@b\.c|apple-token|google-token/);
  assert.match(saved, /"apple:apple-sub"/);
});

test('the app logs in with a one-time code and its secret, then uses a bearer token across origins', async () => {
  const verifier = 'v'.repeat(50);
  const challenge = require('crypto').createHash('sha256').update(verifier).digest('base64url');
  const { state, cookie } = await beginLogin('discord', `?app=${challenge}`);
  const res = await fetch(`${base}/discord?code=good&state=${state}`, { redirect: 'manual', headers: { cookie } });
  const back = new URL(res.headers.get('location'));
  assert.equal(back.protocol, 'beatmouse:');
  assert.equal(sessionOf(res), undefined);
  const code = back.searchParams.get('code');

  assert.equal((await post('/api/auth/app', { code, verifier: 'w'.repeat(50) })).status, 400);
  const { token } = await (await post('/api/auth/app', { code, verifier })).json();
  const headers = { authorization: `Bearer ${token}`, origin: 'capacitor://localhost' };
  const me = await fetch(`${base}/api/me`, { headers });
  assert.equal(me.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  assert.equal((await me.json()).user.id, '42');
  const cover = await fetch(`${base}/api/songs/Lone_Digger/files/Info.dat`, { headers: { origin: 'capacitor://localhost' } });
  assert.equal(cover.headers.get('cross-origin-resource-policy'), 'cross-origin');
  const pre = await fetch(`${base}/api/likes`, { method: 'OPTIONS', headers: { origin: 'https://localhost' } });
  assert.equal(pre.status, 204);
  const other = await fetch(`${base}/api/me`, { headers: { origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  assert.equal((await post('/api/auth/app', { code: token, verifier })).status, 400); // a session is not a code
});

test('deleting an account removes its likes and scores and ends its sessions', async () => {
  const { state, cookie } = await beginLogin('discord');
  const session = sessionOf(await fetch(`${base}/discord?code=good&state=${state}`, { redirect: 'manual', headers: { cookie } })).split(';')[0];
  await new Promise((r) => setTimeout(r, 1100)); // sessions are stamped to the second
  await likes.set('42', 'Lone_Digger', true);
  await scores.submit({ song: 'Lone_Digger', difficulty: 'Expert', user: { id: '42', name: 'Chris' }, score: 10, hit: 1, notes: 3 });
  assert.equal((await fetch(`${base}/api/me`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${base}/api/me`, { method: 'DELETE', headers: { cookie: session } })).status, 204);
  assert.deepEqual(await likes.list('42'), []);
  assert.deepEqual(await scores.top('Lone_Digger', 'Expert'), []);
  assert.equal((await (await fetch(`${base}/api/me`, { headers: { cookie: session } })).json()).user, null);
  // Logging in again later starts a fresh account under the same Discord id.
  const again = await beginLogin('discord');
  const fresh = sessionOf(await fetch(`${base}/discord?code=good&state=${again.state}`, { redirect: 'manual', headers: { cookie: again.cookie } })).split(';')[0];
  assert.equal((await (await fetch(`${base}/api/me`, { headers: { cookie: fresh } })).json()).user.id, '42');
});

// A clean downward cut through the middle of a note at time t with a full follow-through: 45 points + 70 for a swing
// that starts 2 cube sizes before it.
const DOWN = 1.5708;
const cut = (t, points, before, { dt = 0.01, u = 0, v = 0, heading = DOWN, after = 1.2 } = {}) => [t, points, t + dt, u, v, heading, before, after];
const SWING_100 = 11 / 7, SWING_110 = 13 / 7; // for cuts worth 100 and 110

// A ticket as if the run had started `ago` seconds back.
const ticketFor = (id, ago, song = 'Lone_Digger', difficulty = 'Expert') =>
  jwt.sign({ song, difficulty, iat: Math.floor(Date.now() / 1000) - ago }, SECRET, { subject: id, expiresIn: '3h', audience: 'run' });

test('scores are worked out on the server from a ticketed run log and keep each player best', async () => {
  const events = [cut(0, 100, SWING_100), cut(0.48, 110, SWING_110), [240, -1]]; // 100 + 110*2, then a miss
  const run = { ticket: ticketFor('7', 300), events };
  assert.equal((await post('/api/scores', run)).status, 401);
  const me = cookieFor('7', 'Ana');

  // Tickets: only for real songs, signed for this player, and the run can't end before the song does.
  assert.equal((await post('/api/runs', { song: 'Lone_Digger', difficulty: 'Easy' }, me)).status, 400);
  assert.equal((await post('/api/runs', { song: 'Nope', difficulty: 'Expert' }, me)).status, 400);
  const { ticket } = await (await post('/api/runs', { song: 'Lone_Digger', difficulty: 'Expert' }, me)).json();
  const tooFast = await post('/api/scores', { ticket, events }, me);
  assert.equal(tooFast.status, 400);
  assert.match((await tooFast.json()).error, /faster/);
  assert.equal((await post('/api/scores', run, cookieFor('8'))).status, 400);
  assert.equal((await post('/api/scores', { ...run, ticket: jwt.sign({ song: 'Lone_Digger', difficulty: 'Expert' }, 'wrong', { subject: '7', audience: 'run' }) }, me)).status, 400);
  assert.equal((await post('/api/scores', { ...run, ticket: me.split('=')[1] }, me)).status, 400); // a session cookie is not a ticket

  // The browser's score is ignored even if sent.
  assert.deepEqual(await (await post('/api/scores', { ...run, score: 999999 }, me)).json(), { improved: true, best: 320 });
  assert.deepEqual(await (await post('/api/scores', { ...run, events: [cut(0, 45, 0), cut(0.48, 45, 0), [240, -1]] }, me)).json(), { improved: false, best: 320 });
  // A bomb or wall break resets the combo: 115 + 115 (x1 again) + 115*2.
  await post('/api/scores', { ticket: ticketFor('8', 300), events: [cut(0, 115, 2), [0.3, -2], cut(0.48, 115, 2), cut(240, 115, 2)] }, cookieFor('8', 'Ben'));

  const board = await (await fetch(`${base}/api/scores?song=Lone_Digger&difficulty=Expert`)).json();
  assert.deepEqual(board.scores.map((s) => [s.name, s.score, s.hit, s.notes]), [['Ben', 460, 3, 3], ['Ana', 320, 2, 3]]);
  assert.equal(board.scores[0].id, undefined);

  // Admins can list ids and remove a cheated entry.
  assert.equal((await fetch(`${base}/api/admin/scores?song=Lone_Digger&difficulty=Expert`, { headers: { cookie: me } })).status, 403);
  const admin = cookieFor('1');
  const listed = await (await fetch(`${base}/api/admin/scores?song=Lone_Digger&difficulty=Expert`, { headers: { cookie: admin } })).json();
  assert.deepEqual(listed.scores.map((s) => s.id), ['8', '7']);
  const del = (user) => fetch(`${base}/api/admin/scores?song=Lone_Digger&difficulty=Expert&user=${user}`, { method: 'DELETE', headers: { cookie: admin } });
  assert.equal((await del('8')).status, 200);
  assert.equal((await del('8')).status, 404);
  await post('/api/scores', { ticket: ticketFor('8', 300), events: [cut(0, 115, 2), [0.3, -2], cut(0.48, 115, 2), cut(240, 115, 2)] }, cookieFor('8', 'Ben'));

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
  assert.equal((await put('beatsaver:nope', true, a)).status, 400);
  assert.deepEqual((await (await put('beatsaver:25f', true, a)).json()).likes, ['Lone_Digger', 'beatsaver:25f']);
  await put('beatsaver:25f', false, a);
  await put('Lone_Digger', true, a); // liking twice keeps one entry
  await put('Other', true, a);
  assert.deepEqual((await get(a)).likes, ['Lone_Digger', 'Other']);
  assert.deepEqual((await get(b)).likes, []);
  assert.deepEqual((await (await put('Lone_Digger', false, a)).json()).likes, ['Other']);
  assert.equal((await put('Gone', false, a)).status, 200); // unliking a removed song is fine

  await likes.flush();
  assert.deepEqual(JSON.parse(dbx.files.get('/_beatmouse/likes.json')), { 5: ['Other'] });
});

test('settings need a login, follow the player and keep keys added later', async () => {
  const put = (settings, cookie) => fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ settings }),
  });
  const get = (cookie) => fetch(`${base}/api/settings`, { headers: { cookie } }).then((r) => r.json());
  assert.equal((await fetch(`${base}/api/settings`)).status, 401);
  const a = cookieFor('5');
  assert.deepEqual(await get(a), { settings: null });
  assert.equal((await put([1], a)).status, 400);
  assert.equal((await put({ app_version: 3.1, stage: { value: 'neon' }, someFutureSetting: true }, a)).status, 204);
  assert.deepEqual((await get(a)).settings, { app_version: 3.1, stage: { value: 'neon' }, someFutureSetting: true });
  assert.deepEqual(await get(cookieFor('6')), { settings: null });
});

test('sends security headers', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self' https:\/\/cdnjs.cloudflare.com/);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('a failed scores read is a 503 and never overwrites the saved file', async () => {
  const flaky = fakeDropbox();
  flaky.files.set('/_beatmouse/scores.json', JSON.stringify({ 'Lone_Digger/Expert': [{ id: '9', name: 'Old', score: 5, max: 9, hit: 1, notes: 1 }, { id: '8', name: 'Before 115', score: 900, hit: 1, notes: 1 }] }));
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
  const back = async (next) => {
    const { state, cookie } = await beginLogin('discord', `?next=${encodeURIComponent(next)}`);
    return (await fetch(`${base}/discord?code=good&state=${state}`, { redirect: 'manual', headers: { cookie } })).headers.get('location');
  };
  assert.equal(await back('/upload.html'), '/upload.html');
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/ x']) assert.equal(await back(bad), '/');
});

test('a run log must cover every note once, and each cut is judged again with the server settings', () => {
  const notes = [{ t: 0, link: false, heading: DOWN }, { t: 0.48, link: true, heading: null }, { t: 240, link: false, heading: DOWN }];
  assert.deepEqual(replay(notes, [cut(0, 100, SWING_100), cut(0.48, 20, 0, { heading: 0 }), cut(240, 115, 9)]), { score: 100 + 40 + 345, max: 115 + 40 + 345, hit: 3, notes: 3 });
  assert.deepEqual(replay(notes, [cut(0, 0, 0, { u: 1.3, after: 0 }), [0.48, -1], [240, -1]]), { score: 0, max: 500, hit: 1, notes: 3 });
  const rest = [cut(0.48, 20, 0), [240, -1]];
  for (const [why, bad] of [
    ['incomplete', [cut(0, 100, SWING_100), cut(0.48, 20, 0)]],
    ['note twice', [cut(0, 100, SWING_100), ...rest, [240, -1]]],
    ['not a note time', [cut(0, 100, SWING_100), cut(0.5, 20, 0), [240, -1]]],
    ['misses moved first to keep the combo', [[240, -1], cut(0, 115, 2), cut(0.48, 20, 0)]],
    ['wrong points', [cut(0, 115, SWING_100), ...rest]],
    ['link not 20', [cut(0, 100, SWING_100), cut(0.48, 110, 0), [240, -1]]],
    ['bigger hitbox', [cut(0, 100, SWING_100, { u: 2 }), ...rest]],
    ['cut too late', [cut(0, 100, SWING_100, { dt: 0.3 }), ...rest]],
    ['cut too early', [cut(0, 100, SWING_100, { dt: -0.2 }), ...rest]],
    ['wrong direction', [cut(0, 100, SWING_100, { heading: 0 }), ...rest]],
    ['follow-through not counted', [cut(0, 100, SWING_100, { after: 0.5 }), ...rest]],
    ['cut data missing', [[0, 100], ...rest]],
    ['not numbers', [[0, 100, 'x', 0, 0, DOWN, 1], ...rest]],
    ['not a list', 'nope'],
  ]) assert.ok(replay(notes, bad).error, why);
});

test('modifiers are signed into the ticket and change the score and the judging', async () => {
  const me = cookieFor('77', 'Mod');
  const start = (modifiers) => post('/api/runs', { song: 'Lone_Digger', difficulty: 'Expert', modifiers }, me);
  for (const bad of ['dots', ['nope'], ['toString'], ['dots', 'dots'], ['slow', 'fast'], ['dots', 'vanish'], [1]]) assert.equal((await start(bad)).status, 400, String(bad));
  const { ticket } = await (await start(['noBombs', 'late'])).json();
  assert.deepEqual(jwt.decode(ticket).modifiers, ['noBombs', 'late']);

  const catalog = createCatalog({ dbx, log: quiet });
  await catalog.refresh();
  const runs = createRuns({ catalog, dbx, secret: SECRET, log: quiet });
  const submit = async (modifiers, events, ago = 300) => {
    const ticket = jwt.sign({ song: 'Lone_Digger', difficulty: 'Expert', modifiers, iat: Math.floor(Date.now() / 1000) - ago }, SECRET, { subject: '77', expiresIn: '3h', audience: 'run' });
    const run = await runs.check({ id: '77' }, ticket, events);
    return run.error || run.score;
  };
  const run = [cut(0, 100, SWING_100), cut(0.48, 110, SWING_110), [240, -1]]; // 320 points
  assert.equal(await submit([], run), 320);
  assert.equal(await submit(['noBombs', 'late'], run), Math.floor(320 * 0.99));
  // Wider and tighter hitboxes.
  const wide = [cut(0, 85, SWING_100, { u: 1.5 }), [0.48, -1], [240, -1]];
  assert.match(await submit([], wide), /outside/);
  assert.equal(typeof await submit(['bigHitbox'], [cut(0, 86, SWING_100, { u: 1.5 }), [0.48, -1], [240, -1]]), 'number');
  assert.match(await submit(['strict'], [cut(0, 100, SWING_100, { u: 1.2 }), [0.48, -1], [240, -1]]), /outside/);
  // Dots take any direction, for the same points.
  assert.equal(await submit(['dots'], [cut(0, 100, SWING_100, { heading: 0 }), [0.48, -1], [240, -1]]), 70);
  // Song speed sets how soon a run can end.
  assert.equal(await submit(['fast'], run, 205), 368);
  assert.match(await submit([], run, 205), /faster/);
  assert.match(await submit(['slow'], run, 250), /faster/);
  // One life: a miss fails the song, and failed songs are not ranked.
  assert.match(await submit(['oneLife'], [cut(0, 100, SWING_100), [0.48, -1], [240, -1]]), /failed/);
  assert.equal(await submit(['oneLife'], [cut(0, 100, SWING_100), [0.3, -2], cut(0.48, 110, SWING_110), cut(240, 110, SWING_110)]), Math.floor((100 + 110 + 220) * 1.1));
});

test('a run whose energy ran out is rejected, unless No fail is on', () => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ t: i, link: false, heading: DOWN }));
  const misses = (n) => notes.map((note, i) => (i < n ? [note.t, -1] : cut(note.t, 100, SWING_100)));
  assert.equal(replay(notes, misses(8)).hit, 4); // 50 - 8 * 6 = 2 energy left
  assert.match(replay(notes, misses(9)).error, /failed/);
  assert.match(replay(notes, [...misses(8).slice(0, 8), [7.5, -2], ...misses(8).slice(8)]).error, /failed/, 'bombs and walls drain it too');
  assert.equal(replay(notes, misses(9), undefined, ['noFail']).hit, 3);
});

test('a cut is worth 70 for the swing before it, 30 for the follow-through and 15 for the middle', () => {
  const { judgeCut, perfectPoints } = require('../Public/scripts/scoring.js');
  const { CONFIG } = require('../Public/scripts/config.js');
  const points = (c, note = { t: 0, heading: DOWN }) => judgeCut(note, { t: 0, u: 0, v: 0, heading: DOWN, before: 0, after: 0, ...c }, CONFIG);
  const edge = { u: CONFIG.hitboxScale };
  assert.equal(points({ ...edge, before: 5 }), 70);
  assert.equal(points({ ...edge, before: 1 }), 35);
  assert.equal(points({ ...edge, after: 5 }), 30);
  assert.equal(points({}), 15);
  assert.equal(points({ u: CONFIG.hitboxScale / 2 }), 8);
  assert.equal(points({ v: 1 }), 15, 'how deep the blade was when the cut was seen does not matter');
  assert.equal(points({ before: 5, after: 5 }, { t: 0, heading: null }), 115, 'dots too');
  assert.equal(points({}, { t: 0, heading: null, link: true }), 20);
  assert.deepEqual([1, 8, 9].map((n) => perfectPoints(false, n, CONFIG)), [115, 920, 920]);
});

test('small notes and the much faster song', () => {
  const { validModifiers, modifiedConfig, songSpeed, scoreMultiplier } = require('../Public/scripts/scoring.js');
  const { CONFIG } = require('../Public/scripts/config.js');
  assert.equal(modifiedConfig(['smallNotes'], CONFIG).noteSize, CONFIG.smallNoteSize);
  assert.equal(songSpeed(['faster'], CONFIG), 1.5);
  assert.equal(scoreMultiplier(['smallNotes', 'faster'], CONFIG), 1.43);
  for (const clash of [['faster', 'fast'], ['faster', 'slow'], ['smallNotes', 'bigHitbox']]) assert.equal(validModifiers(clash, CONFIG), false, clash.join());
});

test("a guest's run counts once, for the account they log in to", async () => {
  const { ticket } = await (await post('/api/runs', { song: 'Lone_Digger', difficulty: 'Expert' })).json();
  assert.equal(jwt.decode(ticket).sub, 'guest');
  const { exp, aud, sub, iat, ...claims } = jwt.decode(ticket);
  const played = jwt.sign({ ...claims, iat: iat - 300 }, SECRET, { subject: sub, expiresIn: '7d', audience: aud }); // the song has played
  const run = { ticket: played, events: [cut(0, 100, SWING_100), cut(0.48, 110, SWING_110), [240, -1]] };
  assert.equal((await post('/api/scores', run)).status, 401);
  assert.deepEqual(await (await post('/api/scores', run, cookieFor('7'))).json(), { improved: true, best: 320 });
  assert.equal((await post('/api/scores', run, cookieFor('8'))).status, 400, 'not for a second account');
  assert.equal((await post('/api/scores', run, cookieFor('7'))).status, 200, 'the same account can send it again');
});

test('players can pick a name, which sticks through logins and shows on their scores', async () => {
  const setName = (name, cookie) => fetch(`${base}/api/me`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name }) });
  const { state, cookie } = await beginLogin('discord');
  const login = async (l) => sessionOf(await fetch(`${base}/discord?code=good&state=${l.state}`, { redirect: 'manual', headers: { cookie: l.cookie } })).split(';')[0];
  const me = await login({ state, cookie });
  await scores.submit({ song: 'Lone_Digger', difficulty: 'Expert', user: { id: '42', name: 'Old' }, score: 10, hit: 1, notes: 3 });
  assert.equal((await setName('Zoe', '')).status, 401);
  assert.equal((await setName('<b>hi</b>', me)).status, 400);
  for (const bad of ['', 'A', 'x'.repeat(21), 'a\u200bb', '...', 5]) assert.equal(playerName(bad), null, String(bad));
  assert.deepEqual(await (await setName('  Zoë   K. ', me)).json(), { name: 'Zoë K.' });
  const nameOf = async (c) => (await (await fetch(`${base}/api/me`, { headers: { cookie: c } })).json()).user.name;
  assert.equal(await nameOf(me), 'Zoë K.', 'without logging in again');
  assert.equal((await scores.top('Lone_Digger', 'Expert'))[0].name, 'Zoë K.');
  assert.equal(await nameOf(await login(await beginLogin('discord'))), 'Zoë K.');
});

test('browser errors are grouped, for admins only', async () => {
  const send = (message, stack = 'at draw (/scripts/level.js:12:3)') => post('/api/crashes', { message, stack, screen: 'game', device: 'web x' });
  assert.equal((await send('TypeError: x')).status, 204);
  await send('TypeError: x', 'at other (/scripts/level.js:12:9)');
  await send('RangeError: y');
  assert.equal((await post('/api/crashes', { stack: 'x' })).status, 400);
  const list = (cookie) => fetch(`${base}/api/admin/crashes`, { headers: { cookie } });
  assert.equal((await list(cookieFor('5'))).status, 403);
  const { crashes } = await (await list(cookieFor('1'))).json();
  assert.deepEqual(crashes.map((c) => [c.message, c.count]).sort(), [['RangeError: y', 1], ['TypeError: x', 2]]);
  assert.equal((await fetch(`${base}/api/admin/crashes`, { method: 'DELETE', headers: { cookie: cookieFor('1') } })).status, 204);
  assert.deepEqual((await (await list(cookieFor('1'))).json()).crashes, []);
});

test('players get their own rank and their best runs', async () => {
  for (let i = 0; i < 12; i++) await scores.submit({ song: 'Album/Lone', difficulty: 'Expert', user: { id: `p${i}`, name: `P${i}` }, score: 1000 - i, max: 1000, hit: 1, notes: 2 });
  const board = async (cookie) => (await fetch(`${base}/api/scores?song=Album%2FLone&difficulty=Expert`, { headers: cookie ? { cookie } : {} })).json();
  assert.equal((await board()).me, null);
  assert.equal((await board(cookieFor('nobody'))).me, null);
  const mine = await board(cookieFor('p11'));
  assert.equal(mine.scores.length, 10);
  assert.deepEqual(mine.me, { rank: 12, score: 989 });
  assert.equal((await fetch(`${base}/api/me/scores`)).status, 401);
  const res = await fetch(`${base}/api/me/scores`, { headers: { cookie: cookieFor('p11') } });
  assert.deepEqual(await res.json(), { scores: [{ song: 'Album/Lone', difficulty: 'Expert', score: 989, max: 1000, hit: 1, notes: 2 }] });
});

test('BeatSaver runs are checked against the map BeatSaver has', async () => {
  const JSZip = require('../Public/scripts/jszip.js');
  const hash = 'a'.repeat(40);
  const zip = new JSZip();
  zip.file('info.dat', '\uFEFF' + JSON.stringify({ ...info, _difficultyBeatmapSets: [info._difficultyBeatmapSets[1]] })); // two-saber only, so it is converted
  zip.file('Easy.dat', EXPERT);
  const body = await zip.generateAsync({ type: 'nodebuffer' });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === 'https://api.beatsaver.com/maps/id/1a2b') return Response.json({ versions: [{ state: 'Published', hash: hash.toUpperCase() }] });
    if (url === `https://cdn.beatsaver.com/${hash}.zip`) return new Response(body);
    return new Response('', { status: 404 });
  };
  const runs = createRuns({ catalog: null, dbx: null, secret: SECRET, log: quiet, fetchImpl });
  const me = { id: '5' };
  assert.equal(await runs.start(me, 'beatsaver:1a2b', 'Standard Easy', [], 'b'.repeat(40)), null, 'an old or made-up version');
  assert.equal(await runs.start(me, 'beatsaver:1a2b', 'Standard Easy', []), null);
  assert.equal(await runs.start(me, 'beatsaver:9', 'Standard Easy', [], hash), null);
  assert.equal(await runs.start(me, 'beatsaver:1a2b', 'Expert', [], hash), null, 'no such difficulty');
  assert.ok(await runs.start(me, 'beatsaver:1a2b', 'Standard Easy', [], hash));
  assert.equal(calls.filter((u) => u.endsWith('.zip')).length, 1, 'the map is downloaded once');

  const ticket = jwt.sign({ song: 'beatsaver:1a2b', difficulty: 'Standard Easy', modifiers: [], hash, iat: Math.floor(Date.now() / 1000) - 300 }, SECRET, { subject: '5', audience: 'run' });
  const run = await runs.check(me, ticket, [cut(0, 100, SWING_100), [0.48, -1], [240, -1]]);
  assert.deepEqual(run, { song: 'beatsaver:1a2b', difficulty: 'Standard Easy', score: 100, max: 115 * (1 + 2 + 3), hit: 1, notes: 3 });
});

test('song lengths come from the first and last bytes of the audio', async () => {
  const head = Buffer.alloc(64);
  head.write('OggS', 0, 'latin1');
  head.write('\x01vorbis', 28, 'latin1');
  head.writeUInt32LE(44100, 40);
  const tail = Buffer.alloc(40);
  tail.write('OggS', 10, 'latin1');
  tail.writeBigInt64LE(BigInt(44100 * 185), 16);
  const ranges = [];
  const fetchImpl = async (url, { headers }) => {
    ranges.push(headers.Range);
    return new Response(headers.Range.startsWith('bytes=-') ? tail : head, { status: 206 });
  };
  const catalog = createCatalog({ dbx, log: quiet, fetchImpl });
  await catalog.refresh();
  const length = () => catalog.list().find((s) => s.name === 'Lone_Digger').meta.length;
  for (let i = 0; i < 50 && !length(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(length(), 185);
  await catalog.refresh();
  assert.equal(ranges.length, 2, 'known lengths are not looked up again');
});

test('mirroring swaps left and right headings only', () => {
  const same = (a, b) => assert.ok(Math.abs(Math.cos(a) - Math.cos(b)) + Math.abs(Math.sin(a) - Math.sin(b)) < 1e-9);
  for (const [d, m] of [[0, 0], [1, 1], [2, 3], [4, 5], [6, 7]]) same(modifiedHeading(noteHeading(d, 15), ['mirror']), noteHeading(m, -15));
  assert.equal(modifiedHeading(null, ['mirror']), null);
});

test('Beat Sage: passes the song on, checks progress, and refuses bad input', async () => {
  const id = 'a'.repeat(32);
  const calls = [];
  let reply = () => Response.json({ id });
  await new Promise((r) => server.close(r));
  const catalog = { status: () => ({}), whenReady: async () => true };
  const app = createApp({ catalog, dbx, jwtSecret: SECRET, log: quiet, fetchImpl: async (url, opts) => { calls.push({ url, opts }); return reply(); } });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const send = (query, body) => fetch(`${base}/api/beatsage?${query}`, { method: 'POST', body });

  const made = await send('title=T&artist=A', Buffer.from('audio'));
  assert.equal(made.status, 201);
  assert.deepEqual(await made.json(), { id });
  const form = calls[0].opts.body;
  assert.equal(calls[0].url, 'https://beatsage.com/beatsaber_custom_level_create');
  assert.equal(await form.get('audio_file').text(), 'audio');
  assert.equal(form.get('audio_metadata_title'), 'T');
  assert.equal(form.get('modes'), 'OneSaber');

  assert.equal((await send('title=T', Buffer.from('audio'))).status, 400);
  assert.equal((await send('title=T&artist=A')).status, 400);
  assert.equal(calls.length, 1, 'bad input never reaches Beat Sage');
  reply = () => new Response('no', { status: 500 });
  assert.equal((await send('title=T&artist=A', Buffer.from('audio'))).status, 502);

  reply = () => Response.json({ status: 'DONE' });
  assert.deepEqual(await (await fetch(`${base}/api/beatsage/${id}`)).json(), { status: 'DONE' });
  assert.equal((await fetch(`${base}/api/beatsage/..%2Fx`)).status, 400);
});
