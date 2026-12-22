const crypto = require('crypto');

const MAX_CRASHES = 500; // different errors kept, so a flood of made-up ones can't fill the database

// Errors in players' browsers, kept in memory. Used without a database; db.js saves them.
function createCrashes() {
  const all = new Map();
  return {
    async add(crash) {
      const old = all.get(crash.id), now = new Date();
      if (!old && all.size >= MAX_CRASHES) return;
      all.set(crash.id, { ...crash, count: (old ? old.count : 0) + 1, first: old ? old.first : now, last: now });
    },
    async list() { return [...all.values()].sort((a, b) => b.last - a.last).slice(0, 100); },
    async clear() { all.clear(); },
  };
}

// A report cut down to what helps fix the error, or null when it isn't one. No player id, address or IP goes in.
function readCrash(body) {
  const text = (v, max) => (typeof v === 'string' ? v.replaceAll('\0', '').slice(0, max) : '');
  const { message, stack, screen, device } = body || {};
  if (!text(message, 1)) return null;
  const crash = { message: text(message, 300), stack: text(stack, 2000), screen: text(screen, 40), device: text(device, 250) };
  // The same error at the same line is one crash, whatever the browser says around it.
  const place = (crash.stack.match(/[\w-]+\.js:\d+/) || [''])[0];
  return { id: crypto.createHash('sha256').update(crash.message + place).digest('hex').slice(0, 16), ...crash };
}

module.exports = { createCrashes, readCrash, MAX_CRASHES };
