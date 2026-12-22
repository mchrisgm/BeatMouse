// Seconds of audio in an Ogg file, read from its first and last few KB instead of downloading it all.
const HEAD_BYTES = 4096;
const TAIL_BYTES = 65536 * 2; // an Ogg page is at most 64 KB, so the last page header is in here

function sampleRate(head) {
  const vorbis = head.indexOf('\x01vorbis', 0, 'latin1');
  if (vorbis >= 0 && head.length >= vorbis + 16) return head.readUInt32LE(vorbis + 12);
  return head.includes('OpusHead') ? 48000 : 0; // Opus always counts in 48 kHz
}

function oggSeconds(head, tail) {
  const rate = sampleRate(head);
  const page = tail.lastIndexOf('OggS');
  if (!rate || page < 0 || tail.length < page + 14) return null;
  const seconds = Number(tail.readBigInt64LE(page + 6)) / rate; // the page's position in samples
  return seconds > 0 ? Math.round(seconds) : null;
}

async function readRange(url, range, fetchImpl) {
  const res = await fetchImpl(url, { headers: { Range: `bytes=${range}` }, signal: AbortSignal.timeout(15000) });
  if (res.status !== 206) {
    if (res.body) await res.body.cancel(); // the whole file, or an error
    throw new Error(`No partial download (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function fetchOggSeconds(url, fetchImpl) {
  const [head, tail] = await Promise.all([readRange(url, `0-${HEAD_BYTES - 1}`, fetchImpl), readRange(url, `-${TAIL_BYTES}`, fetchImpl)]);
  return oggSeconds(head, tail);
}

module.exports = { fetchOggSeconds, oggSeconds };
