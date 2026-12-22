// Phone app glue (Capacitor). The app bundles these files and talks to the live server for the API;
// on the website `Native` is null and every helper here falls back to plain web behaviour.
const IS_APP = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const API_BASE = IS_APP ? 'https://beatmousegame.replit.app' : '';
const Native = IS_APP ? Object.fromEntries(['App', 'Browser', 'Haptics', 'KeepAwake', 'ScreenOrientation', 'SecureStoragePlugin', 'Share',
  'Filesystem', 'FileTransfer', 'LocalNotifications', 'GameServices'].map((name) => [name, capacitorExports.registerPlugin(name)])) : null;
const PLATFORM = IS_APP ? window.Capacitor.getPlatform() : 'web';

// ---- API calls: same origin on the website; on the app, the server plus a bearer token from the keychain ----

let sessionToken = null;
const tokenReady = Native
  ? Native.SecureStoragePlugin.get({ key: 'session' }).then((r) => { sessionToken = r.value; }, () => {})
  : Promise.resolve();

async function apiFetch(path, opts = {}) {
  await tokenReady;
  if (sessionToken) opts = { ...opts, headers: { ...opts.headers, Authorization: 'Bearer ' + sessionToken } };
  return fetch(API_BASE + path, opts);
}

const apiUrl = (path) => API_BASE + path;

// ---- login: the website follows links; the app opens the system browser and gets a one-time code back ----

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let loginVerifier = null;

async function startLogin(provider) {
  if (!Native) return void (window.location.href = '/login/' + provider + (challenge ? '?next=' + encodeURIComponent('/' + location.search) : ''));
  // PKCE: the code that comes back through beatmouse:// is useless without this secret, so another app can't use it.
  loginVerifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const codeHash = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(loginVerifier)));
  await Native.Browser.open({ url: apiUrl('/login/' + provider + '?app=' + codeHash) });
}

async function finishAppLogin(url) {
  Native.Browser.close().catch(() => {});
  const code = url.searchParams.get('code');
  if (!code || !loginVerifier) return;
  const res = await fetch(apiUrl('/api/auth/app'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, verifier: loginVerifier }),
  });
  loginVerifier = null;
  if (!res.ok) return console.error('App login failed', res.status);
  await Native.SecureStoragePlugin.set({ key: 'session', value: (await res.json()).token });
  window.location.reload();
}

async function logout() {
  if (Native) await Native.SecureStoragePlugin.remove({ key: 'session' }).catch(() => {});
  else await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  window.location.reload();
}

// ---- small native touches ----

// Haptic tick on a cut: native in the app, web vibration in Android browsers (iPhone Safari has none).
function buzz(heavy) {
  if (!options.vibration.value) return;
  if (Native) Native.Haptics.impact({ style: heavy ? 'HEAVY' : 'LIGHT' }).catch(() => {});
  else if (navigator.vibrate) navigator.vibrate(heavy ? 60 : 15);
}

// While a song plays: screen stays on and the orientation is held, so a tilt doesn't flip the track.
let nativeInGame = false;
function setNativeInGame(on) {
  if (!Native || on == nativeInGame) return;
  nativeInGame = on;
  if (on) {
    Native.KeepAwake.keepAwake().catch(() => {});
    const type = innerWidth > innerHeight ? 'landscape' : 'portrait';
    Native.ScreenOrientation.lock({ orientation: type }).catch(() => {});
  } else {
    Native.KeepAwake.allowSleep().catch(() => {});
    Native.ScreenOrientation.unlock().catch(() => {});
  }
}

const SITE = 'https://beatmousegame.replit.app';

// Opens the share sheet, or copies the text where there is none. True when it was copied.
async function shareScore(text, url) {
  const data = { title: 'BeatMouse', text, url };
  if (Native) return void (await Native.Share.share(data).catch(() => {}));
  if (navigator.share) return void (await navigator.share(data).catch(() => {}));
  return navigator.clipboard.writeText(`${text} ${url}`).then(() => true);
}
const canShare = () => Boolean(Native || navigator.share || navigator.clipboard);

// ---- Game Center (iPhone) and Google Play Games (Android) ----
// IDs are made in App Store Connect and the Play Console; see README "Phone apps".
const GAME_IDS = {
  ios: { leaderboard: 'beatmouse.best_run', first_clear: 'beatmouse.first_clear', full_combo: 'beatmouse.full_combo', s_grade: 'beatmouse.s_grade', ten_songs: 'beatmouse.ten_songs' },
  android: { leaderboard: 'REPLACE_ME', first_clear: 'REPLACE_ME', full_combo: 'REPLACE_ME', s_grade: 'REPLACE_ME', ten_songs: 'REPLACE_ME' },
}[PLATFORM];

