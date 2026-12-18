// Song folder and file names that are safe to use as Dropbox path segments.
const NAME = /^[A-Za-z0-9 _.()'&,!-]{1,100}$/;

function isSafeName(name) {
  return typeof name === 'string' && NAME.test(name) && !name.startsWith('.') && !name.startsWith('_') && !name.includes('..');
}

const UPLOAD_EXTENSIONS = ['.dat', '.json', '.egg', '.ogg', '.png', '.jpg', '.jpeg'];

function isUploadableFile(name) {
  return isSafeName(name) && UPLOAD_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
}

module.exports = { isSafeName, isUploadableFile, UPLOAD_EXTENSIONS };
