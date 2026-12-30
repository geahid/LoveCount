/* ════════════════════════════════════════════════════════════
   LoveHub 2.0 — frontend
   A private couple space: days together, a timeline that auto-arranges
   every message / photo / video / voice note by monthsary & anniversary,
   plus chat, love notes, plans, moods and "thinking of you" pings.
   ════════════════════════════════════════════════════════════ */
'use strict';

/* ── tiny helpers ─────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const elFrom = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
/* when a newer app version takes over, refresh the open page once so
   nobody is ever stuck looking at a stale mix of old/new files */
if ('serviceWorker' in navigator) {
  let lhSwReload = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (lhSwReload) return; lhSwReload = true; location.reload();
  });
}

/* ── feel & links ────────────────────────────────────────── */
const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} };
const linkify = txt => esc(txt).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
/* connection banner + install prompt */
const netBar = $('netBar');
const paintNet = () => { if (netBar) netBar.hidden = navigator.onLine; };
window.addEventListener('online', paintNet);
window.addEventListener('offline', paintNet);
paintNet();
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredInstall = e;
  if (!localStorage.getItem('lh.installHide')) { const bar = $('installBar'); if (bar) bar.hidden = false; }
});
document.addEventListener('click', e => {
  if (e.target.id === 'installYes' && deferredInstall) {
    deferredInstall.prompt();
    deferredInstall.userChoice.finally(() => { const bar = $('installBar'); if (bar) bar.hidden = true; deferredInstall = null; });
  }
  if (e.target.id === 'installNo') { localStorage.setItem('lh.installHide', '1'); const bar = $('installBar'); if (bar) bar.hidden = true; }
});
const todayStr = () => new Date().toISOString().slice(0, 10);
const pad = n => String(n).padStart(2, '0');
function fmtTime(ts) { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function fmtDay(ts) {
  const d = new Date(ts), now = new Date();
  const same = d.toDateString() === now.toDateString();
  if (same) return 'Today';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/* ── state ───────────────────────────────────────────────── */
const state = {
  room: localStorage.getItem('lh.room') || '',
  who: localStorage.getItem('lh.who') || '',
  roomObj: null,
  items: [], moods: [], pings: [], plans: [],
  presence: { him: false, her: false },
  typing: { him: false, her: false },
  view: 'home',
  moreSub: null,
  tlMode: 'timeline', // or 'story'
  tlFilter: 'all',
  replyTo: null,
  compose: null
};

const NAME = who => {
  if (!state.roomObj) return who === 'her' ? 'She' : 'He';
  return who === 'him' ? (state.roomObj.nameHim || 'He') : (state.roomObj.nameHer || 'She');
};
const OTHER = who => who === 'him' ? 'her' : 'him';
const ME = () => state.who;

/* ── backend ───────────────────────────────────────────────
   Production (Vercel): the frontend talks directly to Supabase
   (Postgres via PostgREST + Storage for media) using the publishable
   key. Row-level security policies protect the tables; the room code
   is the couple's shared secret (same model as the original LoveCount).
   Local dev: open with ?backend=local to use the Express server (server/). */
const SUPABASE_URL = 'https://oxmuavutjjetdafgqowc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_O5wEKoinPoHF6EPuEf_JSg_pDjWWJt8'; // publishable, browser-safe
const MEDIA_BUCKET = 'lovecount-media';
const useSupabase = new URLSearchParams(location.search).get('backend') !== 'local';

async function api(method, path, body, form = false) {
  if (useSupabase && path.startsWith('/api/')) return sbApi(method, path, body);
  let url = path + (path.includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(state.room);
  const opt = { method, headers: {} };
  if (form) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}

/* ── Supabase adapter: translates the existing /api/* calls ── */
async function sbFetch(path, opt = {}) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/' + path, {
    method: opt.method || 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
      ...(opt.prefer ? { Prefer: opt.prefer } : {})
    },
    body: opt.body === undefined ? undefined : JSON.stringify(opt.body)
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) {
    const msg = (data && (data.message || data.error_description || data.error)) || text || ('HTTP ' + r.status);
    throw new Error(msg);
  }
  return data;
}
const sbTs = v => (v == null ? null : Date.parse(v) || null);
const roomFromRow = r => ({ code: r.code, start: r.start, createdBy: r.created_by, createdAt: sbTs(r.created_at), nameHim: r.name_him, nameHer: r.name_her });
const parseReaction = v => { if (!v) return {}; if (typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch { return {}; } };
const parseReply = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const itemFromRow = r => ({ id: r.id, room: r.room_code, type: r.type, from: r.from_who, text: r.text || '', caption: r.caption || '', media: r.media, mediaType: r.media_type, mime: r.mime, duration: r.duration, happened_on: r.happened_on, reaction: parseReaction(r.reaction), reply: parseReply(r.reply), created_at: sbTs(r.created_at) });
const moodFromRow = r => ({ id: r.id, who: r.who, emoji: r.emoji, note: r.note, at: sbTs(r.at) });
const pingFromRow = r => ({ id: r.id, from: r.from_who, at: sbTs(r.at) });
const planFromRow = r => ({ id: r.id, room: r.room_code, kind: r.kind, title: r.title, note: r.note, by: r.by_who, done: r.done, at: sbTs(r.at) });

async function sbApi(method, path, body) {
  const clean = path.split('?')[0];
  const seg = clean.split('/').filter(Boolean); // ['api', resource, id?]
  const resource = seg[1];
  const id = seg[2] ? decodeURIComponent(seg[2]) : null;
  const roomCode = (body && body.code) || state.room || '';
  const q = encodeURIComponent(roomCode);
  const RET = 'return=representation';

  if (resource === 'room') {
    if (method === 'GET') {
      const rows = await sbFetch(`rooms?code=eq.${encodeURIComponent(id)}&select=*`);
      if (!rows.length) throw new Error('No room with that code yet.');
      return { room: roomFromRow(rows[0]) };
    }
    if (method === 'POST') {
      const { code, who, name, partner, start } = body || {};
      const exRows = await sbFetch(`rooms?code=eq.${encodeURIComponent(code)}&select=*`);
      const ex = exRows[0] || null;
      const row = ex ? { ...ex } : { code, start: null, name_him: null, name_her: null, created_by: who };
      const myName = (name || '').toString().trim().slice(0, 40);
      if (myName) row[who === 'him' ? 'name_him' : 'name_her'] = myName;
      if (partner && !ex) row[who === 'him' ? 'name_her' : 'name_him'] = partner.toString().trim().slice(0, 40);
      if (start && !isNaN(Date.parse(start))) row.start = new Date(start).toISOString().slice(0, 10);
      const rows = await sbFetch('rooms?on_conflict=code', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates,' + RET });
      return { room: roomFromRow(rows[0]) };
    }
  }

  if (resource === 'items') {
    if (method === 'GET') {
      const rows = await sbFetch(`items?room_code=eq.${q}&order=created_at.desc&select=*`);
      return { items: rows.map(itemFromRow) };
    }
    if (method === 'POST') {
      const b = body || {};
      const type = ['message', 'photo', 'video', 'voice', 'note'].includes(b.type) ? b.type : 'message';
      const row = {
        room_code: roomCode,
        type, from_who: b.from,
        text: (b.text || '').toString().slice(0, 4000),
        caption: (b.caption || '').toString().slice(0, 4000),
        media: b.media || null,
        media_type: b.mediaType || (type === 'voice' ? 'audio' : type === 'video' ? 'video' : type === 'photo' ? 'image' : null),
        mime: b.mime || null,
        duration: b.duration ? Number(b.duration) || null : null,
        reply: b.reply ? JSON.stringify(b.reply).slice(0, 600) : null,
        happened_on: b.happened_on && !isNaN(Date.parse(b.happened_on)) ? new Date(b.happened_on).toISOString().slice(0, 10) : todayStr()
      };
      const rows = await sbFetch('items', { method: 'POST', body: row, prefer: RET });
      return { item: itemFromRow(rows[0]) };
    }
    if (method === 'PATCH') {
      const b = body || {};
      const patch = {};
      if (b.reaction !== undefined) patch.reaction = b.reaction && Object.keys(b.reaction).length ? JSON.stringify(b.reaction) : null;
      if (b.text !== undefined) patch.text = (b.text || '').toString().slice(0, 4000);
      if (b.caption !== undefined) patch.caption = (b.caption || '').toString().slice(0, 4000);
      const rows = await sbFetch(`items?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, prefer: RET });
      return { item: itemFromRow(rows[0]) };
    }
    if (method === 'DELETE') {
      await sbFetch(`items?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: true };
    }
  }

  if (resource === 'moods') {
    if (method === 'GET') {
      const rows = await sbFetch(`moods?room_code=eq.${q}&order=at.desc&select=*`);
      return { moods: rows.map(moodFromRow) };
    }
    if (method === 'POST') {
      const rows = await sbFetch('moods', { method: 'POST', body: { room_code: roomCode, who: body.who, emoji: (body.emoji || '').slice(0, 8), note: (body.note || '').slice(0, 200) }, prefer: RET });
      return { mood: moodFromRow(rows[0]) };
    }
  }

  if (resource === 'pings') {
    if (method === 'GET') {
      const rows = await sbFetch(`pings?room_code=eq.${q}&order=at.desc&select=*`);
      return { pings: rows.map(pingFromRow) };
    }
    if (method === 'POST') {
      const rows = await sbFetch('pings', { method: 'POST', body: { room_code: roomCode, from_who: body.from }, prefer: RET });
      return { ping: pingFromRow(rows[0]) };
    }
  }

  if (resource === 'plans') {
    if (method === 'GET') {
      const rows = await sbFetch(`plans?room_code=eq.${q}&order=done.asc,at.desc&select=*`);
      return { plans: rows.map(planFromRow) };
    }
    if (method === 'POST') {
      const b = body || {};
      const row = {
        room_code: roomCode,
        kind: ['date', 'goal', 'trip', 'wish'].includes(b.kind) ? b.kind : 'date',
        title: (b.title || '').toString().slice(0, 200),
        note: (b.note || '').toString().slice(0, 1000),
        by_who: b.by === 'him' || b.by === 'her' ? b.by : null
      };
      const rows = await sbFetch('plans', { method: 'POST', body: row, prefer: RET });
      return { plan: planFromRow(rows[0]) };
    }
    if (method === 'PUT') {
      const patch = {};
      if (typeof body.done === 'boolean') patch.done = body.done;
      if (body.title != null) patch.title = String(body.title).slice(0, 200);
      if (body.note != null) patch.note = String(body.note).slice(0, 1000);
      if (body.kind != null) patch.kind = String(body.kind).slice(0, 10);
      const rows = await sbFetch(`plans?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, prefer: RET });
      if (!rows.length) throw new Error('Not found.');
      return { plan: planFromRow(rows[0]) };
    }
    if (method === 'DELETE') {
      await sbFetch(`plans?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: true };
    }
  }

  throw new Error('Unknown endpoint: ' + path);
}

/* ── presence (Supabase mode) ────────────────────────────── */
async function heartbeat() {
  if (!useSupabase || !state.room || !state.who) return;
  try {
    await sbFetch('presence?on_conflict=room_code,who', {
      method: 'POST',
      body: { room_code: state.room, who: state.who, last_seen: new Date().toISOString(), typing: typingOn },
      prefer: 'resolution=merge-duplicates'
    });
  } catch {}
}
async function fetchPresence() {
  const rows = await sbFetch(`presence?room_code=eq.${encodeURIComponent(state.room)}&select=*`);
  const now = Date.now(), p = { him: false, her: false }, t = { him: false, her: false };
  rows.forEach(r => { if (Date.parse(r.last_seen) > now - 45000) { p[r.who] = true; t[r.who] = !!r.typing; } });
  state.typing = t;
  return p;
}
let typingOn = false, lastTypingWrite = 0, typingIdleTimer = null;
async function setTyping(v, force = false) {
  if (!state.room || !state.who) return;
  const now = Date.now();
  if (!force && now - lastTypingWrite < 1200) return;
  typingOn = v; lastTypingWrite = now;
  try {
    if (useSupabase) await sbFetch('presence?on_conflict=room_code,who', { method: 'POST', body: { room_code: state.room, who: state.who, last_seen: new Date().toISOString(), typing: v }, prefer: 'resolution=merge-duplicates' });
    else await api('POST', '/api/typing', { who: state.who, typing: v });
  } catch {}
}
function paintTypingRow() {
  const row = $('typingRow'); if (!row) return;
  const other = OTHER(ME());
  const on = !!(state.typing && state.typing[other]);
  row.hidden = !on || state.view !== 'chat';
  if (on) { const av = $('typingAvatar'); if (av) av.textContent = NAME(other).charAt(0); }
}
async function pollOnce() {
  try {
    const [itemsR, moodsR, plansR, pingsR] = await Promise.all([
      api('GET', '/api/items'), api('GET', '/api/moods'), api('GET', '/api/plans'), api('GET', '/api/pings')
    ]);
    const presence = await fetchPresence().catch(() => null);
    if (presence) { state.presence = presence; paintPresence(); }

    const fresh = itemsR.items.filter(i => !knownItemIds.has(i.id));
    if (fresh.length || itemsR.items.length !== state.items.length) {
      fresh.slice().reverse().forEach(it => {
        if (it.from !== ME()) {
          const label = { message: 'sent a message', photo: 'shared a photo', video: 'shared a video', voice: 'sent a voice note', note: 'wrote a love note' }[it.type] || 'added something';
          toast('💌 ' + NAME(it.from) + ' ' + label);
        }
      });
      knownItemIds = new Set(itemsR.items.map(i => i.id));
      state.items = itemsR.items;
      renderCurrent();
    }
    if (JSON.stringify(moodsR.moods) !== JSON.stringify(state.moods)) {
      state.moods = moodsR.moods;
      if (state.moreSub === 'moods') renderMore();
    }
    if (JSON.stringify(plansR.plans) !== JSON.stringify(state.plans)) {
      state.plans = plansR.plans;
      if (state.moreSub === 'plans') renderMore();
    }
    state.pings = pingsR.pings;
    const latest = pingsR.pings[0];
    if (latest && latest.id !== lastPingId) {
      if (lastPingId !== null && latest.from !== ME()) {
        toast('💗 ' + NAME(latest.from) + ' is thinking of you');
        floatHearts();
      }
      lastPingId = latest.id;
      if (state.moreSub === 'ping') renderMore();
    }
  } catch (e) { /* transient network error — next poll retries */ }
}
let knownItemIds = new Set();
let lastPingId = null;

/* ── toasts / errors ─────────────────────────────────────── */
function toast(msg) {
  const t = elFrom(`<div class="toast">${esc(msg)}</div>`);
  $('toasts').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; }, 2600);
  setTimeout(() => t.remove(), 3100);
}
function errbar(msg) {
  const b = $('errbar'); b.textContent = msg; b.hidden = false;
  setTimeout(() => { b.hidden = true; }, 9000);
  console.warn('[lovehub]', msg);
}

