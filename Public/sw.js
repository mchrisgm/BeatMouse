// Offline support. The game itself is cached on install; each song file is cached the first
// time it is downloaded, so songs you have played work without a connection.
// Bump VERSION when the list below changes, so old caches are dropped.
const VERSION = 'v26';
const APP_CACHE = 'beatmouse-app-' + VERSION;
const SONG_CACHE = 'beatmouse-songs';

const APP_FILES = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.png',
  '/icons/icon-192.png',
  '/styles/style.css',
  '/styles/NeonTubes2.otf',
  '/styles/teko-regular-webfont.woff2',
  '/sounds/HitShortRight2.ogg',
  '/assets/mine.obj',
  '/lib/three.min.js',
  '/lib/fuse.min.js',
  '/lib/capacitor.js',
  ...['gfx', 'config', 'variables', 'keyregister', 'functions', 'mapformat', 'scoring', 'onesaber', 'level', 'movement', 'sound', 'options', 'environments', 'lights',
    'native', 'crash', 'progress', 'training', 'modes', 'UI', 'touch', 'jszip', 'beatsaver', 'beatsage', 'requestFiles', 'render', 'stages', 'block', 'obstacle', 'script'].map((name) => `/scripts/${name}.js`),
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('beatmouse-app-') && k != APP_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function put(cacheName, request, response) {
  if (response.ok && response.status == 200) (await caches.open(cacheName)).put(request, response.clone());
  return response;
}

// Fresh copy when online, the cached one when not.
async function networkFirst(request, cacheName) {
  try {
    return await put(cacheName, request, await fetch(request));
  } catch (e) {
    const cached = await caches.match(request, { ignoreSearch: request.mode == 'navigate' });
    if (cached) return cached;
    throw e;
  }
}

async function cacheFirst(request, cacheName) {
  return (await caches.match(request)) || put(cacheName, request, await fetch(request));
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method != 'GET') return;
  const url = new URL(request.url);

  if (url.origin != location.origin) {
    // Only the pinned CDN scripts; their URLs never change content.
    if (APP_FILES.includes(request.url)) event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // Song files carry their Dropbox revision in ?rev=, so a cached copy is never stale.
  // shortcut: the song cache is never trimmed; add an LRU limit if phones run short of storage.
  if (/^\/api\/songs\/[^/]+\/files\//.test(url.pathname) && url.searchParams.get('rev')) {
    event.respondWith(cacheFirst(request, SONG_CACHE));
    return;
  }
  if (url.pathname == '/api/songs') {
    event.respondWith(networkFirst(request, SONG_CACHE));
    return;
  }
  // Login, scores and the admin pages always go to the server.
  if (url.pathname.startsWith('/api/') || url.pathname == '/login' || url.pathname == '/discord' || url.pathname.startsWith('/upload')) return;

  event.respondWith(networkFirst(request, APP_CACHE));
});
