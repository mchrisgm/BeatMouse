// The player's best runs: shown on the song list and difficulty buttons, and added up in the profile.
// Logged-in players' bests come from the server. Guests' bests, and those on Beat Sage maps, stay in this browser.

const LOCAL_BESTS_KEY = 'bestRuns';
let bests = {}; // song name -> { difficulty: { score, hit, notes, max } }; max is a perfect run's score

const localBests = () => JSON.parse(localStorage.getItem(LOCAL_BESTS_KEY) || '{}');
const isLocalSong = (name) => name.startsWith('beatsage:');

// What a run on the selected song is saved under; a zip from the player's own disk has no name to save by.
// hash tells the server which version of a BeatSaver map was played.
function runSong() {
  if (!customSong) return selected_Song ? { song: selected_Song.name } : null;
  if (beatsaver.selected) return { song: beatsaver.selected.name, hash: String(beatsaver.selected.hash).toLowerCase() };
  return beatsage.selected ? { song: 'beatsage:' + beatsage.selected } : null;
}

// The song whose scores the server ranks, or null.
function rankedSong() {
  const run = runSong();
  return run && !isLocalSong(run.song) ? run : null;
}

async function loadBests() {
  const local = localBests();
  bests = loggedIn ? Object.fromEntries(Object.entries(local).filter(([name]) => isLocalSong(name))) : local;
  if (!loggedIn) return;
  try {
    const res = await apiFetch('/api/me/scores');
    if (!res.ok) throw new Error('Could not load your scores (' + res.status + ')');
    for (const { song, difficulty, ...run } of (await res.json()).scores) (bests[song] ||= {})[difficulty] = run;
  } catch (e) {
    console.error(e);
  }
}

function recordBest(song, difficulty, run) {
  const add = (all) => {
    const old = (all[song] ||= {})[difficulty];
    if (!old || run.score > old.score) all[song][difficulty] = run;
    return all;
  };
  add(bests);
  if (!loggedIn || isLocalSong(song)) localStorage.setItem(LOCAL_BESTS_KEY, JSON.stringify(add(localBests())));
}

// ---- guests' runs: kept with their server tickets, and sent to the leaderboard once the player logs in ----

const GUEST_RUNS_KEY = 'guestRuns';
const MAX_GUEST_RUNS = 10; // as many as the server takes in a minute
const guestRuns = () => JSON.parse(localStorage.getItem(GUEST_RUNS_KEY) || '[]');

function keepGuestRun(run) {
  const others = guestRuns().filter((r) => r.song != run.song || r.difficulty != run.difficulty || r.score > run.score);
  if (others.some((r) => r.song == run.song && r.difficulty == run.difficulty)) return; // a better one is kept already
  localStorage.setItem(GUEST_RUNS_KEY, JSON.stringify([...others, run].slice(-MAX_GUEST_RUNS)));
}

async function sendGuestRuns() {
  if (!loggedIn) return;
  const left = [];
  for (const run of guestRuns()) {
    const res = await apiFetch('/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: run.ticket, events: run.events }),
    }).catch(() => null);
    // A run the server refuses never counts; anything else is tried again next time.
    if (!res || res.status == 429 || res.status >= 500) left.push(run);
  }
  if (left.length) localStorage.setItem(GUEST_RUNS_KEY, JSON.stringify(left));
  else localStorage.removeItem(GUEST_RUNS_KEY);
}

// Runs from before max was saved keep the grade they got then, for the share of notes hit.
const oldGrade = (share) => share >= 0.95 ? 'S' : share >= 0.85 ? 'A' : share >= 0.7 ? 'B' : share >= 0.5 ? 'C' : 'D';
const runGrade = (run) => run.max ? gradeFor(accuracyOf(run.score, run.max)) : oldGrade(run.notes ? run.hit / run.notes : 0);
const isFullCombo = (run) => run.notes > 0 && run.hit == run.notes;

// The highest-scoring run on any difficulty, or null when the song was never cleared.
const songBest = (name) => Object.values(bests[name] || {}).sort((a, b) => b.score - a.score)[0] || null;

function bestBadge(run) {
  const badge = textEl('span', 'best', '');
  const grade = textEl('b', 'best-grade', runGrade(run) + (isFullCombo(run) ? ' FC' : ''));
  grade.dataset.grade = runGrade(run);
  badge.append(grade, textEl('span', '', formatScore(run.score)));
  badge.setAttribute('aria-label', `Your best: ${runGrade(run)}${isFullCombo(run) ? ', full combo' : ''}, ${run.score} points`);
  return badge;
}