/* ── milestone math (the heart of the auto-arrange) ──────── */
function ymd(s) { const [y, m, d] = String(s).split('-').map(Number); return { y, m, d }; }
function monthsSince(start, date) {
  if (!start) return 0;
  const a = ymd(start), b = ymd(date);
  let m = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) m -= 1;
  return m;
}
function ord(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
function milestoneMeta(start, date) {
  const k = monthsSince(start, date);
  if (k < 0) return { k, title: 'Before we met', sub: '🌟 the story before us', icon: '🌟', anni: false };
  if (k === 0) return { k, title: 'Just the beginning', sub: '🌱 our very first days', icon: '🌱', anni: false };
  if (k % 12 === 0) { const y = k / 12; return { k, title: ord(y) + ' Anniversary', sub: '🎉 ' + y + ' year' + (y > 1 ? 's' : '') + ' together', icon: '🎉', anni: true }; }
  return { k, title: ord(k) + ' Monthsary', sub: '💖 ' + k + ' month' + (k > 1 ? 's' : ''), icon: '💖', anni: false };
}
function daysTogether() {
  if (!state.roomObj || !state.roomObj.start) return 0;
  const ms = Date.now() - new Date(state.roomObj.start + 'T00:00:00').getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}
function nextMonthsary() {
  const a = ymd(state.roomObj.start), now = new Date();
  let y = now.getFullYear(), m = now.getMonth() + 1;
  let at = new Date(y, m - 1, a.d);
  if (at.getTime() <= Date.now()) { m++; if (m > 12) { m = 1; y++; } at = new Date(y, m - 1, a.d); }
  return at;
}
function nextAnniversary() {
  const a = ymd(state.roomObj.start), now = new Date();
  let y = now.getFullYear();
  let at = new Date(y, a.m - 1, a.d);
  if (at.getTime() <= Date.now()) { y++; at = new Date(y, a.m - 1, a.d); }
  return at;
}
const daysUntil = at => Math.ceil((at - Date.now()) / 86400000);

/* ══════════════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════════════ */
/* ── our defaults: no typing names / dates / room ever again ── */
const OUR_ROOM = 'geahid-sheamir';
const OUR_START = '2025-05-10'; // 05/10/2025 — the day we became us
const OUR_NAMES = { him: 'Geahid', her: 'Sheamir' };
const PASSCODE = '1005';

function boot() {
  const unlocked = localStorage.getItem('lh.unlocked') === '1';
  if (!state.room || !state.who || !unlocked) { showOnboard(); return; }
  $('onboardCard').style.display = 'none'; // lock screen must never cover the app for returning users
  $('app').hidden = false;
  connect();
}

function showOnboard() {
  $('onboardCard').style.display = 'flex';
  pinWho = state.who === 'her' ? 'her' : 'him';
  pinEntry = '';
  paintPin();
  startAmbientHearts();
}

let pinEntry = '';
let pinWho = 'him';
function paintPin() {
  document.querySelectorAll('#obWho .who-card').forEach(b => b.classList.toggle('on', b.dataset.who === pinWho));
  document.querySelectorAll('#pinDots span').forEach((d, i) => d.classList.toggle('filled', i < pinEntry.length));
}
function pinPress(v) {
  buzz(v === 'back' ? 8 : 5);
  if (v === 'back') pinEntry = pinEntry.slice(0, -1);
  else if (/^\d$/.test(v) && pinEntry.length < 4) pinEntry += v;
  paintPin();
  if (pinEntry.length === 4) tryUnlock();
}
function tryUnlock() {
  if (pinEntry === PASSCODE) {
    localStorage.setItem('lh.unlocked', '1');
    $('obHint').textContent = 'Welcome home 💗';
    floatHearts(); buzz([15, 50, 15]);
    pinEntry = ''; paintPin();
    setTimeout(() => enterAs(pinWho), 500);
  } else {
    const card = $('onboardCard');
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    $('obHint').textContent = 'Wrong passcode 💔 try again'; buzz(90);
    pinEntry = '';
    setTimeout(paintPin, 400);
  }
}
async function enterAs(who) {
  state.room = OUR_ROOM;
  state.who = who;
  state.roomObj = { code: OUR_ROOM, start: OUR_START, nameHim: OUR_NAMES.him, nameHer: OUR_NAMES.her, createdBy: who };
  localStorage.setItem('lh.room', OUR_ROOM);
  localStorage.setItem('lh.who', who);
  $('onboardCard').style.display = 'none';
  $('app').hidden = false;
  try {
    const { room } = await api('POST', '/api/room', {
      code: OUR_ROOM, who, name: OUR_NAMES[who],
      partner: OUR_NAMES[who === 'him' ? 'her' : 'him'], start: OUR_START
    });
    state.roomObj = room;
  } catch (e) { /* offline — defaults above keep the app usable; connect() retries loading */ }
  connect();
}
(function onboardWire() {
  $('obWho').addEventListener('click', e => {
    const b = e.target.closest('[data-who]'); if (!b) return;
    pinWho = b.dataset.who;
    paintPin();
  });
  $('pinPad').addEventListener('click', e => {
    const b = e.target.closest('[data-pin]'); if (!b) return;
    pinPress(b.dataset.pin);
  });
  document.addEventListener('keydown', e => {
    if (getComputedStyle($('onboardCard')).display === 'none') return;
    if (/^\d$/.test(e.key)) pinPress(e.key);
    else if (e.key === 'Backspace') pinPress('back');
  });
})();

// quick local check (optimistic) to tweak the form copy
async function dbRoomExists(code) {
  if (!code) return false;
  try { await api('GET', '/api/room/' + encodeURIComponent(code)); return true; } catch { return false; }
}

/* ── connect: load everything + live stream ──────────────── */
async function connect() {
  await loadAll();
  renderAll();
  connectLive();
  startAmbientHearts();
  setInterval(tickHome, 1000 * 30); // keep countdowns fresh
}

async function loadAll() {
  try {
    const [room, items, moods, pings, plans] = await Promise.all([
      api('GET', '/api/room/' + encodeURIComponent(state.room)),
      api('GET', '/api/items'),
      api('GET', '/api/moods'),
      api('GET', '/api/pings'),
      api('GET', '/api/plans')
    ]);
    state.roomObj = room.room;
    state.items = items.items;
    state.moods = moods.moods;
    state.pings = pings.pings;
    state.plans = plans.plans;
  } catch (e) { errbar('Could not reach LoveHub: ' + e.message); }
}

function connectLive() {
  if (useSupabase) {
    // Supabase/Vercel deployment: poll + heartbeat instead of SSE.
    knownItemIds = new Set(state.items.map(i => i.id));
    lastPingId = state.pings[0] ? state.pings[0].id : null;
    heartbeat();
    fetchPresence().then(p => { state.presence = p; paintPresence(); }).catch(() => {});
    setInterval(heartbeat, 15000);
    setInterval(pollOnce, 5000);
    return;
  }
  const es = new EventSource('/api/stream?room=' + encodeURIComponent(state.room) + '&who=' + state.who);
  es.addEventListener('new', e => { try { ingest(JSON.parse(e.data).item); } catch {} });
  es.addEventListener('items', e => { try { state.items = JSON.parse(e.data).items; renderCurrent(); } catch {} });
  es.addEventListener('moods', e => { try { state.moods = JSON.parse(e.data).moods; if (state.moreSub === 'moods') renderMore(); } catch {} });
  es.addEventListener('plans', e => { try { state.plans = JSON.parse(e.data).plans; if (state.moreSub === 'plans') renderMore(); } catch {} });
  es.addEventListener('presence', e => { try { const p = JSON.parse(e.data); state.presence = p; if (p.typing) state.typing = p.typing; paintPresence(); } catch {} });
  es.addEventListener('typing', e => { try { const t = JSON.parse(e.data); state.typing[t.who] = t.typing; paintPresence(); } catch {} });
  es.addEventListener('ping', e => { try { onPing(JSON.parse(e.data)); } catch {} });
  es.onerror = () => { /* EventSource auto-reconnects */ };
}
function ingest(item) {
  if (!item || state.items.some(i => i.id === item.id)) { renderCurrent(); return; }
  state.items.unshift(item);
  renderCurrent();
  if (item.from !== ME()) {
    const label = { message: 'sent a message', photo: 'shared a photo', video: 'shared a video', voice: 'sent a voice note', note: 'wrote a love note' }[item.type] || 'added something';
    toast('💌 ' + NAME(item.from) + ' ' + label);
  }
}
function onPing(p) {
  state.pings.unshift(p);
  if (p.from !== ME()) {
    toast('💗 ' + NAME(p.from) + ' is thinking of you');
    floatHearts();
  }
  if (state.moreSub === 'ping') renderMore();
}

/* ══════════════════════════════════════════════════════════
   RENDER
   ══════════════════════════════════════════════════════════ */
function renderAll() { const bs = $('bootSplash'); if (bs) bs.hidden = true; paintPresence(); renderCurrent(); paintBrand(); }
function paintBrand() {
  if (!state.roomObj) return;
  $('brandSub').textContent = NAME('him') + ' & ' + NAME('her');
}
function paintPresence() {
  const on = state.presence[OTHER(ME())];
  $('presenceDot').classList.toggle('on', !!on);
  $('presenceBtn').title = on ? NAME(OTHER(ME())) + ' is online 💚' : NAME(OTHER(ME())) + ' is offline';
  paintTypingRow();
}
const CHAT_SEEN_KEY = 'lh.chatSeen';
function paintChatBadge() {
  const b = $('chatBadge'); if (!b) return;
  if (!localStorage.getItem(CHAT_SEEN_KEY)) localStorage.setItem(CHAT_SEEN_KEY, String(Date.now()));
  const seen = Number(localStorage.getItem(CHAT_SEEN_KEY) || 0);
  const n = state.items.filter(i => ['message', 'photo', 'video', 'voice'].includes(i.type) && i.from !== ME() && i.created_at > seen).length;
  b.hidden = n === 0; b.textContent = n > 9 ? '9+' : String(n);
}
function renderCurrent() {
  if (state.view === 'home') renderHome();
  else if (state.view === 'timeline') renderTimeline();
  else if (state.view === 'chat') renderChat();
  else if (state.view === 'more') renderMore();
  paintChatBadge();
}

/* ── HOME ───────────────────────────────────────────────── */
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let lastDaysShown = 0;
function countUpDays(target) {
  const el = $('homeDays'); if (!el) return;
  const from = reducedMotion() ? target : lastDaysShown;
  lastDaysShown = target;
  if (from === target) { el.textContent = num(target); return; }
  const t0 = performance.now();
  const dur = Math.min(1300, 350 + Math.abs(target - from) * 2);
  const step = now => {
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = num(Math.round(from + (target - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function renderHome() {
  const v = $('view-home');
  const days = daysTogether();
  const start = state.roomObj && state.roomObj.start;
  const ring = start ? (days % 365) / 365 : 0;
  const C = 2 * Math.PI * 86;
  const ms = start ? nextMonthsary() : null;
  const an = start ? nextAnniversary() : null;
  let progress = '';
  if (start && ms) {
    const kNow = monthsSince(start, todayStr());
    const lastD = addMonthsStr(start, kNow), nextD = addMonthsStr(start, kNow + 1);
    const t = new Date(todayStr() + 'T00:00:00').getTime();
    const a = new Date(lastD + 'T00:00:00').getTime(), b = new Date(nextD + 'T00:00:00').getTime();
    const pct = b > a ? Math.max(0, Math.min(100, Math.round((t - a) / (b - a) * 100))) : 0;
    progress = `<div class="ms-progress"><div class="ms-track"><div class="ms-fill" style="width:${pct}%"></div></div><div class="ms-plabel">💗 ${pct}% of the way to your ${ord(kNow + 1)} monthsary</div></div>`;
  }
  const memories = state.items.filter(i => ['photo', 'video'].includes(i.type)).length;
  const msgs = state.items.filter(i => i.type === 'message').length;
  const voice = state.items.filter(i => i.type === 'voice').length;
  const notes = state.items.filter(i => i.type === 'note').length;

  let msCard = '', anCard = '';
  if (start) {
    msCard = `<div class="ms m"><div class="k">Next monthsary</div><div class="n">${ms.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div><div class="d">in ${daysUntil(ms)} day${daysUntil(ms) === 1 ? '' : 's'}</div></div>`;
    anCard = `<div class="ms a"><div class="k">Next anniversary</div><div class="n">${an.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div><div class="d">in ${daysUntil(an)} day${daysUntil(an) === 1 ? '' : 's'}</div></div>`;
  } else {
    msCard = `<div class="ms m"><div class="k">Set your day</div><div class="n">Add start</div><div class="d">in Profile</div></div>`;
    anCard = `<div class="ms a"><div class="k">Count up</div><div class="n">together</div><div class="d">love you</div></div>`;
  }

  const recent = state.items.slice().sort((a, b) => b.created_at - a.created_at).slice(0, 4);

  v.innerHTML = `
    <div class="hero">
      <div class="who">${esc(NAME('him'))} <b>&</b> ${esc(NAME('her'))}</div>
    </div>
    <div class="ring-wrap">
      <svg viewBox="0 0 200 200">
        <defs><linearGradient id="rg" x1="0" y1="0" x2="200" y2="200" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ff9ec3"/><stop offset="1" stop-color="#d0125a"/></linearGradient></defs>
        <circle class="ring-bg" cx="100" cy="100" r="86"/>
        <circle class="ring-fg" cx="100" cy="100" r="86" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - ring)}"/>
      </svg>
      <div class="ring-center">
        <div class="ring-days" id="homeDays">${num(days)}</div>
        <div class="ring-label">days together</div>
      </div>
    </div>
    <div class="milestones">${msCard}${anCard}</div>
    ${progress}
    <div class="quick">
      <div class="q" data-q="photo"><div class="e">📸</div><div class="c">${memories}</div><div class="l">memories</div></div>
      <div class="q" data-q="chat"><div class="e">💬</div><div class="c">${msgs}</div><div class="l">messages</div></div>
      <div class="q" data-q="all"><div class="e">🎙️</div><div class="c">${voice + notes}</div><div class="l">notes & voice</div></div>
    </div>
    <h2 class="sec">Latest moments <small>tap Timeline for all</small></h2>
    <div id="homeRecent"></div>
  `;
  v.querySelectorAll('[data-q]').forEach(el => el.addEventListener('click', () => {
    const q = el.dataset.q;
    if (q === 'chat') goView('chat');
    else { state.tlFilter = q === 'photo' ? 'photo' : 'all'; goView('timeline'); }
  }));
  $('homeRecent').appendChild(renderRecent(recent));
  countUpDays(days);
}
const num = n => new Intl.NumberFormat('en-US').format(n);
function renderRecent(items) {
  if (!items.length) return elFrom(`<div class="empty"><span class="e">💞</span>Your story starts with the first thing you add.</div>`);
  const wrap = elFrom(`<div class="list"></div>`);
  items.forEach(it => {
    let thumb = '';
    if (it.type === 'photo') thumb = `<img src="${esc(it.media)}" style="width:46px;height:46px;border-radius:12px;object-fit:cover" alt="">`;
    else if (it.type === 'video') thumb = `<div style="width:46px;height:46px;border-radius:12px;background:#ffe0ec;display:grid;place-items:center">🎬</div>`;
    else if (it.type === 'voice') thumb = `<div style="width:46px;height:46px;border-radius:12px;background:#ffe0ec;display:grid;place-items:center">🎙️</div>`;
    else if (it.type === 'note') thumb = `<div style="width:46px;height:46px;border-radius:12px;background:#ffe0ec;display:grid;place-items:center">💌</div>`;
    else thumb = `<div style="width:46px;height:46px;border-radius:12px;background:#ffe0ec;display:grid;place-items:center">💬</div>`;
    const txt = (it.text || it.caption || (it.type === 'voice' ? 'Voice note' : it.type === 'note' ? 'Love note' : 'Message'));
    wrap.appendChild(elFrom(`
      <div class="row" data-open="${it.id}">
        ${thumb}
        <div class="body"><div class="t">${esc(NAME(it.from))}</div><div class="s">${esc(txt.slice(0, 60))}</div></div>
        <div class="chev">${fmtDay(it.created_at)}</div>
      </div>`));
  });
  wrap.addEventListener('click', e => {
    const r = e.target.closest('[data-open]'); if (r) openViewerById(r.dataset.open);
  });
  return wrap;
}
function tickHome() { if (state.view === 'home') renderHome(); }

/* ── TIMELINE (auto-arranged by monthsary / anniversary) ── */
function renderTimeline() {
  const v = $('view-timeline');
  if (!state.items.length) {
    v.innerHTML = `<div class="empty"><span class="e">📖</span>Nothing here yet.<br>Add photos, messages, videos or voice notes and they’ll arrange themselves by your monthsaries & anniversaries.</div>`;
    return;
  }
  const start = state.roomObj && state.roomObj.start;
  const groups = {};
  const tlItems = state.tlFilter === 'all' ? state.items : state.items.filter(i => i.type === state.tlFilter);
  tlItems.forEach(it => {
    const date = it.happened_on || todayStr();
    const k = start ? monthsSince(start, date) : 0;
    (groups[k] = groups[k] || []).push(it);
  });
  let keys = Object.keys(groups).map(Number).sort((a, b) => state.tlMode === 'story' ? a - b : b - a);

  const head = `<div class="tl-head">
      <div style="font-weight:700;font-size:15px">Our timeline</div>
      <div class="seg" id="tlSeg">
        <button data-m="timeline" class="${state.tlMode === 'timeline' ? 'on' : ''}">Newest</button>
        <button data-m="story" class="${state.tlMode === 'story' ? 'on' : ''}">Story</button>
      </div>
    </div>
    <div class="tl-chips" id="tlChips">
      ${[['all', 'All ✨'], ['photo', '📷 Photos'], ['video', '🎬 Videos'], ['voice', '🎙️ Voice'], ['message', '💬 Messages'], ['note', '💌 Notes']].map(([k, l]) => `<button type="button" data-f="${k}" class="${state.tlFilter === k ? 'on' : ''}">${l}</button>`).join('')}
    </div>`;

  let html = head + (keys.length ? '' : `<div class="empty"><span class="e">🔍</span>Nothing in this filter yet — add one with the + button 💗</div>`);
  keys.forEach(k => {
    const meta = milestoneMeta(start, start ? addMonthsStr(start, k) : todayStr());
    const list = groups[k].slice().sort((a, b) => {
      const da = a.happened_on || todayStr(), db = b.happened_on || todayStr();
      if (da !== db) return state.tlMode === 'story' ? da.localeCompare(db) : db.localeCompare(da);
      return b.created_at - a.created_at;
    });
    let itemsHtml = '';
    list.forEach(it => { itemsHtml += timelineItem(it); });
    html += `<div class="tl-group">
      <div class="tl-badge ${meta.anni ? 'anni' : ''}">
        <span class="ic">${meta.icon}</span>
        <span class="t">${esc(meta.title)}</span>
        <span class="s">${esc(meta.sub)}</span>
      </div>
      ${itemsHtml}
    </div>`;
  });
  v.innerHTML = html;
  $('tlChips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlFilter = b.dataset.f; renderTimeline(); buzz(8);
  });
  $('tlSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlMode = b.dataset.m; renderTimeline();
  });
  v.querySelectorAll('[data-open]').forEach(n => n.addEventListener('click', () => openViewerById(n.dataset.open)));
}
function addMonthsStr(start, k) {
  const a = ymd(start);
  let m = a.m - 1 + k, y = a.y + Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  const d = Math.min(a.d, new Date(y, m + 1, 0).getDate());
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}
function timelineItem(it) {
  const who = NAME(it.from);
  const date = it.happened_on || todayStr();
  let media = '';
  if (it.type === 'photo') media = `<img class="tl-media" src="${esc(it.media)}" data-open="${it.id}" alt="">`;
  else if (it.type === 'video') media = `<video class="tl-media" src="${esc(it.media)}" data-open="${it.id}" controls preload="metadata"></video>`;
  else if (it.type === 'voice') media = `<audio class="tl-audio" src="${esc(it.media)}" controls></audio>`;
  const cap = it.caption || it.text || '';
  const label = { message: 'Message', photo: 'Photo', video: 'Video', voice: 'Voice note', note: 'Love note' }[it.type] || '';
  return `<div class="tl-item" data-mid="${it.id}">
    <div class="tl-rail"><div class="tl-dot"></div></div>
    <div class="tl-card">
      <div class="meta"><span class="who">${esc(who)}</span><span>·</span><span>${esc(date)}</span><span>·</span><span class="tl-type">${label}</span></div>
      ${cap ? `<div class="txt">${esc(cap)}</div>` : ''}
      ${media}
    </div>
  </div>`;
}

/* ── CHAT ────────────────────────────────────────────────── */
function renderChat() {
  const v = $('view-chat');
  const chat = state.items.filter(i => ['message', 'photo', 'video', 'voice'].includes(i.type))
    .sort((a, b) => a.created_at - b.created_at);
  let html = `<div class="chat-wrap"><div class="chat-scroll" id="chatScroll"></div><button class="chat-down" id="chatDown" aria-label="Scroll to newest messages">↓</button>
    <div class="reply-bar" id="replyBar" hidden><span>↩</span><span class="rb-txt" id="replyBarText"></span><button type="button" id="replyCancel" aria-label="Cancel reply">✕</button></div>
    <div class="chat-input">
      <button class="oi" id="chatAttach" aria-label="Send a photo or video"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l4-4 4 4 3-3 5 5"/><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/></svg></button>
      <button class="oi" id="chatVoice" aria-label="Send a voice note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <div class="pill">
        <textarea id="chatText" rows="1" placeholder="Message ${esc(NAME(OTHER(ME())))}…"></textarea>
        <button class="send" id="chatSend" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l16-8-6 16-3-6z"/></svg></button>
      </div>
    </div></div>`;
  v.innerHTML = html;
  const scroll = $('chatScroll');
  let lastDay = '';
  const sameGroup = (a, b) => a && b && a.from === b.from && fmtDay(a.created_at) === fmtDay(b.created_at) && Math.abs(b.created_at - a.created_at) < 300000;
  chat.forEach((it, idx) => {
    const day = fmtDay(it.created_at);
    if (day !== lastDay) { scroll.appendChild(elFrom(`<div class="day-sep"><span>${day}</span></div>`)); lastDay = day; }
    scroll.appendChild(chatBubble(it, { first: !sameGroup(chat[idx - 1], it), last: !sameGroup(it, chat[idx + 1]) }));
  });
  if (!chat.length) {
    scroll.appendChild(elFrom(`<div class="chat-empty"><div class="av-stack"><span class="avatar av-him">${esc(NAME('him').charAt(0))}</span><span class="avatar av-her">${esc(NAME('her').charAt(0))}</span></div><div class="ce-title">Say hello to ${esc(NAME(OTHER(ME())))} 👋</div><div class="ce-sub">Your messages, photos, videos and voice notes will live here.</div></div>`));
  }
  scroll.appendChild(elFrom(`<div class="typing-row" id="typingRow" hidden><div class="avatar ${OTHER(ME()) === 'him' ? 'av-him' : 'av-her'}" id="typingAvatar"></div><div class="bubble tdots"><span></span><span></span><span></span></div></div>`));
  paintTypingRow();
  scroll.scrollTop = scroll.scrollHeight;

  $('chatAttach').addEventListener('click', () => openCompose('photo', true));
  $('chatVoice').addEventListener('click', () => openCompose('voice'));
  const ta = $('chatText');
  const paintSend = () => $('chatSend').classList.toggle('ready', ta.value.trim().length > 0);
  ta.addEventListener('input', () => {
    ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; paintSend();
    setTyping(true);
    clearTimeout(typingIdleTimer);
    typingIdleTimer = setTimeout(() => setTyping(false), 2500);
  });
  ta.addEventListener('blur', () => setTyping(false));
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
  $('chatSend').addEventListener('click', sendChat);
  const downBtn = $('chatDown');
  const paintDown = () => { if (downBtn) downBtn.classList.toggle('show', scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 160); };
  scroll.addEventListener('scroll', paintDown, { passive: true });
  if (downBtn) downBtn.addEventListener('click', () => { scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }); buzz(8); });
  paintDown();
  const paintReplyBar = () => {
    const bar = $('replyBar'); if (bar) bar.hidden = !state.replyTo;
    if (state.replyTo) { const t = $('replyBarText'); if (t) t.textContent = replyLabel(state.replyTo); }
  };
  $('replyCancel').addEventListener('click', () => { state.replyTo = null; paintReplyBar(); });
  paintReplyBar();
  /* long-press a bubble → reactions / reply / delete */
  let lpTimer = null, lpFiredAt = 0;
  const closeActions = () => { const b = $('chatActions'); if (b) b.remove(); };
  scroll.addEventListener('pointerdown', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('a') || e.target.closest('button') || e.target.closest('audio') || e.target.closest('video')) return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFiredAt = Date.now(); buzz(18);
      const it = state.items.find(i => i.id === row.dataset.react); if (!it) return;
      closeActions();
      const bar = elFrom(`<div class="chat-actions" id="chatActions">
        ${['❤️', '😂', '😮', '🥹', '👍'].map(em => `<button type="button" data-em="${em}">${em}</button>`).join('')}
        <span class="ca-sep"></span>
        <button type="button" data-act="reply" aria-label="Reply to this message">↩</button>
        ${it.from === ME() ? '<button type="button" data-act="del" aria-label="Delete this message">🗑</button>' : ''}
      </div>`);
      (row.querySelector('.bubble-col') || row).appendChild(bar);
      bar.addEventListener('click', ev => {
        const b = ev.target.closest('button'); if (!b) return;
        ev.stopPropagation();
        if (b.dataset.em) setReaction(it, b.dataset.em);
        else if (b.dataset.act === 'reply') { setReply(it); closeActions(); return; }
        else if (b.dataset.act === 'del') { closeActions(); delItem(it.id); return; }
        closeActions();
      });
    }, 450);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => scroll.addEventListener(ev, () => clearTimeout(lpTimer), { passive: true }));
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#chatActions')) closeActions(); }, true);
  scroll.addEventListener('click', e => { if (Date.now() - lpFiredAt < 700) { e.preventDefault(); e.stopPropagation(); } }, true);
  scroll.addEventListener('dblclick', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('.bubble.media') || e.target.closest('audio') || e.target.closest('a')) return;
    const it = state.items.find(i => i.id === row.dataset.react);
    if (it) toggleHeart(it);
  });
  // keep the newest messages in view when the phone keyboard opens, Messenger-style
  ta.addEventListener('focus', () => setTimeout(() => { scroll.scrollTop = scroll.scrollHeight; }, 350));
  if (!document.body.dataset.vvBound) {
    document.body.dataset.vvBound = '1';
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => {
      const sc = $('chatScroll');
      if (sc && state.view === 'chat' && !$('view-chat').hidden) sc.scrollTop = sc.scrollHeight;
    });
  }
}
async function setReaction(it, emoji) {
  const key = ME(); if (!key) return;
  const cur = { ...(it.reaction || {}) };
  if (cur[key] === emoji) delete cur[key]; else cur[key] = emoji;
  it.reaction = cur; buzz(25);
  renderCurrent();
  try { await api('PATCH', '/api/items/' + it.id, { reaction: cur }); }
  catch (e) { errbar(e.message); renderCurrent(); }
}
function toggleHeart(it) { return setReaction(it, '❤️'); }
const typeIcon = t => ({ message: '💬', photo: '📷', video: '🎬', voice: '🎙️', note: '💌' }[t] || '💬');
const previewOf = it => it.type === 'photo' ? '📷 Photo' : it.type === 'video' ? '🎬 Video' : it.type === 'voice' ? '🎙️ Voice note' : (it.text || it.caption || '').slice(0, 80);
const replyLabel = it => `${NAME(it.from)}: ${previewOf(it)}`;
function setReply(it) {
  state.replyTo = it; buzz(10);
  const bar = $('replyBar');
  if (bar) { bar.hidden = false; const t = $('replyBarText'); if (t) t.textContent = replyLabel(it); }
  const ta = $('chatText'); if (ta) ta.focus();
}
function chatBubble(it, grp = {}) {
  const me = it.from === ME();
  let main = '', cap = '';
  if (it.type === 'photo') main = `<div class="bubble media"><img src="${esc(it.media)}" data-open="${it.id}" alt=""></div>`;
  else if (it.type === 'video') main = `<div class="bubble media"><video src="${esc(it.media)}" data-open="${it.id}" controls preload="metadata"></video></div>`;
  else if (it.type === 'voice') main = `<div class="bubble"><audio src="${esc(it.media)}" controls></audio></div>`;
  else main = `<div class="bubble">${linkify(it.text || '')}</div>`;
  const quote = it.reply ? `<div class="quote"><div class="q-from">${esc(NAME(it.reply.from))}</div><div class="q-text">${esc(it.reply.text || '')}</div></div>` : '';
  if ((it.type === 'photo' || it.type === 'video') && it.caption) cap = `<div class="cap-bubble">${linkify(it.caption)}</div>`;
  const rx = it.reaction || {};
  const rxHtml = Object.keys(rx).length ? `<div class="rx-row">${Object.entries(rx).map(([w, e]) => `<span class="rx-badge" title="${esc(NAME(w))}">${esc(e)}</span>`).join('')}</div>` : '';
  const time = grp.last ? `<span class="msg-time">${fmtTime(it.created_at)}</span>` : '';
  return elFrom(`<div class="bubble-row ${me ? 'me' : 'them'}${grp.first ? ' first' : ''}${grp.last ? ' last' : ''}" data-react="${it.id}">
    <div class="avatar ${it.from === 'him' ? 'av-him' : 'av-her'}">${esc(NAME(it.from).charAt(0))}</div>
    <div class="bubble-col">${quote}${main}${cap}${rxHtml}${time}</div>
  </div>`);
}
async function sendChat() {
  const ta = $('chatText'); const text = ta.value.trim(); if (!text) return;
  ta.value = ''; ta.style.height = 'auto';
  const snd = $('chatSend'); if (snd) snd.classList.remove('ready');
  try { await api('POST', '/api/items', { type: 'message', from: ME(), text, happened_on: todayStr(), ...(state.replyTo ? { reply: { id: state.replyTo.id, from: state.replyTo.from, text: previewOf(state.replyTo) } } : {}) }); buzz(18); state.replyTo = null; setTyping(false, true); }
  catch (e) { errbar(e.message); }
}

