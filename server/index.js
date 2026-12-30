'use strict';

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const db = require('./db');
const live = require('./live');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, '..', 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');

app.use(express.json({ limit: '2mb' }));

const uid = () => crypto.randomUUID();

/* ── media storage ─────────────────────────────────────────── */
const ALLOWED = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv',
  'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav'
};

const storage = multer.diskStorage({
  destination(req, file, cb) {
    const room = req.query.room;
    if (!room || !db.getRoom(room)) {
      const err = new Error('Unknown room.');
      err.status = 404;
      return cb(err);
    }
    try { cb(null, roomDir(room)); }
    catch (e) { cb(e); }
  },
  filename(req, file, cb) {
    cb(null, crypto.randomUUID() + '.' + extOf(file));
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 80 * 1024 * 1024 }, // 80 MB ceiling (videos/voice)
  fileFilter(req, file, cb) {
    const ok = ALLOWED[file.mimetype] || /\.(jpe?g|png|webp|gif|heic|mp4|webm|mov|ogv|mp3|m4a|ogg|wav)$/i.test(file.originalname);
    cb(ok ? null : new Error('Unsupported file type'), !!ok);
  }
});

function roomDir(code) {
  const safe = String(code).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'default';
  const dir = path.join(MEDIA_DIR, safe);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function extOf(file) {
  const fromMime = ALLOWED[file.mimetype];
  if (fromMime) return fromMime;
  const m = /\.([a-z0-9]+)$/i.exec(file.originalname || '');
  return m ? m[1].toLowerCase() : 'bin';
}

/* ── helpers ───────────────────────────────────────────────── */
function ok(res, payload) { res.json(payload); }
function fail(res, code, msg) { res.status(code).json({ error: msg }); }

function getItemMedia(code, id) {
  // find the item to make sure the caller owns it
  return db.getItems(code).find(i => i.id === id) || null;
}

/* ── static frontend + media ───────────────────────────────── */
app.use('/media', express.static(MEDIA_DIR, { maxAge: '7d' }));

/* PWA icons are shared with the reference app and live at the repo root. */
['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'og.jpg'].forEach(name => {
  app.get('/' + name, (req, res) => res.sendFile(path.join(__dirname, '..', name)));
});
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, '..', 'icon-192.png')));

app.use(express.static(path.join(__dirname, '..', 'public')));

/* ── room (the couple's shared space) ─────────────────────── */
app.post('/api/unlock', (req, res) => {
  const b = req.body || {};
  const expected = process.env.LOVE_PIN || '1005';
  if (String(b.pin || '') === expected) return ok(res, { ok: true });
  return fail(res, 401, 'Wrong passcode');
});

app.post('/api/room', (req, res) => {
  const { code, who, name, partner, start, avatarHim, avatarHer } = req.body || {};
  if (!code || !/^[a-zA-Z0-9_-]{3,40}$/.test(code)) return fail(res, 400, 'A room code (3–40 letters/numbers) is required.');
  if (who !== 'him' && who !== 'her') return fail(res, 400, 'Choose who you are: him or her.');

  const existing = db.getRoom(code);
  const room = existing || { code, start: null, createdBy: who, createdAt: Date.now() };

  const myName = (name || '').toString().trim().slice(0, 40);
  if (myName) room[who === 'him' ? 'nameHim' : 'nameHer'] = myName;
  if (partner && !existing) {
    room[who === 'him' ? 'nameHer' : 'nameHim'] = partner.toString().trim().slice(0, 40);
  }
  if (start && !isNaN(Date.parse(start))) room.start = new Date(start).toISOString().slice(0, 10);
  if (avatarHim !== undefined) room.avatarHim = avatarHim ? String(avatarHim).slice(0, 500) : null;
  if (avatarHer !== undefined) room.avatarHer = avatarHer ? String(avatarHer).slice(0, 500) : null;

  db.upsertRoom(room).then(() => {
    live.broadcast(code, 'room', room);
    ok(res, { room });
  });
});

app.get('/api/room/:code', (req, res) => {
  const room = db.getRoom(req.params.code);
  if (!room) return fail(res, 404, 'No room with that code yet.');
  ok(res, { room });
});

