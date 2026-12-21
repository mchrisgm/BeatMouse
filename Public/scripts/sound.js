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
  }

  play() {
    if (this.source) return;
    unlockAudio();
    const source = audioCtx.createBufferSource();
    source.buffer = this.buffer;
    source.connect(this.gain);
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      this.offset = 0;
      if (this.endCallback) this.endCallback();
    };
    source.start(0, this.offset);
    this.startedAt = audioCtx.currentTime - this.offset;
    this.source = source;
  }

  pause() {
    if (!this.source) return;
    this.offset = this.time();
    const source = this.source;
    this.source = null;
    source.onended = null;
    source.stop();
  }

  stop() {
    this.pause();
    this.offset = 0;
  }

  // Seconds into the song.
  time() {
    return this.source ? Math.min(audioCtx.currentTime - this.startedAt, this.buffer.duration) : this.offset;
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

// Haptic tick on a cut: native Haptics in the Capacitor app (iPhone + Android), web vibration in Android browsers.
function buzz(heavy) {
  const haptics = window.Capacitor?.Plugins?.Haptics;
  if (haptics) haptics.impact({ style: heavy ? 'HEAVY' : 'LIGHT' }).catch(() => {});
  else if (navigator.vibrate) navigator.vibrate(heavy ? 60 : 15);
}