/* ── MORE (notes / plans / moods / ping / profile) ──────── */
function renderMore() {
  const v = $('view-more');
  if (!state.moreSub) {
    v.innerHTML = `<h2 class="sec">More ways to connect</h2>
      <div class="list">
        <div class="row" data-go="notes"><div class="ic">💌</div><div class="body"><div class="t">Love notes</div><div class="s">${state.items.filter(i => i.type === 'note').length} saved</div></div><div class="chev">›</div></div>
        <div class="row" data-go="plans"><div class="ic">🌟</div><div class="body"><div class="t">Plans & goals</div><div class="s">${state.plans.filter(p => !p.done).length} open</div></div><div class="chev">›</div></div>
        <div class="row" data-go="moods"><div class="ic">😊</div><div class="body"><div class="t">How we feel</div><div class="s">track moods together</div></div><div class="chev">›</div></div>
        <div class="row" data-go="ping"><div class="ic">💗</div><div class="body"><div class="t">Send a ping</div><div class="s">tap to say “thinking of you”</div></div><div class="chev">›</div></div>
        <div class="row" data-go="search"><div class="ic">🔍</div><div class="body"><div class="t">Search memories</div><div class="s">find any message, photo or note</div></div><div class="chev">›</div></div>
        <div class="row" data-go="theme"><div class="ic">🌙</div><div class="body"><div class="t">Appearance</div><div class="s">${document.documentElement.dataset.theme === 'dark' ? 'Dark mode on — tap for light ☀️' : 'Light mode on — tap for dark 🌙'}</div></div><div class="chev">›</div></div>
        <div class="row" data-go="install"><div class="ic">📲</div><div class="body"><div class="t">Install app</div><div class="s">add LoveHub to your home screen</div></div><div class="chev">›</div></div>
        <div class="row" data-go="profile"><div class="ic">⚙️</div><div class="body"><div class="t">Our profile</div><div class="s">names, start date, room</div></div><div class="chev">›</div></div>
      </div>`;
    v.querySelectorAll('[data-go]').forEach(n => n.addEventListener('click', () => {
      const g = n.dataset.go;
      if (g === 'search') { openSearch(); return; }
      if (g === 'theme') { toggleTheme(); renderMore(); return; }
      if (g === 'install') { installApp(); return; }
      state.moreSub = g; renderMore();
    }));
    return;
  }
  const back = `<h2 class="sec" style="cursor:pointer" id="moreBack">‹ Back</h2>`;
  if (state.moreSub === 'notes') {
    const notes = state.items.filter(i => i.type === 'note').sort((a, b) => b.created_at - a.created_at);
    let body = notes.length ? `<div class="list">` + notes.map(n => `
      <div class="card" style="position:relative">
        <div class="meta" style="font-size:11px;color:var(--muted);margin-bottom:5px">${esc(NAME(n.from))} · ${esc(n.happened_on || todayStr())}</div>
        <div style="font-size:14.5px;line-height:1.5;white-space:pre-wrap">${esc(n.text || n.caption || '')}</div>
        <button class="del" data-delnote="${n.id}" style="position:absolute;top:10px;right:10px;color:var(--muted)">🗑</button>
      </div>`).join('') + `</div>` : `<div class="empty"><span class="e">💌</span>Write your first love note.</div>`;
    v.innerHTML = back + `<button class="btn primary block" id="addNote" style="margin-bottom:12px">+ Write a love note</button>` + body;
    $('moreBack').onclick = () => { state.moreSub = null; renderMore(); };
    $('addNote').onclick = () => openCompose('note');
    v.querySelectorAll('[data-delnote]').forEach(b => b.onclick = () => delItem(b.dataset.delnote));
  }
  else if (state.moreSub === 'plans') renderPlans(v, back);
  else if (state.moreSub === 'moods') renderMoods(v, back);
  else if (state.moreSub === 'ping') renderPing(v, back);
  else if (state.moreSub === 'profile') renderProfile(v, back);
}
function renderPlans(v, back) {
  const plans = state.plans;
  const open = plans.filter(p => !p.done);
  const done = plans.filter(p => p.done);
  const kindLabel = { date: 'Date', goal: 'Goal', trip: 'Trip', wish: 'Wish' };
  let body = `<form id="planForm" class="card" style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px">
      <div class="seg" id="planKind" style="align-self:flex-start">
        ${['date', 'goal', 'trip', 'wish'].map(k => `<button type="button" data-k="${k}" class="${k === 'date' ? 'on' : ''}">${kindLabel[k]}</button>`).join('')}
      </div>
      <input type="text" id="planTitle" placeholder="What shall we do together?" maxlength="200" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px">
      <input type="text" id="planNote" placeholder="a little detail (optional)" maxlength="1000" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:13px">
      <button class="btn primary" type="submit">Add to our list</button>
    </form>
    <h2 class="sec">To do together</h2>`;
  body += open.length ? `<div class="list">` + open.map(p => planRow(p, kindLabel)).join('') + `</div>` : `<div class="empty"><span class="e">🌱</span>Nothing planned yet — dream something up.</div>`;
  if (done.length) { body += `<h2 class="sec">Done & cherished</h2><div class="list">` + done.map(p => planRow(p, kindLabel)).join('') + `</div>`; }
  v.innerHTML = back + body;
  $('moreBack').onclick = () => { state.moreSub = null; renderMore(); };
  let pk = 'date';
  $('planKind').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pk = b.dataset.k; $('planKind').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
  $('planForm').addEventListener('submit', async e => {
    e.preventDefault();
    const title = $('planTitle').value.trim(); if (!title) return;
    try { await api('POST', '/api/plans', { kind: pk, title, note: $('planNote').value.trim(), by: ME() }); $('planTitle').value = ''; $('planNote').value = ''; }
    catch (er) { errbar(er.message); }
  });
  v.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => togglePlan(b.dataset.toggle, b.dataset.done === '1'));
  v.querySelectorAll('[data-delplan]').forEach(b => b.onclick = () => delPlan(b.dataset.delplan));
}
function planRow(p, kindLabel) {
  return `<div class="plan ${p.done ? 'done' : ''}">
    <div class="chk" data-toggle="${p.id}" data-done="${p.done ? '1' : '0'}">${p.done ? '✓' : ''}</div>
    <div style="flex:1;min-width:0">
      <div class="pk">${kindLabel[p.kind] || 'Plan'}${p.by ? ' · ' + esc(NAME(p.by)) : ''}</div>
      <div class="pt" style="font-weight:700;font-size:14.5px">${esc(p.title)}</div>
      ${p.note ? `<div class="pn">${esc(p.note)}</div>` : ''}
    </div>
    <button class="del" data-delplan="${p.id}" aria-label="Delete">🗑</button>
  </div>`;
}
async function togglePlan(id, done) { try { await api('PUT', '/api/plans/' + id, { done: !done }); } catch (e) { errbar(e.message); } }
async function delPlan(id) { try { await api('DELETE', '/api/plans/' + id); } catch (e) { errbar(e.message); } }

