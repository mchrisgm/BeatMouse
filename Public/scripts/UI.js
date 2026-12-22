// Menus and the HUD are plain HTML over the canvas. The canvas only draws the 3D scene,
// and the DOM is touched only when a value actually changes.

const $ = (id) => document.getElementById(id);
const uiCache = {};

// Runs `apply` only when `value` differs from last frame's.
function setIfChanged(key, value, apply) {
  if (uiCache[key] === value) return;
  uiCache[key] = value;
  apply(value);
}

const formatTime = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

// Pins the song timeline to the platform's front edge, projected from the resting camera:
// right under the edge on portrait screens, beside it on landscape ones.
function placeTimeline() {
  const k = height / 2 / (cameraDistance() * Math.tan(fieldOfView() / 2)); // px per unit at the beat line
  const edgeY = height / 2 + (TRACK_Y + 10 + CONFIG.eyeHeight) * k; // bottom of the platform's front face
  const halfW = 145 * k;
  const portrait = width < height;
  const layout = portrait
    ? [width / 2 - halfW, edgeY + 10, 2 * halfW]
    : [width / 2 + 155 * k + 24, edgeY - 10 * k, Math.max(120, Math.min(260, width / 2 - halfW - 48))];
  // Not under a joystick on the right.
  if (!portrait && isTouch() && options.joystick_Right.value) layout[0] = width - layout[0] - layout[2];
  setIfChanged('timeline', (portrait ? 'p' : 's') + layout.map(Math.round).join(','), () => {
    const el = $('hud-timeline');
    el.classList.toggle('side', !portrait);
    el.style.left = layout[0] + 'px';
    el.style.top = layout[1] + 'px';
    el.style.width = layout[2] + 'px';
  });
}

const formatScore = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const displayName = (name) => name.replaceAll('_', ' ');

// Puts the options into the settings panel: at the start, and again when the account's own have loaded.
const optionViews = [];
function showOptions() {
  for (const show of optionViews) show();
  applyLayout();
}

function initUi() {
  for (const [id, key] of [['song-volume', 'song_Volume'], ['slice-volume', 'slice_Volume'], ['camera-distance', 'camera_Distance'], ['song-timing', 'song_Timing'],
    ['background-dim', 'background_Dim'], ['joystick-size', 'joystick_Size'], ['move-speed', 'move_Speed']]) {
    const input = $(id);
    const show = (v) => { $(id + '-value').textContent = key == 'song_Timing' ? `${v < 0 ? '−' : '+'}${Math.abs(v)} ms` : Math.round(v) + (PERCENT_OPTIONS.includes(key) ? '%' : ''); };
    optionViews.push(() => { input.value = options[key].value; show(options[key].value); });
    input.addEventListener('input', () => {
      options[key].value = Number(input.value);
      show(options[key].value);
      if (key == 'song_Volume' && song_audio) song_audio.setVolume(options.song_Volume.value / 100);
      if (key == 'camera_Distance') cam.setPosition(cam.eyeX, cam.eyeY, BEAT_Z + cameraDistance());
      applyLayout();
      saveOptions();
    });
  }

  for (const [id, step] of [['song-timing-down', 'stepDown'], ['song-timing-up', 'stepUp']]) {
    $(id).addEventListener('click', () => {
      $('song-timing')[step]();
      $('song-timing').dispatchEvent(new Event('input'));
    });
  }
  for (const [id, key] of [['bluetooth-mode', 'bluetooth'], ['light-show', 'light_Show'], ['score-popups', 'score_Popups'],
    ['cut-effects', 'cut_Effects'], ['song-preview', 'song_Preview'], ['vibration', 'vibration'], ['show-fps', 'show_Fps'],
    ['battery-saver', 'battery_Saver'], ['joystick-right', 'joystick_Right'],
    ['show-score', 'hud_Score'], ['show-combo', 'hud_Combo'], ['show-timeline', 'hud_Timeline'], ['show-accuracy', 'hud_Accuracy']]) {
    optionViews.push(() => { $(id).checked = options[key].value; });
    $(id).addEventListener('change', (e) => {
      options[key].value = e.target.checked;
      applyLayout();
      saveOptions();
    });
  }
  $('song-preview').addEventListener('change', (e) => { if (!e.target.checked) stopPreview(); });
  initModifiers();
  initSongSort();
  initTraining();
  initModes();
  initKeys();
  $('profile-button').addEventListener('click', openProfile);
  $('name-form').addEventListener('submit', saveName);

  const stageSelect = $('stage-select');
  for (const s of STAGES) stageSelect.add(new Option(s.name, s.id));
  optionViews.push(() => { stageSelect.value = options.stage.value; });
  stageSelect.addEventListener('change', () => {
    options.stage.value = stageSelect.value;
    saveOptions();
    setEnvironmentSettings();
  });

  $('start-button').addEventListener('click', () => {
    unlockAudio();
    strt = true;
    if (!isTouch()) $('song-search').focus(); // on a phone it would pop up the keyboard
    if (challenge) showChallenge();
    else welcomeNewPlayer();
  });
  // BeatSaver is searched over the network, so it waits for a pause in typing.
  let searchTimer = null;
  $('song-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    if (options.song_View == 'beatsaver') searchTimer = setTimeout(renderSongList, 400);
    else renderSongList();
  });
  // A mouse wheel scrolls the album row sideways.
  $('song-views').addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    $('song-views').scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  $('custom-song').addEventListener('click', () => $('file-selector').click());
  $('play-button').addEventListener('click', () => { unlockAudio(); enterGameScreen(); startMap(); });

  // The song goes on after the same 3, 2, 1 as at the start.
  $('pause-continue').addEventListener('click', () => {
    unlockAudio();
    paused = false;
    if (betweenSongs) return; // the next song starts by itself once it has loaded
    sp = false;
    intro = true;
    intro_time = 0;
  });
  $('pause-restart').addEventListener('click', () => { unlockAudio(); leaveSong(); playAgain(); });
  $('pause-menu').addEventListener('click', () => { leaveSong(); returnMenu(); });
  $('results-ok').addEventListener('click', returnMenu);
  $('results-restart').addEventListener('click', () => { unlockAudio(); playAgain(); });

  // Phones show one menu panel at a time behind tabs; wide screens show all three and hide the tabs.
  for (const tab of document.querySelectorAll('.tabs [role=tab]')) {
    tab.addEventListener('click', () => {
      $('menu').dataset.tab = tab.dataset.tab;
      for (const t of document.querySelectorAll('.tabs [role=tab]')) t.setAttribute('aria-selected', String(t == tab));
    });
  }

  $('logout-button').addEventListener('click', logout);
  for (const b of document.querySelectorAll('[data-provider]')) b.addEventListener('click', () => startLogin(b.dataset.provider).catch((e) => console.error(e)));
  $('delete-account').addEventListener('click', async () => {
    if (!confirm('Delete your BeatMouse account? Your scores, likes and logins are removed for good.')) return;
    const res = await apiFetch('/api/me', { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) return alert('Could not delete the account. Try again later.');
    logout();
  });
  $('results-share').addEventListener('click', async (e) => {
    const text = endless ? `I scored ${formatScore(score)} in BeatMouse's Endless mode, ${songCount(endless.cleared)}!`
      : `I scored ${formatScore(score)} (${$('results-grade').textContent}) on ${songInfo.title} in BeatMouse.${rankedSong() ? ' Can you beat it?' : ''}`;
    if (await shareScore(text, challengeUrl()).catch(() => false)) e.target.textContent = 'Copied';
  });
  $('results-login').addEventListener('click', () => $('login').showModal());
  $('game-center').addEventListener('click', showGameCenter);
  $('daily-reminder').checked = Boolean(localStorage.getItem('dailyReminder'));
  $('daily-reminder').addEventListener('change', async (e) => { e.target.checked = await setDailyReminder(e.target.checked); });
  for (const el of document.querySelectorAll('.app-only')) el.hidden = !IS_APP;
  $('vibration').closest('label').hidden = !IS_APP && !(navigator.vibrate && matchMedia('(pointer: coarse)').matches);

  showOptions();
  renderAccount();
}

