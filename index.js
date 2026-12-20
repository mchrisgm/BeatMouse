require('dotenv').config();

const { Dropbox } = require('dropbox');
const DiscordOauth2 = require('discord-oauth2');
const log = require('./server/log');
const { createCatalog } = require('./server/catalog');
const { createScores } = require('./server/scores');
const { createLikes } = require('./server/likes');
const { createApp } = require('./server/app');

const env = process.env;
const missing = ['DBX_KEY', 'DBX_SECRET', 'DBX_REFRESH'].filter((k) => !env[k]);
if (missing.length) log.warn('Dropbox is not configured, songs will not load', { missing });

const dbx = new Dropbox({ clientId: env.DBX_KEY, clientSecret: env.DBX_SECRET, refreshToken: env.DBX_REFRESH });
const songsRoot = (env.DBX_SONGS_PATH || '').replace(/\/+$/, '');

const loginConfigured = env.CLIENT_ID && env.CLIENT_SECRET && env.REDIRECT_URI && env.JWTPASS;
if (!loginConfigured) log.warn('Discord login is not configured, login and leaderboards are off');
const oauth = loginConfigured
  ? new DiscordOauth2({ clientId: env.CLIENT_ID, clientSecret: env.CLIENT_SECRET, redirectUri: env.REDIRECT_URI })
  : null;

const catalog = createCatalog({ dbx, root: songsRoot, log });
const scores = createScores({ dbx, path: `${songsRoot}/_beatmouse/scores.json`, log });
const likes = createLikes({ dbx, path: `${songsRoot}/_beatmouse/likes.json`, log });

const app = createApp({
  catalog,
  scores,
  likes,
  dbx,
  oauth,
  jwtSecret: loginConfigured ? env.JWTPASS : null,
  secureCookies: (env.REDIRECT_URI || '').startsWith('https://'),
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
  await Promise.all([scores.flush(), likes.flush()]);
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (err) => log.error('unhandled rejection', { error: err && err.message }));