function renderMoods(v, back) {
  const EMO = ['😍', '😊', '🥰', '😌', '🤗', '😢', '😴', '😤', '🥺', '😎'];
  const myLast = state.moods.find(m => m.who === ME());
  const theirLast = state.moods.find(m => m.who === OTHER(ME()));
  const log = state.moods.slice(0, 12);
  let body = `
    <div class="card" style="margin-bottom:14px">
      <div style="font-weight:700;margin-bottom:4px">How are you, ${esc(NAME(ME()))}?</div>
      <div class="mood-grid" id="moodGrid">
        ${EMO.map(e => `<button data-e="${e}" class="${myLast && myLast.emoji === e ? 'on' : ''}">${e}</button>`).join('')}
      </div>
      <input type="text" id="moodNote" placeholder="why? (optional)" maxlength="200" style="margin-top:10px;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;font-size:13px;width:100%">
    </div>
    <div class="card" style="margin-bottom:14px">
      <div style="font-weight:700;margin-bottom:6px">${esc(NAME(OTHER(ME())))} lately</div>
      ${theirLast ? `<div style="font-size:30px">${theirLast.emoji}</div><div class="muted" style="font-size:12px">${esc(theirLast.note || '')} · ${fmtDay(theirLast.at)}</div>` : `<div class="muted">No mood yet.</div>`}
    </div>`;
  if (log.length) {
    body += `<h2 class="sec">Recent</h2><div class="mood-log">` + log.map(m => `
      <div class="m"><span class="e">${m.emoji}</span><span class="w">${esc(NAME(m.who))}</span><span class="t">${esc(m.note || '')}</span><span style="margin-left:auto;font-size:11px;color:var(--muted)">${fmtDay(m.at)}</span></div>`).join('') + `</div>`;
  }
  v.innerHTML = back + body;
  $('moreBack').onclick = () => { state.moreSub = null; renderMore(); };
  $('moodGrid').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    try { await api('POST', '/api/moods', { who: ME(), emoji: b.dataset.e, note: $('moodNote').value.trim() }); toast('Saved your mood 💗'); }
    catch (er) { errbar(er.message); }
  });
}
function renderPing(v, back) {
  const theirLast = state.pings.filter(p => p.from === OTHER(ME())).slice(0, 1)[0];
  const mine = state.pings.filter(p => p.from === ME()).length;
  const total = state.pings.length;
  v.innerHTML = back + `
    <div class="ping-wrap">
      <button class="ping-btn" id="pingBtn">💗</button>
      <div class="ping-last">${theirLast ? NAME(OTHER(ME())) + ' last pinged you ' + fmtDay(theirLast.at) : 'No pings yet — send the first one 💕'}</div>
      <div class="muted" style="font-size:12px;margin-top:6px">${mine} from you · ${total} total</div>
    </div>`;
  $('moreBack').onclick = () => { state.moreSub = null; renderMore(); };
  $('pingBtn').onclick = async () => {
    try { await api('POST', '/api/pings', { from: ME() }); buzz(20); floatHearts(); toast('Ping sent 💗'); }
    catch (e) { errbar(e.message); }
  };
}
function renderProfile(v, back) {
  const r = state.roomObj || {};
  v.innerHTML = back + `
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div><div style="font-weight:700;font-size:15px">Room code</div><div class="muted" style="font-size:12px">share this with ${esc(NAME(OTHER(ME())))}</div></div>
        <button class="btn ghost small" id="copyRoom" style="padding:8px 12px">Copy</button>
      </div>
      <div style="margin-top:10px;font-family:monospace;font-size:18px;color:var(--pink-deep);text-align:center;background:#fff0f6;border-radius:12px;padding:10px">${esc(r.code || '')}</div>
    </div>
    <form id="profileForm" class="card" style="display:flex;flex-direction:column;gap:11px">
      <label class="field"><span>Your name</span><input id="pfName" value="${esc(ME() === 'him' ? (r.nameHim || '') : (r.nameHer || ''))}" maxlength="40"></label>
      <label class="field"><span>${esc(NAME(OTHER(ME())))}'s name</span><input id="pfOther" value="${esc(ME() === 'him' ? (r.nameHer || '') : (r.nameHim || ''))}" maxlength="40"></label>
      <label class="field"><span>When it began</span><input id="pfStart" type="date" value="${esc(r.start || todayStr())}"></label>
      <button class="btn primary" type="submit">Save</button>
    </form>
    <button class="btn ghost block" id="signout" style="margin-top:14px;color:#c0392b">Sign out of this phone</button>`;
  $('moreBack').onclick = () => { state.moreSub = null; renderMore(); };
  $('copyRoom').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(r.code); toast('Room code copied'); };
  $('profileForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const { room } = await api('POST', '/api/room', {
        code: r.code, who: ME(),
        name: $('pfName').value.trim(),
        partner: $('pfOther').value.trim(),
        start: $('pfStart').value
      });
      state.roomObj = room; paintBrand(); toast('Saved 💗'); renderProfile(v, back);
    } catch (er) { errbar(er.message); }
  });
  $('signout').onclick = () => {
    localStorage.removeItem('lh.room'); localStorage.removeItem('lh.who'); localStorage.removeItem('lh.unlocked');
    location.reload();
  };
}

