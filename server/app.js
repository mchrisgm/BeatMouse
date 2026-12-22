const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('express-async-handler');
const mime = require('mime');
const { createAuth } = require('./auth');
const { createRuns, GUEST } = require('./runs');
const { createCrashes, readCrash } = require('./crashes');
const { validModifiers } = require('../Public/scripts/scoring.js');
const { CONFIG } = require('../Public/scripts/config.js');
const { createBeatsage } = require('./beatsage');
const { isSafeSongPath, isUploadableFile, playerName } = require('./names');

const limiter = (windowMinutes, limit) =>
  rateLimit({ windowMs: windowMinutes * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false });

const APP_ORIGINS = ['capacitor://localhost', 'https://localhost']; // iOS and Android app pages

function contentType(file) {
  if (file.toLowerCase().endsWith('.egg')) return 'audio/ogg'; // Beat Saber's renamed .ogg
  return mime.getType(file) || 'application/octet-stream';
}

function createApp({ catalog, scores, likes, users, crashes = createCrashes(), dbx, oauth, google, apple, baseUrl, jwtSecret, secureCookies = false, adminIds = [], log, fetchImpl = fetch, verifiers }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Heroku and Replit sit behind one proxy; needed for per-IP rate limits

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'", 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://cdn.discordapp.com', 'https://lh3.googleusercontent.com'],
        'media-src': ["'self'", 'blob:'],
        // jsdelivr: the service worker caches the CDN scripts. BeatSaver: its map search and zips. Beat Sage: finished maps.
        'connect-src': ["'self'", 'blob:', 'https://cdn.jsdelivr.net', 'https://*.beatsaver.com', 'https://beatsage.com'],
        'upgrade-insecure-requests': secureCookies ? [] : null,
      },
    },
  }));

  app.get('/healthz', (req, res) => {
    const status = catalog.status();
    res.status(status.lastRefresh ? 200 : 503).json({ ok: Boolean(status.lastRefresh), ...status });
  });

  // The phone app runs from its own origin and sends its session as a bearer token, never a cookie.
  app.use('/api', (req, res, next) => {
    if (!APP_ORIGINS.includes(req.headers.origin)) return next();
    res.set({ 'Access-Control-Allow-Origin': req.headers.origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Max-Age': '600', Vary: 'Origin' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  const auth = createAuth({ oauth, google, apple, baseUrl, jwtSecret, secureCookies, adminIds, users, log, fetchImpl, verifiers });
  app.use(['/login', '/discord', '/auth', '/api/auth'], limiter(15, 30));
  app.use(auth.router);

  const runs = createRuns({ catalog, dbx, secret: jwtSecret, log, fetchImpl });

  // Every request checks Dropbox for changes, because a timer can't be relied on: the host may run
  // several copies of this server and freezes idle ones.
  const songsReady = asyncHandler(async (req, res, next) => {
    await catalog.catchUp();
    if (await catalog.whenReady()) return next();
    res.status(503).json({ error: 'Songs are not available right now, try again shortly' });
  });

  app.get('/api/songs', limiter(1, 60), songsReady, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(catalog.list());
  });

  app.get('/api/songs/:song/files/:file', limiter(1, 300), asyncHandler(async (req, res, next) => {
    // Only check Dropbox when this server copy doesn't know the version asked for.
    const entry = catalog.getFile(req.params.song, req.params.file);
    if (entry && (!req.query.rev || req.query.rev === entry.rev)) return next();
    return songsReady(req, res, next);
  }), asyncHandler(async (req, res) => {
    const { song, file } = req.params;
    const entry = catalog.getFile(song, file);
    if (!entry) return res.status(404).json({ error: 'File not found' });

    const etag = `"${entry.rev}"`;
    res.set('ETag', etag);
    res.set('Cross-Origin-Resource-Policy', 'cross-origin'); // covers shown as <img> in the phone app
    res.set('Cache-Control', req.query.rev === entry.rev ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();

    const upstream = await fetchImpl(await catalog.tempLink(entry.path));
    if (!upstream.ok || !upstream.body) {
      log.error('dropbox download failed', { song, file, status: upstream.status });
      return res.status(502).json({ error: 'Could not download the file' });
    }
    res.set('Content-Type', contentType(file));
    const length = upstream.headers.get('content-length');
    if (length) res.set('Content-Length', length);
    try {
      await pipeline(Readable.fromWeb(upstream.body), res);
    } catch (err) {
      log.warn('file stream ended early', { song, file, error: err.message });
    }
  }));

  app.get('/api/scores', limiter(1, 60), asyncHandler(async (req, res) => {
    const { song, difficulty } = req.query;
    if (typeof song !== 'string' || typeof difficulty !== 'string') return res.status(400).json({ error: 'song and difficulty are required' });
    res.set('Cache-Control', 'no-cache');
    const user = await auth.currentUser(req);
    const [top, me] = await Promise.all([scores.top(song, difficulty), user ? scores.rank(song, difficulty, user.id) : null]);
    res.json({ scores: top, me }); // me: { rank, score }, for players below the top 10
  }));

  // The player's best run on everything they have played, for the song list and their profile.
  app.get('/api/me/scores', limiter(1, 60), auth.requireUser, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ scores: await scores.ofUser(req.user.id) });
  }));

  // Guests get a ticket too, so a run they play before logging in can still count.
  app.post('/api/runs', limiter(1, 20), express.json({ limit: '1kb' }), songsReady, asyncHandler(async (req, res) => {
    const { song, difficulty, modifiers = [], hash } = req.body || {};
    if (typeof song !== 'string' || typeof difficulty !== 'string') return res.status(400).json({ error: 'song and difficulty are required' });
    if (!validModifiers(modifiers, CONFIG)) return res.status(400).json({ error: 'Unknown or conflicting modifiers' });
    const user = await auth.currentUser(req);
    if (!user && !jwtSecret) return res.status(401).json({ error: 'Log in first' });
    const ticket = await runs.start(user || GUEST, song, difficulty, modifiers, hash);
    if (!ticket) return res.status(400).json({ error: 'Unknown song or difficulty' });
    res.json({ ticket });
  }));

  // The score is worked out here from the run log; the browser's own number is never trusted.
  app.post('/api/scores', limiter(1, 10), auth.requireUser, express.json({ limit: '300kb' }), songsReady, asyncHandler(async (req, res) => {
    const run = await runs.check(req.user, req.body && req.body.ticket, req.body && req.body.events);
    if (run.error) return res.status(400).json({ error: run.error });
    const { song, difficulty, score, max, hit, notes, guestRun } = run;
    if (guestRun && !(await scores.claimGuestRun(guestRun, req.user.id))) return res.status(400).json({ error: 'That run is already on another account' });
    res.json(await scores.submit({ song, difficulty, user: req.user, score, max, hit, notes }));
  }));

  app.get('/api/admin/scores', limiter(1, 60), auth.requireAdmin, asyncHandler(async (req, res) => {
    const { song, difficulty } = req.query;
    if (typeof song !== 'string' || typeof difficulty !== 'string') return res.status(400).json({ error: 'song and difficulty are required' });
    res.json({ scores: await scores.topWithIds(song, difficulty) });
  }));

  app.delete('/api/admin/scores', limiter(1, 60), auth.requireAdmin, asyncHandler(async (req, res) => {
    const { song, difficulty, user } = req.query;
    if ([song, difficulty, user].some((v) => typeof v !== 'string')) return res.status(400).json({ error: 'song, difficulty and user are required' });
    if (!(await scores.remove(song, difficulty, user))) return res.status(404).json({ error: 'No such score' });
    res.json({ ok: true });
  }));

  const beatsage = createBeatsage({ fetchImpl, log });

  app.post('/api/beatsage', limiter(10, 5), express.raw({ type: () => true, limit: '30mb' }), asyncHandler(async (req, res) => {
    const { title, artist } = req.query;
    if ([title, artist].some((v) => typeof v !== 'string' || !v || v.length > 200)) return res.status(400).json({ error: 'title and artist are required' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Empty file' });
    const id = await beatsage.create(req.body, title, artist);
    if (!id) return res.status(502).json({ error: 'Beat Sage did not take the song' });
    res.status(201).json({ id });
  }));

  app.get('/api/beatsage/:id', limiter(1, 60), asyncHandler(async (req, res) => {
    if (!beatsage.isJobId(req.params.id)) return res.status(400).json({ error: 'Bad job id' });
    const status = await beatsage.status(req.params.id);
    if (!status) return res.status(502).json({ error: 'Could not reach Beat Sage' });
    res.set('Cache-Control', 'no-store');
    res.json({ status });
  }));

  app.put('/api/me', limiter(1, 5), auth.requireUser, express.json({ limit: '1kb' }), asyncHandler(async (req, res) => {
    const name = playerName(req.body.name);
    if (!name) return res.status(400).json({ error: "Use 2 to 20 letters, numbers, spaces or _ . ' ! -" });
    await users.setName(req.user.id, name);
    await scores.rename(req.user.id, name);
    res.json({ name });
  }));

  // An error in a player's browser. Players send these without logging in, so nothing about who they are is kept.
  app.post('/api/crashes', limiter(10, 10), express.json({ limit: '8kb' }), asyncHandler(async (req, res) => {
    const crash = readCrash(req.body);
    if (!crash) return res.status(400).json({ error: 'message is required' });
    log.error('browser error', crash);
    await crashes.add(crash);
    res.status(204).end();
  }));

  app.get('/api/admin/crashes', limiter(1, 60), auth.requireAdmin, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ crashes: await crashes.list() });
  }));

  app.delete('/api/admin/crashes', limiter(1, 60), auth.requireAdmin, asyncHandler(async (req, res) => {
    await crashes.clear();
    res.status(204).end();
  }));

  // Deletes the account: its logins, likes and leaderboard entries, and ends every session.
  app.delete('/api/me', limiter(1, 5), auth.requireUser, asyncHandler(async (req, res) => {
    await Promise.all([users.remove(req.user.id), likes.removeUser(req.user.id), scores.removeUser(req.user.id)]);
    log.info('account deleted', { userId: req.user.id });
    res.clearCookie('bm_session', { path: '/' });
    res.status(204).end();
  }));

  app.get('/api/likes', limiter(1, 60), auth.requireUser, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ likes: await likes.list(req.user.id) });
  }));

  // BeatSaver maps are liked by their map id; the browser loads them from BeatSaver itself.
  const beatsaverLike = /^beatsaver:[0-9a-f]{1,8}$/;
  app.put('/api/likes/:song', limiter(1, 120), auth.requireUser, express.json({ limit: '1kb' }), songsReady, asyncHandler(async (req, res) => {
    if (typeof req.body.liked !== 'boolean') return res.status(400).json({ error: 'liked must be true or false' });
    // Unliking a song that was since removed is fine; liking one needs it to exist.
    if (req.body.liked && !beatsaverLike.test(req.params.song) && !catalog.getSong(req.params.song)) return res.status(400).json({ error: 'Unknown song' });
    res.json({ likes: await likes.set(req.user.id, req.params.song, req.body.liked) });
  }));

  // The game's options, so a logged-in player gets the same settings on every device.
  app.get('/api/settings', limiter(1, 60), auth.requireUser, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ settings: await users.getSettings(req.user.id) });
  }));

  app.put('/api/settings', limiter(1, 60), auth.requireUser, express.json({ limit: '16kb' }), asyncHandler(async (req, res) => {
    const { settings } = req.body;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return res.status(400).json({ error: 'settings must be an object' });
    const keys = Object.keys(settings);
    if (keys.length > 100 || keys.some((k) => k.length > 64)) return res.status(400).json({ error: 'Too many settings or a name too long' });
    await users.setSettings(req.user.id, settings);
    res.status(204).end();
  }));

  app.put('/api/songs/:song/files/:file', limiter(10, 300), auth.requireAdmin,
    express.raw({ type: () => true, limit: '60mb' }),
    asyncHandler(async (req, res) => {
      const { song, file } = req.params;
      if (!isSafeSongPath(song)) return res.status(400).json({ error: 'Song name can use letters, numbers, spaces and _ . ( ) \' & , ! -, and one / to put it in an album' });
      if (!isUploadableFile(file)) return res.status(400).json({ error: `File type not allowed: ${file}` });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Empty file' });
      await dbx.filesUpload({ path: catalog.filePath(song, file), contents: req.body, mode: { '.tag': 'overwrite' } });
      log.info('song file uploaded', { song, file, bytes: req.body.length, userId: req.user.id });
      res.status(201).json({ ok: true });
    }));

  app.post('/api/songs/refresh', limiter(10, 30), auth.requireAdmin, asyncHandler(async (req, res) => {
    if (!(await catalog.refresh())) return res.status(502).json({ error: 'Could not reach Dropbox' });
    res.json(catalog.status());
  }));

  app.use(express.static(path.join(__dirname, '..', 'Public')));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode;
    if (status && (status < 500 || err.expose)) return res.status(status).json({ error: err.expose ? err.message : 'Bad request' });
    log.error('request failed', { method: req.method, path: req.path, error: err.message });
    if (res.headersSent) return res.end();
    // Dropbox SDK errors carry the HTTP status Dropbox returned
    res.status(err.error && err.status ? 502 : 500).json({ error: 'Something went wrong' });
  });

  return app;
}

module.exports = { createApp };
