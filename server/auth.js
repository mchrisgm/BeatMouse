const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');

const SESSION_COOKIE = 'bm_session';
const STATE_COOKIE = 'bm_oauth_state';
const NEXT_COOKIE = 'bm_login_next';
const SESSION_DAYS = 30;

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Only a path on this site, so a crafted link can't send the player elsewhere after login.
const safeNext = (next) => (typeof next === 'string' && /^\/(?![/\\])\S*$/.test(next) ? next : '/');

function avatarUrl(user) {
  if (!user.avatar) return null;
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
}

// Discord OAuth login. The session is a signed JWT in an httpOnly cookie, so page scripts never see it.
function createAuth({ oauth, jwtSecret, secureCookies, adminIds = [], log }) {
  const router = express.Router();
  const enabled = Boolean(oauth && jwtSecret);
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };

  function currentUser(req) {
    if (!enabled) return null;
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) return null;
    try {
      const claims = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      return { id: claims.sub, name: claims.name, avatarUrl: claims.avatar || null, isAdmin: adminIds.includes(claims.sub) };
    } catch {
      return null;
    }
  }

  function requireUser(req, res, next) {
    req.user = currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Log in first' });
    next();
  }

  function requireAdmin(req, res, next) {
    req.user = currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Log in first' });
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Admins only' });
    next();
  }

  router.get('/login', (req, res) => {
    if (!enabled) return res.status(503).send('Login is not configured on this server.');
    const state = crypto.randomBytes(16).toString('hex');
    res.cookie(STATE_COOKIE, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
    res.cookie(NEXT_COOKIE, safeNext(req.query.next), { ...cookieOptions, maxAge: 10 * 60 * 1000 });
    res.redirect(oauth.generateAuthUrl({ scope: ['identify'], state }));
  });

  router.get('/discord', asyncHandler(async (req, res) => {
    const expected = readCookie(req, STATE_COOKIE);
    const next = safeNext(readCookie(req, NEXT_COOKIE));
    res.clearCookie(STATE_COOKIE, cookieOptions);
    res.clearCookie(NEXT_COOKIE, cookieOptions);
    const { code, state } = req.query;
    if (!enabled || typeof code !== 'string' || typeof state !== 'string' || !expected || state !== expected) {
      return res.redirect('/?login=failed');
    }

    let user;
    try {
      const token = await oauth.tokenRequest({ code, grantType: 'authorization_code', scope: ['identify'] });
      user = await oauth.getUser(token.access_token);
    } catch (err) {
      log.warn('discord login failed', { error: err.message });
      return res.redirect('/?login=failed');
    }

    const name = user.global_name || user.username;
    const session = jwt.sign({ name, avatar: avatarUrl(user) }, jwtSecret, {
      subject: String(user.id),
      expiresIn: `${SESSION_DAYS}d`,
      algorithm: 'HS256',
    });
    res.cookie(SESSION_COOKIE, session, { ...cookieOptions, maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
    log.info('user logged in', { userId: String(user.id) });
    res.redirect(next);
  }));

  router.get('/api/me', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ user: currentUser(req), loginEnabled: enabled });
  });

  router.post('/api/logout', (req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  return { router, requireUser, requireAdmin };
}

module.exports = { createAuth, readCookie, SESSION_COOKIE };
