const crypto = require('crypto');
const { Pool } = require('pg');

const MAX_LIKES_PER_USER = 5000;
const BOARD_SIZE = 100;
const IMPORT_LOCK = 774201; // any constant; serialises first-boot setup across server copies

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS scores (
  song text NOT NULL, difficulty text NOT NULL, user_id text NOT NULL,
  name text NOT NULL, score integer NOT NULL, hit integer NOT NULL, notes integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (song, difficulty, user_id));
CREATE INDEX IF NOT EXISTS scores_board ON scores (song, difficulty, score DESC);
CREATE INDEX IF NOT EXISTS scores_user ON scores (user_id);
CREATE TABLE IF NOT EXISTS likes (user_id text NOT NULL, song text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, song));
CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, name text NOT NULL, avatar text, providers text[] NOT NULL DEFAULT '{}', created timestamptz NOT NULL DEFAULT now());
-- One row per player setting, so new settings need no schema change.
CREATE TABLE IF NOT EXISTS settings (user_id text NOT NULL, setting text NOT NULL, value jsonb NOT NULL, PRIMARY KEY (user_id, setting));
CREATE TABLE IF NOT EXISTS links (link text PRIMARY KEY, user_id text NOT NULL);
CREATE INDEX IF NOT EXISTS links_user ON links (user_id);
CREATE TABLE IF NOT EXISTS revoked (user_id text PRIMARY KEY, at bigint NOT NULL);
`;

async function tx(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

// Reads one of the old Dropbox JSON files; a missing file is empty, any other failure throws.
async function readJson(dbx, path) {
  try {
    const res = await dbx.filesDownload({ path });
    return JSON.parse(Buffer.from(res.result.fileBinary).toString('utf8'));
  } catch (err) {
    const summary = err && err.error && err.error.error_summary;
    if (summary && summary.startsWith('path/not_found')) return {};
    throw err;
  }
}

// One-time copy of scores.json, likes.json and users.json into the database.
// The Dropbox files are left in place as a backup.
async function importJson(c, { dbx, dir, log }) {
  const [boards, likes, accounts] = await Promise.all(['scores', 'likes', 'users'].map((n) => readJson(dbx, `${dir}/${n}.json`)));
  let n = 0;
  for (const [key, board] of Object.entries(boards)) {
    const cut = key.lastIndexOf('/');
    for (const e of board) {
      await c.query(`INSERT INTO scores (song, difficulty, user_id, name, score, hit, notes, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (song, difficulty, user_id) DO UPDATE SET name=EXCLUDED.name, score=EXCLUDED.score, hit=EXCLUDED.hit, notes=EXCLUDED.notes, at=EXCLUDED.at
        WHERE scores.score < EXCLUDED.score`,
      [key.slice(0, cut), key.slice(cut + 1), String(e.id), e.name || 'Player', e.score | 0, e.hit | 0, e.notes | 0, e.at || new Date()]);
      n++;
    }
  }
  for (const [userId, songs] of Object.entries(likes)) {
    for (const song of songs) await c.query('INSERT INTO likes (user_id, song) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, song]);
  }
  for (const [id, u] of Object.entries(accounts.users || {})) {
    await c.query('INSERT INTO users (id, name, avatar, providers, created) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
      [id, u.name || 'Player', u.avatar ?? null, u.providers || [], u.created || new Date()]);
  }
  for (const [link, id] of Object.entries(accounts.links || {})) await c.query('INSERT INTO links VALUES ($1,$2) ON CONFLICT DO NOTHING', [link, id]);
  for (const [id, at] of Object.entries(accounts.revoked || {})) await c.query('INSERT INTO revoked VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, at]);
  log.info('copied saved data from Dropbox into the database', { scores: n, likers: Object.keys(likes).length, accounts: Object.keys(accounts.users || {}).length });
}

// Opens the database, creates tables and imports the old JSON files on first boot.
// Setup retries on the next request if it fails, so a Dropbox or database hiccup at boot isn't fatal.
function openDatabase({ url, dbx, dir, log, pool = new Pool({ connectionString: url, max: 5 }) }) {
  pool.on('error', (err) => log.error('database connection error', { error: err.message }));
  let setup = null;
  const ready = () => (setup ||= tx(pool, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [IMPORT_LOCK]);
    await c.query(SCHEMA);
    const done = await c.query("SELECT 1 FROM meta WHERE key = 'imported'");
    if (!done.rowCount) {
      await importJson(c, { dbx, dir, log });
      await c.query("INSERT INTO meta VALUES ('imported', now()::text)");
    }
  }).catch((err) => {
    setup = null;
    log.error('database setup failed', { error: err.message });
    throw Object.assign(new Error('Saved data is unavailable right now'), { status: 503, expose: true });
  }));
  ready().catch(() => {});

  const q = async (sql, args) => { await ready(); return pool.query(sql, args); };
  const flush = async () => {};

  const scores = {
    async top(song, difficulty, limit = 10) {
      const { rows } = await q('SELECT name, score, hit, notes, at FROM scores WHERE song=$1 AND difficulty=$2 ORDER BY score DESC, at LIMIT $3', [song, difficulty, limit]);
      return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
    },
    async topWithIds(song, difficulty) {
      const { rows } = await q('SELECT user_id AS id, name, score, at FROM scores WHERE song=$1 AND difficulty=$2 ORDER BY score DESC, at LIMIT $3', [song, difficulty, BOARD_SIZE]);
      return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
    },
    // Keeps each player's best run per song and difficulty, in one statement so racing saves can't lose one.
    async submit({ song, difficulty, user, score, hit, notes }) {
      const { rows } = await q(`INSERT INTO scores (song, difficulty, user_id, name, score, hit, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (song, difficulty, user_id) DO UPDATE SET name=EXCLUDED.name, score=EXCLUDED.score, hit=EXCLUDED.hit, notes=EXCLUDED.notes, at=now()
        WHERE scores.score < EXCLUDED.score RETURNING score`, [song, difficulty, user.id, user.name, score, hit, notes]);
      if (rows.length) return { improved: true, best: score };
      const best = await q('SELECT score FROM scores WHERE song=$1 AND difficulty=$2 AND user_id=$3', [song, difficulty, user.id]);
      return { improved: false, best: best.rows[0].score };
    },
    async rank(song, difficulty, userId) {
      const { rows } = await q(`SELECT me.score, (SELECT count(*) FROM scores s WHERE s.song=$1 AND s.difficulty=$2
          AND (s.score > me.score OR (s.score = me.score AND s.at < me.at)))::int + 1 AS rank
        FROM scores me WHERE me.song=$1 AND me.difficulty=$2 AND me.user_id=$3`, [song, difficulty, userId]);
      return rows.length ? { rank: rows[0].rank, score: rows[0].score } : null;
    },
    async ofUser(userId) {
      return (await q('SELECT song, difficulty, score, hit, notes FROM scores WHERE user_id=$1', [userId])).rows;
    },
    async remove(song, difficulty, userId) {
      return (await q('DELETE FROM scores WHERE song=$1 AND difficulty=$2 AND user_id=$3', [song, difficulty, userId])).rowCount > 0;
    },
    async removeUser(userId) { await q('DELETE FROM scores WHERE user_id=$1', [userId]); },
    flush,
  };

  const likesList = async (userId) => (await q('SELECT song FROM likes WHERE user_id=$1 ORDER BY at, song', [userId])).rows.map((r) => r.song);
  const likes = {
    list: likesList,
    async set(userId, song, liked) {
      if (liked) {
        await q(`INSERT INTO likes (user_id, song) SELECT $1, $2 WHERE (SELECT count(*) FROM likes WHERE user_id=$1) < $3
          ON CONFLICT DO NOTHING`, [userId, song, MAX_LIKES_PER_USER]);
      } else {
        await q('DELETE FROM likes WHERE user_id=$1 AND song=$2', [userId, song]);
      }
      return likesList(userId);
    },
    async removeUser(userId) { await q('DELETE FROM likes WHERE user_id=$1', [userId]); },
    flush,
  };

  const users = {
    // Finds or creates the account for a provider identity. Discord accounts keep the Discord
    // id as their user id, so scores, likes and ADMIN_IDS from before other logins still match.
    async signIn({ provider, sub, name, avatar }) {
      const link = `${provider}:${sub}`;
      const fresh = provider === 'discord' ? String(sub) : `u${crypto.randomBytes(12).toString('hex')}`;
      await q('INSERT INTO links VALUES ($1,$2) ON CONFLICT DO NOTHING', [link, fresh]);
      const id = (await q('SELECT user_id FROM links WHERE link=$1', [link])).rows[0].user_id;
      const { rows } = await q(`INSERT INTO users (id, name, avatar, providers) VALUES ($1, COALESCE($2, 'Player'), $3, ARRAY[$4])
        ON CONFLICT (id) DO UPDATE SET
          name = COALESCE($2, users.name),
          avatar = CASE WHEN $5 THEN $3 ELSE users.avatar END,
          providers = CASE WHEN $4 = ANY(users.providers) THEN users.providers ELSE users.providers || $4 END
        RETURNING name, avatar`, [id, name ? String(name).slice(0, 64) : null, avatar ?? null, provider, avatar !== undefined]);
      return { id, name: rows[0].name, avatar: rows[0].avatar };
    },
    async get(id) {
      const { rows } = await q('SELECT name, avatar FROM users WHERE id=$1', [id]);
      return rows.length ? { id, ...rows[0] } : null;
    },
    async isRevoked(id, issuedAt) {
      const { rows } = await q('SELECT at FROM revoked WHERE user_id=$1', [id]);
      return rows.length > 0 && issuedAt < Number(rows[0].at);
    },
    // Forgets the account and every login linked to it, and ends all its sessions.
    async remove(id) {
      await ready();
      await tx(pool, async (c) => {
        await c.query('DELETE FROM links WHERE user_id=$1', [id]);
        await c.query('DELETE FROM users WHERE id=$1', [id]);
        await c.query('DELETE FROM settings WHERE user_id=$1', [id]);
        await c.query('INSERT INTO revoked VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET at=EXCLUDED.at', [id, Math.floor(Date.now() / 1000)]);
      });
    },
    async getSettings(id) {
      const { rows } = await q('SELECT setting, value FROM settings WHERE user_id=$1', [id]);
      return rows.length ? Object.fromEntries(rows.map((r) => [r.setting, r.value])) : null;
    },
    // Upserts each setting sent; ones not sent are kept, so an older client never drops a newer setting.
    async setSettings(id, settings) {
      const entries = Object.entries(settings);
      if (!entries.length) return;
      await q(`INSERT INTO settings (user_id, setting, value) SELECT $1, k, v FROM jsonb_each($2::jsonb) AS t(k, v)
        ON CONFLICT (user_id, setting) DO UPDATE SET value=EXCLUDED.value`, [id, JSON.stringify(settings)]);
    },
    flush,
  };

  return { scores, likes, users, ready, close: () => pool.end() };
}

module.exports = { openDatabase };