const MODIFIER_LABELS = {
  dots: ['Dot notes only', 'Cut in any direction.'],
  slow: ['Slower song', 'Song and notes at 85% speed.'],
  bigHitbox: ['Bigger hitboxes', 'Notes are easier to reach.'],
  noFail: ['No fail', 'Play to the end even without energy.'],
  noBombs: ['No bombs', ''],
  noWalls: ['No walls', ''],
  vanish: ['Disappearing arrows', 'Arrows fade before the note arrives.'],
  ghost: ['Ghost notes', 'Only arrows show, then they fade.'],
  fast: ['Faster song', 'Song and notes at 120% speed.'],
  strict: ['Strict cuts', 'Smaller hitbox and tighter angle.'],
  late: ['Late notes', 'Notes appear much closer to you.'],
  smallNotes: ['Small notes', 'Notes and their hitboxes are smaller.'],
  faster: ['Much faster song', 'Song and notes at 150% speed.'],
  oneLife: ['One life', 'The first missed note fails the song.'],
  mirror: ['Mirror', 'Flips the map left to right.'],
};

function initModifiers() {
  const boxes = {};
  const render = () => {
    const active = options.modifiers.value;
    for (const name in boxes) boxes[name].checked = active.includes(name);
    $('score-multiplier').hidden = !active.length;
    $('score-multiplier').textContent = `Score x${scoreMultiplier(active, CONFIG)}`;
  };
  for (const [name, [label, hint]] of Object.entries(MODIFIER_LABELS)) {
    const multiplier = CONFIG.scoreMultipliers[name];
    const row = document.createElement('label');
    row.className = 'setting setting-check';
    row.innerHTML = '<span class="setting-row"><span></span><output></output><input type="checkbox"></span>';
    row.querySelector('span span').textContent = label;
    row.querySelector('output').textContent = multiplier == 1 ? '' : `x${multiplier}`;
    if (hint) row.append(Object.assign(document.createElement('span'), { className: 'setting-hint', textContent: hint }));
    boxes[name] = row.querySelector('input');
    boxes[name].addEventListener('change', (e) => {
      // Turning one on turns off those it can't be combined with.
      const others = options.modifiers.value.filter((m) => m != name && !(e.target.checked && clashesWith(name).includes(m)));
      options.modifiers.value = e.target.checked ? [...others, name] : others;
      saveOptions();
      render();
    });
    $('modifiers').append(row);
  }
  optionViews.push(render);
}

