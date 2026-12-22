const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const { createVerifier } = require('./oidc');

const SESSION_COOKIE = 'bm_session';
const FLOW_COOKIE = 'bm_oauth';
const SESSION_DAYS = 30;
const APP_REDIRECT = 'beatmouse://auth';

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Only a path on this site, so a crafted link can't send the player elsewhere after login.
const safeNext = (next) => (typeof next === 'string' && /^\/(?![/\\])\S*$/.test(next) ? next : '/');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('base64url');
const random = () => crypto.randomBytes(16).toString('hex');

function discordAvatar(user) {
  return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : null;
}

// Discord, Google and Apple login. On the website the session is a signed JWT in an httpOnly
// cookie; the phone app gets the same JWT as a bearer token through a PKCE-style code exchange.
function createAuth({ oauth, google, apple, baseUrl, jwtSecret, secureCookies, adminIds = [], users, log, fetchImpl = fetch, verifiers = {} }) {
  const router = express.Router();
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };
  // Apple posts the result back from its own site, which a SameSite=Lax cookie would not survive.
  const flowCookieOptions = { ...cookieOptions, sameSite: secureCookies ? 'none' : 'lax', maxAge: 10 * 60 * 1000 };

  const googleVerify = verifiers.google || createVerifier({ jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs', issuer: ['https://accounts.google.com', 'accounts.google.com'], fetchImpl });
  const appleVerify = verifiers.apple || createVerifier({ jwksUrl: 'https://appleid.apple.com/auth/keys', issuer: 'https://appleid.apple.com', fetchImpl });

  const providers = {};
  if (oauth) {
    providers.discord = {
      authUrl: ({ state }) => oauth.generateAuthUrl({ scope: ['identify'], state }),
      async identify(params) {
        const token = await oauth.tokenRequest({ code: params.code, grantType: 'authorization_code', scope: ['identify'] });
        const user = await oauth.getUser(token.access_token);
        return { sub: String(user.id), name: user.global_name || user.username, avatar: discordAvatar(user) };
      },
    };
  }
  if (google && baseUrl) {
    const redirectUri = `${baseUrl}/auth/google/callback`;
    providers.google = {
      authUrl: ({ state, nonce }) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: google.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid profile', state, nonce, prompt: 'select_account',
      })}`,
      async identify(params, flow) {
        const res = await fetchImpl('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code: String(params.code), client_id: google.clientId, client_secret: google.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
        });
        if (!res.ok) throw new Error(`token request failed (${res.status})`);
        const claims = await googleVerify((await res.json()).id_token, { audience: google.clientId, nonce: flow.nonce });
        return { sub: claims.sub, name: claims.name || claims.given_name, avatar: claims.picture || null };
      },
    };
  }
  if (apple && baseUrl) {
    providers.apple = {
      // form_post with an ID token: the token is checked against Apple's keys, so no client secret is needed.
      authUrl: ({ state, nonce }) => `https://appleid.apple.com/auth/authorize?${new URLSearchParams({
        client_id: apple.servicesId, redirect_uri: `${baseUrl}/auth/apple/callback`, response_type: 'code id_token', response_mode: 'form_post', scope: 'name', state, nonce,
      })}`,
      async identify(params, flow) {
        const claims = await appleVerify(String(params.id_token), { audience: apple.servicesId, nonce: flow.nonce });
        // Apple sends the name once, on the very first login, as a JSON form field.
        let name;
        try { const n = JSON.parse(params.user || '{}').name || {}; name = [n.firstName, n.lastName].filter(Boolean).join(' '); } catch { /* no name */ }
        return { sub: claims.sub, name: name || undefined, avatar: undefined };
      },
    };
  }
  const enabled = Boolean(jwtSecret && users && Object.keys(providers).length);

  async function currentUser(req) {
    if (!enabled) return null;
    const bearer = (req.headers.authorization || '').match(/^Bearer (\S+)$/);
    const token = bearer ? bearer[1] : readCookie(req, SESSION_COOKIE);
    if (!token) return null;
    let claims;
    try {
      claims = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return null;
    }
    // Run tickets, login flows and app codes carry an audience; sessions don't.
    if (claims.aud) return null;
    const [revoked, account] = await Promise.all([users.isRevoked(claims.sub, claims.iat), users.get(claims.sub)]);
    if (revoked) return null;
    // The account's name is the current one; a session from before accounts only has its own.
    return { id: claims.sub, name: account ? account.name : claims.name, avatarUrl: claims.avatar || null, isAdmin: adminIds.includes(claims.sub) };
  }

  const requireUser = asyncHandler(async (req, res, next) => {
    req.user = await currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Log in first' });
    next();
  });

  const requireAdmin = asyncHandler(async (req, res, next) => {
    req.user = await currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Log in first' });
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Admins only' });
    next();
  });

  const sessionFor = (user) => jwt.sign({ name: user.name, avatar: user.avatar }, jwtSecret, { subject: user.id, expiresIn: `${SESSION_DAYS}d`, algorithm: 'HS256' });

  function startLogin(req, res, name) {
    const provider = providers[name];
    if (!enabled || !provider) return res.status(503).send('This login is not configured on this server.');
    // ?app=<sha256 of a secret the app keeps>: the app's login, finished by /api/auth/app.
    const app = typeof req.query.app === 'string' && /^[A-Za-z0-9_-]{43}$/.test(req.query.app) ? req.query.app : null;
    const flow = { p: name, state: random(), nonce: random(), next: safeNext(req.query.next), app };
    res.cookie(FLOW_COOKIE, jwt.sign(flow, jwtSecret, { expiresIn: '10m', audience: 'login' }), flowCookieOptions);
    res.redirect(provider.authUrl(flow));
  }

  async function finishLogin(req, res, name, params) {
    let flow = null;
    try { flow = jwt.verify(readCookie(req, FLOW_COOKIE) || '', jwtSecret || '-', { audience: 'login', algorithms: ['HS256'] }); } catch { /* missing or expired */ }
    res.clearCookie(FLOW_COOKIE, { ...flowCookieOptions, maxAge: undefined });
    const fail = flow && flow.app ? `${APP_REDIRECT}?error=login` : '/?login=failed';
    if (!enabled || !providers[name] || !flow || flow.p !== name || typeof params.state !== 'string' || params.state !== flow.state) {
      return res.redirect(fail);
    }

    let user;
    try {
      user = await users.signIn({ provider: name, ...(await providers[name].identify(params, flow)) });
    } catch (err) {
      log.warn('login failed', { provider: name, error: err.message });
      return res.redirect(fail);
    }
    log.info('user logged in', { userId: user.id, provider: name });

    if (flow.app) {
      const code = jwt.sign({ ch: flow.app }, jwtSecret, { subject: user.id, expiresIn: '2m', audience: 'app-code' });
      return res.redirect(`${APP_REDIRECT}?code=${encodeURIComponent(code)}`);
    }
    res.cookie(SESSION_COOKIE, sessionFor(user), { ...cookieOptions, maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
    res.redirect(flow.next);
  }

  router.get('/login', (req, res) => startLogin(req, res, 'discord')); // old links
  router.get('/login/:provider', (req, res) => startLogin(req, res, req.params.provider));
  router.get('/discord', asyncHandler((req, res) => finishLogin(req, res, 'discord', req.query))); // Discord's REDIRECT_URI
  router.get('/auth/google/callback', asyncHandler((req, res) => finishLogin(req, res, 'google', req.query)));
  router.post('/auth/apple/callback', express.urlencoded({ extended: false, limit: '10kb' }),
    asyncHandler((req, res) => finishLogin(req, res, 'apple', req.body || {})));

  // The app trades the one-time code plus its secret for a session token, kept in the device keychain.
  router.post('/api/auth/app', express.json({ limit: '2kb' }), asyncHandler(async (req, res) => {
    const { code, verifier } = req.body || {};
    const expired = () => res.status(400).json({ error: 'Login expired, try again' });
    if (!enabled) return expired();
    let claims;
    try {
      claims = jwt.verify(String(code), jwtSecret, { audience: 'app-code', algorithms: ['HS256'] });
    } catch {
      return expired();
    }
    if (typeof verifier !== 'string' || sha256(verifier) !== claims.ch) return expired();
    const user = await users.get(claims.sub);
    if (!user) return expired();
    res.json({ token: sessionFor(user) });
  }));

  router.get('/api/me', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ user: await currentUser(req), loginEnabled: enabled, providers: enabled ? Object.keys(providers) : [] });
  }));

  router.post('/api/logout', (req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  return { router, requireUser, requireAdmin, currentUser };
}

module.exports = { createAuth, readCookie, SESSION_COOKIE };
