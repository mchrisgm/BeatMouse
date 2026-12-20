// A map's light show: its lighting events (v2, v3 or v4), played back on the stage's own light rigs.
// Event times are beats when parsed; level.js turns them into song seconds before playback.
// Groups: 0 back lasers, 1 ring lights, 2 left lasers, 3 right lasers, 4 centre lights.
// Values: 0 off; 1-4 secondary colour, 5-8 primary, 9-12 white, each as on, flash, fade, transition.
// Other types: 5 colour boost, 8 ring spin, 9 ring zoom, 12/13 left/right laser speed.

function parseLightEvents(map) {
  const out = [];
  for (const e of map._events || []) {
    out.push({ t: e._time, type: e._type, value: e._value, f: e._floatValue, rgb: chromaColor(e._customData) });
  }
  for (const e of map.basicBeatmapEvents || []) {
    out.push({ t: e.b, type: e.et, value: e.i, f: e.f, rgb: chromaColor(e.customData) });
  }
  for (const e of map.colorBoostBeatmapEvents || []) out.push({ t: e.b, type: 5, value: e.o ? 1 : 0 });
  // v4: each event points into a shared data list.
  for (const e of map.basicEvents || []) {
    const d = (map.basicEventsData || [])[e.i || 0] || {};
    out.push({ t: e.b, type: d.t, value: d.i, f: d.f, rgb: null });
  }
  for (const e of map.colorBoostEvents || []) {
    const d = (map.colorBoostEventsData || [])[e.i || 0] || {};
    out.push({ t: e.b, type: 5, value: d.b ? 1 : 0 });
  }
  return out.filter((e) => typeof e.t == 'number').sort((a, b) => a.t - b.t);
}

// Chroma maps can give a light its own colour, as 0-1 floats.
function chromaColor(custom) {
  const c = custom && (custom._color || custom.color);
  return Array.isArray(c) && c.length >= 3 ? c.slice(0, 3).map((x) => Math.max(0, Math.min(255, x * 255))) : null;
}

class LightShow {
  constructor(events = []) {
    this.events = events;
    // Maps without light events keep the stage's own beat-driven lights.
    this.active = events.some((e) => e.type >= 0 && e.type <= 4);
    this.reset();
  }

  reset() {
    this.next = 0;
    this.groups = [0, 1, 2, 3, 4].map(() => ({ color: 'A', rgb: null, level: 0, target: 0, mode: 'off' }));
    this.boost = false;
    this.spin = 0;
    this.spinSpeed = 0;
    this.spinDir = 1;
    this.zoom = 0;
    this.zoomed = false;
    this.laserSpeed = [0, 0];
  }

  // Plays every event up to time `t`, then eases flashes and fades over `dt` seconds.
  update(t, dt) {
    if (this.next > 0 && this.events[this.next - 1].t > t + 1) this.reset(); // went back (restart)
    while (this.next < this.events.length && this.events[this.next].t <= t) this.apply(this.events[this.next++]);
    for (const g of this.groups) {
      if (g.mode == 'flash') g.level = g.target + (g.level - g.target) * Math.exp(-dt * 6);
      else if (g.mode == 'fade') g.level *= Math.exp(-dt * 3);
    }
    this.spin += this.spinSpeed * this.spinDir * dt;
    this.spinSpeed *= Math.exp(-dt * 1.5);
    this.zoom += ((this.zoomed ? 1 : 0) - this.zoom) * (1 - Math.exp(-dt * 4));
  }

  apply(e) {
    if (e.type >= 0 && e.type <= 4) {
      const g = this.groups[e.type];
      if (!e.value) { g.mode = 'off'; g.level = g.target = 0; return; }
      const kind = (e.value - 1) % 4; // on, flash, fade, transition
      const bright = e.f == null ? 1 : Math.max(0, e.f);
      g.color = e.value <= 4 ? 'B' : e.value <= 8 ? 'A' : 'W';
      g.rgb = e.rgb;
      g.target = bright;
      if (kind == 1 || kind == 2) { g.level = bright * 1.5; g.mode = kind == 1 ? 'flash' : 'fade'; }
      else { g.level = bright; g.mode = 'on'; }
    } else if (e.type == 5) {
      this.boost = e.value == 1;
    } else if (e.type == 8) {
      this.spinSpeed = 2.5;
      this.spinDir = -this.spinDir;
    } else if (e.type == 9) {
      this.zoomed = !this.zoomed;
    } else if (e.type == 12 || e.type == 13) {
      this.laserSpeed[e.type - 12] = e.value || 0;
    }
  }
}

let lightShow = new LightShow();