// ---- controls and layout ----

const PERCENT_OPTIONS = ['background_Dim', 'joystick_Size', 'move_Speed'];

// Settings the page's layout follows: the joystick's side and size, what the HUD shows, and battery saver.
function applyLayout() {
  const body = document.body.classList;
  body.toggle('joystick-right', options.joystick_Right.value);
  document.body.style.setProperty('--joystick-scale', options.joystick_Size.value / 100);
  for (const part of ['Score', 'Combo', 'Timeline', 'Accuracy']) body.toggle('hide-' + part.toLowerCase(), !options['hud_' + part].value);
  body.toggle('battery-saver', options.battery_Saver.value);
  setDensity(drawDensity());
}

const KEY_LABELS = { left: 'Dodge left', right: 'Dodge right', halfLeft: 'Lean left', halfRight: 'Lean right', duck: 'Duck', lookUp: 'Look up', lookDown: 'Look down', pause: 'Pause' };

// A KeyboardEvent.code as it reads on the key: KeyA is A, ArrowLeft is Left arrow.
const keyName = (code) => code.replace(/^(Key|Digit)/, '').replace(/^Arrow(\w+)$/, '$1 arrow').replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, '$2 $1').replace(/([a-z])([A-Z0-9])/g, '$1 $2');

let choosingKey = null; // the control waiting for its new key

function renderKeys() {
  $('key-list').replaceChildren(...Object.entries(KEY_LABELS).map(([action, label]) => {
    const row = textEl('div', 'setting-row key-row', '');
    const button = textEl('button', 'btn btn-ghost btn-sm', choosingKey == action ? 'Press a key' : keyName(options.keys[action]));
    button.type = 'button';
    button.dataset.action = action;
    button.setAttribute('aria-label', `${label}: ${button.textContent}. Change`);
    button.addEventListener('click', () => { choosingKey = action; renderKeys(); $('key-list').querySelector(`[data-action=${action}]`).focus(); });
    row.append(textEl('span', '', label), button);
    return row;
  }));
  for (const el of document.querySelectorAll('[data-key]')) el.textContent = keyName(options.keys[el.dataset.key]);
}

function initKeys() {
  // Before the game and the page see the key, so choosing Space doesn't also press the button.
  addEventListener('keydown', (event) => {
    if (!choosingKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const action = choosingKey;
    choosingKey = null;
    if (event.code && event.code != 'Escape') {
      // A key does one thing: the control that had it takes this one's old key.
      const other = Object.keys(options.keys).find((a) => options.keys[a] == event.code);
      if (other) options.keys[other] = options.keys[action];
      options.keys[action] = event.code;
      saveOptions();
    }
    renderKeys();
    $('key-list').querySelector(`[data-action=${action}]`).focus();
  }, true);
  addEventListener('pointerdown', (event) => {
    if (!choosingKey || event.target.closest('#key-list')) return;
    choosingKey = null;
    renderKeys();
  });
  $('keys-reset').addEventListener('click', () => {
    options.keys = { ...DEFAULT_KEYS };
    saveOptions();
    renderKeys();
  });
  optionViews.push(renderKeys);
}

function playAgain() {
  return endless ? startEndless() : startMap(practice);
}

function leaveSong() {
  if (song_audio) song_audio.stop();
  sp = false;
  paused = false;
}

function returnMenu() {
  canvasState = MENU;
  const picked = endless ? endless.picked : practice && practice.picked;
  practice = endless = null;
  betweenSongs = false;
  if (picked) restorePicked(picked);
}

function renderAccount() {
  $('login-menu').hidden = loggedIn || !loginProviders.length;
  for (const b of document.querySelectorAll('[data-provider]')) b.hidden = !loginProviders.includes(b.dataset.provider);
  $('delete-account').hidden = !loggedIn;
  $('account-name').hidden = !loggedIn;
  $('logout-button').hidden = !loggedIn;
  if (loggedIn) $('account-name').textContent = userInfo.name;
}

const songTitle = (song) => song.meta && song.meta.title ? song.meta.title : displayName(song.name);
const byTitle = (a, b) => songTitle(a).localeCompare(songTitle(b), undefined, { sensitivity: 'base', numeric: true });

// ---- likes: saved to the account when logged in, in this browser for guests ----

const GUEST_LIKES_KEY = 'likedSongs';
let likedSongs = new Set();

async function saveLike(name, liked) {
  const res = await apiFetch('/api/likes/' + encodeURIComponent(name), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ liked: liked }),
  });
  if (!res.ok) throw new Error('Could not save like (' + res.status + ')');
}