/* ── items (messages, photos, videos, voice, notes) ───────── */
app.get('/api/items', (req, res) => {
  const { room } = req.query;
  if (!room) return fail(res, 400, 'room required');
  const parseTs = v => {
    if (v === undefined) return null;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
    const parsed = Date.parse(v);
    return isNaN(parsed) ? null : parsed;
  };
  let items = db.getItems(room).slice().sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const since = parseTs(req.query.since);
  if (since != null) items = items.filter(i => (i.updated_at || i.created_at || 0) >= since);
  const before = parseTs(req.query.before);
  if (before != null) items = items.filter(i => (i.created_at || 0) < before);
  let limit = parseInt(req.query.limit || '250', 10);
  if (!Number.isFinite(limit)) limit = 250;
  limit = Math.max(1, Math.min(500, limit));
  const hasMore = items.length > limit;
  ok(res, { items: items.slice(0, limit), hasMore });
});

app.get('/api/items/:id', (req, res) => {
  const { room } = req.query;
  if (!room) return fail(res, 400, 'room required');
  const item = db.getItems(room).find(i => i.id === req.params.id);
  if (!item) return fail(res, 404, 'Not found.');
  ok(res, { item });
});

app.post('/api/items', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  const who = b.from === 'him' || b.from === 'her' ? b.from : null;
  if (!who) return fail(res, 400, 'from is required (him/her).');

  const type = ['message', 'photo', 'video', 'voice', 'note'].includes(b.type) ? b.type : 'message';
  const item = {
    id: uid(),
    room,
    type,
    from: who,
    text: (b.text || '').toString().slice(0, 4000),
    caption: (b.caption || '').toString().slice(0, 4000),
    media: b.media || null,
    mediaType: b.mediaType || (type === 'voice' ? 'audio' : type === 'video' ? 'video' : type === 'photo' ? 'image' : null),
    mime: b.mime || null,
    thumb: b.thumb ? String(b.thumb).slice(0, 500) : null,
    fav: !!b.fav,
    duration: b.duration ? Number(b.duration) || null : null,
    reply: b.reply && typeof b.reply === 'object' ? { id: String(b.reply.id || '').slice(0, 64), from: b.reply.from === 'her' ? 'her' : 'him', text: String(b.reply.text || '').slice(0, 200) } : null,
    happened_on: b.happened_on && !isNaN(Date.parse(b.happened_on)) ? new Date(b.happened_on).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    created_at: Date.now(),
    updated_at: Date.now()
  };
  db.addItem(room, item).then(() => {
    live.broadcast(room, 'items', { items: db.getItems(room) });
    live.broadcast(room, 'new', { item });
    ok(res, { item });
  });
});

app.patch('/api/items/:id', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  const patch = {};
  if (b.reaction && typeof b.reaction === 'object') {
    patch.reaction = {};
    if (b.reaction.him) patch.reaction.him = String(b.reaction.him).slice(0, 32);
    if (b.reaction.her) patch.reaction.her = String(b.reaction.her).slice(0, 32);
  }
  if (b.text !== undefined) patch.text = (b.text || '').toString().slice(0, 4000);
  if (b.caption !== undefined) patch.caption = (b.caption || '').toString().slice(0, 4000);
  if (b.fav !== undefined) patch.fav = !!b.fav;
  patch.updated_at = Date.now();
  db.replaceItem(room, req.params.id, patch).then(item => {
    if (!item) return fail(res, 404, 'Not found.');
    live.broadcast(room, 'items', { items: db.getItems(room) });
    ok(res, { item });
  });
});

app.delete('/api/items/:id', (req, res) => {
  const { room } = req.query;
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  db.removeItem(room, req.params.id).then(removed => {
    if (!removed) return fail(res, 404, 'Not found.');
    live.broadcast(room, 'items', { items: db.getItems(room) });
    ok(res, { ok: true });
  });
});

/* ── media upload ──────────────────────────────────────────── */
app.post('/api/typing', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  live.setTyping(room, b.who, !!b.typing);
  ok(res, { ok: true });
});

