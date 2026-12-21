const { createJsonStore } = require('./jsonstore');

const MAX_LIKES_PER_USER = 5000;

// Each logged-in player's liked songs, by song name: { [userId]: [songName, ...] }.
function createLikes(opts) {
  const store = createJsonStore({ ...opts, label: 'likes' });

  async function list(userId) {
    return (await store.read())[userId] || [];
  }

  async function set(userId, song, liked) {
    const all = await store.read();
    const mine = all[userId] || [];
    const has = mine.includes(song);
    if (liked && !has && mine.length < MAX_LIKES_PER_USER) all[userId] = [...mine, song];
    else if (!liked && has) all[userId] = mine.filter((s) => s !== song);
    else return mine;
    store.changed();
    return all[userId];
  }

  async function removeUser(userId) {
    const all = await store.read();
    if (!(userId in all)) return;
    delete all[userId];
    store.changed();
  }

  return { list, set, removeUser, flush: store.flush };
}

module.exports = { createLikes };
