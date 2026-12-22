require('dotenv').config();

const { Dropbox } = require('dropbox');
const DiscordOauth2 = require('discord-oauth2');
const log = require('./server/log');
const { createCatalog } = require('./server/catalog');
const { createScores } = require('./server/scores');
const { createLikes } = require('./server/likes');
const { createUsers } = require('./server/users');
const { openDatabase } = require('./server/db');
const { createApp } = require('./server/app');

const env = process.env;
const missing = ['DBX_KEY', 'DBX_SECRET', 'DBX_REFRESH'].filter((k) => !env[k]);
if (missing.length) log.warn('Dropbox is not configured, songs will not load', { missing });

const dbx = new Dropbox({ clientId: env.DBX_KEY, clientSecret: env.DBX_SECRET, refreshToken: env.DBX_REFRESH });
// A connection that died while the host was asleep never answers, which would stop song updates for good.
const dropboxFetch = dbx.fetch;
dbx.fetch = dbx.auth.fetch = (url, options) => dropboxFetch(url, { ...options, timeout: url.endsWith('/files/upload') ? 0 : 20000 });
const songsRoot = (env.DBX_SONGS_PATH || '').replace(/\/+$/, '');

// Login callbacks live on this site's own address, taken from BASE_URL or the Discord REDIRECT_URI.
const baseUrl = (env.BASE_URL || (env.REDIRECT_URI ? new URL(env.REDIRECT_URI).origin : '')).replace(/\/+$/, '');
const oauth = env.CLIENT_ID && env.CLIENT_SECRET && env.REDIRECT_URI
  ? new DiscordOauth2({ clientId: env.CLIENT_ID, clientSecret: env.CLIENT_SECRET, redirectUri: env.REDIRECT_URI })
  : null;
const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : null;
const apple = env.APPLE_SERVICES_ID ? { servicesId: env.APPLE_SERVICES_ID } : null;
const loginConfigured = env.JWTPASS && (oauth || ((google || apple) && baseUrl));
if (!loginConfigured) log.warn('No login is configured (JWTPASS plus Discord, Google or Apple), login and leaderboards are off');

const catalog = createCatalog({ dbx, root: songsRoot, log, fetchImpl: fetch });
// Scores, likes, accounts and settings live in Postgres when DATABASE_URL is set. On its first boot
// the database copies in the old _beatmouse/*.json files from Dropbox, which stay as a backup.
const savedDir = `${songsRoot}/_beatmouse`;
const db = env.DATABASE_URL ? openDatabase({ url: env.DATABASE_URL, dbx, dir: savedDir, log }) : null;
if (!db) log.warn('DATABASE_URL is not set, saving to JSON files in Dropbox (fine for one local server only)');
const scores = db ? db.scores : createScores({ dbx, path: `${savedDir}/scores.json`, log });
const likes = db ? db.likes : createLikes({ dbx, path: `${savedDir}/likes.json`, log });
const users = db ? db.users : createUsers({ dbx, path: `${savedDir}/users.json`, log });

const app = createApp({
  catalog,
  scores,
  likes,
  users,
  crashes: db ? db.crashes : undefined,
  dbx,
  oauth,
  google,
  apple,
  baseUrl,
  jwtSecret: loginConfigured ? env.JWTPASS : null,
  secureCookies: baseUrl.startsWith('https://'),
  adminIds: (env.ADMIN_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  log,
});

const server = app.listen(env.PORT || 3000, () => {
  log.info('server started', { port: server.address().port });
  catalog.start(Number(env.SONG_REFRESH_MINUTES || 5) * 60 * 1000);
});

async function shutdown(signal) {
  log.info('shutting down', { signal });
  server.close();
  await Promise.all([scores.flush(), likes.flush(), users.flush()]);
  if (db) await db.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (err) => log.error('unhandled rejection', { error: err && err.message }));
