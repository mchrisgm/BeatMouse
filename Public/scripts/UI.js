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

const formatScore = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const displayName = (name) => name.replaceAll('_', ' ');

function initUi() {
  for (const [id, key] of [['song-volume', 'song_Volume'], ['slice-volume', 'slice_Volume']]) {
    const input = $(id);
    input.value = options[key].value;
    $(id + '-value').textContent = Math.round(options[key].value);
    input.addEventListener('input', () => {
      options[key].value = Number(input.value);
      $(id + '-value').textContent = input.value;
      if (key == 'song_Volume' && song_audio) song_audio.setVolume(options.song_Volume.value / 100);
      saveOptions();
    });
  }

  $('start-button').addEventListener('click', () => {
    unlockAudio();
    strt = true;
    if (!isTouch()) $('song-search').focus(); // on a phone it would pop up the keyboard
  });
  $('song-search').addEventListener('input', renderSongList);
  $('custom-song').addEventListener('click', () => $('file-selector').click());
  $('play-button').addEventListener('click', () => { unlockAudio(); enterGameScreen(); startMap(); });

  $('pause-continue').addEventListener('click', () => { unlockAudio(); paused = false; });
  $('pause-restart').addEventListener('click', () => { unlockAudio(); leaveSong(); startMap(); });
  $('pause-menu').addEventListener('click', () => { leaveSong(); returnMenu(); });
  $('results-ok').addEventListener('click', returnMenu);
  $('results-restart').addEventListener('click', () => { unlockAudio(); startMap(); });

  $('logout-button').addEventListener('click', () => {
    fetch('/api/logout', { method: 'POST' }).finally(() => { window.location.href = '/'; });
  });

  renderAccount();
}

function leaveSong() {
  song_audio.stop();
  sp = false;
  paused = false;
}

function returnMenu() {
  canvasState = MENU;
}

function renderAccount() {
  $('login-link').hidden = loggedIn;
  $('account-name').hidden = !loggedIn;
  $('logout-button').hidden = !loggedIn;
  if (loggedIn) $('account-name').textContent = 'Logged in as ' + userInfo.name;
}

let fuse = null;
let fuseSongs = null;

function filteredSongs() {
  const query = $('song-search').value.trim();
  if (!query) return songs;
  if (fuseSongs !== songs) {
    fuse = new Fuse(songs, { keys: ['name', 'meta.title', 'meta.artist'] });
    fuseSongs = songs;
  }
  return fuse.search(query).map((r) => r.item);
}

function renderSongList() {
  const list = $('song-list');
  list.replaceChildren();
  for (const song of filteredSongs()) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.textContent = song.meta && song.meta.title ? song.meta.title : displayName(song.name);
    if (song.meta && song.meta.artist) {
      const artist = document.createElement('span');
      artist.className = 'muted';
      artist.textContent = song.meta.artist;
      button.append(artist);
    }
    button.setAttribute('aria-pressed', String(!customSong && selected_Song == song));
    button.addEventListener('click', async () => {
      if (loading || downloadingSong) return;
      selected_Song = song;
      options['song_Name'] = song.name;
      saveOptions();
      renderSongList();
      await loadSong(song);
    });
    li.append(button);
    list.append(li);
  }
  if (list.children.length == 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = songs.length ? 'No songs match' : 'No songs yet';
    list.append(li);
  }
}

let coverUrl = null;

// Called after a song's files have loaded.
function renderSongInfo() {
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  const cover = songFiles.get(song_infoDat['_coverImageFilename']);
  coverUrl = cover ? URL.createObjectURL(cover) : null;
  $('song-cover').hidden = !coverUrl;
  if (coverUrl) $('song-cover').src = coverUrl;

  $('song-title').textContent = song_infoDat['_songName'];
  $('song-artist').textContent = 'By ' + song_infoDat['_songAuthorName'];
  renderDifficulties();
  renderSongList();
}

function renderDifficulties() {
  const box = $('difficulty-list');
  box.replaceChildren();
  for (const diff of difficulties) {
    const button = document.createElement('button');
    button.textContent = diff.name;
    button.setAttribute('aria-pressed', String(diff.name == selected_difficulty));
    button.addEventListener('click', () => selectDifficulty(diff.name));
    box.append(button);
  }
  const stats = ['BPM ' + Math.round(song_infoDat['_beatsPerMinute'])];
  if (beatmap) stats.push(beatmap['_notes'].length + ' notes');
  $('song-stats').textContent = stats.join(' · ');
}

