# BeatMouse

A rhythm game played with the mouse in the browser. Blocks fly toward you in time with the music and you slice them with the cursor. Songs are stored in Dropbox and streamed by a small Express server, and players can sign in with Discord.

## Running locally

Requires Node.js 22 or newer.

```sh
npm install
npm start
npm test   # server tests, no Dropbox or Discord needed
```

The server listens on `PORT` (default `3000`) and serves the game from `Public/`.

## Configuration

Put these in a `.env` file in the project root (it is git-ignored):

| Variable | Used for |
| --- | --- |
| `PORT` | Port to listen on (optional, default `3000`) |
| `DBX_KEY`, `DBX_SECRET`, `DBX_REFRESH` | Dropbox app key, secret and refresh token for the song folder |
| `DBX_SONGS_PATH` | Dropbox folder that holds the songs (optional, default the app folder root) |
| `SONG_REFRESH_MINUTES` | How often to check Dropbox for changes when nobody is asking for songs (optional, default `5`, `0` turns it off) |
| `CLIENT_ID`, `CLIENT_SECRET`, `REDIRECT_URI` | Discord OAuth2 application. `REDIRECT_URI` is `https://<your host>/discord` and must also be added under Redirects in the Discord developer portal |
| `JWTPASS` | Long random secret used to sign login sessions. Changing it logs everyone out |
| `DATABASE_URL` | Postgres connection string for scores, likes, accounts and settings (Replit's built-in database sets it). Without it they are saved as JSON files in Dropbox, which is only safe with one server process |
| `ADMIN_IDS` | Comma-separated Discord user IDs allowed to upload songs (optional) |
| `BASE_URL` | This site's address, e.g. `https://beatmousegame.replit.app` (optional when `REDIRECT_URI` is set, which it is taken from) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google login (optional). Google Cloud console, Credentials, OAuth client "Web application", redirect URI `<BASE_URL>/auth/google/callback` |
| `APPLE_SERVICES_ID` | Sign in with Apple (optional). Apple Developer, Identifiers, a Services ID with Sign in with Apple on, domain = your host, return URL `<BASE_URL>/auth/apple/callback` |

Login, leaderboards and uploads need `JWTPASS` plus at least one login (Discord, Google or Apple). Each login shows up in the menu once its variables are set. When the site is `https`, cookies are marked `Secure`.

Accounts are kept in the database (or `_beatmouse/users.json` without one): a display name, avatar and which logins point at the account. No emails or provider tokens are stored. Discord accounts keep their Discord id, so old scores and `ADMIN_IDS` still match. Players can delete their account in Settings, which removes their logins, likes and leaderboard entries and ends every session.

## Songs

Each folder directly under the songs folder is one song, in Beat Saber format: an `Info.dat`, one `.dat` file per difficulty (map versions v2, v3 and v4; only `OneSaber` difficulties are played), a cover image and one `.ogg`/`.egg` audio file. Folders whose name starts with `_` are ignored.

To group songs into an album, put their song folders inside one folder named after the album (`Neon Nights/Midnight Drive/Info.dat`). Albums show as tiles above the song list, next to All songs (A to Z) and Liked. The upload page has an optional Album box that does the same.

The server reads the song list and each `Info.dat` on startup, then asks Dropbox only for what changed whenever a player asks for the song list. An open menu asks every 10 seconds, so a new song shows up within seconds of Dropbox finishing the upload. A song is listed once its `Info.dat` and audio file are both there. The client downloads a song's files when it is selected, and the browser caches each file version, so replaying a song loads instantly.

Admins (see `ADMIN_IDS`) can add songs at `/upload.html` by picking a song zip. Anyone can play a song zip from their own disk with **Custom Song** in the song list; nothing is uploaded for that.

The **Beat Sage** tile maps a player's own audio file with [Beat Sage](https://beatsage.com): the server passes the file on (`/api/beatsage`), the browser fetches the finished one-saber map and keeps the last 20 on the device. Beat Sage has no official API, so it can change without notice, and it asks makers of other clients to [contact them on Discord](https://discord.beatsage.com) first.

## Leaderboards

Logged-in players' best score per song and difficulty is saved in the database, and the top five show on the Leaderboard panel. The browser never reports a score: when a song starts it gets a signed run ticket, and at the end it sends a log of each note's result. The server replays the log against its own copy of the map (every note once, real note times, combo rules) and judges each cut again with its own `config.js` (timing window, hitbox, cut angle, swing and points) and works the score out itself; a run that ends sooner than the song is rejected, and so is one whose energy ran out (a failed song). Runs on BeatSaver maps are checked the same way: the server downloads the map from BeatSaver by its id and version hash. Gameplay modifiers (Settings > Gameplay) are signed into the ticket, and the server applies their score multiplier and rules; the numbers are in `config.js`. A cut is worth up to 115 points (70 for the swing before the note, 30 for the follow-through, 15 for the middle; near a screen edge the swing only has to use the room there is), and accuracy is the score over that of a perfect run with a full combo up to the same note; the grades are SSS 100%, SS 90%, S 80%, A 65%, B 50%, C 35%, D 20% and E below. Admins can list and delete entries with `/api/admin/scores`.

Logged-in players' settings are saved to their account too, so they follow them to every device (except Bluetooth mode and Song timing, which depend on the device's speakers or headphones). They are stored one row per setting (`settings`: user_id, setting, value), so new settings need no server or schema change.