async function loadLikes() {
  const guest = JSON.parse(localStorage.getItem(GUEST_LIKES_KEY) || '[]');
  likedSongs = new Set(guest);
  if (!loggedIn) return;
  try {
    const res = await apiFetch('/api/likes');
    if (!res.ok) throw new Error('Could not load likes (' + res.status + ')');
    likedSongs = new Set((await res.json()).likes);
    // Songs liked before logging in move to the account.
    const moving = guest.filter((name) => !likedSongs.has(name) && (name.startsWith(BEATSAVER_LIKE) || songs.some((s) => s.name == name)));
    await Promise.all(moving.map((name) => saveLike(name, true).then(() => likedSongs.add(name))));
    localStorage.removeItem(GUEST_LIKES_KEY);
  } catch (e) {
    console.error(e);
  }
}

function toggleLike(song) {
  const liked = !likedSongs.has(song.name);
  const apply = (on) => { on ? likedSongs.add(song.name) : likedSongs.delete(song.name); renderSongList(); };
  apply(liked);
  if (!loggedIn) {
    localStorage.setItem(GUEST_LIKES_KEY, JSON.stringify([...likedSongs]));
    return;
  }
  saveLike(song.name, liked).catch((e) => {
    console.error(e);
    apply(!liked);
    songError = "Couldn't save that like. Try again.";
  });
}

// ---- browsing: all songs A to Z, liked songs, or one album ----

