const crypto = require('crypto');
const { createJsonStore } = require('./jsonstore');

// Player accounts, saved in Dropbox as _beatmouse/users.json:
//   links:   { "google:<sub>": userId }   one entry per provider identity
//   users:   { [userId]: { name, avatar, providers, created } }
//   revoked: { [userId]: unixSeconds }     sessions issued before this are refused (account deleted)
//   settings: { [userId]: {...} }          the game's options, so they follow the player across devices
// Only a display name and avatar are kept: no emails, no provider tokens.
function createUsers(opts) {
  const store = createJsonStore({ ...opts, label: 'accounts' });

  async function load() {
    const data = await store.read();
    data.links ||= {};
    data.users ||= {};
    data.revoked ||= {};
    data.settings ||= {};
    return data;
  }

  // Finds or creates the account for a provider identity. Discord accounts keep the Discord
  // id as their user id, so scores, likes and ADMIN_IDS from before other logins still match.
  async function signIn({ provider, sub, name, avatar }) {
    const data = await load();
    const link = `${provider}:${sub}`;
    let id = data.links[link];
    if (!id) {
      id = provider === 'discord' ? String(sub) : `u${crypto.randomBytes(12).toString('hex')}`;
      data.links[link] = id;
    }
    const user = (data.users[id] ||= { name: 'Player', avatar: null, providers: [], created: new Date().toISOString() });
    if (name) user.name = String(name).slice(0, 64);
    if (avatar !== undefined) user.avatar = avatar;
    if (!user.providers.includes(provider)) user.providers.push(provider);
    store.changed();
    return { id, name: user.customName || user.name, avatar: user.avatar };
  }

  async function get(id) {
    const user = (await load()).users[id];
    return user ? { id, name: user.customName || user.name, avatar: user.avatar } : null;
  }

  // A name the player picked. It wins over the one their login gives us on every sign-in.
  async function setName(id, name) {
    const { users } = await load();
    (users[id] ||= { name, avatar: null, providers: [], created: new Date().toISOString() }).customName = name;
    store.changed();
  }

  async function isRevoked(id, issuedAt) {
    const data = await load();
    return data.revoked[id] != null && issuedAt < data.revoked[id];
  }

  // Forgets the account and every login linked to it, and ends all its sessions.
  async function remove(id) {
    const data = await load();
    for (const [link, owner] of Object.entries(data.links)) if (owner === id) delete data.links[link];
    delete data.users[id];
    delete data.settings[id];
    data.revoked[id] = Math.floor(Date.now() / 1000);
    store.changed();
  }

  const getSettings = async (id) => (await load()).settings[id] || null;
  async function setSettings(id, settings) {
    const all = (await load()).settings;
    all[id] = { ...all[id], ...settings };
    store.changed();
  }

  return { signIn, get, setName, isRevoked, remove, getSettings, setSettings, flush: store.flush };
}

module.exports = { createUsers };