/* ══════════════════════════════════════════════════════════
   COMPOSE (message / photo / video / voice / note)
   ══════════════════════════════════════════════════════════ */
function openCompose(tab, autoPick = false) {
  state.compose = { tab, text: '', media: null, caption: '', happened_on: todayStr() };
  $('composeMask').hidden = false; $('composeSheet').hidden = false;
  document.querySelectorAll('[data-ctab]').forEach(b => b.classList.toggle('on', b.dataset.ctab === tab));
  paintCompose();
  // From the chat photo button: open the gallery right away (same tap gesture).
  if (autoPick && (tab === 'photo' || tab === 'video')) { const g = $('cFileGallery'); if (g) g.click(); }
}
function closeCompose() { $('composeMask').hidden = true; $('composeSheet').hidden = true; state.compose = null; stopRec(); }
$('composeMask').addEventListener('click', closeCompose);
document.querySelectorAll('[data-close="compose"]').forEach(b => b.addEventListener('click', closeCompose));
document.querySelectorAll('[data-ctab]').forEach(b => b.addEventListener('click', () => { state.compose.tab = b.dataset.ctab; paintCompose(); }));

function paintCompose() {
  const c = state.compose; const body = $('composeBody');
  let html = '';
  const dateField = `<label class="field" style="margin-top:4px"><span>When did this happen? <em>(places it on your timeline)</em></span><input type="date" id="cDate" value="${esc(c.happened_on)}"></label>`;
  if (c.tab === 'message') {
    html = `<textarea id="cText" placeholder="Write something sweet…" maxlength="4000">${esc(c.text)}</textarea>${dateField}`;
  } else if (c.tab === 'note') {
    html = `<input type="text" id="cTitle" placeholder="Title (optional)" maxlength="200" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px">
      <textarea id="cText" placeholder="Dear you…" maxlength="4000" style="min-height:120px">${esc(c.text)}</textarea>${dateField}`;
  } else if (c.tab === 'photo' || c.tab === 'video') {
    html = mediaPicker(c.tab) + (c.media ? previewMedia(c) : '') +
      `<textarea id="cCap" placeholder="Say something about it…" maxlength="4000">${esc(c.caption)}</textarea>${dateField}`;
  } else if (c.tab === 'voice') {
    html = voiceUI(c) + `<div class="media-pick slim"><button type="button" class="mp-btn" id="pickAudio">🎵 Choose an audio file instead</button><input type="file" id="cFileAudio" accept="audio/*" hidden></div>` + (c.media ? previewMedia(c) : '') +
      `<textarea id="cCap" placeholder="A caption for your voice note…" maxlength="4000">${esc(c.caption)}</textarea>${dateField}`;
  }
  const label = { message: 'Share', note: 'Save note', photo: 'Share photo', video: 'Share video', voice: 'Share voice note' }[c.tab];
  body.innerHTML = html + `<button class="btn primary block" id="cSend">${label}</button>`;

  if (c.tab === 'photo' || c.tab === 'video') wireMediaInput(c.tab);
  if (c.tab === 'voice') {
    wireVoice();
    wireFileInput('cFileAudio', 'voice');
    const ab = $('pickAudio');
    if (ab) ab.onclick = () => $('cFileAudio').click();
  }
  $('cSend').onclick = () => submitCompose();
}
function mediaPicker(tab) {
  const isPhoto = tab === 'photo';
  const accept = isPhoto ? 'image/*' : 'video/*';
  return `<div class="media-pick">
      <div class="e">${isPhoto ? '📷' : '🎬'}</div>
      <div class="mp-title">Add a ${isPhoto ? 'photo' : 'video'}</div>
      <div class="mp-row">
        <button type="button" class="mp-btn" id="pickGallery">🖼️ Gallery</button>
        <button type="button" class="mp-btn primary" id="pickCamera">${isPhoto ? '📸 Take photo' : '🎥 Record video'}</button>
      </div>
      <input type="file" id="cFileGallery" accept="${accept}" hidden>
      <input type="file" id="cFileCamera" accept="${accept}" capture="environment" hidden>
    </div>`;
}
function previewMedia(c) {
  if (c.mediaType === 'video') return `<div class="media-preview"><video src="${esc(c.media)}" controls style="width:100%"></video></div>`;
  if (c.mediaType === 'audio') return `<div class="media-preview" style="padding:12px"><audio src="${esc(c.media)}" controls style="width:100%"></audio></div>`;
  return `<div class="media-preview"><img src="${esc(c.media)}" alt=""></div>`;
}
function voiceUI(c) {
  return `<div class="rec" id="recBox">
    <button class="ping-btn" id="recBtn" style="width:84px;height:84px;font-size:34px;animation:none">🎙️</button>
    <div class="time" id="recTime">00:00</div>
    <div class="muted" style="font-size:12px">tap to record, tap again to stop</div>
  </div>`;
}
function wireFileInput(id, tab) {
  const inp = $(id); if (!inp) return;
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    await uploadPending(f, tab);
    paintCompose();
  });
}
function wireMediaInput(tab) {
  wireFileInput('cFileGallery', tab);
  wireFileInput('cFileCamera', tab);
  const g = $('pickGallery'), c = $('pickCamera');
  if (g) g.onclick = () => $('cFileGallery').click();
  if (c) c.onclick = () => $('cFileCamera').click();
}
async function sbUpload(file) {
  // Upload straight from the phone to Supabase Storage (bypasses Vercel's 4.5 MB function limit).
  const byMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav' };
  const ext = (String(file.name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || byMime[file.type] || 'bin';
  const safeRoom = String(state.room).replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const path = `${safeRoom}/${crypto.randomUUID()}.${ext}`;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${path}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
      'Content-Type': file.type || 'application/octet-stream',
      'x-upsert': 'false'
    },
    body: file
  });
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try { const d = await r.json(); msg = d.message || d.error || msg; } catch {}
    throw new Error(msg);
  }
  return { url: `${SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${path}`, mime: file.type, size: file.size };
}
async function uploadPending(file, type) {
  try {
    let d;
    if (useSupabase) {
      d = await sbUpload(file);
    } else {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/api/upload?room=' + encodeURIComponent(state.room), { method: 'POST', body: fd });
      d = await r.json();
      if (!r.ok) throw new Error(d.error || 'upload failed');
    }
    const mediaType = type === 'voice' ? 'audio' : type === 'video' ? 'video' : 'image';
    state.compose.media = d.url; state.compose.mediaType = mediaType; state.compose.mime = d.mime;
    toast('Uploaded ✔');
  } catch (e) { errbar('Upload failed: ' + e.message); }
}