// ---- sorting and filtering the song list ----

const SONG_SORTS = {
  title: byTitle,
  shortest: (a, b) => byNumber(a, b, 'length', 1),
  longest: (a, b) => byNumber(a, b, 'length', -1),
  slowest: (a, b) => byNumber(a, b, 'bpm', 1),
  fastest: (a, b) => byNumber(a, b, 'bpm', -1),
};

// Songs without the number go last either way.
function byNumber(a, b, field, direction) {
  const x = a.meta && a.meta[field], y = b.meta && b.meta[field];
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1) || byTitle(a, b);
  return (x - y) * direction || byTitle(a, b);
}

function matchesFilter(song, filter) {
  if (filter == 'all') return true;
  if (filter == 'unplayed') return !songBest(song.name);
  // A converted map's difficulties are named "Standard Hard".
  return Boolean(song.meta && (song.meta.difficulties || []).some((id) => id.split(' ').pop() == filter));
}

// The number the list is sorted by, to show on the row.
function sortDetail(song) {
  const meta = song.meta || {};
  if (['shortest', 'longest'].includes(options.song_Sort)) return meta.length ? formatTime(meta.length) : '';
  if (['slowest', 'fastest'].includes(options.song_Sort)) return meta.bpm ? Math.round(meta.bpm) + ' BPM' : '';
  return '';
}

function initSongSort() {
  for (const [id, key] of [['song-sort', 'song_Sort'], ['song-filter', 'song_Filter']]) {
    const select = $(id);
    optionViews.push(() => {
      select.value = options[key];
      if (!select.value) select.value = options[key] = default_options[key];
    });
    select.addEventListener('change', () => {
      options[key] = select.value;
      saveOptions();
      $('song-list').scrollTop = 0;
      renderSongList();
    });
  }
}

// ---- profile ----

function profileStats(all) {
  const songs = Object.values(all).filter((diffs) => Object.keys(diffs).length);
  const runs = songs.flatMap((diffs) => Object.values(diffs));
  const fullCombos = runs.filter(isFullCombo).length;
  const sGrades = runs.filter((r) => runGrade(r).startsWith('S')).length;
  return {
    songs: songs.length,
    score: runs.reduce((sum, r) => sum + r.score, 0),
    fullCombos,
    sGrades,
    // The same four as Game Center and Play Games (GAME_IDS in native.js).
    achievements: [
      ['First clear', 'Finish a song', songs.length > 0],
      ['Full combo', 'Hit every note in a song', fullCombos > 0],
      ['S grade', 'Reach 80% accuracy', sGrades > 0],
      ['Ten songs', `Finish 10 different songs (${Math.min(songs.length, 10)} of 10)`, songs.length >= 10],
    ],
  };
}

async function saveName(event) {
  event.preventDefault();
  const status = $('name-status');
  status.textContent = 'Saving…';
  try {
    const res = await apiFetch('/api/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('player-name').value }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    userInfo.name = $('player-name').value = $('profile-title').textContent = data.name;
    status.textContent = 'Saved. Your scores show it too.';
    renderAccount();
    refreshLeaderboard(true);
  } catch (e) {
    console.error(e);
    status.textContent = e.message || "Couldn't save your name. Try again.";
  }
}

function openProfile() {
  const stats = profileStats(bests);
  $('profile-title').textContent = loggedIn ? userInfo.name : 'Your profile';
  $('profile-stats').replaceChildren(...[['Songs cleared', stats.songs], ['Total score', formatScore(stats.score)], ['Full combos', stats.fullCombos], ['S grades', stats.sGrades]]
    .map(([label, value]) => {
      const cell = document.createElement('div');
      cell.append(textEl('span', 'hud-label', label), textEl('span', 'stat', String(value)));
      return cell;
    }));
  $('profile-achievements').replaceChildren(...stats.achievements.map(([name, how, done]) => {
    const li = textEl('li', done ? 'done' : '', '');
    li.append(textEl('b', '', name), textEl('span', 'muted', how), textEl('span', 'achievement-state', done ? 'Done' : 'Locked'));
    return li;
  }));
  $('profile-note').textContent = loggedIn || !loginProviders.length ? '' : 'Kept on this device only. Log in to save your scores to an account.';
  $('name-form').hidden = !loggedIn;
  if (loggedIn) $('player-name').value = userInfo.name;
  $('name-status').textContent = '';
  $('profile').showModal();
}