// Per frame: show the right screen and copy changed numbers into the DOM.
function syncUi() {
  const inGame = canvasState == GAME;
  setIfChanged('screen', canvasState, (state) => {
    $('menu').hidden = state != MENU;
    $('hud').hidden = state != GAME;
    $('results').hidden = state != ENDSCREEN;
    if (state == ENDSCREEN) renderResults();
    if (state == MENU) refreshLeaderboard(true);
  });

  if (canvasState == MENU) {
    setIfChanged('started', strt, (started) => {
      $('start-view').hidden = started;
      $('song-view').hidden = !started;
    });
    setIfChanged('preloaded', prld, (ready) => { $('start-button').hidden = !ready; $('loading-text').hidden = ready; });
    if (!prld) setIfChanged('preloadPct', loadingPercent(), (pct) => { $('loading-text').textContent = 'Loading ' + pct + '%'; });

    const status = loading ? 'Loading ' + loadingPercent() + '%' : downloadingSong ? 'Downloading song…' : songError;
    setIfChanged('songStatus', status, (text) => { $('song-status').textContent = text; });
    setIfChanged('canPlay', Boolean(loaded && beatmap && !downloadingSong && !loading), (can) => { $('play-button').disabled = !can; });
    setIfChanged('playLabel', selected_difficulty || !loaded ? 'Play' : 'Pick a difficulty', (label) => { $('play-button').textContent = label; });
    refreshLeaderboard(false);
  }

  const counting = inGame && intro;
  setIfChanged('countdown', counting ? 3 - Math.floor(intro_time) : 0, (n) => {
    $('countdown').hidden = n <= 0;
    $('countdown').textContent = n;
  });
  setIfChanged('paused', inGame && !intro && (paused || !sp), (show) => { $('pause').hidden = !show; });

  if (inGame) {
    setIfChanged('combo', combo, (v) => { $('hud-combo').textContent = v; });
    setIfChanged('score', score, (v) => { $('hud-score').textContent = formatScore(v); });
    setIfChanged('multi', comboMulti, (v) => { $('hud-multiplier').textContent = v; });
  }
}

function loadingPercent() {
  return maxFilesLoaded ? Math.floor(filesLoaded * 100 / maxFilesLoaded) : 0;
}

function renderResults() {
  $('results-song').textContent = song_infoDat['_songName'];
  $('results-artist').textContent = song_infoDat['_songAuthorName'];
  $('results-difficulty').textContent = 'Difficulty: ' + selected_difficulty;
  $('results-cuts').textContent = hit + ' / ' + noteCount;
  $('results-score').textContent = formatScore(score);
  $('results-best').textContent = '';
}

function renderLeaderboard() {
  const list = $('leaderboard-list');
  list.replaceChildren();
  for (const e of leaderboardEntries.slice(0, 5)) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = e.name;
    const points = document.createElement('span');
    points.className = 'score-color';
    points.textContent = formatScore(e.score);
    li.append(name, points);
    list.append(li);
  }
  const empty = customSong ? 'No leaderboard for songs from your computer'
    : leaderboardEntries.length == 0 ? 'No scores yet for ' + (selected_difficulty || 'this song') : '';
  $('leaderboard-empty').textContent = empty;
  $('leaderboard-empty').hidden = !empty;
}

// Fetches the top scores when the selected song or difficulty changes.
function refreshLeaderboard(force) {
  const key = customSong || !selected_Song || !selected_difficulty ? null : selected_Song.name + '/' + selected_difficulty;
  if (key == leaderboardKey && !force) return;
  leaderboardKey = key;
  leaderboardEntries = [];
  renderLeaderboard();
  if (!key) return;
  const query = 'song=' + encodeURIComponent(selected_Song.name) + '&difficulty=' + encodeURIComponent(selected_difficulty);
  fetch('/api/scores?' + query)
    .then((res) => res.ok ? res.json() : { scores: [] })
    .then((data) => {
      if (leaderboardKey != key) return;
      leaderboardEntries = data.scores;
      renderLeaderboard();
    })
    .catch((e) => console.error(e));
}

function submitScore() {
  if (!loggedIn || customSong || scoreSubmitted || !selected_Song) return;
  scoreSubmitted = true;
  fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ song: selected_Song.name, difficulty: selected_difficulty, score: score, hit: hit, notes: noteCount }),
  })
    .then((res) => res.ok ? res.json() : null)
    .then((result) => {
      if (result) $('results-best').textContent = result.improved ? 'New personal best!' : 'Your best: ' + formatScore(result.best);
      refreshLeaderboard(true);
    })
    .catch((e) => console.error('Could not save score', e));
}

// Floating "+score" and "Miss" labels, reused from a small pool.
const popupPool = [];

function showPopup(text, x, color, outline) {
  const el = popupPool.pop() || document.createElement('div');
  el.className = 'popup';
  el.textContent = text;
  el.style.left = x + 'px';
  el.style.color = color;
  el.style.webkitTextStroke = '1px ' + outline;
  $('popups').append(el);
  el.animate([{ opacity: 1, transform: 'translate(-50%, 0)' }, { opacity: 0, transform: 'translate(-50%, -40px)' }], { duration: 600, easing: 'ease-out' })
    .onfinish = () => { el.remove(); popupPool.push(el); };
}

function platform() {
  shininess(0);
  push();
  translate(0, -80, 80);
  fill(40);
  stroke(50);
  push();
  translate(0, 190, -2800);
  box(290, 21, 6000);
  pop();
  push();
  translate(-120, 530, 169);
  box(50, 700, 65);
  pop();
  push();
  translate(120, 530, 169);
  box(50, 700, 65);
  pop();
  push();
  translate(-120, 580, -700);
  box(50, 800, 65);
  pop();
  push();
  translate(120, 580, -700);
  box(50, 800, 65);
  pop();
  pop();
}