/* voice recording */
let rec = null, recChunks = [], recTimer = null, recStart = 0;
function wireVoice() {
  const btn = $('recBtn'); if (!btn) return;
  btn.onclick = async () => {
    if (rec && rec.state === 'recording') { rec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recChunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        clearInterval(recTimer);
        const blob = new Blob(recChunks, { type: rec.mimeType || 'audio/webm' });
        const f = new File([blob], 'voice.' + (rec.mimeType.includes('ogg') ? 'ogg' : 'webm'), { type: blob.type });
        state.compose.duration = Math.round((Date.now() - recStart) / 1000);
        await uploadPending(f, 'voice');
        paintCompose();
      };
      rec.start();
      recStart = Date.now();
      btn.style.background = '#ff3b3b'; btn.textContent = '■';
      recTimer = setInterval(() => {
        const s = Math.floor((Date.now() - recStart) / 1000);
        const t = $('recTime'); if (t) t.textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
      }, 500);
    } catch (e) { errbar('Mic access needed to record: ' + e.message); }
  };
}
function stopRec() { try { if (rec && rec.state === 'recording') rec.stop(); } catch {} clearInterval(recTimer); }

async function submitCompose() {
  const c = state.compose; if (!c) return;
  const happened_on = ($('cDate') && $('cDate').value) || todayStr();
  if (c.tab === 'message' || c.tab === 'note') {
    const text = (($('cText') && $('cText').value) || '').trim();
    if (!text && !c.media) { errbar('Write something first 💕'); return; }
    try { await api('POST', '/api/items', { type: c.tab, from: ME(), text, happened_on }); closeCompose(); toast('Saved 💗'); }
    catch (e) { errbar(e.message); }
  } else {
    if (!c.media) { errbar('Add a ' + c.tab + ' first'); return; }
    const caption = (($('cCap') && $('cCap').value) || '').trim();
    try {
      await api('POST', '/api/items', {
        type: c.tab, from: ME(), caption,
        media: c.media, mediaType: c.mediaType, mime: c.mime, duration: c.duration || null, happened_on
      });
      closeCompose(); toast('Shared 💗');
    } catch (e) { errbar(e.message); }
  }
}