function albumNames() {
  return [...new Set(songs.map((s) => s.album).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function songsInView() {
  const view = options.song_View;
  if (view == 'liked') return songs.filter((s) => likedSongs.has(s.name)).concat(likedBeatsaverMaps());
  if (view == 'daily') return songs.length ? [dailySong(songs)] : [];
  if (view.startsWith('album:')) return songs.filter((s) => s.album == view.slice(6));
  return songs;
}

function setSongView(view) {
  options.song_View = view;
  saveOptions();
  for (const tile of $('song-views').children) tile.setAttribute('aria-pressed', String(tile.dataset.view == view));
  $('song-list').scrollTop = 0;
  renderSongList();
}

// The tile row above the search box. Built once the song list has loaded.
function renderSongViews() {
  const albums = albumNames();
  if (!['all', 'liked', 'daily', 'beatsaver', 'beatsage'].includes(options.song_View) && !albums.includes(options.song_View.slice(6))) options.song_View = 'all';

  const tile = (view, label, art) => {
    const button = document.createElement('button');
    button.className = 'view-tile';
    button.dataset.view = view;
    button.setAttribute('aria-pressed', String(view == options.song_View));
    button.append(art);
    const caption = document.createElement('span');
    caption.className = 'view-label';
    caption.textContent = label;
    button.append(caption);
    button.addEventListener('click', () => setSongView(view));
    return button;
  };
  const icon = (className, markup) => {
    const el = document.createElement('span');
    el.className = 'view-icon ' + className;
    el.innerHTML = markup; // fixed markup only, never song data
    return el;
  };

  const tiles = [
    tile('all', 'All songs', icon('view-icon-az', '<span>A</span><span>Z</span>')),
    tile('liked', 'Liked', icon('view-icon-heart', HEART_SVG)),
    tile('daily', 'Daily', icon('view-icon-beatsaver', '<span>' + new Date().getDate() + '</span>')),
    tile('beatsaver', 'BeatSaver', icon('view-icon-beatsaver', '<span>BS</span>')),
    tile('beatsage', 'Beat Sage', icon('view-icon-beatsage', '<span>AI</span>')),
  ];
  for (const album of albums) {
    // The album shows the cover of its first song that has one.
    const withCover = songs.filter((s) => s.album == album && s.meta && s.meta.cover && s.filenames.includes(s.meta.cover)).sort(byTitle)[0];
    let art;
    if (withCover) {
      art = document.createElement('img');
      art.className = 'view-cover';
      art.alt = '';
      art.loading = 'lazy';
      art.src = songFileUrl(withCover, withCover.meta.cover);
    } else {
      art = document.createElement('span');
      art.className = 'view-icon view-icon-album';
      art.textContent = album.slice(0, 2);
    }
    tiles.push(tile('album:' + album, album, art));
  }
  $('song-views').replaceChildren(...tiles);
}

const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.5 7.8 3.6 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.4 0 5.5 3.3 4.3 6.6-1.8 4.8-9.3 9.4-9.3 9.4z"/></svg>';

function filteredSongs() {
  const inView = songsInView().filter((s) => options.song_View == 'daily' || matchesFilter(s, options.song_Filter));
  const sort = SONG_SORTS[options.song_Sort];
  const query = $('song-search').value.trim();
  if (!query) return inView.slice().sort(sort);
  const found = new Fuse(inView, { keys: ['name', 'meta.title', 'meta.artist'] }).search(query).map((r) => r.item);
  return sort == byTitle ? found : found.sort(sort); // A to Z keeps the best matches first
}

// One row of the song list: a Dropbox song or a BeatSaver map, with its heart.
function songRow(song) {
  const fromBeatsaver = Boolean(song.zipUrl);
  const li = document.createElement('li');
  li.className = 'song-row';
  const button = textEl('button', 'song-pick', songTitle(song));
  if (song.converted) button.append(convertedBadge());
  const detail = [song.meta && song.meta.artist, fromBeatsaver && options.song_View == 'beatsaver' ? '' : sortDetail(song)].filter(Boolean).join(' · ');
  if (detail) button.append(textEl('span', 'muted', detail));
  const best = songBest(song.name);
  if (best) button.append(bestBadge(best));
  if (fromBeatsaver) button.append(textEl('span', 'muted mapper', (song.mapper ? 'Mapped by ' + song.mapper + ' on' : 'On') + ' BeatSaver'));
  const picked = fromBeatsaver ? customSong && beatsaver.selected && beatsaver.selected.id == song.id : !customSong && selected_Song == song;
  button.setAttribute('aria-pressed', String(Boolean(picked)));
  button.addEventListener('click', async () => {
    if (loading || downloadingSong) return;
    if (fromBeatsaver) {
      await playBeatsaverMap(song);
      renderSongList();
      return;
    }
    selected_Song = song;
    options['song_Name'] = song.name;
    saveOptions();
    renderSongList();
    await loadSong(song);
  });

  const heart = document.createElement('button');
  heart.className = 'like-button';
  heart.innerHTML = HEART_SVG;
  heart.setAttribute('aria-pressed', String(likedSongs.has(song.name)));
  heart.setAttribute('aria-label', 'Like ' + songTitle(song));
  heart.addEventListener('click', () => toggleLike(song));

  li.append(button, heart);
  return li;
}

function renderSongList() {
  $('song-tools').hidden = ['beatsaver', 'beatsage', 'daily'].includes(options.song_View);
  if (options.song_View == 'beatsaver') return renderBeatsaverList();
  if (options.song_View == 'beatsage') return renderBeatsageList();
  const likedView = options.song_View == 'liked';
  if (likedView && !beatsaverLiked.error) loadLikedBeatsaverMaps(); // renders again when they arrive
  const list = $('song-list');
  list.replaceChildren(...filteredSongs().map(songRow));
  if (likedView && (beatsaverLiked.loading || beatsaverLiked.error)) {
    const li = document.createElement('li');
    const button = textEl('button', 'btn btn-ghost btn-sm btn-block', beatsaverLiked.loading ? 'Loading BeatSaver songs…' : beatsaverLiked.error);
    button.disabled = beatsaverLiked.loading;
    button.addEventListener('click', () => {
      beatsaverLiked.error = '';
      renderSongList();
    });
    li.append(button);
    list.append(li);
  }
  if (list.children.length == 0) {
    list.append(textEl('li', 'muted', $('song-search').value.trim() || options.song_Filter != 'all' ? 'No songs match'
      : likedView ? 'No liked songs yet. Tap the heart next to a song to add it here.'
      : !songs.length ? 'No songs yet'
      : 'No songs here yet'));
  }
}

const textEl = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
};

// The BeatSaver view: curated maps, or search results (two-saber ones badged as converted), with the mapper credited on each row.
function renderBeatsaverList() {
  const query = $('song-search').value.trim();
  if (query !== beatsaver.query) {
    loadBeatsaverMaps(query); // renders again when the page arrives
    return;
  }
  const list = $('song-list');
  list.replaceChildren(...beatsaver.maps.map(songRow));
  const more = beatsaver.page + 1 < beatsaver.pages;
  if (beatsaver.loading || beatsaver.error || more) {
    const li = document.createElement('li');
    const button = textEl('button', 'btn btn-ghost btn-sm btn-block', beatsaver.loading ? 'Loading…' : beatsaver.error || 'Load more');
    button.disabled = beatsaver.loading;
    button.addEventListener('click', () => loadBeatsaverMaps(query));
    li.append(button);
    list.append(li);
  } else if (!beatsaver.maps.length) {
    list.append(textEl('li', 'muted', query ? 'No maps match' : 'No maps found'));
  }
  const credit = textEl('li', 'muted beatsaver-credit', 'Maps from ');
  const link = textEl('a', '', 'BeatSaver');
  link.href = 'https://beatsaver.com/?order=Curated';
  link.target = '_blank';
  link.rel = 'noopener';
  credit.append(link, ', made by its community of mappers.');
  list.append(credit);
}

// The Beat Sage view: make a map from an audio file, then the maps made on this device.
function renderBeatsageList() {
  const list = $('song-list');
  list.replaceChildren();
  const li = document.createElement('li');
  const make = textEl('button', 'btn btn-primary btn-sm btn-block', beatsage.making ? 'Mapping ' + beatsage.making.title + '…' : 'Map a song from your device');
  make.disabled = Boolean(beatsage.making);
  make.addEventListener('click', () => $('beatsage-file').click());
  const note = textEl('p', 'muted beatsaver-credit', beatsage.making ? beatsage.step + '. You can play something else while you wait.'
    : beatsage.error || 'Up to 10 minutes and 30 MB. Use music you have the right to use.');
  note.setAttribute('role', 'status');
  li.append(make, note);
  list.append(li);

  const query = $('song-search').value.trim().toLowerCase();
  for (const song of beatsage.songs.filter((s) => (s.title + ' ' + s.artist).toLowerCase().includes(query))) {
    const row = document.createElement('li');
    row.className = 'song-row';
    const button = textEl('button', 'song-pick', song.title);
    button.append(textEl('span', 'muted', song.artist));
    const best = songBest('beatsage:' + song.id);
    if (best) button.append(bestBadge(best));
    button.setAttribute('aria-pressed', String(customSong && beatsage.selected == song.id));
    button.addEventListener('click', async () => {
      if (loading || downloadingSong) return;
      await playBeatsageSong(song);
      renderSongList();
    });
    row.append(button);
    list.append(row);
  }

  const credit = textEl('li', 'muted beatsaver-credit', 'Your song is sent to ');
  const link = textEl('a', '', 'Beat Sage');
  link.href = 'https://beatsage.com';
  link.target = '_blank';
  link.rel = 'noopener';
  const support = textEl('a', '', 'Support them');
  support.href = 'https://www.patreon.com/beatsage';
  support.target = '_blank';
  support.rel = 'noopener';
  credit.append(link, ', a free AI that makes the map. ', support, '.');
  list.append(credit);
}

// Marks a two-saber map, or difficulty, that plays through the one-saber converter.
function convertedBadge() {
  const badge = textEl('span', 'converted-badge', 'Converted');
  badge.title = 'Converted from a two-saber map';
  return badge;
}

let coverUrl = null;

const selectedDifficultyLabel = () => (difficulties.find((d) => d.id == selected_difficulty) || { label: selected_difficulty }).label;

// Called after a song's files have loaded.
function renderSongInfo() {
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  const cover = songFiles.get(songInfo.coverFilename);
  coverUrl = cover ? URL.createObjectURL(cover) : null;
  $('song-cover').hidden = !coverUrl;
  if (coverUrl) $('song-cover').src = coverUrl;

  $('song-title').textContent = songInfo.title;
  $('song-artist').textContent = 'By ' + songInfo.artist;
  const fromBeatsaver = customSong && beatsaver.selected;
  const mapper = fromBeatsaver ? beatsaver.selected.mapper || songInfo.mapper : songInfo.mapper;
  $('song-mapper').replaceChildren(mapper ? 'Mapped by ' + mapper : '');
  if (fromBeatsaver) {
    const link = textEl('a', '', 'on BeatSaver');
    link.href = beatsaverMapUrl(beatsaver.selected);
    link.target = '_blank';
    link.rel = 'noopener';
    $('song-mapper').append(mapper ? ' ' : '', link);
  }
  renderDifficulties();
  renderSongList();
  refreshLeaderboard(true); // a zip after a zip keeps the same (empty) key, but its message differs
}

function renderDifficulties() {
  const box = $('difficulty-list');
  box.replaceChildren();
  for (const diff of difficulties) {
    const button = document.createElement('button');
    button.textContent = diff.label;
    if (diff.converted) button.append(convertedBadge());
    const run = runSong();
    const best = run && (bests[run.song] || {})[diff.id];
    if (best) {
      const grade = textEl('span', 'best-grade', runGrade(best));
      grade.dataset.grade = runGrade(best);
      button.append(grade);
    }
    button.setAttribute('aria-pressed', String(diff.id == selected_difficulty));
    button.addEventListener('click', () => selectDifficulty(diff.id));
    box.append(button);
  }
  const stats = [['BPM', Math.round(songInfo.bpm)]];
  const listed = customSong ? beatsaver.selected : selected_Song;
  if (listed && listed.meta && listed.meta.length) stats.push(['Length', formatTime(listed.meta.length)]);
  if (mapData) stats.push(['Notes', mapData.notes.length], ['Obstacles', mapData.obstacles.length]);
  $('song-stats').replaceChildren(...stats.map(([label, value]) => {
    const row = document.createElement('span');
    row.className = 'stat-row';
    const name = document.createElement('span');
    name.textContent = label;
    const number = document.createElement('b');
    number.textContent = value;
    row.append(name, number);
    return row;
  }));
}

// Per frame: show the right screen and copy changed numbers into the DOM.
function syncUi() {
  const inGame = canvasState == GAME;
  setIfChanged('screen', canvasState, (state) => {
    $('menu').hidden = state != MENU;
    $('hud').hidden = state != GAME;
    if (state != GAME) $('hud-tip').hidden = true;
    $('results').hidden = state != ENDSCREEN;
    if (state == ENDSCREEN) renderResults();
    if (state == GAME) startHud();
    if (state == MENU) refreshLeaderboard(true);
  });

  if (canvasState == MENU) {
    setIfChanged('started', strt, (started) => {
      $('start-view').hidden = started;
      $('song-view').hidden = !started;
    });
    setIfChanged('preloaded', prld, (ready) => { $('start-button').hidden = !ready; $('loading-text').hidden = ready; });
    if (!prld) setIfChanged('preloadPct', loadingPercent(), (pct) => { $('loading-fill').style.width = pct + '%'; });

    const status = loading ? 'Loading ' + loadingPercent() + '%' : downloadingSong ? 'Downloading song…' : songError;
    setIfChanged('songStatus', status, (text) => { $('song-status').textContent = text; });
    setIfChanged('canPlay', Boolean(loaded && beatmap && !downloadingSong && !loading), (can) => { $('play-button').disabled = $('practice-button').disabled = $('endless-button').disabled = !can; });
    setIfChanged('playLabel', selected_difficulty || !loaded ? 'Play' : 'Pick a difficulty', (label) => { $('play-button').textContent = label; });
    refreshLeaderboard(false);
  }

  const counting = inGame && intro;
  setIfChanged('countdown', counting ? 3 - Math.floor(intro_time) : 0, (n) => {
    const el = $('countdown');
    el.hidden = n <= 0;
    el.textContent = n;
    if (n > 0) el.animate([{ opacity: 0, transform: 'translate(-50%, -50%) scale(1.6)' }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.25 }, { opacity: 0, transform: 'translate(-50%, -50%) scale(0.85)' }], { duration: 1000, easing: 'ease-out' });
  });
  setIfChanged('paused', inGame && !intro && (paused || (!sp && !betweenSongs)), (show) => { $('pause').hidden = !show; });

  syncTutorial();

  setIfChanged('saveStatus', saveStatus, (text) => { $('results-best').textContent = text; });

  if (inGame) {
    setIfChanged('energy', energy, (v) => {
      $('hud-energy-fill').style.transform = `scaleX(${v / 100})`;
      $('hud-energy').classList.toggle('low', v <= 25);
    });
    if (practice && practice.builtIn) setIfChanged('tip', builtInTip(), (text) => { $('hud-tip').textContent = text; $('hud-tip').hidden = !text; });
    if (endless) setIfChanged('tip', betweenSongs ? `Next: ${endless.title}` : '', (text) => { $('hud-tip').textContent = text; $('hud-tip').hidden = !text; });
    setIfChanged('accuracy', judged ? Math.floor(runAccuracy()) : 100, (v) => { $('hud-accuracy').textContent = v + '%'; });
    setIfChanged('mode', modeText(), (text) => { $('hud-mode').textContent = text; $('hud-mode').hidden = !text; });
    setIfChanged('combo', combo, (v) => { $('hud-combo').textContent = v; });
    setIfChanged('score', score, (v) => { $('hud-score').textContent = formatScore(v); });
    setIfChanged('multi', comboMulti, (v) => {
      $('hud-multiplier').textContent = Math.max(v, 1);
      $('hud-multiplier').parentElement.dataset.level = v;
      if (v > 1) $('hud-multiplier').parentElement.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
    });
    const progress = songDuration ? Math.max(0, Math.min(1, songTime() / songDuration)) : 0;
    setIfChanged('progress', Math.round(progress * 500), (v) => { $('hud-progress').style.transform = `scaleX(${v / 500})`; });
    setIfChanged('elapsed', formatTime(songDuration ? progress * songDuration : 0), (v) => { $('hud-elapsed').textContent = v; });
    setIfChanged('total', formatTime(songDuration || 0), (v) => { $('hud-total').textContent = v; });
    placeTimeline();
  }
}

function loadingPercent() {
  return maxFilesLoaded ? Math.floor(filesLoaded * 100 / maxFilesLoaded) : 0;
}

// The small line under the score: what kind of run this is.
function modeText() {
  if (practice) return practice.builtIn ? '' : `Practice ${Math.round(practice.speed * 100)}%`;
  if (endless) return `Endless: ${songCount(endless.cleared)}`;
  const c = activeChallenge();
  return c ? `Beat ${formatScore(c.score)}` : '';
}

// Set once per run: energy only shows when it can run out.
function startHud() {
  delete uiCache.tip;
  document.body.classList.toggle('in-tutorial', Boolean(tutorial));
  $('hud-energy').hidden = Boolean(practice) || runModifiers.includes('noFail') || runModifiers.includes('oneLife');
  $('hud-tip').hidden = !practice || !practice.builtIn;
}

function renderResults() {
  $('results-title').textContent = endless ? 'Endless run over' : practice ? (practice.builtIn ? "You're ready to play" : 'Practice done') : runFailed ? 'Level failed' : 'Level cleared';
  $('results-song').textContent = endless ? songCount(endless.cleared) : songInfo.title;
  $('results-artist').textContent = endless ? 'Ended on ' + songInfo.title : songInfo.artist;
  const notes = endless ? judged : noteCount;
  $('results-challenge').textContent = challengeResult();
  $('results-login').hidden = loggedIn || !loginProviders.length || Boolean(practice) || Boolean(endless) || runFailed || !rankedSong();
  $('results-difficulty').textContent = selectedDifficultyLabel();
  $('results-cuts').textContent = hit + ' / ' + notes;
  $('results-score').textContent = formatScore(score);
  $('results-accuracy').textContent = runAccuracy() + '%';
  $('results-grade').textContent = $('results-grade').dataset.grade = runFailed && !endless ? 'F' : gradeFor(runAccuracy());
  $('results-share').hidden = !canShare() || Boolean(practice) || (runFailed && !endless);
  $('results-share').textContent = !endless && rankedSong() ? 'Challenge' : 'Share';
}

// The run's points as a share of a perfect run's up to the same note, in percent. Modifiers multiply both, so they cancel out.
// Rounded down to two decimals, so 100% is only ever a perfect run and the number on screen always matches the grade.
const accuracyOf = (points, max) => max ? Math.floor(points * 10000 / max) / 100 : 0;
const runAccuracy = () => accuracyOf(rawScore, rawMax);
const GRADES = [[100, 'SSS'], [90, 'SS'], [80, 'S'], [65, 'A'], [50, 'B'], [35, 'C'], [20, 'D'], [0, 'E']];
const gradeFor = (percent) => GRADES.find(([from]) => percent >= from)[1];

function renderLeaderboard() {
  const list = $('leaderboard-list');
  list.replaceChildren();
  const rows = leaderboardEntries.slice(0, 10).map((e, i) => ({ ...e, rank: i + 1 }));
  if (leaderboardMe && leaderboardMe.rank > rows.length) rows.push({ ...leaderboardMe, name: userInfo.name });
  for (const e of rows) {
    const li = document.createElement('li');
    li.style.counterReset = 'rank ' + (e.rank - 1); // the row then counts itself in
    if (leaderboardMe && leaderboardMe.rank == e.rank) li.className = 'me';
    const name = document.createElement('span');
    name.className = 'lb-name';
    name.textContent = e.name;
    const points = document.createElement('span');
    points.className = 'score-color';
    points.textContent = formatScore(e.score);
    li.append(name, points);
    list.append(li);
  }
  const empty = customSong && !beatsaver.selected ? (beatsage.selected ? 'No leaderboard for Beat Sage maps' : 'No leaderboard for songs from your device')
    : leaderboardEntries.length == 0 ? 'No scores yet for ' + (selected_difficulty ? selectedDifficultyLabel() : 'this song') : '';
  $('leaderboard-empty').textContent = empty;
  $('leaderboard-empty').hidden = !empty;
}

// Fetches the top scores when the selected song or difficulty changes.
function refreshLeaderboard(force) {
  const ranked = rankedSong();
  const key = !ranked || !selected_difficulty ? null : ranked.song + '/' + selected_difficulty;
  if (key == leaderboardKey && !force) return;
  leaderboardKey = key;
  leaderboardEntries = [];
  leaderboardMe = null;
  renderLeaderboard();
  if (!key) return;
  const query = 'song=' + encodeURIComponent(ranked.song) + '&difficulty=' + encodeURIComponent(selected_difficulty);
  apiFetch('/api/scores?' + query)
    .then((res) => res.ok ? res.json() : { scores: [] })
    .then((data) => {
      if (leaderboardKey != key) return;
      leaderboardEntries = data.scores;
      leaderboardMe = data.me || null;
      renderLeaderboard();
    })
    .catch((e) => console.error(e));
}

// The server signs when a run starts, so a score can't be posted for a song nobody played.
function requestRunTicket(run) {
  return apiFetch('/api/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(run),
  })
    .then((res) => res.ok ? res.json() : null)
    .then((data) => data && data.ticket)
    .catch(() => null);
}

