# BeatMouse

A rhythm game played with the mouse in the browser. Blocks fly toward you in time with the music and you slice them with the cursor. Songs are stored in Dropbox and streamed by a small Express server, and players can sign in with Discord.

## Running locally

Requires Node.js and npm.

```sh
npm install
npm start
```

The server listens on `PORT` (default `3000`) and serves the game from `Public/`.

## Configuration

Put these in a `.env` file in the project root (it is git-ignored):

| Variable | Used for |
| --- | --- |
| `PORT` | Port to listen on (optional, default `3000`) |
| `DBX_KEY`, `DBX_SECRET`, `DBX_REFRESH` | Dropbox app key, secret and refresh token for the song folder |
| `CLIENT_ID`, `CLIENT_SECRET`, `REDIRECT_URI` | Discord OAuth2 application (`REDIRECT_URI` should point at `/discord`) |
| `JWTPASS` | Secret used to sign the login token |

## Songs

Each top-level folder in the Dropbox app folder is one song. The server lists the folders on startup, and the client downloads a song's files (beatmap files and one `.ogg`/`.egg` audio file) when it is played.

## Project layout

- `index.js`: Express server, Dropbox song API (`/get-list`, `/get-song`) and Discord login (`/discord`)
- `Public/`: the game client (p5.js), assets, sounds and styles

## Deploying

The `Procfile` runs `npm start`, so the app runs as-is on Heroku-style hosts. It can also be imported into Replit.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
