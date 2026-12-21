require('dotenv').config();

const { Dropbox } = require('dropbox');
const DiscordOauth2 = require('discord-oauth2');
const log = require('./server/log');
const { createCatalog } = require('./server/catalog');
const { createScores } = require('./server/scores');
const { createLikes } = require('./server/likes');
const { createUsers } = require('./server/users');
const { createApp } = require('./server/app');

const env = process.env;
const missing = ['DBX_KEY', 'DBX_SECRET', 'DBX_REFRESH'].filter((k) => !env[k]);
if (missing.length) log.warn('Dropbox is not configured, songs will not load', { missing });

const dbx = new Dropbox({ clientId: env.DBX_KEY, clientSecret: env.DBX_SECRET, refreshToken: env.DBX_REFRESH });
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

const catalog = createCatalog({ dbx, root: songsRoot, log });
const scores = createScores({ dbx, path: `${songsRoot}/_beatmouse/scores.json`, log });
const likes = createLikes({ dbx, path: `${songsRoot}/_beatmouse/likes.json`, log });
const users = createUsers({ dbx, path: `${songsRoot}/_beatmouse/users.json`, log });

const app = createApp({
  catalog,
  scores,
  likes,
  users,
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
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (err) => log.error('unhandled rejection', { error: err && err.message }));