On its first start with `DATABASE_URL` set, the server copies the old `_beatmouse/scores.json`, `likes.json` and `users.json` from Dropbox into the database once. The files are left in Dropbox as a backup.

The server creates its tables itself at startup, so `.replit` turns off Replit's own migrations (`replitManagedMigrations = false`). Leave it off: otherwise every publish makes production match the empty development database and drops the tables.

Liked songs (the heart on each song row, BeatSaver maps included) are saved per account in the database; guests keep theirs in the browser, and they move to the account on first login.

Endless mode (songs back to back on one energy bar) and practice are never ranked. The best endless run is kept in the browser.

**Challenge** on the results screen shares a link, `/?song=&difficulty=&score=&from=`, that opens the same song with a score to beat. The score in it is only a target: nothing is saved from it.

## Crash reports

Errors nobody caught in a player's browser are sent to the server (`Public/scripts/crash.js`), grouped by error and shown to admins at `/upload.html`. They carry the error, the screen and the browser, and nothing about the player.

## API

| Route | What it does |
| --- | --- |
| `GET /api/songs` | Song list with file revisions and `Info.dat` metadata |
| `GET /api/songs/:song/files/:file` | One song file, streamed from Dropbox |
| `GET /api/scores?song=&difficulty=` | Top 10 scores, and the logged-in player's own rank |
| `GET /api/me/scores` | The player's best run on every song (logged in) |
| `PUT /api/me` | Pick a player name: `{name}` (logged in). It wins over the login's name and updates old scores |
| `POST /api/runs` | Start a run: `{song, difficulty, modifiers, hash}` returns a signed ticket. A guest's ticket lasts 7 days and counts once, for the account they log in to. BeatSaver maps are `beatsaver:<id>` with their version `hash` |
| `POST /api/scores` | Save a run: `{ticket, events}`, scored on the server (logged in) |
| `GET/DELETE /api/admin/scores?song=&difficulty=[&user=]` | List entries with ids / remove one (admin) |
| `POST /api/crashes` | Report a browser error: `{message, stack, screen, device}` |
| `GET/DELETE /api/admin/crashes` | List them, grouped by error / clear them (admin) |
| `GET /api/me`, `POST /api/logout` | Current user, log out |
| `GET /login`, `GET /discord` | Discord login and its callback |
| `PUT /api/songs/:song/files/:file`, `POST /api/songs/refresh` | Upload a song file, re-read the song list (admins) |
| `POST /api/beatsage?title=&artist=` | Send an audio file (the body, up to 30 MB) to Beat Sage, returns `{id}` |
| `GET /api/beatsage/:id` | That map's progress; `DONE` means it can be downloaded |
| `GET /healthz` | 200 once the song list has loaded |

## Project layout

- `index.js`: reads config and starts the server
- `server/`: the Express app (`app.js`), song catalog, Discord login, leaderboards
- `test/`: server tests using a fake Dropbox and Discord (`node --test`)
- `Public/`: the game client (three.js; `Public/lib/three.min.js` is built by `tools/build-three.sh`), the upload page, assets, sounds and styles

## Deploying

The `Procfile` runs `npm start`, so the app runs as-is on Heroku-style hosts. It can also be imported into Replit. Point the host's health check at `/healthz`. The server trusts one proxy hop for client IPs (used by rate limiting), which matches Heroku, Replit and most PaaS hosts.

Logs are one JSON object per line. CI runs the tests on every pull request.

## Phone apps (Capacitor)

`ios/` and `android/` ship the game files from `Public/` inside the app; only the API (songs, logins, scores) comes from the server, at `API_BASE` in `Public/scripts/native.js`. So a change to the game needs `npm run cap:sync` and a new app build. The Capacitor CLI needs Node 24+.

- iPhone: on a Mac with Xcode, `npm ci && npm run cap:sync && npx cap open ios`, pick your team under Signing, then run on a plugged-in phone. TestFlight/App Store needs the paid Apple developer account.
- Android: `npm ci && npm run cap:sync && npx cap open android` in Android Studio.

What the app adds over the website: haptics on every cut, screen kept on and orientation held during a song, no status bar, pause when you switch apps, a Share button on the results, "Open in BeatMouse" for song zips from Files, AirDrop or other apps, songs kept on the phone after their first play (they work offline), a Daily challenge reminder at 6 PM (Settings), and Game Center / Google Play Games.

Logins in the app open the system browser and come back through `beatmouse://auth` with a one-time code that only this app's secret can redeem (PKCE). The session token is kept in the iOS Keychain / Android Keystore.

Before release:
- Game Center: in App Store Connect add the Game Center capability, a leaderboard `beatmouse.best_run` and achievements `beatmouse.first_clear`, `beatmouse.full_combo`, `beatmouse.s_grade`, `beatmouse.ten_songs` (ids in `GAME_IDS`, `Public/scripts/native.js`).
- Play Games: create the same in the Play Console, put the project id in `android/app/src/main/res/values/strings.xml` (`game_services_project_id`) and the generated ids under `android` in `GAME_IDS`.
- App Store review wants a privacy policy URL, which is `<BASE_URL>/privacy.html`, and the account deletion in Settings, which is there.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
