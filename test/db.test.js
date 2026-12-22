// Runs against a real Postgres: TEST_DATABASE_URL=postgres://... npm test. Skipped without one.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { openDatabase } = require('../server/db');

const url = process.env.TEST_DATABASE_URL;
const quiet = { info() {}, warn() {}, error() {} };
const opts = { skip: !url && 'set TEST_DATABASE_URL to run' };

const files = {
  '/bm/scores.json': { 'Album/Song/Expert': [{ id: '1', name: 'Ann', score: 900, hit: 9, notes: 10, at: '2026-01-01T00:00:00.000Z' }] },
  '/bm/likes.json': { 1: ['Album/Song'] },
  '/bm/users.json': { links: { 'discord:1': '1' }, users: { 1: { name: 'Ann', avatar: null, providers: ['discord'], created: '2026-01-01T00:00:00.000Z' } }, revoked: { 9: 100 } },
};
const dbx = { async filesDownload({ path }) { return { result: { fileBinary: Buffer.from(JSON.stringify(files[path])) } }; } };

let db;
before(async () => {
  if (!url) return;
  const admin = new Pool({ connectionString: url });
  await admin.query('DROP TABLE IF EXISTS meta, scores, likes, users, links, revoked, settings, guest_runs, crashes');
  await admin.end();
  db = openDatabase({ url, dbx, dir: '/bm', log: quiet });
});
after(() => db && db.close());

test('first boot copies the old JSON files in, once', opts, async () => {
  await db.ready();
  assert.deepEqual(await db.scores.top('Album/Song', 'Expert'), [], 'scores from before the 115-point cuts are cleared');
  await db.scores.submit({ song: 'Kept', difficulty: 'Easy', user: { id: '1', name: 'Ann' }, score: 5, max: 10, hit: 1, notes: 1 });
  assert.deepEqual(await db.likes.list('1'), ['Album/Song']);
  assert.deepEqual(await db.users.get('1'), { id: '1', name: 'Ann', avatar: null });
  assert.equal(await db.users.isRevoked('9', 50), true);
  // A second server copy starting later does not import again.
  const again = openDatabase({ url, dbx: { filesDownload() { throw new Error('should not read'); } }, dir: '/bm', log: quiet });
  await again.ready();
  assert.deepEqual((await again.scores.top('Kept', 'Easy')).map((e) => e.score), [5], 'later starts keep new scores');
  await again.close();
  assert.equal(await db.scores.remove('Kept', 'Easy', '1'), true);
});

test('racing score saves keep the best, and boards rank by score', opts, async () => {
  const user = { id: '2', name: 'Bo' };
  const runs = [500, 950, 700, 950, 100].map((score) => db.scores.submit({ song: 'S', difficulty: 'Hard', user, score, hit: 1, notes: 1 }));
  await Promise.all(runs);
  assert.deepEqual(await db.scores.submit({ song: 'S', difficulty: 'Hard', user, score: 10, hit: 1, notes: 1 }), { improved: false, best: 950 });
  await db.scores.submit({ song: 'S', difficulty: 'Hard', user: { id: '3', name: 'Cy' }, score: 960, max: 990, hit: 1, notes: 1 });
  assert.deepEqual((await db.scores.topWithIds('S', 'Hard')).map((e) => [e.id, e.score]), [['3', 960], ['2', 950]]);
  assert.deepEqual(await db.scores.rank('S', 'Hard', '2'), { rank: 2, score: 950 });
  assert.equal(await db.scores.rank('S', 'Hard', 'nobody'), null);
  assert.deepEqual(await db.scores.ofUser('2'), [{ song: 'S', difficulty: 'Hard', score: 950, max: null, hit: 1, notes: 1 }]);
  assert.equal((await db.scores.ofUser('3'))[0].max, 990);
  assert.equal(await db.scores.remove('S', 'Hard', '3'), true);
  assert.equal(await db.scores.remove('S', 'Hard', '3'), false);
});

test('likes and accounts: sign in, link, settings, delete', opts, async () => {
  assert.deepEqual(await db.likes.set('4', 'A', true), ['A']);
  await Promise.all([db.likes.set('4', 'B', true), db.likes.set('4', 'B', true)]);
  assert.deepEqual(await db.likes.set('4', 'A', false), ['B']);

  const g = await db.users.signIn({ provider: 'google', sub: 'x', name: 'Gia', avatar: 'pic' });
  assert.match(g.id, /^u[0-9a-f]{24}$/);
  assert.deepEqual(await db.users.signIn({ provider: 'google', sub: 'x' }), { id: g.id, name: 'Gia', avatar: 'pic' });
  assert.equal((await db.users.signIn({ provider: 'discord', sub: '77', name: 'D' })).id, '77');

  assert.equal(await db.users.getSettings(g.id), null);
  await db.users.setSettings(g.id, { app_version: 3.1, newThing: [1, 2] });
  await db.users.setSettings(g.id, { app_version: 3.2 }); // a setting not sent is kept
  assert.deepEqual(await db.users.getSettings(g.id), { app_version: 3.2, newThing: [1, 2] });

  await db.users.remove(g.id);
  assert.equal(await db.users.get(g.id), null);
  assert.equal(await db.users.isRevoked(g.id, 0), true);
  assert.notEqual((await db.users.signIn({ provider: 'google', sub: 'x' })).id, g.id, 'a deleted account starts fresh');
});

test('picked names, guest runs and crash reports', opts, async () => {
  const user = await db.users.signIn({ provider: 'google', sub: 'named', name: 'Real Name' });
  await db.scores.submit({ song: 'N', difficulty: 'Easy', user, score: 5, hit: 1, notes: 1 });
  await db.users.setName(user.id, 'Nick');
  await db.scores.rename(user.id, 'Nick');
  assert.equal((await db.users.signIn({ provider: 'google', sub: 'named', name: 'Real Name' })).name, 'Nick');
  assert.equal((await db.users.get(user.id)).name, 'Nick');
  assert.equal((await db.scores.top('N', 'Easy'))[0].name, 'Nick');
  await db.users.setName('old-session', 'Vera'); // no account row yet
  assert.equal((await db.users.get('old-session')).name, 'Vera');

  const claims = await Promise.all(['a', 'b'].map((id) => db.scores.claimGuestRun('run1', id)));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await db.scores.claimGuestRun('run1', claims[0] ? 'a' : 'b'), true);

  const crash = { id: 'c1', message: 'm', stack: 's', screen: 'game', device: 'd' };
  await db.crashes.add(crash);
  await db.crashes.add({ ...crash, stack: 's2' });
  assert.deepEqual((await db.crashes.list()).map((c) => [c.message, c.stack, c.count]), [['m', 's2', 2]]);
  await db.crashes.clear();
  assert.deepEqual(await db.crashes.list(), []);
});