// Sends the run log, not the score: the server replays it against the map and works the score out itself.
async function submitScore() {
  const run = runSong();
  if (scoreSubmitted || !run) return;
  scoreSubmitted = true;
  const difficulty = selected_difficulty;
  const result = { score, hit, notes: noteCount, max: withMultiplier(rawMax) };
  const saved = () => {
    recordBest(run.song, difficulty, result);
    renderSongList();
    renderDifficulties();
  };
  if (!loggedIn || !rankedSong()) {
    saved();
    saveStatus = !rankedSong() ? 'Saved on this device. This song has no leaderboard.'
      : loginProviders.length ? 'Saved on this device. Log in to put it on the leaderboard.' : 'Saved on this device.';
    const { song } = run, events = runEvents;
    const ticket = !loggedIn && rankedSong() && await runTicket;
    if (ticket) keepGuestRun({ song, difficulty, score: result.score, ticket, events });
    else if (!loggedIn && loginProviders.length && rankedSong()) { // offline, so there is nothing to put on the leaderboard
      saveStatus = 'Saved on this device only.';
      $('results-login').hidden = true;
    }
    return;
  }
  saveStatus = 'Saving your score…';
  try {
    const ticket = await runTicket;
    if (!ticket) throw new Error('the run was not registered');
    const res = await apiFetch('/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, events: runEvents }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
    const { improved, best } = await res.json();
    if (scoreSubmitted) saveStatus = improved ? 'New personal best!' : 'Your best: ' + formatScore(best);
    if (improved) saved();
    refreshLeaderboard(true);
  } catch (e) {
    console.error('Could not save score', e);
    if (scoreSubmitted) saveStatus = "Your score couldn't be saved.";
  }
}

// Floating "+score" and "Miss" labels, reused from a small pool.
const popupPool = [];

function showPopup(text, x, y, color, miss) {
  const el = popupPool.pop() || document.createElement('div');
  el.className = miss ? 'popup popup-miss' : 'popup';
  el.textContent = text;
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  el.style.setProperty('--glow', color);
  $('popups').append(el);
  el.animate([
    { opacity: 0, transform: 'translate(-50%, -50%) scale(0.6)' },
    { opacity: 1, transform: 'translate(-50%, -80%) scale(1.15)', offset: 0.2 },
    { opacity: 0, transform: 'translate(-50%, -180%) scale(1)' },
  ], { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)' })
    .onfinish = () => { el.remove(); popupPool.push(el); };
  return el;
}