/* ── viewer ─────────────────────────────────────────────── */
function openViewerById(id) { const it = state.items.find(i => i.id === id); if (it) openViewer(it); }
let viewerItem = null;
function openViewer(it) {
  viewerItem = it;
  const stage = $('viewerStage'); stage.innerHTML = '';
  const wrap = elFrom(`<div style="display:flex;flex-direction:column;align-items:center;gap:12px"></div>`);
  if (it.type === 'video') wrap.appendChild(elFrom(`<video src="${esc(it.media)}" controls autoplay style="max-width:100%"></video>`));
  else if (it.type === 'voice') wrap.appendChild(elFrom(`<audio src="${esc(it.media)}" controls autoplay style="width:min(90vw,420px)"></audio>`));
  else if (it.type === 'photo') wrap.appendChild(elFrom(`<img src="${esc(it.media)}" alt="">`));
  else wrap.appendChild(elFrom(`<div class="card" style="max-width:420px;white-space:pre-wrap;font-size:15px;line-height:1.5">${esc(it.text || it.caption || '')}</div>`));
  const cap = (it.caption || '').trim();
  if (cap && it.type !== 'note' && it.type !== 'message') wrap.appendChild(elFrom(`<div class="viewer-cap">${esc(cap)}</div>`));
  stage.appendChild(wrap);
  $('viewer').hidden = false;
}
$('viewerX').onclick = () => { $('viewer').hidden = true; };
$('viewerShare').onclick = async () => {
  const it = viewerItem; if (!it) return;
  try {
    if (navigator.share) await navigator.share({ title: 'LoveHub 💗', text: it.caption || it.text || '', url: it.media || location.href });
    else if (navigator.clipboard) { await navigator.clipboard.writeText(it.media || location.href); toast('Link copied 🔗'); }
    else toast('Sharing is not supported here 💔');
  } catch (e) {}
};
$('viewer').addEventListener('click', e => { if (e.target.id === 'viewer') $('viewer').hidden = true; });