app.post('/api/seen', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  const who = b.who === 'him' || b.who === 'her' ? b.who : null;
  if (!who) return fail(res, 400, 'who required.');
  const ts = Number(b.ts) || Date.now();
  live.setSeen(room, who, ts);
  ok(res, { ok: true, seen: live.presenceOf(room).seen });
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  const { room } = req.query;
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  if (!req.file) return fail(res, 400, 'No file received.');
  const fname = path.basename(req.file.filename);
  const url = `/media/${String(room).replace(/[^a-zA-Z0-9_-]/g, '') || 'default'}/${fname}`;
  ok(res, { url, mime: req.file.mimetype, size: req.file.size });
});

/* ── moods ─────────────────────────────────────────────────── */
app.get('/api/moods', (req, res) => ok(res, { moods: db.getMoods(req.query.room) }));
app.post('/api/moods', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  const who = b.who === 'him' || b.who === 'her' ? b.who : null;
  if (!who) return fail(res, 400, 'who required.');
  const mood = { id: uid(), who, emoji: (b.emoji || '').slice(0, 32), note: (b.note || '').slice(0, 200), at: Date.now() };
  db.addMood(room, mood).then(() => {
    live.broadcast(room, 'moods', { moods: db.getMoods(room) });
    ok(res, { mood });
  });
});

/* ── pings ("thinking of you") ─────────────────────────────── */
app.get('/api/pings', (req, res) => ok(res, { pings: db.getPings(req.query.room) }));
app.post('/api/pings', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  const who = b.from === 'him' || b.from === 'her' ? b.from : null;
  if (!who) return fail(res, 400, 'from required.');
  const ping = { id: uid(), from: who, at: Date.now() };
  db.addPing(room, ping).then(() => {
    live.broadcast(room, 'ping', ping);
    ok(res, { ping });
  });
});

/* ── plans / goals (grow together) ─────────────────────────── */
app.get('/api/plans', (req, res) => ok(res, { plans: db.getPlans(req.query.room) }));
app.post('/api/plans', (req, res) => {
  const { room } = req.query;
  const b = req.body || {};
  if (!db.getRoom(room)) return fail(res, 404, 'Unknown room.');
  const plan = {
    id: uid(), room,
    kind: ['date', 'goal', 'trip', 'wish'].includes(b.kind) ? b.kind : 'date',
    title: (b.title || '').toString().slice(0, 200),
    note: (b.note || '').toString().slice(0, 1000),
    by: b.by === 'him' || b.by === 'her' ? b.by : null,
    done: false, at: Date.now()
  };
  db.addPlan(room, plan).then(() => {
    live.broadcast(room, 'plans', { plans: db.getPlans(room) });
    ok(res, { plan });
  });
});
app.put('/api/plans/:id', (req, res) => {
  const { room } = req.query;
  const patch = {};
  if (typeof req.body.done === 'boolean') patch.done = req.body.done;
  if (req.body.title != null) patch.title = String(req.body.title).slice(0, 200);
  if (req.body.note != null) patch.note = String(req.body.note).slice(0, 1000);
  if (req.body.kind != null) patch.kind = String(req.body.kind).slice(0, 10);
  db.replacePlan(room, req.params.id, patch).then(plan => {
    if (!plan) return fail(res, 404, 'Not found.');
    live.broadcast(room, 'plans', { plans: db.getPlans(room) });
    ok(res, { plan });
  });
});
app.delete('/api/plans/:id', (req, res) => {
  const { room } = req.query;
  db.removePlan(room, req.params.id).then(() => {
    live.broadcast(room, 'plans', { plans: db.getPlans(room) });
    ok(res, { ok: true });
  });
});

/* ── live stream (SSE) ─────────────────────────────────────── */
app.get('/api/stream', (req, res) => {
  const room = req.query.room;
  const who = req.query.who === 'him' || req.query.who === 'her' ? req.query.who : null;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  res.write('event: hello\ndata: {"ok":true}\n\n');
  live.add(room, who, res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 25000);
  req.on('close', () => { clearInterval(ping); live.remove(res); });
});

/* ── API errors as JSON (important for upload failures) ────── */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 80 MB).' : (err.message || 'Request failed.');
  if (req.path.startsWith('/api/')) return fail(res, status, message);
  return fail(res, status, message);
});

/* ── fallback to index for PWA routing ─────────────────────── */
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  💖 Babiii running at http://0.0.0.0:${PORT}\n`);
});

module.exports = app;