function reportRun({ score, hit, notes }) {
  if (!Native) return;
  const ids = GAME_IDS;
  const cleared = Number(localStorage.getItem('songsCleared') || 0) + 1;
  localStorage.setItem('songsCleared', String(cleared));
  Native.GameServices.submitScore({ leaderboardId: ids.leaderboard, score }).catch(() => {});
  const earned = ['first_clear'];
  if (notes > 0 && hit == notes) earned.push('full_combo');
  if (notes > 0 && hit / notes >= 0.95) earned.push('s_grade');
  if (cleared >= 10) earned.push('ten_songs');
  for (const a of earned) Native.GameServices.unlockAchievement({ achievementId: ids[a] }).catch(() => {});
}

const showGameCenter = () => Native && Native.GameServices.showLeaderboards().catch(() => {});

// ---- offline songs: each song file the app downloads is kept on the device ----

const SONG_DIR = 'songs';
const cachedFilePath = (song, file) => `${SONG_DIR}/${encodeURIComponent(song.name)}/${encodeURIComponent((song.revs || {})[file] || '0')}-${encodeURIComponent(file)}`;

// Returns the file from the device, downloading it there first if needed.
async function cachedSongFile(song, file, url) {
  const path = cachedFilePath(song, file);
  const stat = await Native.Filesystem.stat({ path, directory: 'DATA' }).catch(() => null);
  let uri = stat && stat.uri;
  if (!uri) {
    uri = (await Native.Filesystem.getUri({ path, directory: 'DATA' })).uri;
    await Native.Filesystem.mkdir({ path: path.slice(0, path.lastIndexOf('/')), directory: 'DATA', recursive: true }).catch(() => {});
    const done = await Native.FileTransfer.downloadFile({ url, path: uri }).catch(() => null);
    if (!done) throw new Error(`Could not download ${file}`);
    markCached(song, file);
  }
  const res = await fetch(window.Capacitor.convertFileSrc(uri));
  if (!res.ok) throw new Error(`Could not read ${file} from the device`);
  return res.blob();
}

const CACHED_KEY = 'cachedSongFiles';
function markCached(song, file) {
  const all = JSON.parse(localStorage.getItem(CACHED_KEY) || '{}');
  (all[song.name] ||= []).includes(file) || all[song.name].push(file);
  localStorage.setItem(CACHED_KEY, JSON.stringify(all));
}

// Offline, the menu lists the songs whose every file is on the device.
function offlineSongs() {
  const list = JSON.parse(localStorage.getItem('songList') || '[]');
  const cached = JSON.parse(localStorage.getItem(CACHED_KEY) || '{}');
  return list.filter((s) => s.filenames.every((f) => (cached[s.name] || []).includes(f)));
}

// ---- daily challenge: one song a day, the same for everyone, with an optional evening reminder ----

function dailySong(list) {
  if (!list.length) return null;
  const day = new Date().toISOString().slice(0, 10);
  let h = 0;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [...list].sort((a, b) => a.name.localeCompare(b.name))[h % list.length];
}

async function setDailyReminder(on) {
  localStorage.setItem('dailyReminder', on ? '1' : '');
  if (!Native) return false;
  await Native.LocalNotifications.cancel({ notifications: [{ id: 1 }] }).catch(() => {});
  if (!on) return false;
  const { display } = await Native.LocalNotifications.requestPermissions();
  if (display != 'granted') { localStorage.setItem('dailyReminder', ''); return false; }
  await Native.LocalNotifications.schedule({ notifications: [{
    id: 1, title: 'Daily challenge', body: "Today's BeatMouse song is waiting. Can you beat it?",
    schedule: { on: { hour: 18, minute: 0 }, allowWhileIdle: true },
  }] });
  return true;
}

// ---- app events ----

if (Native) {
  // Full screen, like a game: no status or navigation bar.
  capacitorExports.SystemBars.hide().catch(() => {});
  Native.GameServices.signIn().catch(() => {});

  Native.App.addListener('pause', () => pauseForBackground());

  Native.App.addListener('appUrlOpen', ({ url }) => {
    if (url.startsWith('beatmouse://auth')) return finishAppLogin(new URL(url)).catch((e) => console.error(e));
    // A song zip opened from Files, AirDrop or another app.
    if (/\.zip$/i.test(decodeURIComponent(url.split('?')[0])) || url.startsWith('content://')) openZipFromUrl(url);
  });
}

async function openZipFromUrl(url) {
  try {
    const res = await fetch(window.Capacitor.convertFileSrc(url));
    if (!res.ok) throw new Error('read failed ' + res.status);
    await playZipBlob(await res.blob());
  } catch (e) {
    console.error('Could not open that song zip', e);
    songError = "That zip can't be read. Pick another one.";
  }
}