async function delItem(id) {
  if (!confirm('Delete this?')) return;
  try { await api('DELETE', '/api/items/' + id); toast('Deleted'); } catch (e) { errbar(e.message); }
}

/* ── theme, search, install ─────────────────────────────── */
function paintThemeBtn() { const b = $('themeBtn'); if (b) b.textContent = document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙'; }
function toggleTheme() {
  const dark = document.documentElement.dataset.theme !== 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  localStorage.setItem('lh.theme', dark ? 'dark' : 'light');
  paintThemeBtn(); buzz(12);
}
function installApp() {
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall.userChoice.finally(() => { deferredInstall = null; }); return; }
  toast('If LoveHub is not installed yet: tap your browser menu ⋮ → “Install app” — on iPhone: Share → Add to Home Screen 📲');
}
function closeModalSheet() { $('modal').hidden = true; $('modalMask').hidden = true; }
function openSearch() {
  const m = $('modal');
  m.innerHTML = `<div class="sheet-head"><h2>🔍 Search memories</h2><button class="x" id="searchX" aria-label="Close">✕</button></div>
    <div class="search-box"><input id="searchInput" type="search" placeholder="Search messages, photos, notes…" autocomplete="off"></div>
    <div class="search-results" id="searchResults"><p class="muted center" style="padding:16px">Type to search everything 💗</p></div>`;
  $('modalMask').hidden = false; m.hidden = false;
  $('searchX').onclick = closeModalSheet;
  const inp = $('searchInput');
  inp.addEventListener('input', () => paintSearchResults(inp.value.trim().toLowerCase()));
  setTimeout(() => inp.focus(), 80);
}
function paintSearchResults(q) {
  const box = $('searchResults'); if (!box) return;
  if (!q) { box.innerHTML = '<p class="muted center" style="padding:16px">Type to search everything 💗</p>'; return; }
  const res = state.items.filter(it => (it.text || '').toLowerCase().includes(q) || (it.caption || '').toLowerCase().includes(q)).sort((a, b) => b.created_at - a.created_at).slice(0, 30);
  box.innerHTML = res.length
    ? res.map(it => `<button type="button" class="sr-row" data-sr="${it.id}"><span class="sr-ic">${typeIcon(it.type)}</span><span class="sr-body"><span class="sr-txt">${esc(previewOf(it))}</span><span class="sr-meta">${esc(NAME(it.from))} · ${fmtDay(it.created_at)} · ${fmtTime(it.created_at)}</span></span></button>`).join('')
    : '<p class="muted center" style="padding:16px">Nothing found 💔</p>';
  box.querySelectorAll('[data-sr]').forEach(b => b.onclick = () => jumpToItem(b.dataset.sr));
}
function jumpToItem(id) {
  const it = state.items.find(i => i.id === id); if (!it) return;
  closeModalSheet();
  if (it.type === 'photo' || it.type === 'video') { openViewer(it); return; }
  goView(it.type === 'note' ? 'timeline' : 'chat');
  setTimeout(() => {
    const el = document.querySelector('[data-mid="' + id + '"]');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1900); }
  }, 90);
}
$('themeBtn').addEventListener('click', toggleTheme);
$('searchBtn').addEventListener('click', openSearch);
$('modalMask').addEventListener('click', closeModalSheet);
paintThemeBtn();

/* ── nav / fab ──────────────────────────────────────────── */
document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => goView(b.dataset.go)));
function goView(v) {
  state.view = v; if (v !== 'more') state.moreSub = null;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('on', b.dataset.go === v));
  ['home', 'timeline', 'chat', 'more'].forEach(n => { $('view-' + n).hidden = n !== v; });
  document.body.classList.toggle('chat-on', v === 'chat');
  if (v === 'chat') { localStorage.setItem(CHAT_SEEN_KEY, String(Date.now())); paintChatBadge(); }
  renderCurrent();
}
$('fab').addEventListener('click', () => openCompose('message'));
$('settingsBtn').addEventListener('click', () => { state.view = 'more'; state.moreSub = 'profile'; goView('more'); });
$('presenceBtn').addEventListener('click', () => toast(state.presence[OTHER(ME())] ? NAME(OTHER(ME())) + ' is online 💚' : NAME(OTHER(ME())) + ' is offline'));

/* ── floating hearts (delight) ───────────────────────────── */
function startAmbientHearts() {
  if (reducedMotion()) return;
  const layer = $('floatLayer');
  if (!layer || layer.dataset.on) return;
  layer.dataset.on = '1';
  const glyphs = ['💗', '💖', '💕', '🌸', '✨'];
  setInterval(() => {
    if (document.hidden || layer.childElementCount > 22) return;
    const s = document.createElement('span');
    s.className = 'hfloat';
    s.textContent = glyphs[Math.floor(Math.random() * glyphs.length)];
    s.style.left = (Math.random() * 96) + 'vw';
    s.style.fontSize = (12 + Math.random() * 16) + 'px';
    s.style.animationDuration = (7 + Math.random() * 6) + 's';
    s.style.opacity = (0.35 + Math.random() * 0.45).toFixed(2);
    layer.appendChild(s);
    setTimeout(() => s.remove(), 14000);
  }, 1300);
}
function floatHearts() {
  for (let i = 0; i < 14; i++) {
    const h = elFrom(`<div style="position:fixed;left:${30 + Math.random() * 40}%;bottom:80px;font-size:${16 + Math.random() * 18}px;pointer-events:none;z-index:85">💗</div>`);
    document.body.appendChild(h);
    const dx = (Math.random() - 0.5) * 120, dy = -(120 + Math.random() * 160);
    h.animate([{ transform: 'translate(0,0) scale(.6)', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(1.1)`, opacity: 0 }], { duration: 1400 + Math.random() * 800, easing: 'ease-out' });
    setTimeout(() => h.remove(), 2300);
  }
}

/* ── PWA: register service worker (installable + offline shell) ── */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* no SW, still works online */ });
  });
}

/* ── go ─────────────────────────────────────────────────── */
boot();
