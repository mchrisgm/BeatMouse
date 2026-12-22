// All game audio goes through one Web Audio context. Its clock is sample-accurate,
// so notes can be placed from the song's playback time instead of counting frames.
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

// Browsers start the context suspended until the player clicks something. iOS also
// "interrupts" it after a call or a trip to the home screen; only a tap brings it back.
function unlockAudio() {
  if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') audioCtx.resume();
}

async function decodeAudio(blob) {
  return audioCtx.decodeAudioData(await blob.arrayBuffer());
}

async function loadSoundBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return decodeAudio(await res.blob());
}

// A decoded song that can be played, paused and resumed.
class Track {
  constructor(buffer) {
    this.buffer = buffer;
    this.gain = audioCtx.createGain();
    this.gain.connect(audioCtx.destination);
    this.source = null;
    this.offset = 0;
    this.startedAt = 0;
    this.endCallback = null;
    this.rate = 1; // playback speed; set before play(). Times below are song seconds.
    this.tail = () => 0; // seconds the clock keeps running after the last sample, before the end callback
  }

  play() {
    if (this.source) return;
    unlockAudio();
    const source = audioCtx.createBufferSource();
    source.buffer = this.buffer;
    source.playbackRate.value = this.rate;
    source.connect(this.gain);
    source.onended = () => {
      if (this.source !== source) return;
      const left = this.buffer.duration + this.tail() - this.time();
      if (left > 0) return setTimeout(source.onended, left / this.rate * 1000);
      this.source = null;
      this.offset = 0;
      if (this.endCallback) this.endCallback();
    };
    source.start(0, Math.min(this.offset, this.buffer.duration));
    this.startedAt = audioCtx.currentTime - this.offset / this.rate;
    this.source = source;
  }

  pause() {
    if (!this.source) return;
    this.offset = this.time();
    const source = this.source;
    this.source = null; // also calls off a pending end
    source.onended = null;
    source.stop();
  }

  stop() {
    this.pause();
    this.offset = 0;
  }

  // Seconds into the song.
  time() {
    return this.source ? Math.min((audioCtx.currentTime - this.startedAt) * this.rate, this.buffer.duration + this.tail()) : this.offset;
  }

  duration() {
    return this.buffer.duration;
  }

  setVolume(volume) {
    this.gain.gain.value = volume;
  }

  isPlaying() {
    return Boolean(this.source);
  }

  onended(callback) {
    this.endCallback = callback;
  }
}

// The clip that plays when a song is picked in the menu: the part its Info.dat names, faded in and out.
let preview = null; // { source, gain }
let previewRun = 0; // goes up whenever a preview is called off

function stopPreview() {
  previewRun++;
  if (!preview) return;
  const { source, gain } = preview;
  preview = null;
  const now = audioCtx.currentTime;
  gain.gain.cancelScheduledValues(now);
  gain.gain.setTargetAtTime(0, now, 0.05);
  source.stop(now + 0.3);
}

async function playPreview() {
  stopPreview();
  const run = previewRun;
  const wanted = () => run == previewRun && strt && options.song_Preview.value && canvasState == MENU && !document.hidden && !document.querySelector('dialog[open]');
  await new Promise((resolve) => setTimeout(resolve, 350)); // don't download songs the player is only passing by
  if (!wanted() || (practice && practice.tutorial)) return;
  const buffer = await songBuffer(selected_Song).catch(() => null); // Play reports a song that can't be read
  if (!buffer || !wanted()) return;
  const start = songInfo.previewStart < buffer.duration ? Math.max(0, songInfo.previewStart) : 0;
  const length = Math.min(songInfo.previewLength > 0 ? songInfo.previewLength : 10, 20, buffer.duration - start);
  const source = audioCtx.createBufferSource(), gain = audioCtx.createGain();
  const volume = options.song_Volume.value / 100, now = audioCtx.currentTime;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.4);
  gain.gain.setValueAtTime(volume, now + Math.max(0.4, length - 1));
  gain.gain.linearRampToValueAtTime(0, now + Math.max(0.5, length));
  source.buffer = buffer;
  source.connect(gain).connect(audioCtx.destination);
  source.start(now, start, length);
  preview = { source, gain };
}

let sliceBuffer = null;

function playSlice() {
  const volume = options.slice_Volume.value / 100;
  if (!sliceBuffer || volume <= 0) return;
  const source = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  gain.gain.value = volume;
  source.buffer = sliceBuffer;
  source.connect(gain).connect(audioCtx.destination);
  source.start();
}
