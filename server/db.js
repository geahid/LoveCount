'use strict';

/*
 * Tiny JSON-file "database" with an in-memory cache and a serialized write
 * queue. Good enough for a couple-sized app and needs zero native deps, so it
 * runs anywhere Node runs (local, a VPS, or a serverless function with a
 * persistent volume). All mutations go through save() so writes never overlap.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const EMPTY = () => ({ rooms: {}, items: {}, moods: {}, pings: {}, plans: {} });

let cache = null;
let writeChain = Promise.resolve();

function load() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    cache = Object.assign(EMPTY(), JSON.parse(raw));
  } catch (e) {
    cache = EMPTY();
  }
  return cache;
}

function persist() {
  return fs.promises.mkdir(DATA_DIR, { recursive: true })
    .then(() => {
      const tmp = DB_FILE + '.tmp';
      return fs.promises.writeFile(tmp, JSON.stringify(cache, null, 2))
        .then(() => fs.promises.rename(tmp, DB_FILE));
    })
    .catch(err => { console.error('[db] persist failed:', err.message); });
}

// Queue writes so a fast burst of uploads can never corrupt the file.
function save() {
  writeChain = writeChain.then(persist);
  return writeChain;
}

const db = {
  raw: load,

  // ── rooms ──────────────────────────────────────────────
  getRoom(code) {
    return load().rooms[code] || null;
  },
  listRooms() {
    return Object.values(load().rooms);
  },
  upsertRoom(room) {
    load().rooms[room.code] = room;
    return save().then(() => room);
  },

  // ── generic per-room collection helpers ────────────────
  _coll(name) {
    const d = load();
    if (!d[name]) d[name] = {};
    return d[name];
  },
  getItems(code) {
    return (this._coll('items')[code] || []).filter(i => !i.deleted);
  },
  addItem(code, item) {
    const coll = this._coll('items');
    if (!coll[code]) coll[code] = [];
    coll[code].unshift(item);
    return save().then(() => item);
  },
  replaceItem(code, id, patch) {
    const coll = this._coll('items');
    const list = coll[code] || [];
    const idx = list.findIndex(i => i.id === id);
    if (idx === -1) return Promise.resolve(null);
    list[idx] = Object.assign({}, list[idx], patch);
    return save().then(() => list[idx]);
  },
  removeItem(code, id) {
    const coll = this._coll('items');
    const list = coll[code] || [];
    const it = list.find(i => i.id === id);
    if (it) it.deleted = true;
    return save().then(() => !!it);
  },

  getMoods(code) {
    return (this._coll('moods')[code] || []).slice().sort((a, b) => b.at - a.at);
  },
  addMood(code, mood) {
    const coll = this._coll('moods');
    if (!coll[code]) coll[code] = [];
    coll[code].unshift(mood);
    return save().then(() => mood);
  },

  getPings(code) {
    return (this._coll('pings')[code] || []).slice().sort((a, b) => b.at - a.at);
  },
  addPing(code, ping) {
    const coll = this._coll('pings');
    if (!coll[code]) coll[code] = [];
    coll[code].unshift(ping);
    return save().then(() => ping);
  },

  getPlans(code) {
    return (this._coll('plans')[code] || []).slice().sort((a, b) => (a.done - b.done) || (b.at - a.at));
  },
  addPlan(code, plan) {
    const coll = this._coll('plans');
    if (!coll[code]) coll[code] = [];
    coll[code].unshift(plan);
    return save().then(() => plan);
  },
  replacePlan(code, id, patch) {
    const coll = this._coll('plans');
    const list = coll[code] || [];
    const idx = list.findIndex(p => p.id === id);
    if (idx === -1) return Promise.resolve(null);
    list[idx] = Object.assign({}, list[idx], patch);
    return save().then(() => list[idx]);
  },
  removePlan(code, id) {
    const coll = this._coll('plans');
    const list = coll[code] || [];
    const idx = list.findIndex(p => p.id === id);
    if (idx !== -1) list.splice(idx, 1);
    return save().then(() => true);
  },

  save
};

module.exports = db;
