// Song folder and file names that are safe to use as Dropbox path segments.
const NAME = /^[A-Za-z0-9 _.()'&,!-]{1,100}$/;

function isSafeName(name) {
  return typeof name === 'string' && NAME.test(name) && !name.startsWith('.') && !name.startsWith('_') && !name.includes('..');
}

// A song folder, optionally inside an album folder: "Song" or "Album/Song".
function isSafeSongPath(path) {
  if (typeof path !== 'string') return false;
  const parts = path.split('/');
  return parts.length <= 2 && parts.every(isSafeName);
}

const UPLOAD_EXTENSIONS = ['.dat', '.json', '.egg', '.ogg', '.png', '.jpg', '.jpeg'];

function isUploadableFile(name) {
  return isSafeName(name) && UPLOAD_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
}

// A player name with spaces tidied, or null when it can't be used: 2 to 20 letters, digits and a few marks,
// so no invisible characters and nothing that breaks a leaderboard row.
function playerName(name) {
  if (typeof name !== 'string') return null;
  const tidy = name.normalize('NFC').trim().replace(/\s+/g, ' ');
  return [...tidy].length >= 2 && [...tidy].length <= 20 && /^[\p{L}\p{M}\p{N} _.'!-]+$/u.test(tidy) && /[\p{L}\p{N}]/u.test(tidy) ? tidy : null;
}

module.exports = { playerName, isSafeName, isSafeSongPath, isUploadableFile, UPLOAD_EXTENSIONS };
