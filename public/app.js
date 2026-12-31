/* ════════════════════════════════════════════════════════════
   Babiii 2.0 — frontend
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
    if (lhSwReload) return;
    try {
      const ta = document.getElementById('chatText');
      if ((ta && ta.value.trim()) || state.compose) return; // never blink-reload mid-message
    } catch {}
    lhSwReload = true; location.reload();
  });
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'pushsubscriptionchange' && state.room && state.who) subscribePush().catch(() => {});
  });
}

/* ── feel & links ────────────────────────────────────────── */
const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} };
/* light theme only — clear any dark-mode choice saved by an older version */
delete document.documentElement.dataset.theme;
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
const manilaDay = ts => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts)); } catch { return new Date(ts).toISOString().slice(0, 10); } };
const numDayStr = n => new Date(n * 86400000).toISOString().slice(0, 10);
const saverOn = () => { try { return localStorage.getItem('lh.saver') === '1'; } catch { return false; } };
const fmtBytes = b => { b = Number(b) || 0; if (b < 1024) return b + ' B'; const u = ['KB', 'MB', 'GB']; let i = -1; do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1); return b.toFixed(b >= 10 ? 0 : 1) + ' ' + u[i]; };
const pad = n => String(n).padStart(2, '0');
const fmtClock = s => { s = Math.max(0, Math.round(Number(s) || 0)); return Math.floor(s / 60) + ':' + pad(s % 60); };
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
  seen: { him: 0, her: 0 },
  itemsComplete: true,
  view: 'chat',
  moreSub: null,
  tlMode: 'timeline', // or 'story'
  tlTag: null, dayCalOff: 0,
  accentSel: (() => { try { return localStorage.getItem('lh.accent') || 'rose'; } catch { return 'rose'; } })(),
  textSizeSel: (() => { try { return localStorage.getItem('lh.textSize') || 'm'; } catch { return 'm'; } })(),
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
const ITEM_PAGE_SIZE = 250;
const APP_VERSION = 'v77';
window.__lhVersion = APP_VERSION;
try { document.documentElement.dataset.mf = String(new Date().getMonth()); } catch {}
try { if (localStorage.getItem('lh.theme') === 'evening') { document.documentElement.dataset.theme = 'evening'; const mt = document.querySelector('meta[name="theme-color"]'); if (mt) mt.content = '#221830'; } } catch {}
try { const cb0 = localStorage.getItem('lh.chatBg'); if (cb0) document.body.dataset.chatbg = cb0; } catch {}
const useSupabase = new URLSearchParams(location.search).get('backend') !== 'local';
/* Every request is time-boxed so a stalled network can never trap the app
   on the boot splash — failures become catchable errors instead. */
async function fetchTimeout(url, opt = {}, ms = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opt, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

async function api(method, path, body, form = false) {
  if (useSupabase && path.startsWith('/api/')) return sbApi(method, path, body);
  let url = path + (path.includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(state.room);
  const opt = { method, headers: {} };
  if (form) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetchTimeout(url, opt, 20000);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}

/* ── Supabase adapter: translates the existing /api/* calls ── */
const SB_TOKENS_KEY = 'lh.sbTokens';
const getTokens = () => { try { return JSON.parse(localStorage.getItem(SB_TOKENS_KEY) || 'null'); } catch { return null; } };
const setTokens = t => { try { t ? localStorage.setItem(SB_TOKENS_KEY, JSON.stringify(t)) : localStorage.removeItem(SB_TOKENS_KEY); } catch {} };
const sbBearer = () => { const t = getTokens(); return t && t.access_token ? t.access_token : SUPABASE_ANON_KEY; };
let refreshInFlight = null;
/* Single-flight refresh: parallel 401s share ONE refresh instead of racing
   the rotating refresh token (which caused reload blinking). */
async function sbRefresh() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const t = getTokens(); if (!t || !t.refresh_token) return false;
    try {
      const r = await fetchTimeout(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: t.refresh_token }) }, 10000);
      if (!r.ok) return false;
      const d = await r.json();
      setTokens({ access_token: d.access_token, refresh_token: d.refresh_token, exp: Date.now() + (d.expires_in || 3600) * 1000 });
      return true;
    } catch { return false; }
  })();
  try { return await refreshInFlight; } finally { refreshInFlight = null; }
}
async function sbUnlock(who, pin) {
  const enteredPin = String(pin || '').trim();
  if (!enteredPin) throw new Error('unlock 400');
  const r = await fetchTimeout(SUPABASE_URL + '/functions/v1/unlock', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: enteredPin, room: OUR_ROOM, who }) }, 15000);
  if (!r.ok) throw new Error('unlock ' + r.status);
  const d = await r.json();
  setTokens({ access_token: d.access_token, refresh_token: d.refresh_token, exp: Date.now() + (d.expires_in || 3600) * 1000 });
}
function notifyPush(kind, to) {
  if (!useSupabase || !state.room || !state.who) return;
  fetchTimeout(SUPABASE_URL + '/functions/v1/notify', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + sbBearer(), 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, from: state.who, room: state.room, ...(to ? { to } : {}) }) }, 10000).catch(() => {});
}
async function sbFetch(path, opt = {}, _retried = false) {
  const r = await fetchTimeout(SUPABASE_URL + '/rest/v1/' + path, {
    method: opt.method || 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + sbBearer(),
      'Content-Type': 'application/json',
      ...(opt.prefer ? { Prefer: opt.prefer } : {})
    },
    body: opt.body === undefined ? undefined : JSON.stringify(opt.body)
  }, 15000);
  if (r.status === 401 && !_retried && getTokens()) {
    if (await sbRefresh()) return sbFetch(path, opt, true);
    setTokens(null);
    localStorage.removeItem('lh.unlocked');
    if (!window.__lhSessionReload) { window.__lhSessionReload = true; location.reload(); }
    throw new Error('Session expired — signing you back in…');
  }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) {
    const msg = (data && (data.message || data.error_description || data.error)) || text || ('HTTP ' + r.status);
    throw new Error(msg);
  }
  return data;
}

/* ── signed media URLs (private bucket) ──────────────────── */
let signedMap = {};
try { signedMap = JSON.parse(localStorage.getItem('lh.signedMap.v1') || '{}') || {}; } catch { signedMap = {}; }
function saveSignedMap() {
  try {
    const keys = Object.keys(signedMap);
    if (keys.length > 800) keys.slice(0, keys.length - 800).forEach(k => delete signedMap[k]);
    localStorage.setItem('lh.signedMap.v1', JSON.stringify(signedMap));
  } catch {}
}
const mediaPathOf = m => {
  if (!m || !useSupabase) return m;
  const i = String(m).indexOf('/lovecount-media/');
  if (i >= 0) return decodeURIComponent(String(m).slice(i + '/lovecount-media/'.length).split('?')[0]);
  return m;
};
const publicObjectUrl = p => SUPABASE_URL + '/storage/v1/object/public/' + MEDIA_BUCKET + '/' + String(p).split('/').map(encodeURIComponent).join('/');
const mediaUrlOf = m => {
  if (!m) return m;
  const p = mediaPathOf(m);
  // The media bucket is public (exact-path access), so storage paths
  // load directly. Signed URLs are retired: bucket policy rejected
  // their loads, which stranded photos as tiles (see v39).
  if (useSupabase && p && !/^https?:\/\//i.test(String(p)) && !String(p).startsWith('blob:') && !String(p).startsWith('data:') && !String(p).startsWith('/')) {
    return publicObjectUrl(p);
  }
  return m;
};
/* Image-load watchdog: a signed link that fails in <img> retries once on the
   direct link, and every failure is logged (photo path only, no tokens) so
   Profile → Copy diagnostics can show exactly which photo/link type broke. */
document.addEventListener('error', e => {
  const t = e.target;
  if (!t) return;
  if (t.tagName === 'AUDIO' || t.tagName === 'VIDEO') {
    const msrc = t.getAttribute('src') || '';
    const mi = msrc.indexOf('/lovecount-media/');
    if (mi < 0) return;
    let mp = null;
    try { mp = decodeURIComponent(msrc.slice(mi + '/lovecount-media/'.length).split('?')[0]); } catch { mp = null; }
    if (!mp) return;
    logErr('media load failed: ' + mp);
    return;
  }
  if (t.tagName !== 'IMG') return;
  const src = t.getAttribute('src') || '';
  const i = src.indexOf('/lovecount-media/');
  if (i < 0) return;
  let p = null;
  try { p = decodeURIComponent(src.slice(i + '/lovecount-media/'.length).split('?')[0]); } catch { p = null; }
  if (!p) return;
  const avBox = t.closest && t.closest('.avatar');
  if (avBox) {
    t.remove(); // reveal the initial-letter fallback behind the photo
    logErr('avatar load failed: ' + p);
    return;
  }
  delete signedMap[p];
  saveSignedMap();
  imgPlaceholder(t, p);
  scheduleSignRetry();
  logErr('img load failed: ' + p);
}, true);
/* MediaRecorder WebM files often report duration=Infinity (player stuck at
   0:00 / bogus totals like 1:00:00). Seeking far past the end forces the
   browser to compute the real duration, then we rewind — every player
   benefits, including voice notes recorded before this fix. */
document.addEventListener('loadedmetadata', e => {
  const a = e.target;
  if (!a || a.tagName !== 'AUDIO' || a.dataset.durFixed) return;
  if (Number.isFinite(a.duration)) return;
  a.dataset.durFixed = '1';
  const onDur = () => {
    a.removeEventListener('durationchange', onDur);
    if (Number.isFinite(a.duration) && a.currentTime > 0) { try { a.currentTime = 0; } catch {} }
  };
  a.addEventListener('durationchange', onDur);
  try { a.currentTime = 1e7; } catch { a.removeEventListener('durationchange', onDur); }
}, true);
function imgPlaceholder(t, pth) {
  try {
    const d = document.createElement('div');
    d.className = (t.className || '') + ' img-ph';
    if (t.getAttribute('style')) d.setAttribute('style', t.getAttribute('style'));
    if (t.dataset.mp) d.dataset.mp = t.dataset.mp;
    else if (pth) d.dataset.mp = pth;
    if (t.dataset.open) d.dataset.open = t.dataset.open;
    d.setAttribute('role', 'img');
    d.setAttribute('aria-label', 'Photo');
    d.innerHTML = ic('image', 'img-ph-ic');
    t.replaceWith(d);
  } catch {}
}
let __signRetryAt = 0;
function scheduleSignRetry() {
  const now = Date.now();
  if (now - __signRetryAt < 30000) return;
  __signRetryAt = now;
  fixBrokenImgs();
  repairPlaceholders();
}
/* Self-healing sweeper: converts placeholder tiles back into real
   photos at their direct public URLs whenever a load failure strands
   one. Runs on every poll tick, on tab return, and from the image
   watchdog, throttled per path so a genuinely offline/missing photo
   retries at most every 30s instead of hammering. */
let __phTryAt = {};
function repairPlaceholders() {
  const tiles = [...document.querySelectorAll('.img-ph[data-mp]')];
  if (!tiles.length) return;
  const now = Date.now();
  const due = tiles.filter(el => now - (__phTryAt[el.dataset.mp] || 0) >= 30000);
  if (!due.length) return;
  due.forEach(el => { __phTryAt[el.dataset.mp] = now; });
  fixBrokenImgs();
}
/* Convert any placeholder tiles (home recent, timeline, chat, viewer —
   hidden views included) back into real images at their direct public
   URLs (the bucket is public; exact-path access). Live <img> elements
   are never re-pointed: a working public load must stay working. */
function fixBrokenImgs() {
  document.querySelectorAll('.img-ph[data-mp]').forEach(el => {
    const img = document.createElement('img');
    img.className = el.className.replace(' img-ph', '');
    if (el.getAttribute('style')) img.setAttribute('style', el.getAttribute('style'));
    if (el.dataset.open) img.dataset.open = el.dataset.open;
    img.dataset.mp = el.dataset.mp;
    img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.src = publicObjectUrl(el.dataset.mp);
    el.replaceWith(img);
  });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) repairPlaceholders(); });

document.addEventListener('load', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG') t.classList.remove('img-dead');
}, true);
async function signMediaPaths(paths, _retried = false, force = false) {
  /* Retired (v39): the media bucket is public, so storage paths load
     via direct public URLs (see mediaUrlOf). Signed-URL loads were
     rejected by bucket policy and stranded photos as tiles. Kept as
     a no-op so every existing caller stays untouched. */
  return 0;
}
async function collectAndSign() {
  if (!useSupabase) return 0;
  const paths = [];
  state.items.forEach(it => { if (it.media) paths.push(mediaPathOf(it.media)); if (it.thumb) paths.push(mediaPathOf(it.thumb)); });
  const r = state.roomObj || {};
  if (r.avatarHim) paths.push(mediaPathOf(r.avatarHim));
  if (r.cover) paths.push(mediaPathOf(r.cover));
  if (r.avatarHer) paths.push(mediaPathOf(r.avatarHer));
  return signMediaPaths(paths);
}

/* ── on-phone cache (instant open, offline reading) ─────── */
const CACHE_KEY = 'lh.cache.v1';
function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ roomObj: state.roomObj, items: state.items, moods: state.moods, plans: state.plans, itemsComplete: state.itemsComplete, ts: Date.now() })); } catch {}
}
function hydrateCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (c && c.roomObj && c.roomObj.code === state.room) {
      state.roomObj = c.roomObj; state.items = c.items || []; state.moods = c.moods || []; state.plans = c.plans || []; state.itemsComplete = c.itemsComplete !== false;
      collectAndSign().then(n => { if (n > 0) { try { renderCurrent(); } catch {} } }).catch(() => {});
      return true;
    }
  } catch {}
  return false;
}

/* ── offline outbox: queued posts retry when back online ── */
const OUTBOX_KEY = 'lh.outbox';
const loadOutbox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; } };
const saveOutbox = q => { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(q.slice(0, 20))); } catch {} };
function enqueueItem(body) { const q = loadOutbox(); q.push({ kind: 'item', body, ts: Date.now() }); saveOutbox(q); refreshOutboxPill(); }
function refreshOutboxPill() {
  const p = $('outboxPill'); if (!p) return;
  const n = loadOutbox().length;
  p.hidden = n === 0;
  if (n) p.textContent = n + ' waiting to send — will go when signal returns ';
}
let outboxBusy = false;
async function processOutbox() {
  if (outboxBusy || !state.room || !state.who) return;
  outboxBusy = true;
  try {
    let q = loadOutbox(); let sent = 0;
    for (const job of [...q]) {
      try { await api('POST', '/api/items', job.body); q = q.filter(x => x !== job); sent++;
        const bt = job.body && job.body.type;
        if (!(job.body && String(job.body.caption || '').startsWith('lh.sched::'))) { try { notifyPush(bt === 'photo' || bt === 'video' || bt === 'voice' ? bt : 'message'); } catch {} } }
      catch { break; }
    }
    saveOutbox(q); refreshOutboxPill();
    if (sent) { toast('Sent ' + sent + ' queued message' + (sent > 1 ? 's' : '') + ' '); pollOnce(); }
  } finally { outboxBusy = false; }
}
window.addEventListener('online', () => setTimeout(processOutbox, 700));

/* ── error log (copyable diagnostics from Profile) ──────── */
const ERR_KEY = 'lh.errlog';
function logErr(msg) {
  try {
    const a = JSON.parse(localStorage.getItem(ERR_KEY) || '[]');
    a.unshift({ ts: new Date().toISOString(), msg: String(msg && msg.message ? msg.message : msg).slice(0, 300) });
    localStorage.setItem(ERR_KEY, JSON.stringify(a.slice(0, 20)));
  } catch {}
}
window.addEventListener('error', e => logErr(e.message || 'error'));
document.addEventListener('contextmenu', e => {
  const t = e.target;
  if (t && t.closest && (t.closest('img, video') || t.closest('.chat-scroll, .tl-item, .viewer, .avatar'))) e.preventDefault();
});
window.addEventListener('unhandledrejection', e => logErr(e.reason || 'promise rejected'));
document.addEventListener('click', e => {
  const b = e.target.closest('[data-vspeed]'); if (!b) return;
  const wrap = b.closest('.bubble, .tl-card, .voice-row');
  const au = wrap && wrap.querySelector('audio'); if (!au) return;
  const rates = [1, 1.5, 2];
  const cur = rates.includes(au.playbackRate) ? au.playbackRate : 1;
  const nx = rates[(rates.indexOf(cur) + 1) % rates.length];
  au.playbackRate = nx; b.textContent = rateLabel(nx);
  try { localStorage.setItem('lh.voiceRate', String(nx)); } catch {}
  buzz(8);
});
document.addEventListener('play', e => {
  const t = e.target;
  if (!t || t.tagName !== 'AUDIO') return;
  const r = voiceRate();
  if (Math.abs((t.playbackRate || 1) - r) > 0.01) t.playbackRate = r;
  const wrap = t.closest('.bubble, .tl-card');
  const btn = wrap && wrap.querySelector('[data-vspeed]');
  if (btn) btn.textContent = rateLabel(r);
}, true);
const sbTs = v => (v == null ? null : Date.parse(v) || null);
const roomFromRow = r => ({ code: r.code, start: r.start, createdBy: r.created_by, createdAt: sbTs(r.created_at), nameHim: r.name_him, nameHer: r.name_her, avatarHim: r.avatar_him || null, avatarHer: r.avatar_her || null, cover: r.cover || null });
const parseReaction = v => { if (!v) return {}; if (typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch { return {}; } };
const parseReply = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const itemFromRow = r => ({ id: r.id, room: r.room_code, type: r.type, from: r.from_who, text: r.text || '', caption: r.caption || '', media: r.media, mediaType: r.media_type, mime: r.mime, duration: r.duration, happened_on: r.happened_on, reaction: parseReaction(r.reaction), reply: parseReply(r.reply), thumb: r.thumb || null, fav: !!r.fav, place: r.place || '', updated_at: sbTs(r.updated_at), created_at: sbTs(r.created_at) });
const moodFromRow = r => ({ id: r.id, who: r.who, emoji: r.emoji, note: r.note, at: sbTs(r.at) });
const pingFromRow = r => ({ id: r.id, from: r.from_who, at: sbTs(r.at) });
const sanitizeRepeat = r => (r === 'monthly' || r === 'yearly') ? r : 'none';
const planFromRow = r => ({ id: r.id, room: r.room_code, kind: r.kind, title: r.title, note: r.note, by: r.by_who, done: r.done, at: sbTs(r.at), checklist: Array.isArray(r.checklist) ? r.checklist : [], repeat: sanitizeRepeat(r.repeat) });
const sanitizeChecklist = cl => (Array.isArray(cl) ? cl : []).slice(0, 60).map(x => ({ t: String((x && x.t) || '').slice(0, 120), d: !!(x && x.d) })).filter(x => x.t);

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
      if (body.avatarHim !== undefined) row.avatar_him = body.avatarHim || null;
      if (body.avatarHer !== undefined) row.avatar_her = body.avatarHer || null;
      if (body.cover !== undefined) row.cover = body.cover || null;
      const rows = await sbFetch('rooms?on_conflict=code', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates,' + RET });
      return { room: roomFromRow(rows[0]) };
    }
  }

  if (resource === 'items') {
    if (method === 'GET' && id) {
      const rows = await sbFetch(`items?id=eq.${encodeURIComponent(id)}&room_code=eq.${q}&select=*`);
      if (!rows.length) throw new Error('Not found.');
      return { item: itemFromRow(rows[0]) };
    }
    if (method === 'GET') {
      const params = new URLSearchParams((path.split('?')[1] || ''));
      const since = params.get('since');
      if (since) {
        const rows = await sbFetch(`items?room_code=eq.${q}&updated_at=gte.${encodeURIComponent(since)}&order=updated_at.asc&select=*`);
        return { items: rows.map(itemFromRow), hasMore: false };
      }
      let limit = parseInt(params.get('limit') || String(ITEM_PAGE_SIZE), 10);
      if (!Number.isFinite(limit)) limit = ITEM_PAGE_SIZE;
      limit = Math.max(1, Math.min(500, limit));
      const before = params.get('before');
      let query = `items?room_code=eq.${q}`;
      if (before && !isNaN(Date.parse(before))) query += `&created_at=lt.${encodeURIComponent(before)}`;
      query += `&order=created_at.desc,id.desc&limit=${limit + 1}&select=*`;
      const rows = await sbFetch(query);
      return { items: rows.slice(0, limit).map(itemFromRow), hasMore: rows.length > limit };
    }
    if (method === 'POST') {
      const b = body || {};
      const type = ['message', 'photo', 'video', 'voice', 'note', 'letter', 'poll'].includes(b.type) ? b.type : 'message';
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
        thumb: b.thumb || null,
        place: b.place ? String(b.place).slice(0, 80) : null,
        fav: !!b.fav,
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
      if (b.fav !== undefined) patch.fav = !!b.fav;
      if (b.place !== undefined) patch.place = b.place ? String(b.place).slice(0, 80) : null;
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
      const rows = await sbFetch('moods', { method: 'POST', body: { room_code: roomCode, who: body.who, emoji: (body.emoji || '').slice(0, 32), note: (body.note || '').slice(0, 200) }, prefer: RET });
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
        by_who: b.by === 'him' || b.by === 'her' ? b.by : null,
        checklist: sanitizeChecklist(b.checklist),
        repeat: sanitizeRepeat(b.repeat),
        at: b.at != null ? (() => { const d = new Date(typeof b.at === 'number' ? b.at : Date.parse(b.at)); return isNaN(d) ? null : d.toISOString(); })() : null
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
      if (Array.isArray(body.checklist)) patch.checklist = sanitizeChecklist(body.checklist);
      if (body.repeat != null) patch.repeat = sanitizeRepeat(body.repeat);
      if (body.at != null) { const d = new Date(typeof body.at === 'number' ? body.at : Date.parse(body.at)); patch.at = isNaN(d) ? null : d.toISOString(); }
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
const mySeenStamp = () => { const ts = state.seen && state.seen[state.who]; return ts ? new Date(ts).toISOString() : undefined; };
async function heartbeat() {
  if (!useSupabase || !state.room || !state.who) return;
  try {
    await sbFetch('presence?on_conflict=room_code,who', {
      method: 'POST',
      body: { room_code: state.room, who: state.who, last_seen: new Date().toISOString(), typing: typingOn, seen_at: mySeenStamp() },
      prefer: 'resolution=merge-duplicates'
    });
  } catch {}
}
async function fetchPresence() {
  const rows = await sbFetch(`presence?room_code=eq.${encodeURIComponent(state.room)}&select=*`);
  const now = Date.now(), p = { him: false, her: false }, t = { him: false, her: false };
  rows.forEach(r => { if (Date.parse(r.last_seen) > now - 45000) { p[r.who] = true; t[r.who] = !!r.typing; } });
  const sn = { him: 0, her: 0 };
  rows.forEach(r => { if (r.seen_at) sn[r.who] = Date.parse(r.seen_at) || 0; });
  state.seen = sn;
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
    if (useSupabase) await sbFetch('presence?on_conflict=room_code,who', { method: 'POST', body: { room_code: state.room, who: state.who, last_seen: new Date().toISOString(), typing: v, seen_at: mySeenStamp() }, prefer: 'resolution=merge-duplicates' });
    else await api('POST', '/api/typing', { who: state.who, typing: v });
  } catch {}
}
function paintTypingRow() {
  const row = $('typingRow'); if (!row) return;
  const other = OTHER(ME());
  const on = !!(state.typing && state.typing[other]);
  row.hidden = !on || state.view !== 'chat';
  if (on) { const av = $('typingAvatar'); if (av) av.innerHTML = avatarHtml(other); }
}
let seenWriteAt = 0;
async function markSeen() {
  if (!state.room || !state.who || state.view !== 'chat') return;
  const other = OTHER(ME());
  const lastPartner = state.items.filter(i => i.from === other && ['message', 'photo', 'video', 'voice', 'poll'].includes(i.type)).reduce((m, i) => Math.max(m, i.created_at || 0), 0);
  if (!lastPartner || lastPartner <= seenWriteAt) return;
  seenWriteAt = Date.now();
  try {
    if (useSupabase) await sbFetch('presence?on_conflict=room_code,who', { method: 'POST', body: { room_code: state.room, who: state.who, last_seen: new Date().toISOString(), typing: typingOn, seen_at: new Date(seenWriteAt).toISOString() }, prefer: 'resolution=merge-duplicates' });
    else await api('POST', '/api/seen', { who: state.who, ts: seenWriteAt });
  } catch {}
}
function paintSeen() {
  const el = $('seenLabel'); if (!el) return;
  const other = OTHER(ME());
  el.hidden = !(((state.seen && state.seen[other]) || 0) >= Number(el.dataset.ts || 0));
}
let lastSyncTs = 0, lastFullSync = 0;
async function pollOnce() {
  pageFetchStartedAt = Date.now();
  try {
    const fullSync = !lastSyncTs || Date.now() - lastFullSync > 300000;
    const since = fullSync ? null : new Date(lastSyncTs - 120000).toISOString();
    const itemsPath = since ? '/api/items?since=' + encodeURIComponent(since) : '/api/items?limit=' + ITEM_PAGE_SIZE;
    const [itemsR, moodsR, plansR, pingsR] = await Promise.all([
      api('GET', itemsPath), api('GET', '/api/moods'), api('GET', '/api/plans'), api('GET', '/api/pings')
    ]);
    const presence = await fetchPresence().catch(() => null);
    if (presence) { state.presence = presence; paintPresence(); }

    const knownBefore = new Set(knownItemIds);
    const prevById = new Map(state.items.map(i => [i.id, i]));
    const prevCount = state.items.length;
    const sig = i => [i.type, i.text, i.caption, i.media, i.thumb, JSON.stringify(i.reaction || {}), JSON.stringify(i.reply || null), i.fav ? 1 : 0].join('|');
    let fresh = [];
    if (fullSync) {
      fresh = itemsR.items.filter(i => !knownBefore.has(i.id));
      mergeItems(itemsR.items, 'page');
      if (itemsR.hasMore === false || itemsR.hasMore === undefined) state.itemsComplete = true;
      lastFullSync = Date.now();
    } else if (itemsR.items.length) {
      fresh = itemsR.items.filter(i => !knownBefore.has(i.id));
      mergeItems(itemsR.items, 'merge');
    }
    lastSyncTs = Date.now();
    // Blink fix: repaint ONLY when something genuinely changed (new, edited,
    // reacted-to, or deleted). The 2-minute overlap window alone must not
    // rebuild the screen every 5 seconds.
    const itemsChanged = fresh.length > 0 || state.items.length !== prevCount ||
      itemsR.items.some(i => { const prev = prevById.get(i.id); return prev && sig(prev) !== sig(i); });
    if (itemsChanged) {
      fresh.slice().reverse().forEach(it => {
        if (it.from !== ME()) {
          const label = { message: 'sent a message', photo: 'shared a photo', video: 'shared a video', voice: 'sent a voice note', note: 'wrote a love note' }[it.type] || 'added something';
          toast(' ' + NAME(it.from) + ' ' + label);
        }
      });
      knownItemIds = new Set(state.items.map(i => i.id));
      // A brand-new message slides the view to it: she should never have to
      // scroll down to find what just arrived. (Reactions/edits keep place.)
      if (fresh.length && state.view === 'chat') pendingChatBottom = true;
      renderCurrent();
      saveCache();
      collectAndSign().then(n => { if (n > 0) renderCurrent(); }).catch(() => {});
    }
    repairPlaceholders();
    if (JSON.stringify(moodsR.moods) !== JSON.stringify(state.moods)) {
      state.moods = moodsR.moods;
      if (state.moreSub === 'moods') renderMore();
      else if (state.view === 'home') renderHome();
    }
    if (JSON.stringify(plansR.plans) !== JSON.stringify(state.plans)) {
      state.plans = plansR.plans;
      if (state.moreSub === 'plans') renderMore();
    }
    state.pings = pingsR.pings;
    const latest = pingsR.pings[0];
    if (latest && latest.id !== lastPingId) {
      if (lastPingId !== null && latest.from !== ME()) {
        toast(' ' + NAME(latest.from) + ' is thinking of you');
        floatHearts();
      }
      lastPingId = latest.id;
      if (state.moreSub === 'ping') renderMore();
    }
    if (state.view === 'chat') markSeen();
    processOutbox();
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
  if (k < 0) return { k, title: 'Before we met', sub: 'the story before us', icon: 'star', anni: false };
  if (k === 0) return { k, title: 'Just the beginning', sub: 'our very first days', icon: 'sprout', anni: false };
  if (k % 12 === 0) { const y = k / 12; return { k, title: ord(y) + ' Anniversary', sub: y + ' year' + (y > 1 ? 's' : '') + ' together', icon: 'party', anni: true }; }
  return { k, title: ord(k) + ' Monthsary', sub: k + ' month' + (k > 1 ? 's' : ''), icon: 'heart', anni: false };
}
function spinRoulette(stageEl) {
  const seed = Math.floor(Date.now() / 60000);
  let h = seed >>> 0;
  h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h = h >>> 0;
  const idea = DATE_IDEAS[h % DATE_IDEAS.length];
  if (!stageEl) { errbar('Spin: ' + idea); return; }
  buzz([15, 40, 15]);
  stageEl.innerHTML = `<div class="roulette-out spinning">${esc(idea)}</div>`;
  const out = stageEl.querySelector('.roulette-out');
  let ticks = 0;
  const iv = setInterval(() => {
    ticks++;
    out.textContent = DATE_IDEAS[Math.floor(Math.random() * DATE_IDEAS.length)];
    if (ticks >= 14) { clearInterval(iv); out.textContent = idea; out.classList.remove('spinning'); out.classList.add('landed'); floatHearts(); }
  }, 80);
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
function isMonthsaryToday() {
  const start = state.roomObj && state.roomObj.start;
  if (!start) return false;
  return addMonthsStr(start, monthsSince(start, todayStr())) === todayStr();
}
function monthsaryNumber() {
  const start = state.roomObj && state.roomObj.start;
  return start ? monthsSince(start, todayStr()) : 0;
}
async function checkMonthsaryLocal() {
  try {
    if (!isMonthsaryToday()) return false;
    const key = 'lh.ms.' + todayStr();
    if (localStorage.getItem(key)) return true;
    localStorage.setItem(key, '1');
    const msg = `Happy ${ord(monthsaryNumber())} monthsary, ${NAME(ME())} & ${NAME(OTHER(ME()))}! `;
    toast(msg); floatHearts();
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      try {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(msg, { body: 'Another month of us — tap to open Babiii ', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'lh-monthsary' });
      } catch {}
    }
    return true;
  } catch { return false; }
}
const QOTD_MARK = '❓ Question of the day';
const QOTD_PROMPTS = [
  'What\'s a tiny moment with me you never want to forget?',
  'If we could teleport anywhere right now, where would you take me?',
  'What\'s one thing I do that always makes you smile?',
  'Describe our perfect slow Sunday.',
  'What\'s a song that reminds you of us? Why?',
  'If we had a whole day with no phones, how would we spend it?',
  'What\'s something about me you noticed early on?',
  'Which of our photos is your favorite? Why?',
  'What small thing would make you feel extra loved this week?',
  'If we could relive one day together, which would you pick?',
  'What\'s a dream trip you\'d love us to take someday?',
  'What made you laugh hardest with me this month?',
  'If you could cook me anything, what would it be?',
  'What\'s one thing you\'re proud of us for?',
  'How did you know we were good together?',
  'What\'s your favorite way we make up after a silly fight?',
  'If we wrote a book about us, what would chapter one be called?',
  'What\'s a little habit of mine you secretly love?',
  'Which memory of us makes you tear up (in a good way)?',
  'If money didn\'t matter, where would we live?',
  'What\'s one new thing you\'d like us to try together?',
  'What does "home" mean to you now?',
  'What\'s the sweetest thing I\'ve ever said to you?',
  'If we could have dinner with any couple, who would you pick?',
  'What\'s a taste or smell that instantly reminds you of me?',
  'How would you plan our next anniversary?',
  'What\'s one promise you want us to keep this year?',
  'When do you feel closest to me?',
  'What\'s a compliment you\'ve been meaning to give me?',
  'If today had a title in our story, what would it be?',
  'What’s a compliment about me you’ve never actually said out loud?',
  'If we had a time machine for one hour, where — and when — would you take us?',
  'What’s the first thing you noticed about me?',
  'Describe me in three words… then defend them.',
  'What sound instantly feels like home to you?',
  'If tonight was a movie scene, what would we be doing?',
  'What’s a tiny thing I do that you think about during the day?',
  'Tell me a secret you’ve never told anyone — not even me.',
  'What would our big celebration together look like in your dreams?',
  'What’s the best advice our future selves would thank us for starting today?',
  'If we swapped lives for a day, what would you do first?',
  'What little ritual of ours do you never want to skip?',
  'Which of my old photos do you wish you could step inside?',
  'What’s the kindest thing a stranger has ever said about us?',
  'If I could read your mind for one minute, what would I find?',
  'What’s a smell that takes you straight back to your favorite day with me?',
  'How do you want us to celebrate our next monthsary, exactly?',
  'What’s one thing about growing old together that excites you?',
  'Tell me about a dream you’ve never told me about.',
  'What’s the bravest thing you’ve seen me do?',
  'If we could put one of our memories in a museum, which one goes in?',
  'What nickname for me do you love that I don’t know about yet?',
  'When we’re apart, what do you do that makes you feel close to me?',
  'What’s a song lyric that sounds like it was written about us?',
  'If we were characters in a story, what kind of hero am I?',
  'What’s one question you’ve always wanted me to ask you?',
  'Describe our love in one sentence, like a movie tagline.',
  'What’s the first place you’d run to show me on a trip together?',
  'What did you think of me the week we met — honestly?',
  'What’s something small I can do this week that would mean the world?',
  'If we had one extra hour every day together, how would you spend it?',
  'What’s your favorite way I say your name?',
  'Tell me something you’re looking forward to next month.',
  'What’s a meal we’ve shared that you still think about?',
  'What should our story’s next chapter be about?',
  'What’s the cutest thing I’ve ever done without realizing it?',
  'When did you first think “this is forever”?',
  'What’s one fear about us you want to talk through gently?',
  'What’s a compliment you wish I’d believe about myself?',
  'If a genie gave us one perfect day with zero rules, what happens?',
  'What’s the best hug you’ve ever gotten from me? Set the scene.',
  'Which of our inside jokes deserves to be legendary?',
  'What’s something new about me you discovered this year?',
  'If we could redo our very first day out together, what changes?',
  'What do you daydream about when you picture us in five years?',
  'What’s the sweetest message I’ve ever sent you? Quote it.',
  'How would you introduce our love story to a stranger in one line?',
  'What’s a place near home that feels like “ours”?',
  'What’s one thing you’d love me to teach you?',
  'What’s the most “us” thing we’ve done this year?',
  'What dish should we learn to cook perfectly together?',
  'What’s something brave you want us to face together this year?',
  'Tell me a memory of us you replay in your head the most.',
  'What’s the first thing you want to do next time we’re together?'
];
/* ── question of the day: a fresh surprise question every day (the same
   on both phones — keyed to the Manila date, never the UTC date), or
   either of you can ask your own question for today ── */
const CUSTOMQ_MARK = 'lh.askq::';
function qotdDayStr() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch { return todayStr(); }
}
function qotdDayNumber(dayStr) {
  const p = String(dayStr || qotdDayStr()).split('-').map(Number);
  return Math.floor(Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1) / 86400000);
}
/* deterministic shuffle of the prompt pool: the surprise feels random,
   never repeats two days in a row, and both phones always agree */
const QOTD_ORDER = (() => {
  const idx = QOTD_PROMPTS.map((_, i) => i);
  let a = 2166136261 >>> 0;
  const rnd = () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return (a >>> 0) / 4294967296; };
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
  return idx;
})();
function qotdAutoPrompt(dayStr) {
  const n = QOTD_PROMPTS.length;
  const day = qotdDayNumber(dayStr);
  return QOTD_PROMPTS[QOTD_ORDER[((day % n) + n) % n]];
}
function qotdPromptText() { return qotdAutoPrompt(); }
/* a custom question is a hidden note (never shown in chat, timeline,
   notes or search) carrying the marker + the Manila date it is for */
const isCustomQ = it => !!(it && it.type === 'note' && (it.caption || '').startsWith(CUSTOMQ_MARK));
const WYR_MARK = 'lh.wyr::';
const isWyr = it => !!(it && it.type === 'note' && (it.caption || '').startsWith(WYR_MARK));
const isSealedLetter = it => !!(it && it.type === 'letter');
/* custom questions, would-you-rather answers and sealed letters never appear
   in chat, timeline, search, counts or home — they live on their own pages */
const isPoll = it => !!(it && it.type === 'poll');
const isLhNote = it => !!(it && it.type === 'note' && (it.caption || '').startsWith('lh.'));
const SCHED_MARK = 'lh.sched::';
const isSchedPending = it => { const cap = (it && it.caption) || ''; if (!cap.startsWith(SCHED_MARK)) return false; const due = cap.slice(SCHED_MARK.length).split('::')[0]; return due > new Date().toISOString(); };
const isGhost = it => isCustomQ(it) || isLhNote(it) || isSealedLetter(it) || isPoll(it) || isSchedPending(it);
const letterOpen = it => (it.happened_on || '9999') <= qotdDayStr();
function qotdCustomsFor(dayStr) {
  const mark = CUSTOMQ_MARK + dayStr;
  return state.items.filter(i => i.type === 'note' && (i.caption || '') === mark);
}
function qotdCustomToday() {
  const list = qotdCustomsFor(qotdDayStr());
  if (!list.length) return null;
  const sorted = list.slice().sort((a, b) => (a.created_at - b.created_at) || String(a.id).localeCompare(String(b.id)));
  return sorted[sorted.length - 1];
}
function qotdToday() {
  const custom = qotdCustomToday();
  const customText = custom ? (custom.text || '').trim() : '';
  return { custom: customText ? custom : null, prompt: customText || qotdAutoPrompt() };
}
async function askQotd() {
  const today = qotdDayStr();
  const cur = qotdCustomToday();
  const val = await lhDialog({
    title: 'Ask your own question',
    message: 'Ask anything — it becomes today’s question for both of you. Clear the text and save to go back to the surprise question.',
    input: true, initial: cur ? (cur.text || '') : '', okText: 'Save question'
  });
  if (val === null) return;
  const q = String(val).trim().slice(0, 200);
  try {
    if (!q) {
      const all = qotdCustomsFor(today);
      if (!all.length) { toast('No custom question to clear '); return; }
      for (const it of all) {
        try { await api('DELETE', '/api/items/' + it.id); } catch {}
        state.items = state.items.filter(i => i.id !== it.id);
        knownItemIds.delete(it.id);
      }
      saveCache(); renderHome(); toast('Back to the surprise question '); floatHearts();
      return;
    }
    const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: q, caption: CUSTOMQ_MARK + today, happened_on: today });
    if (res && res.item) mergeItems([res.item], 'merge');
    saveCache(); renderHome(); toast('Question asked '); floatHearts();
  } catch (e) { errbar(e.message); renderHome(); }
}
async function saveQotdAnswer() {
  const ta = $('qotdText'); if (!ta) return;
  const ans = ta.value.trim().slice(0, 500);
  if (!ans) { toast('Write a little answer first '); return; }
  const btn = $('qotdSave');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const mine = state.items.find(i => i.type === 'note' && i.from === ME() && i.happened_on === qotdDayStr() && (i.caption || '').startsWith(QOTD_MARK));
    if (mine) {
      const old = mine.text; mine.text = ans;
      const res = await api('PATCH', '/api/items/' + mine.id, { text: ans });
      if (res && res.item) mine.text = res.item.text || ans;
      toast('Answer updated ');
    } else {
      const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: ans, caption: QOTD_MARK + ' — ' + qotdToday().prompt, happened_on: qotdDayStr() });
      if (res && res.item) mergeItems([res.item], 'merge');
      toast('Answer saved ');
    }
    saveCache(); renderHome();
  } catch (e) { errbar(e.message); renderHome(); }
}

/* ══════════════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════════════ */
/* ── our defaults: no typing names / dates / room ever again ── */
const OUR_ROOM = 'geahid-sheamir';
const OUR_START = '2025-05-10'; // 05/10/2025 — the day we became us
const OUR_NAMES = { him: 'Geahid', her: 'Sheamir' };

let splashFailsafe = null;
/* Splash progress bar: real milestones from the app, while boot-guard.js
   creeps it forward between them so loading is always visibly moving. */
function setBootProgress(pct, label) {
  const f = $('bsFill'), st = $('bsStatus');
  if (f) f.style.width = Math.max(0, Math.min(100, pct)) + '%';
  if (st && label) st.textContent = label;
}
/* The boot splash must never trap anyone: if the first load takes too long,
   reveal the app (phone cache or built-in defaults) and say so. The pending
   loadAll/poll will repaint with fresh data when it lands. */
function armSplashFailsafe() {
  if (splashFailsafe) clearTimeout(splashFailsafe);
  splashFailsafe = setTimeout(() => {
    const bs = $('bootSplash');
    if (!bs || bs.hidden) return;
    if (!state.roomObj && state.room) {
      state.roomObj = { code: state.room, start: OUR_START, nameHim: OUR_NAMES.him, nameHer: OUR_NAMES.her, createdBy: state.who };
    }
    errbar('Still loading… check your connection ');
    try { renderAll(); } catch {}
  }, 9000);
}

function boot() {
  window.__lhBooted = true; // tells boot-guard.js the main app is alive
  const unlocked = localStorage.getItem('lh.unlocked') === '1';
  if (!state.room || !state.who || !unlocked) { showOnboard(); return; }
  if (useSupabase && !getTokens()) { showOnboard(); return; } // session needed after the security update
  $('onboardCard').style.display = 'none'; // lock screen must never cover the app for returning users
  $('app').hidden = false;
  armSplashFailsafe();
  if (hydrateCache()) { setBootProgress(65, 'Opening your saved memories… '); renderAll(); }
  else setBootProgress(20, 'Loading your memories… ');
  connect();
}

function showOnboard() {
  const bs = $('bootSplash');
  if (bs) bs.hidden = true;
  if (splashFailsafe) { clearTimeout(splashFailsafe); splashFailsafe = null; }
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
  const wnEl = $('obWhoName'); if (wnEl) wnEl.textContent = OUR_NAMES[pinWho] || pinWho;
  document.querySelectorAll('#pinDots span').forEach((d, i) => d.classList.toggle('filled', i < pinEntry.length));
}
let unlockBusy = false;
function pinPress(v) {
  if (unlockBusy) return;
  buzz(v === 'back' ? 8 : 5);
  if (v === 'back') pinEntry = pinEntry.slice(0, -1);
  else if (/^\d$/.test(v) && pinEntry.length < 4) pinEntry += v;
  paintPin();
  if (pinEntry.length === 4) tryUnlock();
}
async function tryUnlock() {
  if (unlockBusy || pinEntry.length !== 4) return;
  const who = pinWho === 'her' ? 'her' : 'him';
  const enteredPin = pinEntry;
  unlockBusy = true;
  $('obHint').textContent = 'Checking… ';
  try {
    if (useSupabase) {
      await sbUnlock(who, enteredPin);
    } else {
      const r = await fetchTimeout('/api/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: enteredPin, who, room: OUR_ROOM }) }, 10000);
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { const err = new Error(d.error || 'Wrong passcode'); err.status = r.status; throw err; }
    }
  } catch (e) {
    unlockBusy = false;
    const card = $('onboardCard');
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    $('obHint').textContent = (e && (e.status === 401 || /401/.test(String(e.message)))) ? 'Wrong passcode try again' : 'Could not check your passcode — check connection ';
    buzz(90);
    pinEntry = '';
    setTimeout(paintPin, 400);
    return;
  }
  unlockBusy = false;
  localStorage.setItem('lh.unlocked', '1');
  $('obHint').textContent = 'Welcome home ';
  floatHearts(); buzz([15, 50, 15]);
  pinEntry = ''; paintPin();
  setTimeout(() => enterAs(who, { sessionReady: true }), 500);
}
async function enterAs(who, opt = {}) {
  state.room = OUR_ROOM;
  state.who = who;
  state.roomObj = { code: OUR_ROOM, start: OUR_START, nameHim: OUR_NAMES.him, nameHer: OUR_NAMES.her, createdBy: who };
  localStorage.setItem('lh.room', OUR_ROOM);
  localStorage.setItem('lh.who', who);
  $('onboardCard').style.display = 'none';
  $('app').hidden = false;
  if (useSupabase && !opt.sessionReady) {
    const t = getTokens();
    if (!t || !t.access_token) {
      $('app').hidden = true;
      showOnboard();
      $('obHint').textContent = 'Enter your passcode to continue ';
      return;
    }
    if (t.exp && Date.now() > t.exp - 60000) await sbRefresh();
  }
  armSplashFailsafe();
  if (hydrateCache()) { setBootProgress(65, 'Opening your saved memories… '); renderAll(); }
  else setBootProgress(30, 'Welcome home …');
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
    if (unlockBusy) return;
    const b = e.target.closest('[data-who]'); if (!b) return;
    pinWho = b.dataset.who;
    paintPin();
  });
  $('pinPad').addEventListener('click', e => {
    const b = e.target.closest('[data-pin]'); if (!b) return;
    pinPress(b.dataset.pin);
  });
  const fpBtn = $('pinFp');
  if (fpBtn) fpBtn.addEventListener('click', () => { buzz(18); const h = $('obHint'); if (h) h.textContent = 'Fingerprint unlock is not set up on this phone — your PIN works just fine '; });
  const fgBtn = $('obForgot');
  if (fgBtn) fgBtn.addEventListener('click', () => { buzz(18); const h = $('obHint'); if (h) h.textContent = 'No worries — ask your partner, or sign in again after clearing this phone from Settings '; });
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
function applyDeepLink() {
  try {
    const go = new URLSearchParams(location.search).get('go');
    if (go === 'chat') goView('chat');
    else if (go === 'timeline') goView('timeline');
    else if (go === 'add') openCompose('photo', true);
    else if (go === 'question') { goView('home'); setTimeout(() => { const q = $('qotdCard'); if (q) q.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' }); const t = $('qotdText'); if (t) { try { t.focus({ preventScroll: true }); } catch { t.focus(); } } }, 400); }
  } catch {}
  consumeSharedFiles();
  const h = (location.hash || '').slice(1);
  if (!h) return;
  if (h.startsWith('item=')) {
    const id = decodeURIComponent(h.slice(5));
    (async () => {
      let it = state.items.find(i => i.id === id) || await fetchItemById(id);
      if (it) { renderCurrent(); jumpToItem(id); }
    })();
    return;
  }
  if (['home', 'timeline', 'chat', 'more'].includes(h) && h !== state.view) goView(h);
}
async function connect() {
  armSplashFailsafe();
  try { await loadAll(); }
  finally { renderAll(); lhApplyView(state.view, state.moreSub); }
  connectLive();
  applyDeepLink();
  checkMonthsaryLocal();
  ensurePushQuiet();
  startAmbientHearts();
  setupViewerUI();
  setupSeasonFx();
  setupAutoLock();
  setInterval(checkSchedFlips, 30000);
  setupPullRefresh();
  try { const _d = localStorage.getItem('lh.chatDraft'); const _ta = $('chatText'); if (_d && _ta && !_ta.value) _ta.value = _d; } catch {}
  try { localStorage.removeItem('lh.bio.v1'); localStorage.removeItem('lh.bioWho'); localStorage.removeItem('lh.bioCred'); } catch {}
  try { applyAccent(localStorage.getItem('lh.accent') || 'rose'); } catch {}
  try { applyTextSize(localStorage.getItem('lh.textSize') || 'm'); } catch {}
  setTimeout(() => {
    try {
      if (state.itemsComplete) return;
      const vv = $('view-' + state.view);
      if (vv && !vv.innerHTML.trim()) vv.innerHTML = skeletonHtml(state.view);
    } catch {}
  }, 700);
  setInterval(tickHome, 1000 * 30); // keep countdowns fresh
}

let loadingOlderItems = false;
const sortItemsDesc = arr => arr.sort((a, b) => ((b.created_at || 0) - (a.created_at || 0)) || String(b.id).localeCompare(String(a.id)));
// When a 'page' fetch began: items created after this moment must survive
// the page merge even though the (older) snapshot doesn't contain them —
// otherwise a save made during the initial load silently vanishes.
let pageFetchStartedAt = 0;
function mergeItems(incoming = [], mode = 'merge') {
  incoming = (incoming || []).filter(i => i && i.id && !pendingDeletes.has(i.id));
  if (mode === 'page' && !incoming.length) {
    state.items = pageFetchStartedAt ? sortItemsDesc(state.items.filter(i => (i.created_at || 0) >= pageFetchStartedAt)) : [];
    knownItemIds = new Set(state.items.map(i => i.id));
    return;
  }
  const byId = new Map(state.items.map(i => [i.id, i]));
  incoming.forEach(i => { if (i && i.id) byId.set(i.id, i); });
  let merged = [...byId.values()];
  if (mode === 'page' && incoming.length) {
    const boundary = Math.min(...incoming.map(i => i.created_at || 0));
    const pageIds = new Set(incoming.map(i => i.id));
    // Drop cached rows inside the fetched newest window that no longer exist
    // (deleted on the other phone), but keep anything at/older than the edge.
    merged = merged.filter(i => (i.created_at || 0) <= boundary || pageIds.has(i.id) || (pageFetchStartedAt > 0 && (i.created_at || 0) >= pageFetchStartedAt));
  }
  state.items = sortItemsDesc(merged);
  knownItemIds = new Set(state.items.map(i => i.id));
}
async function loadOlderItems() {
  if (loadingOlderItems || state.itemsComplete || !state.items.length) return false;
  loadingOlderItems = true;
  const ta = $('chatText');
  const draft = ta ? ta.value : '';
  const hadFocus = !!ta && document.activeElement === ta;
  const btn = document.querySelector('#loadOlderTl, #loadOlderChat');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading older memories…'; }
  const restoreDraft = () => {
    const ta2 = $('chatText');
    if (ta2 && draft) { ta2.value = draft; ta2.dispatchEvent(new Event('input', { bubbles: true })); }
    if (ta2 && hadFocus) { try { ta2.focus({ preventScroll: true }); } catch { ta2.focus(); } }
  };
  try {
    const oldest = Math.min(...state.items.map(i => i.created_at || 0));
    const before = new Date(oldest + 1).toISOString();
    const r = await api('GET', `/api/items?limit=${ITEM_PAGE_SIZE}&before=${encodeURIComponent(before)}`);
    const prev = state.items.length;
    mergeItems(r.items || [], 'merge');
    const added = state.items.length - prev;
    if (r.hasMore === false || added <= 0) state.itemsComplete = true;
    await collectAndSign();
    saveCache();
    renderCurrent();
    restoreDraft();
    // renderChat re-anchors on the first visible bubble itself, and keeps
    // re-anchoring while photos settle — no manual fix-up here (it doubled).
    return added > 0;
  } catch (e) {
    errbar('Could not load older memories: ' + e.message);
    renderCurrent();
    restoreDraft();
    return false;
  } finally { loadingOlderItems = false; }
}
async function ensureAllItemsLoaded() {
  let guard = 0;
  while (!state.itemsComplete && state.items.length && guard++ < 50) {
    if (!(await loadOlderItems())) break;
  }
}
async function fetchItemById(id) {
  const existing = state.items.find(i => i.id === id);
  if (existing) return existing;
  try {
    const r = await api('GET', '/api/items/' + encodeURIComponent(id));
    if (r.item) { mergeItems([r.item], 'merge'); await collectAndSign(); saveCache(); return r.item; }
  } catch {}
  return null;
}

async function loadAll() {
  pageFetchStartedAt = Date.now();
  try {
    const [room, items, moods, pings, plans] = await Promise.all([
      api('GET', '/api/room/' + encodeURIComponent(state.room)),
      api('GET', '/api/items?limit=' + ITEM_PAGE_SIZE),
      api('GET', '/api/moods'),
      api('GET', '/api/pings'),
      api('GET', '/api/plans')
    ]);
    state.roomObj = room.room;
    const hadItems = state.items.length > 0;
    const wasComplete = state.itemsComplete;
    if (hadItems) mergeItems(items.items || [], 'page');
    else { state.items = sortItemsDesc((items.items || []).slice()); knownItemIds = new Set(state.items.map(i => i.id)); }
    if (items.hasMore === false || items.hasMore === undefined) state.itemsComplete = true;
    else state.itemsComplete = hadItems ? wasComplete : false;
    lastSyncTs = Date.now();
    lastFullSync = Date.now();
    state.moods = moods.moods;
    state.pings = pings.pings;
    state.plans = plans.plans;
    setBootProgress(78, 'Almost there… ');
    saveCache();
    // Sign photo URLs in the background — the app must render immediately,
    // even on a slow connection. A second render follows once signed.
    collectAndSign().then(n => { if (n > 0) renderCurrent(); }).catch(() => {});
  } catch (e) { errbar('Could not reach Babiii: ' + e.message); }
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
    processOutbox();
    return;
  }
  const es = new EventSource('/api/stream?room=' + encodeURIComponent(state.room) + '&who=' + state.who);
  es.addEventListener('new', e => { try { ingest(JSON.parse(e.data).item); } catch {} });
  es.addEventListener('items', e => { try { state.items = JSON.parse(e.data).items; renderCurrent(); } catch {} });
  es.addEventListener('moods', e => { try { state.moods = JSON.parse(e.data).moods; if (state.moreSub === 'moods') renderMore(); else if (state.view === 'home') renderHome(); } catch {} });
  es.addEventListener('plans', e => { try { state.plans = JSON.parse(e.data).plans; if (state.moreSub === 'plans') renderMore(); } catch {} });
  es.addEventListener('presence', e => { try { const p = JSON.parse(e.data); state.presence = p; if (p.typing) state.typing = p.typing; if (p.seen) state.seen = p.seen; paintPresence(); } catch {} });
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
    toast(' ' + NAME(item.from) + ' ' + label);
  }
}
function onPing(p) {
  state.pings.unshift(p);
  if (p.from !== ME()) {
    toast(' ' + NAME(p.from) + ' is thinking of you');
    floatHearts();
  }
  if (state.moreSub === 'ping') renderMore();
}

/* ══════════════════════════════════════════════════════════
   RENDER
   ══════════════════════════════════════════════════════════ */
function renderAll() {
  setBootProgress(100);
  const bs = $('bootSplash'); if (bs) bs.hidden = true;
  if (splashFailsafe) { clearTimeout(splashFailsafe); splashFailsafe = null; }
  try { paintPresence(); renderCurrent(); paintBrand(); }
  catch (e) { logErr(e); }
}
function paintBrand() {
  if (!state.roomObj) return;
  $('brandSub').textContent = NAME('him') + ' & ' + NAME('her');
  const tc = $('topCouple');
  if (tc) tc.innerHTML = '<span class="tc-av">' + avatarHtml('him') + '</span><span class="tc-av tc-b">' + avatarHtml('her') + '</span>';
}
function paintPresence() {
  const on = state.presence[OTHER(ME())];
  $('presenceDot').classList.toggle('on', !!on);
  $('presenceBtn').title = on ? NAME(OTHER(ME())) + ' is online ' : NAME(OTHER(ME())) + ' is offline';
  const cs = $('chatHeadSub'); if (cs) cs.textContent = daysTogether() + ' days together' + (on ? ' · ' + NAME(OTHER(ME())) + ' is online' : '');
  paintTypingRow();
  paintSeen();
}
const CHAT_SEEN_KEY = 'lh.chatSeen';
let chatUnreadCutoff = 0;
function paintChatBadge() {
  const b = $('chatBadge'); if (!b) return;
  if (!localStorage.getItem(CHAT_SEEN_KEY)) localStorage.setItem(CHAT_SEEN_KEY, String(Date.now()));
  const seen = Number(localStorage.getItem(CHAT_SEEN_KEY) || 0);
  const n = state.items.filter(i => ['message', 'photo', 'video', 'voice', 'poll'].includes(i.type) && !isSchedPending(i) && i.from !== ME() && i.created_at > seen).length;
  b.hidden = n === 0; b.textContent = n > 9 ? '9+' : String(n);
  try { if (navigator.setAppBadge) { n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } } catch {}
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
function loveStreak() {
  const days = new Set(state.items.filter(i => !isGhost(i) && ['message', 'photo', 'voice', 'note', 'video'].includes(i.type)).map(i => i.happened_on).filter(Boolean));
  let n = 0; let d = qotdDayNumber();
  if (!days.has(numDayStr(d))) d--;
  while (days.has(numDayStr(d - n)) && n < 3650) n++;
  return n;
}
function nextPlanInfo() {
  const today = qotdDayStr(); const tNum = qotdDayNumber(today);
  const cands = state.plans.filter(p => !p.done && p.at).map(p => ({ p, day: manilaDay(p.at), at: p.at })).filter(x => x.day >= today).sort((a, b) => a.at - b.at);
  if (!cands.length) return null;
  const c = cands[0];
  return { title: c.p.title, kind: c.p.kind, at: c.at, atPretty: new Date(c.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), diff: qotdDayNumber(c.day) - tNum };
}
function monthRecap() {
  const parts = qotdDayStr().split('-').map(Number);
  let py = parts[0], pm = parts[1] - 1; if (pm < 1) { pm = 12; py--; }
  const prefix = py + '-' + pad(pm);
  const its = state.items.filter(i => !isGhost(i) && (i.happened_on || '').startsWith(prefix) && ['message', 'photo', 'video', 'voice', 'note'].includes(i.type));
  if (!its.length) return null;
  const byDay = {}; let late = 0;
  its.forEach(i => {
    byDay[i.happened_on] = (byDay[i.happened_on] || 0) + 1;
    try { const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', hour: '2-digit', hour12: false }).format(new Date(i.created_at))); if (h >= 22 || h < 4) late++; } catch {}
  });
  const busiest = Object.keys(byDay).sort((a, b) => byDay[b] - byDay[a])[0];
  const moodCounts = {};
  state.moods.forEach(m => { if (manilaDay(m.at).startsWith(prefix)) { const mid = (parseMood(m.emoji) || {}).id; if (mid) moodCounts[mid] = (moodCounts[mid] || 0) + 1; } });
  const topMoodRaw = Object.keys(moodCounts).sort((a, b) => moodCounts[b] - moodCounts[a])[0] || null;
  const topMood = topMoodRaw && MOODS.find(x => x.id === topMoodRaw) ? topMoodRaw : null;
  return {
    prefix, dom: parts[2], topMood, late,
    monthName: new Date(Date.UTC(py, pm - 1, 1)).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' }),
    busiestPretty: busiest ? new Date(busiest + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) : '',
    photos: its.filter(i => i.type === 'photo').length,
    messages: its.filter(i => i.type === 'message').length,
    voice: its.filter(i => i.type === 'voice').length,
    notes: its.filter(i => i.type === 'note').length
  };
}
function seasonalHeroArt(month, seed) {
  const m = ((month % 12) + 12) % 12;
  const bands = [
    ['#7fb069', '#a7c957', '#386641'], ['#e07a5f', '#f2cc8f', '#81b29a'], ['#f4a261', '#e76f51', '#2a9d8f'],
    ['#ef476f', '#ffd166', '#06d6a0'], ['#c77dff', '#ffafcc', '#4361ee'], ['#ff9e00', '#ffbf69', '#e36414'],
    ['#9b2226', '#ee9b00', '#0a9396'], ['#bc6c25', '#dda15e', '#606c38'], ['#606c38', '#283618', '#dda15e'],
    ['#740001', '#9c6644', '#b08968'], ['#8ecae6', '#219ebc', '#023047'], ['#f1fa8c', '#0f766e', '#b45309']
  ];
  const themes = ['Frost fern', 'Pinky blossom', 'Sunny marigold', 'Rose garden', 'Lavender sprig', 'Honey bloom', 'Harvest wheat', 'Amber leaves', 'Fern & moss', 'Ember leaf', 'Winter pine', 'First light'];
  const cols = bands[m];
  let h = (seed * 31 + m * 97) >>> 0;
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h = h >>> 0; return (h % 1000) / 1000; };
  const petal = (x, y, s, rot, c, o) => `<ellipse cx="${x}" cy="${y}" rx="${Math.round(s * 0.45)}" ry="${s}" transform="rotate(${rot} ${x} ${y})" fill="${c}" opacity="${o}"/>`;
  const flower = (x, y, r, cols2) => {
    let sg = '';
    for (let i = 0; i < 6; i++) { const a = i * 60; sg += petal(Math.round(x + Math.cos(a * Math.PI / 180) * r * 0.9), Math.round(y + Math.sin(a * Math.PI / 180) * r * 0.9), r, a + 90, cols2[i % cols2.length], 0.9); }
    return sg + `<circle cx="${x}" cy="${y}" r="${Math.max(3, Math.round(r * 0.34))}" fill="${cols2[1]}" opacity="0.95"/>`;
  };
  const leaf = (x, y, sz, rot, c) => `<path d="M${x} ${y} q ${Math.round(sz * 0.5)} ${-Math.round(sz * 0.7)} ${sz} 0 q ${-Math.round(sz * 0.5)} ${Math.round(sz * 0.4)} ${-sz} 0 Z" transform="rotate(${rot} ${x} ${y})" fill="${c}" opacity="0.85"/>`;
  const stem = (x1, y1, x2, y2, c) => `<path d="M${x1} ${y1} Q ${Math.round((x1 + x2) / 2 + (rnd() * 16 - 8))} ${Math.round((y1 + y2) / 2)} ${x2} ${y2}" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" opacity="0.8"/>`;
  let pieces = '';
  pieces += leaf(20, 120, 26, -30, cols[2]) + leaf(24, 132, 20, 40, cols[0]) + leaf(148, 122, 24, 160, cols[2]) + leaf(150, 108, 16, 120, cols[0]);
  for (let i = 0; i < 3; i++) {
    const x = [46, 84, 124][i], y = [66, 48, 70][i], r = 12 + Math.round(rnd() * 5);
    pieces += stem(x, 122, x, y + r, cols[2]);
    pieces += flower(x, y, r, [cols[0], cols[1], cols[0], cols[1]]);
    pieces += leaf(x - 4, y + r + 16, 14, -40, cols[2]);
  }
  for (let i = 0; i < 4; i++) pieces += `<circle cx="${18 + Math.round(rnd() * 130)}" cy="${18 + Math.round(rnd() * 40)}" r="${2 + Math.round(rnd() * 2)}" fill="${cols[1]}" opacity="0.55"/>`;
  return `<svg viewBox="0 0 170 140" class="hero-art-svg" role="img" aria-label="${themes[m]}"><title>${themes[m]}</title>${pieces}</svg>`;
}
function renderHome() {
  const v = $('view-home');
  const days = daysTogether();
  const start = state.roomObj && state.roomObj.start;
  let ring = 0;
  const C = 2 * Math.PI * 86;
  const ms = start ? nextMonthsary() : null;
  const an = start ? nextAnniversary() : null;
  let progressPct = 0, progressLabel = '';
  if (start && ms) {
    const kNow = monthsSince(start, todayStr());
    const lastD = addMonthsStr(start, kNow), nextD = addMonthsStr(start, kNow + 1);
    const t = new Date(todayStr() + 'T00:00:00').getTime();
    const a = new Date(lastD + 'T00:00:00').getTime(), b = new Date(nextD + 'T00:00:00').getTime();
    progressPct = b > a ? Math.max(0, Math.min(100, Math.round((t - a) / (b - a) * 100))) : 0;
    progressLabel = `${progressPct}% of the way to your ${ord(kNow + 1)} monthsary`;
  }
  ring = progressPct / 100;
  const plus = state.itemsComplete ? '' : '+';
  const memories = state.items.filter(i => ['photo', 'video'].includes(i.type)).length;
  const msgs = state.items.filter(i => i.type === 'message').length;
  const voice = state.items.filter(i => i.type === 'voice').length;
  const notes = state.items.filter(i => i.type === 'note' && !isGhost(i)).length;

  const countdownHtml = start ? `<div class="countdown-card">
    <div class="cd-cell"><div class="k">Next monthsary</div><div class="n">${ms.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div><div class="d">in ${daysUntil(ms)} day${daysUntil(ms) === 1 ? '' : 's'}</div></div>
    <div class="cd-div"></div>
    <div class="cd-cell"><div class="k">Next anniversary</div><div class="n">${an.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div><div class="d">in ${daysUntil(an)} day${daysUntil(an) === 1 ? '' : 's'}</div></div>
    <div class="cd-track"><div class="cd-fill" style="width:${progressPct}%"></div></div>
    <div class="cd-plabel">${progressLabel}</div>
  </div>` : `<div class="countdown-card">
    <div class="cd-cell"><div class="k">Set your day</div><div class="n">Add start</div><div class="d">in Profile</div></div>
    <div class="cd-div"></div>
    <div class="cd-cell"><div class="k">Count up</div><div class="n">together</div><div class="d">love you</div></div>
  </div>`;

  const recent = state.items.filter(i => !isGhost(i)).sort((a, b) => b.created_at - a.created_at).slice(0, 3);
  const moodOf = w => state.moods.find(m => m.who === w);
  const himMood = moodOf('him'), herMood = moodOf('her');
  const qDraftEl = $('qotdText');
  const qDraft = qDraftEl ? qDraftEl.value : null;
  const qToday = qotdDayStr();
  const qTodayInfo = qotdToday();
  const qAnswer = w => state.items.find(i => i.type === 'note' && i.from === w && i.happened_on === qToday && (i.caption || '').startsWith(QOTD_MARK));
  const myQ = qAnswer(ME()), partnerQ = qAnswer(OTHER(ME()));
  const qAskByMe = !!(qTodayInfo.custom && qTodayInfo.custom.from === ME());
  const stripFace = m => m ? moodHtml(m.emoji, 'strip-face') : '<span class="hs-ph"></span>';
  const mdToday = qotdDayStr().slice(5), todayQ = qotdDayStr();
  const otdItems = state.items.filter(i => !isGhost(i) && (i.happened_on || '').slice(5) === mdToday && (i.happened_on || '') < todayQ)
    .sort((a, b) => b.created_at - a.created_at).slice(0, 3);
  const otdHtml = otdItems.length ? `<div class="otd-card" id="otdCard"><div class="otd-head">${ic('heart', '', true)} On this day, in our story</div>${otdItems.map(it => `<div class="otd-row" data-otd="${it.id}" role="button"><span class="otd-when">${esc(fmtDay(it.created_at))}</span><span class="otd-txt">${esc(previewOf(it))}</span></div>`).join('')}</div>` : '';
  const quicklineHtml = `<div class="quickline">
      <button type="button" class="ql-item" data-q="photo">${ic('camera', 'ic-sm')}<span class="ql-c">${memories}${plus}</span><span class="ql-l">memories</span></button>
      <button type="button" class="ql-item" data-q="chat">${ic('chat', 'ic-sm')}<span class="ql-c">${msgs}${plus}</span><span class="ql-l">messages</span></button>
      <button type="button" class="ql-item" data-q="all">${ic('mic', 'ic-sm')}<span class="ql-c">${voice + notes}${plus}</span><span class="ql-l">notes &amp; voice</span></button>
    </div>`;
  const homeStrip = `<div class="home-strip" id="homeStrip" role="button" aria-label="Days together — tap to go back to the top"><span class="hs-days">${num(days)} days together</span><span class="hs-heart">${ic('heart', '', true)}</span><span class="hs-faces">${stripFace(himMood)}${stripFace(herMood)}</span></div>`;
  const qotdCard = `<div class="qotd-card" id="qotdCard">
      <div class="qotd-head"><span class="qotd-head-t">${ic('help', 'ic-sm')} Question of the day</span><button type="button" class="qotd-ask" id="qotdAsk" aria-label="Ask your own question for today">${ic('pen', 'ic-sm')} ${qTodayInfo.custom ? 'Change question' : 'Ask your own'}</button></div>
      ${qTodayInfo.custom ? `<div class="qotd-by">${qAskByMe ? 'asked by you' : 'asked by ' + esc(NAME(qTodayInfo.custom.from))}</div>` : ''}
      <div class="qotd-q">“${esc(qTodayInfo.prompt)}”</div>
      ${partnerQ ? `<div class="qotd-ans"><div class="qa-who">${esc(NAME(OTHER(ME())))}</div><div class="qa-txt">“${esc(partnerQ.text || '')}”</div></div>` : `<div class="qotd-wait">${esc(NAME(OTHER(ME())))} hasn't answered yet${qAskByMe ? '' : ' — yours first?'} </div>`}
      <textarea id="qotdText" rows="2" maxlength="500" placeholder="${myQ ? 'Edit your answer…' : 'Your answer…'}" aria-label="Your answer to today's question">${esc(myQ ? (myQ.text || '') : '')}</textarea>
      <div class="qotd-actions"><button type="button" class="btn primary small" id="qotdSave">${myQ ? 'Update answer' : (OTHER(ME()) === 'her' ? 'Tell her' : 'Tell him')}</button><button type="button" class="btn ghost small" id="qotdSurprise">${ic('star', 'ic-sm')} Surprise me</button></div>
    </div>`;
  const hNow = new Date().getHours();
  const greetTxt = (hNow >= 18 || hNow < 5) ? 'Good evening' : hNow >= 12 ? 'Good afternoon' : 'Good morning';
  const greetHtml = `<div class="home-greet"><span class="hg-time">${greetTxt},</span><span class="hg-name">${esc(NAME(ME()).split(' ')[0])}</span></div>`;
  let eveHtml = '';
  {
    const startD = state.roomObj && state.roomObj.start;
    if (startD) {
      const qp = qotdDayStr().split('-').map(Number);
      const tmw = new Date(Date.UTC(qp[0], qp[1] - 1, qp[2]) + 864e5).toISOString().slice(0, 10);
      const kEve = monthsSince(startD, tmw);
      if (kEve >= 1 && addMonthsStr(startD, kEve) === tmw) {
        const anniEve = kEve % 12 === 0;
        eveHtml = `<div class="ms-banner eve">${ic('heart', '', true)} Tomorrow is our ${ord(kEve)} ${anniEve ? 'anniversary' : 'monthsary'} <div class="ms-banner-sub">${anniEve ? 'a whole chapter of us' : 'another beautiful month of us'}</div></div>`;
      }
    }
  }
  const roundHtml = days >= 100 && (days % 100 === 0 || days % 365 === 0) ? `<div class="ms-banner round">${ic('heart', '', true)} ${days % 365 === 0 ? num(days / 365) + (days === 365 ? ' year of us' : ' years of us') : num(days) + ' days of us'} <div class="ms-banner-sub">every single one, loved</div></div>` : '';
  const streakN = loveStreak();
  let streakGrew = false;
  try {
    const prevStreak = Number(localStorage.getItem('lh.streakSeen') || 0);
    if (streakN > 2 && streakN > prevStreak) streakGrew = true;
    if (streakN > prevStreak) localStorage.setItem('lh.streakSeen', String(streakN));
  } catch {}
  const streakHtml = `<div class="streak-chip${streakGrew ? ' bloom' : ''}" id="streakChip" role="button" aria-label="Your love streak"><span class="streak-ic">${ic('heart', '', true)}</span><span class="streak-t"><b>${streakN >= 1 ? streakN + '-day streak' : 'Start your streak'}</b><small>${streakN >= 2 ? 'keep it glowing' : streakN === 1 ? 'day one — say hi today' : 'one little hello a day'}</small></span><span class="streak-chev">›</span></div>`;
  const npInfo = nextPlanInfo();
  const nextPlanHtml = npInfo ? `<div class="next-plan next-plan-card" id="nextPlanCard" role="button"><div class="np-head">${CAL_SVG}<span>Next plan</span>${ic('heart', 'ic-sm', true)}</div><div class="np-date">${esc(npInfo.atPretty)}</div><div class="np-title">${esc(npInfo.title)}</div><span class="np-diff">${npInfo.diff <= 0 ? 'today — enjoy!' : 'in ' + npInfo.diff + ' day' + (npInfo.diff === 1 ? '' : 's')}</span></div>` : `<div class="next-plan next-plan-card np-empty" id="nextPlanCard" role="button"><div class="np-head">${CAL_SVG}<span>Next plan</span>${ic('heart', 'ic-sm', true)}</div><div class="np-title">Nothing planned yet</div><span class="np-diff">tap to plan</span></div>`;
  const recap = monthRecap();
  const recapCell = (icn, n, l) => `<div class="stat-cell"><span class="stat-ic">${icn}</span><b>${num(n)}</b><span>${l}</span></div>`;
  const rmax = recap ? Math.max(recap.photos || 0, recap.messages || 0, recap.voice || 0, recap.notes || 0, 1) : 1;
  const recapHtml = recap && recap.dom <= 10 && localStorage.getItem('lh.recapOff') !== recap.prefix ? `<div class="recap-card" id="recapCard"><button type="button" class="recap-x" id="recapX" aria-label="Dismiss recap">✕</button><div class="recap-head">${ic('star', 'ic-sm')} ${esc(recap.monthName)} in our story</div><div class="stat-grid">${recapCell(ic('camera'), recap.photos, 'photos')}${recapCell(ic('chat'), recap.messages, 'messages')}${recapCell(ic('mic'), recap.voice, 'voice notes')}${recapCell(ic('mail'), recap.notes, 'love notes')}${recapCell(ic('moon'), recap.late, 'late-night')}${recap.topMood ? `<div class="stat-cell"><span class="stat-ic">${moodFaceSVG(recap.topMood, 'stat-face')}</span><b>top mood</b><span>last month</span></div>` : ''}</div><div class="recap-bars" aria-hidden="true"><span style="height:${Math.max(4, Math.round(((recap.photos || 0) / rmax) * 100))}%"></span><span style="height:${Math.max(4, Math.round(((recap.messages || 0) / rmax) * 100))}%"></span><span style="height:${Math.max(4, Math.round(((recap.voice || 0) / rmax) * 100))}%"></span><span style="height:${Math.max(4, Math.round(((recap.notes || 0) / rmax) * 100))}%"></span></div>${recap.busiestPretty ? `<div class="recap-foot">Our busiest day was ${esc(recap.busiestPretty)}</div>` : ''}</div>` : '';
  const msBanner = isMonthsaryToday() ? `<div class="ms-banner"> Happy ${ord(monthsaryNumber())} monthsary! <div class="ms-banner-sub">${esc(NAME('him'))} & ${esc(NAME('her'))} — another beautiful month of us</div></div>` : '';

  v.innerHTML = `
    ${msBanner}
    ${roundHtml}<div class="home-toprow">${greetHtml}${streakHtml}</div>${eveHtml}
    <div class="dash-top">
    <div class="hero home-hero"${state.roomObj && state.roomObj.cover ? ` style="background-image:linear-gradient(120deg,rgba(88,28,180,.80),rgba(109,40,217,.66) 55%,rgba(124,58,237,.72)),url('${esc(mediaUrlOf(state.roomObj.cover))}');background-size:cover;background-position:center"` : ''}>
      <div class="home-hero-art" aria-hidden="true" data-heroart="${new Date().getUTCMonth()}">${seasonalHeroArt(new Date().getUTCMonth(), days)}</div>
      <div class="hh-days"><span id="homeDays">${num(days)}${plus}</span><span class="hh-days-u">days</span></div>
      <div class="hh-together">together ${ic('heart', 'ic-sm', true)}</div>
      <div class="hh-avs"><span class="avatar av-him">${avatarHtml('him')}</span><span class="hh-heart">${ic('heart', '', true)}</span><span class="avatar av-her">${avatarHtml('her')}</span></div>
      <div class="who">${esc(NAME('him'))} <b>&</b> ${esc(NAME('her'))}</div>
      <div class="hh-sub">our little corner of forever </div>
    </div>
    </div>
    <div class="home-bento">
    <div class="ring-wrap">
      <svg viewBox="0 0 200 200">
        <defs><linearGradient id="rg" x1="0" y1="0" x2="200" y2="200" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#c4b5fd"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs>
        <circle class="ring-bg" cx="100" cy="100" r="86"/>
        <circle class="ring-fg" cx="100" cy="100" r="86" stroke-dasharray="${C}" style="--off:${C * (1 - ring)}" stroke-dashoffset="${C * (1 - ring)}"/>
      </svg>
      <div class="ring-center">
        <div class="ring-pct">${progressPct}%</div>
        <div class="ring-label">Next monthsary</div>
        <div class="ring-date">${ms ? ms.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</div>
        <div class="ring-sub">${ms ? 'in ' + daysUntil(ms) + ' day' + (daysUntil(ms) === 1 ? '' : 's') : 'set your day in Profile'}</div>
        ${an ? `<div class="ring-anni">Anniversary · ${an.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div>` : ''}
      </div>
    </div>
    <div class="home-bento-r">
      ${nextPlanHtml}
    </div>
    </div>
    ${recapHtml}
    <div class="today-sheet">
    <div class="home-pair">
    <div class="mood-card" id="homeMoods" role="button" aria-label="How we feel — tap to update">
      <div class="mood-head"><span class="mh-title">${ic('heart', '', true)} How we feel</span><span class="mood-edit">tap to update ›</span></div>
      <div class="mood-pair">
        ${[['him', himMood], ['her', herMood]].map(([w, m]) => `
        <div class="mood-who">
          <div class="mood-av avatar av-${w}">${avatarHtml(w)}</div>
          <div class="mood-emoji">${m ? moodHtml(m.emoji, 'home-face') : '<span class="mood-none">·</span>'}</div>
          <div class="mood-who-t"><div class="mood-word">${m && parseMood(m.emoji) && parseMood(m.emoji).id ? esc(MOOD_BY_ID[parseMood(m.emoji).id].label) : '—'}</div><div class="mood-name">${esc(NAME(w))}</div></div>
          ${m && parseMood(m.emoji) && parseMood(m.emoji).intensity ? `<div class="mood-hearts">${moodHeartsHtml(parseMood(m.emoji).intensity)}</div>` : ''}
          ${m && m.note ? `<div class="mood-note">“${esc(m.note)}”</div>` : ''}
          <div class="mood-when">${m ? fmtDay(m.at) : 'no mood yet'}</div>
        </div>`).join('')}
      </div>
    </div>
    </div>
    ${qotdCard}
    ${(()=>{ try { const chDone = state.items.some(i => i.type === 'photo' && i.from === ME() && (i.happened_on || '') === qotdDayStr() && (i.caption || '').includes('Daily challenge')); return `<div class="home-card home-challenge-card">${ic('star', 'ic-sm')}<div class="hc-body"><div class="hc-title">Today’s photo challenge</div><div class="hc-sub">${esc(challengePromptForToday())}${chDone ? ' — done today ✓' : ''}</div></div></div>`; } catch { return ''; } })()}
    ${otdHtml}
    </div>
    ${quicklineHtml}
    <h2 class="sec">Recent memories <small>tap a polaroid</small><button type="button" class="sec-all" id="homeSeeAll">See all →</button></h2>
    <div id="homeRecent"></div>
    ${homeStrip}
  `;
  v.querySelectorAll('[data-q]').forEach(el => el.addEventListener('click', () => {
    const q = el.dataset.q;
    if (q === 'chat') goView('chat');
    else { state.tlFilter = q === 'photo' ? 'photo' : 'all'; goView('timeline'); }
  }));
  $('homeMoods').addEventListener('click', () => { state.moreSub = 'moods'; goView('more'); });
  const npcEl = $('nextPlanCard'); if (npcEl) npcEl.onclick = () => { state.moreSub = 'plans'; goView('more'); };
  const stcEl = $('streakChip'); if (stcEl) stcEl.onclick = () => goView('chat');
  const rxEl = $('recapX'); if (rxEl) rxEl.onclick = e => { e.stopPropagation(); try { localStorage.setItem('lh.recapOff', recap ? recap.prefix : ''); } catch {} const rc = $('recapCard'); if (rc) rc.remove(); };
  v.querySelectorAll('[data-otd]').forEach(el => { el.onclick = () => jumpToItem(el.dataset.otd); });
  const hhHeart = v.querySelector('.hh-heart');
  if (hhHeart) hhHeart.onclick = () => { buzz(15); floatHearts(); hhHeart.classList.remove('burst'); void hhHeart.offsetWidth; hhHeart.classList.add('burst'); setTimeout(() => hhHeart.classList.remove('burst'), 400); };
  $('homeRecent').appendChild(renderRecent(recent));
  const seeAllEl = $('homeSeeAll'); if (seeAllEl) seeAllEl.onclick = () => { state.tlFilter = 'all'; goView('timeline'); };
  const qtEl = $('qotdText');
  if (qtEl && qDraft !== null) qtEl.value = qDraft;
  if (qtEl) {
    const growQ = () => { qtEl.style.height = 'auto'; qtEl.style.height = Math.min(qtEl.scrollHeight, 170) + 'px'; };
    growQ();
    qtEl.addEventListener('input', growQ);
  }
  const qsBtn = $('qotdSave');
  if (qsBtn) qsBtn.onclick = () => saveQotdAnswer();
  const qaBtn = $('qotdAsk');
  if (qaBtn) qaBtn.onclick = () => askQotd();
  const qSurprise = $('qotdSurprise'); if (qSurprise) qSurprise.onclick = () => askQotd();
  const strip = $('homeStrip'), ringEl = v.querySelector('.ring-wrap');
  if (strip && ringEl) {
    const hdr = document.querySelector('header.topbar');
    if (hdr) strip.style.top = (hdr.offsetHeight + 8) + 'px';
    strip.onclick = () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => es.forEach(e => strip.classList.toggle('show', !e.isIntersecting && state.view === 'home')), { threshold: 0 });
      io.observe(ringEl);
    }
  }
  countUpDays(days);
}
const num = n => new Intl.NumberFormat('en-US').format(n);
function renderRecent(items) {
  if (!items.length) return elFrom(`<div class="empty"><span class="e">${stickerSVG('heart', 'empty-art')}</span>Your story starts with the first thing you add.</div>`);
  const wrap = elFrom(`<div class="recent-rail"></div>`);
  const rots = [-2.2, 1.6, -1.1];
  items.forEach((it, idx) => {
    let art = '';
    if (it.type === 'photo') art = `<img src="${esc(mediaUrlOf(it.thumb || it.media))}" data-mp="${esc(it.thumb || it.media)}" loading="lazy" decoding="async" alt="">`;
    else if (it.type === 'video') art = it.thumb ? `<img src="${esc(mediaUrlOf(it.thumb))}" data-mp="${esc(it.thumb)}" loading="lazy" decoding="async" alt="">` : `<div class="rp-ph">${ic('video', 'thumb-ic')}</div>`;
    else if (it.type === 'voice') art = `<div class="rp-ph">${ic('mic', 'thumb-ic')}</div>`;
    else if (it.type === 'note') art = `<div class="rp-ph">${ic('mail', 'thumb-ic')}</div>`;
    else art = `<div class="rp-ph">${ic('chat', 'thumb-ic')}</div>`;
    const txt = (it.caption || it.text || (it.type === 'voice' ? 'Voice note' : it.type === 'note' ? 'Love note' : it.type === 'photo' ? 'Photo' : it.type === 'video' ? 'Video' : 'Message'));
    wrap.appendChild(elFrom(`<figure class="rp-card" data-open="${it.id}" style="--rot:${rots[idx % 3]}deg"><span class="rp-clip" aria-hidden="true"></span>${art}<figcaption>${esc(txt.slice(0, 42))}<span class="rp-meta">${esc(NAME(it.from))} · ${fmtDay(it.created_at)}</span></figcaption></figure>`));
  });
  wrap.addEventListener('click', e => {
    const r = e.target.closest('[data-open]'); if (r) openViewerById(r.dataset.open, r.querySelector('img'));
  });
  return wrap;
}
let lastHomeRenderKey = '';
function tickHome() {
  if (state.view !== 'home' || document.hidden) return;
  const key = daysTogether() + '|' + (state.roomObj && state.roomObj.start ? daysUntil(nextMonthsary()) : '');
  if (key === lastHomeRenderKey) return;
  lastHomeRenderKey = key;
  renderHome();
}

/* ── TIMELINE (auto-arranged by monthsary / anniversary) ── */
function itemTags(it) {
  const out = new Set();
  const src = ((it && it.caption) || '') + ' ' + ((it && it.text) || '');
  const re = /#([\p{L}\p{N}_-]+)/gu;
  let m; while ((m = re.exec(src))) out.add(m[1].toLowerCase());
  return [...out];
}
let tlBatchOn = false;
const tlBatch = new Set();
function toggleBatch(id) {
  if (!id) return;
  if (tlBatch.has(id)) tlBatch.delete(id); else tlBatch.add(id);
  buzz(8);
  const el = document.querySelector('[data-mid="' + id + '"]');
  if (el) { el.classList.toggle('tl-sel', tlBatch.has(id)); const b = el.querySelector('.tl-batch-badge'); if (b) b.textContent = tlBatch.has(id) ? '✓' : ''; }
  const c = $('batchCount'); if (c) c.textContent = tlBatch.size + ' selected';
}
async function batchFav() {
  const ids = [...tlBatch]; if (!ids.length) return;
  buzz(12);
  ids.forEach(id => { const it = state.items.find(x => x.id === id); if (it) { it.fav = true; api('PATCH', '/api/items/' + id, { fav: true }).catch(() => {}); } });
  saveCache(); tlBatch.clear(); tlBatchOn = false; renderTimeline(); toast('Favorited ');
}
async function batchDelete() {
  const mine = [...tlBatch].map(id => state.items.find(x => x.id === id)).filter(it => it && it.from === ME());
  if (!mine.length) { errbar('You can only unsend your own.'); return; }
  if (!(await lhConfirm('Unsend ' + mine.length + ' item' + (mine.length === 1 ? '' : 's') + ' for both of you? ', { okText: 'Unsend', danger: true }))) return;
  tlBatch.clear(); tlBatchOn = false;
  scheduleDeletes(mine, mine.length + (mine.length === 1 ? ' item deleted' : ' items deleted'));
}
function setupPullRefresh() {
  let pill = null;
  const ensurePill = () => { if (pill) return pill; pill = document.createElement('div'); pill.id = 'ptrPill'; pill.className = 'ptr-pill'; pill.textContent = 'Pull to refresh'; document.body.appendChild(pill); return pill; };
  document.querySelectorAll('#view-home, #view-timeline').forEach(el => {
    if (el.dataset.ptr) return; el.dataset.ptr = '1';
    let sy = null;
    el.addEventListener('touchstart', e => { if (el.scrollTop <= 0 && e.touches[0]) sy = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchmove', e => {
      if (sy === null || !e.touches[0]) return;
      const dy = e.touches[0].clientY - sy;
      if (dy > 12) { const p = ensurePill(); p.classList.add('show'); p.style.transform = 'translate(-50%, ' + Math.min(dy - 12, 84) + 'px)'; p.textContent = dy > 85 ? 'Release to refresh' : 'Pull to refresh'; }
    }, { passive: true });
    el.addEventListener('touchend', e => {
      if (sy === null) return;
      const ch = e.changedTouches[0]; const dy = ch ? ch.clientY - sy : 0;
      const was = el.scrollTop <= 0;
      sy = null;
      if (pill) { pill.classList.remove('show'); pill.style.transform = ''; }
      if (dy > 85 && was) { buzz(12); pollOnce().catch(() => {}).finally(() => renderCurrent()); }
    }, { passive: true });
  });
}
function renderTimeline() {
  const v = $('view-timeline');
  const gridOn = state.tlFilter === 'photo' && localStorage.getItem('lh.tlGrid') === '1';
  v.classList.toggle('tl-grid', gridOn);
  if (!state.items.length) {
    v.innerHTML = `<div class="empty"><span class="e">${ic('book', 'empty-art')}</span>Nothing here yet.<br>Add photos, messages, videos or voice notes and they’ll arrange themselves by your monthsaries & anniversaries.</div>`;
    return;
  }
  const start = state.roomObj && state.roomObj.start;
  const groups = {};
  const tlItems = state.tlFilter === 'all' ? state.items.filter(i => !isGhost(i)) : state.tlFilter === 'fav' ? state.items.filter(i => i.fav && !isGhost(i)) : state.items.filter(i => i.type === state.tlFilter && !isGhost(i));
  (state.tlTag ? tlItems.filter(it => itemTags(it).includes(state.tlTag)) : tlItems).forEach(it => {
    const date = it.happened_on || todayStr();
    const k = start ? monthsSince(start, date) : 0;
    (groups[k] = groups[k] || []).push(it);
  });
  let keys = Object.keys(groups).map(Number).sort((a, b) => state.tlMode === 'story' ? a - b : b - a);

  const tagCounts = {};
  state.items.filter(i => !isGhost(i)).forEach(it => itemTags(it).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
  const topTags = Object.keys(tagCounts).sort((a, b) => tagCounts[b] - tagCounts[a]).slice(0, 8);
  const head = `<div class="tl-head">
      <div class="tl-title">Our story</div>
      <div class="seg" id="tlSeg">
        <button data-m="timeline" class="${state.tlMode === 'timeline' ? 'on' : ''}">Newest</button>
        <button data-m="story" class="${state.tlMode === 'story' ? 'on' : ''}">Story</button>
      </div>
      <button type="button" class="tl-grid-btn${gridOn ? ' on' : ''}" id="tlGridBtn" aria-label="Toggle photo grid">${ic('image', 'ic-sm')} Grid</button>
      <button type="button" class="tl-grid-btn${tlBatchOn ? ' on' : ''}" id="tlBatchBtn" aria-label="Select multiple moments">Select</button>
    </div>
    <div class="tl-chips" id="tlChips">
      ${[['all', 'All', 'heart'], ['photo', 'Photos', 'camera'], ['video', 'Videos', 'video'], ['voice', 'Voice', 'mic'], ['message', 'Messages', 'chat'], ['note', 'Notes', 'mail'], ['fav', 'Favorites', 'star']].map(([k, l, icn]) => `<button type="button" data-f="${k}" class="${state.tlFilter === k ? 'on' : ''}">${ic(icn, 'ic-sm')} ${l}</button>`).join('')}
    </div>
    ${topTags.length ? `<div class="tl-tags">${topTags.map(t => `<button type="button" data-tag="${esc(t)}" class="${state.tlTag === t ? 'on' : ''}">#${esc(t)}</button>`).join('')}${state.tlTag ? `<button type="button" data-tag="" class="tl-tag-clear">✕ clear #${esc(state.tlTag)}</button>` : ''}</div>` : ''}
    ${keys.length > 1 && start ? `<div class="tl-jumps" id="tlJumps">${keys.map(k => `<button type="button" data-jumpm="${k}">${esc(new Date(addMonthsStr(start, k) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: '2-digit' }))}</button>`).join('')}</div>` : ''}`;

  let html = head + (keys.length ? '' : `<div class="empty"><span class="e">${ic('search', 'empty-art')}</span>Nothing in this filter yet — add one with the + button.</div>`);
  keys.forEach((k, gi) => {
    const meta = milestoneMeta(start, start ? addMonthsStr(start, k) : todayStr());
    const list = groups[k].slice().sort((a, b) => {
      const da = a.happened_on || todayStr(), db = b.happened_on || todayStr();
      if (da !== db) return state.tlMode === 'story' ? da.localeCompare(db) : db.localeCompare(da);
      return b.created_at - a.created_at;
    });
    let itemsHtml = '';
    list.forEach(it => { itemsHtml += timelineItem(it); });
    html += `<div class="tl-group" id="tlg-${k}">
      <div class="tl-monthhead">${esc(new Date((start ? addMonthsStr(start, k) : todayStr()) + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</div>
      ${gi === 0 && list.some(i => i.type === 'photo') ? `<div class="tl-thumbs">${list.filter(i => i.type === 'photo').slice(0, 3).map(i => `<img class="tl-thumb" data-open="${i.id}" src="${esc(mediaUrlOf(i.thumb || i.media))}" data-mp="${esc(i.thumb || i.media)}" loading="lazy" decoding="async" alt="">`).join('')}</div>` : ''}
      <div class="tl-badge ${meta.anni ? 'anni' : ''} tl-reveal">
        <span class="ic">${meta.icon === 'sprout' ? ic('sprout', 'group-ic') : stickerSVG(meta.icon === 'party' ? 'star' : meta.icon, 'group-ic')}</span>
        <span class="t">${esc(meta.title)}</span>
        <span class="s">${esc(meta.sub)}</span>
      </div>
      ${itemsHtml}
    </div>`;
  });
  if (!state.itemsComplete) html += `<button type="button" class="btn ghost block" id="loadOlderTl" style="margin:4px 0 18px">${loadingOlderItems ? 'Loading older memories…' : `${ic('heart', 'ic-sm', true)} Load older memories`}</button>`;
  v.innerHTML = html;
  setupTimelineReveal(v);
  const loadTlBtn = $('loadOlderTl');
  if (loadTlBtn) loadTlBtn.onclick = () => loadOlderItems();
  $('tlChips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlFilter = b.dataset.f; renderTimeline(); buzz(8);
  });
  v.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { const t = b.dataset.tag; state.tlTag = (!t || state.tlTag === t) ? null : t; buzz(8); renderTimeline(); });
  const tlBatchBtnEl = $('tlBatchBtn'); if (tlBatchBtnEl) tlBatchBtnEl.onclick = () => { tlBatchOn = !tlBatchOn; if (!tlBatchOn) tlBatch.clear(); buzz(10); renderTimeline(); };
  if (tlBatchOn) {
    const bb = document.createElement('div');
    bb.className = 'batch-bar'; bb.id = 'batchBar';
    bb.innerHTML = `<span id="batchCount">${tlBatch.size} selected</span><button type="button" class="btn primary small" id="batchFav">Favorite</button><button type="button" class="btn ghost small" id="batchDel">Unsend</button><button type="button" class="btn ghost small" id="batchDone">Done</button>`;
    v.appendChild(bb);
    $('batchFav').onclick = batchFav;
    $('batchDel').onclick = batchDelete;
    $('batchDone').onclick = () => { tlBatchOn = false; tlBatch.clear(); renderTimeline(); };
  }
  const jumpsEl = $('tlJumps');
  if (jumpsEl) jumpsEl.onclick = e => { const b = e.target.closest('[data-jumpm]'); if (!b) return; const gEl = document.getElementById('tlg-' + b.dataset.jumpm); if (gEl) gEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); };
  if (keys.length > 1 && start) {
    const jFab = document.createElement('button');
    jFab.type = 'button'; jFab.className = 'tl-jump-fab'; jFab.id = 'tlJumpFab';
    jFab.setAttribute('aria-label', 'Jump to an older month');
    const nk = keys[1];
    jFab.innerHTML = CAL_SVG + `<span class="tlf-m">${esc(new Date(addMonthsStr(start, nk) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: '2-digit' }))}</span>`;
    jFab.onclick = () => { const gEl = document.getElementById('tlg-' + nk); if (gEl) gEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); buzz(8); };
    v.appendChild(jFab);
  }
  const gridBtn = $('tlGridBtn');
  if (gridBtn) gridBtn.onclick = () => {
    const onEl = localStorage.getItem('lh.tlGrid') !== '1';
    try { onEl ? localStorage.setItem('lh.tlGrid', '1') : localStorage.removeItem('lh.tlGrid'); } catch {}
    if (onEl && state.tlFilter !== 'photo') state.tlFilter = 'photo';
    renderTimeline(); buzz(8);
  };
  $('tlSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlMode = b.dataset.m; renderTimeline();
  });
  v.querySelectorAll('[data-fav]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.fav); if (it) toggleFav(it); }));
  v.querySelectorAll('[data-editcap]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.editcap); if (it) editCaptionOf(it); }));
  v.querySelectorAll('[data-editmsg]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.editmsg); if (it) editMessageText(it); }));
  v.querySelectorAll('[data-editnote]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.editnote); if (it) editMessageText(it); }));
  v.querySelectorAll('[data-delitem]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); delItem(n.dataset.delitem); }));
  v.querySelectorAll('[data-open]').forEach(n => n.addEventListener('click', () => { if (tlBatchOn) { toggleBatch(n.dataset.open); return; } openViewerById(n.dataset.open, n.querySelector('img')); }));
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
  const dObj = new Date(date + 'T00:00:00');
  const dMon = dObj.toLocaleDateString(undefined, { month: 'short' });
  const dDom = dObj.getDate();
  let media = '';
  if (it.type === 'photo') media = `<img class="tl-media" src="${esc(mediaUrlOf(it.thumb || it.media))}" data-mp="${esc(it.thumb || it.media)}" data-open="${it.id}" loading="lazy" decoding="async" alt="">`;
  else if (it.type === 'video') media = vidTileHtml(it, 'tl-vid');
  else if (it.type === 'voice') media = `<div class="voice-row">${waveHtml(it)}<button type="button" class="voice-speed" data-vspeed aria-label="Voice playback speed">${rateLabel(voiceRate())}</button><button type="button" class="voice-stt" data-stt="${it.id}" aria-label="Turn this voice note into text">${ic('pen', 'ic-sm')}</button></div>`;
  const cap = it.caption || it.text || '';
  const label = { message: 'Message', photo: 'Photo', video: 'Video', voice: 'Voice note', note: 'Love note' }[it.type] || '';
  const isPhoto = it.type === 'photo';
  const acts = `${it.from === ME() && ['photo', 'video', 'voice'].includes(it.type) ? `<button type="button" class="tl-act" data-editcap="${it.id}" aria-label="Edit caption">${ic('pen', 'ic-sm')}</button>` : ''}${it.from === ME() && it.type === 'message' ? `<button type="button" class="tl-act" data-editmsg="${it.id}" aria-label="Edit message">${ic('pen', 'ic-sm')}</button>` : ''}${it.from === ME() && it.type === 'note' && !isGhost(it) ? `<button type="button" class="tl-act" data-editnote="${it.id}" aria-label="Edit love note">${ic('pen', 'ic-sm')}</button>` : ''}${it.from === ME() ? `<button type="button" class="tl-act" data-delitem="${it.id}" aria-label="Unsend / delete this">${ic('trash', 'ic-sm')}</button>` : ''}<button type="button" class="tl-act ${it.fav ? 'on' : ''}" data-fav="${it.id}" aria-label="${it.fav ? 'Remove from favorites' : 'Add to favorites'}">${starHtml(it.fav, 'ic-sm')}</button>`;
  const meta = `<div class="meta"><span class="who">${esc(who)}</span><span>·</span><span>${esc(date)}</span>${date === todayStr() ? '<span class="tl-today">today</span>' : '<span>·</span><span class="tl-type">' + esc(label) + '</span>'}<span class="tl-acts">${acts}</span></div>`;
  const placeHtml = it.place ? `<div class="tl-place">${PIN_SVG}<span>${esc(it.place)}</span></div>` : '';
  const tagsHtml = itemTags(it).length ? `<div class="tl-item-tags">${itemTags(it).map(t => `<button type="button" data-tag="${esc(t)}" class="${state.tlTag === t ? 'on' : ''}">#${esc(t)}</button>`).join('')}</div>` : '';
  const favBadge = it.fav ? `<span class="tl-fav-badge" aria-hidden="true">${ic('heart', 'ic-sm', true)}</span>` : '';
  const dateBadge = `<span class="tl-datebadge">${esc(dMon)} ${dDom}</span>`;
  const body = isPhoto
    ? `<div class="tl-pol-media">${media}${favBadge}${dateBadge}</div>${cap ? `<div class="tl-pol-cap">${esc(cap)}</div>` : ''}${placeHtml}${tagsHtml}`
    : `${cap ? `<div class="txt">${esc(cap)}</div>` : ''}${media}${placeHtml}${tagsHtml}`;
  return `<div class="tl-item${tlBatch.has(it.id) ? ' tl-sel' : ''}${isPhoto ? ' tl-photo-item' : ''}" data-mid="${it.id}">
    <div class="tl-rail"><span class="tl-raildate">${esc(dMon)}<br>${dDom}</span><div class="tl-dot"></div></div>
    <div class="tl-card${isPhoto ? ' tl-polaroid' : ''}">
      ${tlBatchOn ? `<span class="tl-batch-badge">${tlBatch.has(it.id) ? '✓' : ''}</span>` : ''}
      ${meta}
      ${body}
    </div>
  </div>`;
}

/* ── CHAT ────────────────────────────────────────────────── */
/* Chat scroll state: stick to the newest message (on entering chat, or while
   near the bottom) until the reader deliberately scrolls up; otherwise keep
   their reading spot anchored on the first visible bubble. */
let pendingChatBottom = false;
let chatStickBottom = true;
let chatAnchorId = null, chatAnchorDy = 0;
let chatScrollFreezeUntil = 0;
let chatMediaRO = null;
function recaptureChatAnchor() {
  const sc = $('chatScroll'); if (!sc || state.view !== 'chat') return;
  const sr = sc.getBoundingClientRect();
  const row = [...sc.querySelectorAll('[data-react]')].find(n => n.getBoundingClientRect().bottom > sr.top + 8);
  chatAnchorId = row ? row.dataset.react : null;
  chatAnchorDy = row ? row.getBoundingClientRect().top - sr.top : 0;
}
function applyChatScroll() {
  const scroll = $('chatScroll'); if (!scroll) return;
  if (!chatStickBottom && Date.now() < chatScrollFreezeUntil) return; // search jump in flight
  if (chatStickBottom) { scroll.scrollTop = scroll.scrollHeight; return; }
  if (chatAnchorId) {
    const el = scroll.querySelector('[data-react="' + String(chatAnchorId).replace(/["\\]/g, '') + '"]');
    if (el) scroll.scrollTop += el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - chatAnchorDy;
  }
}
function paintChatDown() {
  const scroll = $('chatScroll'), downBtn = $('chatDown');
  if (!scroll || !downBtn) return;
  downBtn.classList.toggle('show', scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 160);
}
function observeChatMedia() {
  const scroll = $('chatScroll'); if (!scroll) return;
  if (chatMediaRO) { chatMediaRO.disconnect(); chatMediaRO = null; }
  if ('ResizeObserver' in window) {
    const mediaEls = scroll.querySelectorAll('img, video, .typing-row');
    if (mediaEls.length) {
      chatMediaRO = new ResizeObserver(() => { applyChatScroll(); paintChatDown(); });
      mediaEls.forEach(m => chatMediaRO.observe(m));
    }
  }
}
function paintChatReplyBar() {
  const bar = $('replyBar'); if (!bar) return;
  bar.hidden = !state.replyTo;
  if (state.replyTo) { const t = $('replyBarText'); if (t) t.textContent = replyLabel(state.replyTo); }
}
/* Swap in freshly signed URLs in place (no rebuild, no blink) when a signing
   pass lands new links after a render already happened. */
function refreshChatMediaSrcs() {
  const scroll = $('chatScroll'); if (!scroll) return;
  scroll.querySelectorAll('[data-open]').forEach(el => {
    const it = state.items.find(x => x.id === el.dataset.open);
    if (!it) return;
    if (el.classList.contains('vid-tile')) {
      const img = el.querySelector('img.vid-poster');
      if (img && it.thumb) { const u = mediaUrlOf(it.thumb); if (u && img.getAttribute('src') !== u) img.src = u; }
      return;
    }
    const pth = it.type === 'photo' ? (it.thumb || it.media) : it.media;
    if (!pth) return;
    const url = mediaUrlOf(pth);
    if (url && el.getAttribute('src') !== url) {
      el.src = url;
      if (url.indexOf('/object/sign/') >= 0) delete el.dataset.pubFbk;
    }
  });
}
const chatRowSig = (it, first, last) => [it.type, it.text || '', it.caption || '', it.media || '', it.thumb || '', it.duration || '', JSON.stringify(it.reaction || {}), JSON.stringify(it.reply || null), first ? 1 : 0, last ? 1 : 0, it.type === 'poll' ? pollVoteKey(it.id) : ''].join('|');
/* Incremental chat render: reconcile bubble rows by id instead of rebuilding
   the whole chat. Kept rows (and their loaded photos) are never touched, so
   sends, uploads and polls no longer blink the page like a refresh. */
function syncChatRows(scroll, chat) {
  if (!scroll) return;
  const sameGroup = (a, b) => a && b && a.from === b.from && fmtDay(a.created_at) === fmtDay(b.created_at) && Math.abs(b.created_at - a.created_at) < 300000;
  const desired = [];
  if (!state.itemsComplete) desired.push({
    key: 'older', sig: loadingOlderItems ? 'loading' : 'ready',
    make: () => {
      const b = elFrom(`<button type="button" class="load-older" id="loadOlderChat">${loadingOlderItems ? 'Loading older messages…' : `${ic('heart', 'ic-sm', true)} Older messages`}</button>`);
      b.onclick = () => loadOlderItems();
      return b;
    }
  });
  let lastDay = '';
  let newSepDone = false;
  const unreadUpto = Number(localStorage.getItem(CHAT_SEEN_KEY) || 0) || Infinity;
  chat.forEach((it, idx) => {
    const day = fmtDay(it.created_at);
    if (day !== lastDay) { desired.push({ key: 'day:' + day, sig: day, make: () => elFrom(`<div class="day-sep"><span>${day}</span></div>`) }); lastDay = day; }
    if (chatUnreadCutoff && !newSepDone && it.from !== ME() && it.created_at > chatUnreadCutoff && it.created_at <= unreadUpto) { desired.push({ key: 'newmsg', sig: 'n1', make: () => elFrom(`<div class="new-sep"><span>New messages</span></div>`) }); newSepDone = true; }
    const first = !sameGroup(chat[idx - 1], it), last = !sameGroup(it, chat[idx + 1]);
    desired.push({ key: 'row:' + it.id, sig: chatRowSig(it, first, last), make: () => chatBubble(it, { first, last }) });
  });
  if (!chat.length) desired.push({
    key: 'empty', sig: 'x',
    make: () => elFrom(`<div class="chat-empty"><div class="av-stack"><span class="avatar av-him">${avatarHtml('him')}</span><span class="avatar av-her">${avatarHtml('her')}</span></div><div class="ce-title">Say hello to ${esc(NAME(OTHER(ME())))}</div><div class="ce-sub">Your messages, photos, videos and voice notes will live here.</div></div>`)
  });
  desired.push({
    key: 'typing', sig: 'x',
    make: () => elFrom(`<div class="typing-row" id="typingRow" hidden><div class="avatar ${OTHER(ME()) === 'him' ? 'av-him' : 'av-her'}" id="typingAvatar"></div><div class="bubble tdots"><span></span><span></span><span></span></div></div>`)
  });
  const keyOf = node => {
    if (!node || !node.classList) return null;
    if (node.id === 'typingRow') return 'typing';
    if (node.id === 'loadOlderChat') return 'older';
    if (node.classList.contains('day-sep')) return 'day:' + (node.textContent || '').trim();
    if (node.classList.contains('new-sep')) return 'newmsg';
    if (node.classList.contains('chat-empty')) return 'empty';
    if (node.dataset && node.dataset.react) return 'row:' + node.dataset.react;
    return null;
  };
  const existing = new Map();
  [...scroll.children].forEach(n => { const k = keyOf(n); if (k && !existing.has(k)) existing.set(k, n); });
  const keep = new Set();
  const placed = desired.map(d => {
    let node = existing.get(d.key);
    if (node && d.key !== 'typing' && node.dataset.sig !== d.sig) node = null;
    if (!node) { node = d.make(); node.dataset.sig = d.sig; }
    keep.add(node);
    return node;
  });
  [...scroll.children].forEach(n => { if (!keep.has(n)) n.remove(); });
  let after = null;
  for (let k = placed.length - 1; k >= 0; k--) {
    const node = placed[k];
    if (node.parentNode !== scroll || node.nextSibling !== after) scroll.insertBefore(node, after);
    after = node;
  }
  /* Seen label: re-home only when my last bubble actually changed. */
  const mineLast = [...chat].reverse().find(x => x.from === ME());
  const curLbl = scroll.querySelector('.seen-label');
  const curRow = curLbl && curLbl.closest('[data-react]');
  if (mineLast && !(curLbl && curRow && curRow.dataset.react === mineLast.id && curLbl.dataset.ts == mineLast.created_at)) {
    if (curLbl) curLbl.remove();
    const rowEl = scroll.querySelector('[data-react="' + String(mineLast.id).replace(/["\\]/g, '') + '"]');
    const col = rowEl && rowEl.querySelector('.bubble-col');
    if (col) {
      const lbl = document.createElement('div');
      lbl.className = 'seen-label'; lbl.id = 'seenLabel'; lbl.dataset.ts = mineLast.created_at; lbl.textContent = 'Seen';
      col.appendChild(lbl);
    }
  } else if (!mineLast && curLbl) curLbl.remove();
  paintSeen();
  paintTypingRow();
  refreshChatMediaSrcs();
}
function sttSupported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
async function transcribeVoice(id, btn) {
  const it = state.items.find(x => x.id === id); if (!it) return;
  if (!sttSupported()) { lhDialog({ message: 'Voice-to-text needs Chrome on Android (it plays the note out loud while the microphone listens). On this phone, press play and listen the classic way.', okText: 'Got it' }); return; }
  if (!localStorage.getItem('lh.sttOk')) {
    const okY = await lhConfirm('Babiii will play the voice note out loud while your microphone listens, then write down what it hears. Chrome sends that audio to Google speech service for this. Continue?', { okText: 'Yes, transcribe' });
    if (!okY) return;
    try { localStorage.setItem('lh.sttOk', '1'); } catch {}
  }
  const wrap = btn.closest('.bubble') || btn.closest('.voice-row') || btn.parentElement;
  if (!wrap) return;
  const audio = wrap.querySelector('audio');
  let out = wrap.querySelector('.stt-out');
  if (!out) { out = document.createElement('div'); out.className = 'stt-out'; wrap.appendChild(out); }
  out.textContent = 'Listening… play it loud in a quiet room.';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = false;
  let finals = '';
  rec.onresult = e => { let inter = ''; for (const r of e.results) { if (r.isFinal) finals += r[0].transcript; else inter += r[0].transcript; } out.textContent = (finals + inter).trim() || 'Listening…'; };
  rec.onerror = () => { out.textContent = 'Could not hear it clearly — try again with the volume up.'; };
  rec.onend = () => { try { if (audio) audio.pause(); } catch {} if (audio) audio.playbackRate = voiceRate(); if (finals.trim()) out.textContent = finals.trim(); };
  try { if (audio) { audio.playbackRate = 1; await audio.play(); } } catch {}
  try { rec.start(); } catch { out.textContent = 'Microphone is blocked — allow mic access to transcribe.'; try { if (audio) audio.pause(); } catch {} }
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-stt]');
  if (b) { e.preventDefault(); transcribeVoice(b.dataset.stt, b); }
});
function wireChatShell() {
  const scroll = $('chatScroll');
  $('chatAttach').addEventListener('click', () => openCompose('photo', true));
  $('chatVoice').addEventListener('click', () => openCompose('voice'));
  const chs = $('chatHeadSearch'); if (chs) chs.addEventListener('click', () => { const sb = $('searchBtn'); if (sb) sb.click(); });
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
  const chipsEl = $('chatChips');
  if (chipsEl) chipsEl.addEventListener('click', e => { const b = e.target.closest('[data-chip]'); if (!b) return; ta.value = b.dataset.chip; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; paintSend(); sendChat(); });
  const downBtn = $('chatDown');
  // Only genuine gestures change stick/anchor state; programmatic pinning and
  // browser scroll-anchoring must not fight their own fixes.
  let userArmed = false, scrollArmTimer = null, anchorRaf = 0;
  ['pointerdown', 'touchstart', 'wheel'].forEach(ev => scroll.addEventListener(ev, () => { userArmed = true; }, { passive: true }));
  scroll.addEventListener('scroll', () => {
    paintChatDown();
    if (!userArmed) return;
    chatStickBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 180;
    if (!chatStickBottom && !anchorRaf && window.requestAnimationFrame) {
      anchorRaf = requestAnimationFrame(() => { anchorRaf = 0; recaptureChatAnchor(); });
    }
    clearTimeout(scrollArmTimer);
    scrollArmTimer = setTimeout(() => { userArmed = false; }, 300);
  }, { passive: true });
  if (downBtn) downBtn.addEventListener('click', () => { chatStickBottom = true; scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }); buzz(8); });
  $('replyCancel').addEventListener('click', () => { state.replyTo = null; paintChatReplyBar(); });
  /* long-press a bubble → reactions / reply / delete */
  let lpTimer = null, lpFiredAt = 0;
  const closeActions = () => { const b = $('chatActions'); if (b) b.remove(); };
  scroll.addEventListener('click', e => {
    if (Date.now() - lpFiredAt < 600) return; // long-press just fired: eat this tap
    if (document.getElementById('chatActions')) return; // action bar open: not a viewer tap
    const o = e.target.closest('[data-open]');
    if (o && !e.target.closest('button') && !e.target.closest('a')) openViewerById(o.dataset.open, o.tagName === 'IMG' ? o : o.querySelector('img'));
  });
  scroll.addEventListener('pointerdown', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('a') || e.target.closest('button') || e.target.closest('audio') || e.target.closest('video')) return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFiredAt = Date.now(); buzz(18);
      const it = state.items.find(x => x.id === row.dataset.react); if (!it) return;
      closeActions();
      const bar = elFrom(`<div class="chat-actions" id="chatActions">
        ${[['stk:heart', 'heart'], ['stk:joyful', 'joyful'], ['stk:surprised', 'surprised'], ['stk:lovestruck', 'lovestruck'], ['stk:grateful', 'grateful'], ['stk:star', 'star']].map(([v, k]) => `<button type="button" data-em="${v}" aria-label="React">${stickerSVG(k, 'rx-sticker')}</button>`).join('')}
        <span class="ca-sep"></span>
        <button type="button" data-act="reply" aria-label="Reply to this message">${ic('reply')}</button>
        <button type="button" data-act="fav" aria-label="${it.fav ? 'Remove from favorites' : 'Add to favorites'}">${starHtml(it.fav)}</button>
        ${it.from === ME() && it.type === 'message' ? `<button type="button" data-act="edit" aria-label="Edit message">${ic('pen')}</button>` : ''}${it.from === ME() && ['photo', 'video', 'voice'].includes(it.type) ? `<button type="button" data-act="editcap" aria-label="Edit caption">${ic('chat')}</button>` : ''}${it.from === ME() ? `<button type="button" data-act="del" aria-label="Delete this message">${ic('trash')}</button>` : ''}
      </div>`);
      (row.querySelector('.bubble-col') || row).appendChild(bar);
      bar.addEventListener('click', async ev => {
        const b = ev.target.closest('button'); if (!b) return;
        ev.stopPropagation();
        if (b.dataset.em) setReaction(it, b.dataset.em);
        else if (b.dataset.act === 'reply') { setReply(it); closeActions(); return; }
        else if (b.dataset.act === 'edit') {
          closeActions();
          const nv = await lhPrompt('Edit message', it.text || '');
          if (nv !== null && nv.trim() && nv.trim() !== it.text) {
            const old = it.text; it.text = nv.trim().slice(0, 4000); renderCurrent();
            api('PATCH', '/api/items/' + it.id, { text: it.text }).catch(e => { it.text = old; errbar(e.message); renderCurrent(); });
          }
          return;
        }
        else if (b.dataset.act === 'fav') { closeActions(); toggleFav(it); return; }
        else if (b.dataset.act === 'editcap') { closeActions(); editCaptionOf(it); return; }
        else if (b.dataset.act === 'del') { closeActions(); delItem(it.id); return; }
        closeActions();
      });
    }, 450);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => scroll.addEventListener(ev, () => clearTimeout(lpTimer), { passive: true }));
  /* swipe a bubble sideways → reply (Messenger-style). Rows carry
     touch-action: pan-y, so vertical scrolling stays native while
     horizontal drags reach us as pointermove events. */
  let swipe = null;
  scroll.addEventListener('pointerdown', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('a') || e.target.closest('button') || e.target.closest('audio') || e.target.closest('video') || e.target.closest('input') || e.target.closest('textarea')) { swipe = null; return; }
    swipe = { id: e.pointerId, row, x0: e.clientX, y0: e.clientY, dx: 0, engaged: false };
  }, { passive: true });
  scroll.addEventListener('pointermove', e => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x0, dy = e.clientY - swipe.y0;
    if (!swipe.engaged) {
      if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      swipe.engaged = true;
      clearTimeout(lpTimer);
      swipe.row.classList.add('swiping');
    }
    swipe.dx = dx;
    swipe.row.style.transform = `translateX(${Math.max(-90, Math.min(90, dx * 0.62))}px)`;
  }, { passive: true });
  const endSwipe = e => {
    if (!swipe || (e.pointerId !== undefined && e.pointerId !== swipe.id)) return;
    const sw = swipe; swipe = null;
    sw.row.classList.remove('swiping');
    sw.row.style.transform = '';
    if (sw.engaged && Math.abs(sw.dx) >= 62) {
      const it = state.items.find(x => x.id === sw.row.dataset.react);
      if (it) { closeActions(); setReply(it); buzz(18); }
    }
  };
  scroll.addEventListener('pointerup', endSwipe);
  scroll.addEventListener('pointercancel', endSwipe);
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#chatActions')) closeActions(); }, true);
  scroll.addEventListener('click', e => {
    if (e.target.closest('#chatActions')) { lpFiredAt = 0; return; } // unsend/react taps right after long-press must land
    if (Date.now() - lpFiredAt < 700) { e.preventDefault(); e.stopPropagation(); lpFiredAt = 0; }
  }, true);
  scroll.addEventListener('dblclick', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('.bubble.media') || e.target.closest('audio') || e.target.closest('a')) return;
    const it = state.items.find(x => x.id === row.dataset.react);
    if (it) toggleHeart(it);
  });
  // keep the newest messages in view when the phone keyboard opens, Messenger-style
  ta.addEventListener('focus', () => setTimeout(() => { const sc = $('chatScroll'); if (sc) sc.scrollTop = sc.scrollHeight; }, 350));
  if (!document.body.dataset.vvBound) {
    document.body.dataset.vvBound = '1';
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => {
      const sc = $('chatScroll');
      if (sc && state.view === 'chat' && !$('view-chat').hidden) sc.scrollTop = sc.scrollHeight;
    });
  }
}
function renderChat() {
  const v = $('view-chat');
  const prevTa = $('chatText');
  const prevDraft = prevTa ? prevTa.value : '';
  const prevFocus = !!prevTa && document.activeElement === prevTa;
  const prevScrollEl = $('chatScroll');
  const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;
  const prevScrollH = prevScrollEl ? prevScrollEl.scrollHeight : 0;
  const prevClientH = prevScrollEl ? prevScrollEl.clientHeight : 0;
  if (prevScrollEl && prevClientH > 0 && !pendingChatBottom) recaptureChatAnchor();
  else { chatAnchorId = null; chatAnchorDy = 0; }
  // Stick to the newest message when entering chat (pendingChatBottom), when
  // already near the bottom, or when the previous view was hidden (zeroed
  // metrics). The old height-delta math broke whenever photos collapsed.
  chatStickBottom = pendingChatBottom || !prevScrollEl || prevClientH === 0 || (prevScrollH - prevScrollTop - prevClientH < 180);
  pendingChatBottom = false;
  const chat = state.items.filter(i => ['message', 'photo', 'video', 'voice', 'poll'].includes(i.type) && !isSchedPending(i))
    .sort((a, b) => a.created_at - b.created_at);
  // Build the shell (input bar + listeners) once; after that, renders only
  // reconcile bubble rows — sends/uploads/polls no longer rebuild (blink)
  // the whole chat or reload every photo in it.
  if (!(prevScrollEl && $('chatText') && $('chatSend'))) {
    v.innerHTML = `<div class="chat-wrap">
    <div class="chat-head2"><div class="ch2-avas"><span class="avatar av-him">${avatarHtml('him')}</span><span class="avatar av-her">${avatarHtml('her')}</span><span class="ch2-heart">${ic('heart', '', true)}</span></div><div class="ch2-meta"><div class="ch2-name">${esc(NAME('him'))} & ${esc(NAME('her'))}</div><div class="ch2-sub" id="chatHeadSub"></div></div><button type="button" class="ch2-btn" id="chatHeadSearch" aria-label="Search messages">${ic('search', 'ic-sm')}</button></div>
    <div class="chat-scroll" id="chatScroll"></div><button class="chat-down" id="chatDown" aria-label="Scroll to newest messages">↓</button>
    <div class="reply-bar" id="replyBar" hidden><span>↩</span><span class="rb-txt" id="replyBarText"></span><button type="button" id="replyCancel" aria-label="Cancel reply">✕</button></div>
    <div class="outbox-pill" id="outboxPill" hidden></div>
    <div class="chat-chips" id="chatChips"><button type="button" data-chip="Good morning">Good morning</button><button type="button" data-chip="Miss you">Miss you</button><button type="button" data-chip="Thinking of you">Thinking of you</button><button type="button" data-chip="Love you">Love you</button></div>
    <div class="chat-input">
      <div class="pill">
        <button type="button" class="oi-in" id="chatAttach" aria-label="Send a photo or video"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l4-4 4 4 3-3 5 5"/><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/></svg></button>
        <textarea id="chatText" rows="1" placeholder="Message ${esc(NAME(OTHER(ME())))}…"></textarea>
        <button type="button" class="oi-in" id="chatVoice" aria-label="Send a voice note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
        <button class="send" id="chatSend" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l16-8-6 16-3-6z"/></svg></button>
      </div>
    </div></div>`;
    wireChatShell();
    const ta = $('chatText');
    if (prevDraft) { ta.value = prevDraft; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; $('chatSend').classList.toggle('ready', ta.value.trim().length > 0); }
    if (prevFocus) { try { ta.focus({ preventScroll: true }); } catch { ta.focus(); } }
  }
  syncChatRows($('chatScroll'), chat);
  paintPresence();
  refreshOutboxPill();
  restoreChatDraft();
  paintChatReplyBar();
  applyChatScroll();
  if (window.requestAnimationFrame) requestAnimationFrame(applyChatScroll);
  observeChatMedia();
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
function toggleHeart(it) { return setReaction(it, 'stk:heart'); }
async function toggleFav(it) {
  const next = !it.fav;
  it.fav = next; buzz(20);
  renderCurrent();
  const fv = $('viewerFav');
  if (fv && viewerItem === it) { fv.innerHTML = starHtml(next); fv.classList.toggle('on', next); }
  try {
    const res = await api('PATCH', '/api/items/' + it.id, { fav: next });
    if (res && res.item && typeof res.item.fav === 'boolean' && res.item.fav !== it.fav) { it.fav = res.item.fav; renderCurrent(); }
  } catch (e) { it.fav = !next; errbar(e.message); renderCurrent(); if (fv && viewerItem === it) { fv.innerHTML = starHtml(it.fav); fv.classList.toggle('on', it.fav); } }
}
async function editMessageText(it) {
  const nv = await lhPrompt('Edit message', it.text || '');
  if (nv !== null && nv.trim() && nv.trim() !== it.text) {
    const old = it.text; it.text = nv.trim().slice(0, 4000); renderCurrent();
    try { await api('PATCH', '/api/items/' + it.id, { text: it.text }); } catch (e) { it.text = old; errbar(e.message); renderCurrent(); }
  }
}
async function editCaptionOf(it) {
  const cur = it.caption || '';
  const nv = await lhPrompt('Edit caption', cur);
  if (nv === null) return;
  const clean = nv.trim().slice(0, 4000);
  if (clean === cur) return;
  const old = it.caption; it.caption = clean;
  renderCurrent(); syncViewerCaption(it);
  try { await api('PATCH', '/api/items/' + it.id, { caption: clean }); toast('Caption saved '); }
  catch (e) { it.caption = old; errbar(e.message); renderCurrent(); syncViewerCaption(it); }
}
function syncViewerCaption(it) {
  const stage = $('viewerStage');
  if (!stage || $('viewer').hidden || viewerItem !== it) return;
  const cap = (it.caption || '').trim();
  let capEl = stage.querySelector('.viewer-cap');
  if (capEl) { capEl.textContent = cap; capEl.style.display = cap ? '' : 'none'; return; }
  if (cap && ['photo', 'video', 'voice'].includes(it.type) && stage.firstElementChild) {
    stage.firstElementChild.appendChild(elFrom(`<div class="viewer-cap">${esc(cap)}</div>`));
  }
}
const typeIcon = t => ({ message: ic('chat', 'ic-sm'), photo: ic('camera', 'ic-sm'), video: ic('video', 'ic-sm'), voice: ic('mic', 'ic-sm'), note: ic('mail', 'ic-sm') }[t] || ic('chat', 'ic-sm'));
const previewOf = it => it.type === 'photo' ? 'Photo' : it.type === 'video' ? 'Video' : it.type === 'voice' ? 'Voice note' : (it.text || it.caption || '').slice(0, 80);
const replyLabel = it => `${NAME(it.from)}: ${previewOf(it)}`;
const avatarOf = who => who === 'him' ? (state.roomObj && state.roomObj.avatarHim) : (state.roomObj && state.roomObj.avatarHer);
function avatarHtml(who) {
  const a = avatarOf(who);
  const initial = esc(NAME(who).charAt(0));
  if (!a) return initial;
  const pth = mediaPathOf(a);
  const mp = pth && !/^https?:\/\//i.test(String(pth)) && !String(pth).startsWith('blob:') && !String(pth).startsWith('data:') ? ` data-mp="${esc(pth)}"` : '';
  // The initial sits behind the photo: if the photo ever fails to load, the
  // watchdog drops the <img> and the letter shows instead of a broken icon.
  if (saverOn()) return initial;
  return `<span class="av-init">${initial}</span><img src="${esc(mediaUrlOf(a))}"${mp} loading="lazy" decoding="async" alt="">`;
}
function setReply(it) {
  state.replyTo = it; buzz(10);
  const bar = $('replyBar');
  if (bar) { bar.hidden = false; const t = $('replyBarText'); if (t) t.textContent = replyLabel(it); }
  const ta = $('chatText'); if (ta) ta.focus();
}
/* Videos render as a poster tile (never an inline <video>): no metadata
   preload storm in the list, instant paint even on slow networks, and
   no broken-player tiles for clips still downloading. Tap opens viewer. */
const voiceRate = () => { const r = parseFloat(localStorage.getItem('lh.voiceRate') || '1'); return [1, 1.5, 2].includes(r) ? r : 1; };
const rateLabel = r => (r === 1 ? '1' : String(r)) + '×';
function vidTileHtml(it, cls) {
  const poster = it.thumb ? `<img class="vid-poster" src="${esc(mediaUrlOf(it.thumb))}" data-mp="${esc(it.thumb)}" loading="lazy" decoding="async" alt="">` : '';
  return `<div class="vid-tile ${cls || ''}" data-open="${it.id}" role="button" aria-label="Play video">${poster}<span class="vid-play">${ic('play', '', true)}</span></div>`;
}
const POLL_VOTE_MARK = 'lh.poll::';
function pollOptions(it) { try { const a = JSON.parse(it.caption || '[]'); if (Array.isArray(a) && a.length) return a.slice(0, 4).map(String); } catch {} return (it.text || '').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 4); }
function pollVotesOf(pollId) {
  const counts = {}; let mine = -1;
  state.items.forEach(i => {
    if (i.type !== 'note' || !i.from) return;
    const cap = i.caption || '';
    if (!cap.startsWith(POLL_VOTE_MARK)) return;
    const rest = cap.slice(POLL_VOTE_MARK.length);
    const sp = rest.indexOf('::');
    if (sp < 0 || rest.slice(0, sp) !== pollId) return;
    const idx = Number(rest.slice(sp + 2));
    if (!Number.isFinite(idx)) return;
    counts[idx] = (counts[idx] || 0) + 1;
    if (i.from === ME()) mine = idx;
  });
  return { counts, mine, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}
function pollVoteKey(pollId) { const v = pollVotesOf(pollId); return v.mine + ':' + Object.keys(v.counts).sort().map(k => k + '=' + v.counts[k]).join(','); }
function pollBubbleHtml(it) {
  const opts = pollOptions(it); const v = pollVotesOf(it.id);
  const rows = opts.map((o, idx) => {
    const n = v.counts[idx] || 0; const pct = v.total ? Math.round(n / v.total * 100) : 0;
    return `<button type="button" class="poll-opt ${v.mine === idx ? 'picked' : ''}" data-pollvote="${it.id}:${idx}"><span class="poll-fill" style="width:${v.total ? pct : 0}%"></span><span class="poll-label">${esc(o)}${v.mine === idx ? ' ✓' : ''}</span>${v.total ? `<span class="poll-pct">${pct}%</span>` : ''}</button>`;
  }).join('');
  return `<div class="bubble poll-bubble"><div class="poll-q">${esc(it.text || 'Poll')}</div>${rows}<div class="poll-foot">${v.total ? v.total + ' vote' + (v.total === 1 ? '' : 's') + ' · tap to change yours' : 'Tap to vote'}</div></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-pollvote]');
  if (!b) return;
  e.preventDefault();
  const parts = b.dataset.pollvote.split(':'); const pid = parts[0]; const idx = Number(parts[1]);
  const poll = state.items.find(i => i.id === pid); if (!poll || poll.type !== 'poll') return;
  const mine = state.items.find(i => i.type === 'note' && i.from === ME() && (i.caption || '').startsWith(POLL_VOTE_MARK + pid + '::'));
  buzz(10);
  const cap = POLL_VOTE_MARK + pid + '::' + idx;
  if (mine) { mine.caption = cap; renderCurrent(); api('PATCH', '/api/items/' + mine.id, { caption: cap }).catch(err => errbar(err.message)); }
  else { api('POST', '/api/items', { type: 'note', from: ME(), text: '', caption: cap, happened_on: todayStr() }).then(res => { if (res && res.item) { mergeItems([res.item], 'merge'); saveCache(); renderCurrent(); } }).catch(err => errbar(err.message)); }
});
function waveBarsHtml(it) {
  let h = 2166136261 >>> 0;
  const seedStr = String(it.id || '') + ':' + (it.duration || 0);
  for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = (h * 16777619) >>> 0; }
  let out = '';
  const N = 26;
  for (let i = 0; i < N; i++) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h = h >>> 0;
    const mid = 1 - Math.abs(i - (N - 1) / 2) / ((N - 1) / 2);
    const v = Math.min(1, 0.22 + mid * 0.45 + (h % 1000) / 1000 * 0.65);
    out += `<span class="wave-bar" style="height:${Math.round(v * 100)}%;--d:${i * 45}ms"></span>`;
  }
  return out;
}
function waveHtml(it) {
  return `<div class="wave" data-wave="${it.id}"><button type="button" class="wave-play" data-waveplay="${it.id}" aria-label="Play voice note">${ic('play', 'ic-sm')}</button><div class="wave-bars" data-wavebars>${waveBarsHtml(it)}</div><span class="wave-time" data-wavetime>${fmtClock(it.duration || 0)}</span><audio data-waveaudio="${it.id}" src="${esc(mediaUrlOf(it.media))}" preload="${saverOn() ? 'none' : 'metadata'}"></audio></div>`;
}
function paintWave(au) {
  const wrap = au.closest && au.closest('[data-wave]'); if (!wrap) return;
  const dur = au.duration || 0, cur = au.currentTime || 0;
  const pct = dur > 0 ? cur / dur : 0;
  wrap.classList.toggle('playing', !au.paused && !au.ended);
  const btn = wrap.querySelector('[data-waveplay]');
  if (btn) btn.innerHTML = au.paused ? ic('play', 'ic-sm') : ic('stop', 'ic-sm');
  const bars = wrap.querySelectorAll('.wave-bar');
  bars.forEach((b, i) => b.classList.toggle('done', (i + 0.5) / bars.length <= pct));
  const tl = wrap.querySelector('[data-wavetime]');
  if (tl) tl.textContent = fmtClock(cur) + ' / ' + fmtClock(dur);
}
document.addEventListener('click', e => {
  const pb = e.target.closest && e.target.closest('[data-waveplay]');
  if (pb) {
    e.preventDefault();
    const wrap = pb.closest('[data-wave]'); const au = wrap && wrap.querySelector('audio'); if (!au) return;
    document.querySelectorAll('[data-waveaudio]').forEach(a => { if (a !== au && !a.paused) { try { a.pause(); } catch {} } });
    if (au.paused) { au.playbackRate = voiceRate(); const pr = au.play(); if (pr && pr.catch) pr.catch(() => {}); }
    else { try { au.pause(); } catch {} }
    return;
  }
  const bars = e.target.closest && e.target.closest('[data-wavebars]');
  if (bars) {
    const wrap = bars.closest('[data-wave]'); const au = wrap && wrap.querySelector('audio'); if (!au || !au.duration) return;
    const r = bars.getBoundingClientRect(); if (!r.width) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    try { au.currentTime = ratio * au.duration; } catch {}
    paintWave(au);
  }
});
document.addEventListener('timeupdate', e => { const t = e.target; if (t && t.dataset && t.dataset.waveaudio) paintWave(t); }, true);
document.addEventListener('loadedmetadata', e => { const t = e.target; if (t && t.dataset && t.dataset.waveaudio) paintWave(t); }, true);
document.addEventListener('play', e => { const t = e.target; if (t && t.dataset && t.dataset.waveaudio) paintWave(t); }, true);
document.addEventListener('pause', e => { const t = e.target; if (t && t.dataset && t.dataset.waveaudio) paintWave(t); }, true);
document.addEventListener('ended', e => { const t = e.target; if (t && t.dataset && t.dataset.waveaudio) { try { t.currentTime = 0; } catch {} paintWave(t); } }, true);
function schedChipHtml(it) {
  const cap = (it && it.caption) || '';
  if (!cap.startsWith(SCHED_MARK)) return '';
  const due = new Date(cap.slice(SCHED_MARK.length).split('::')[0]).getTime();
  if (!due || due <= Date.now()) return '';
  const mins = Math.round((due - Date.now()) / 60000);
  const label = mins < 60 ? 'in ' + Math.max(1, mins) + ' min' : mins < 1440 ? 'in ' + Math.max(1, Math.round(mins / 60)) + ' hr' : new Date(due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `<span class="sched-chip">${ic('bell', 'ic-sm')} scheduled · ${esc(label)}</span>`;
}
function chatBubble(it, grp = {}) {
  const me = it.from === ME();
  let main = '';
  const quote = it.reply ? `<div class="quote quote-in"><div class="q-from">${esc(NAME(it.reply.from))}</div><div class="q-text">${esc(it.reply.text || '')}</div></div>` : '';
  const capIn = (it.type === 'photo' || it.type === 'video') && it.caption ? `<div class="cap-in">${linkify(it.caption)}</div>` : '';
  if (it.type === 'photo') main = `<div class="bubble media media-card">${quote}<img src="${esc(mediaUrlOf(it.thumb || it.media))}" data-mp="${esc(it.thumb || it.media)}" data-open="${it.id}" loading="lazy" decoding="async" alt="">${capIn}</div>`;
  else if (it.type === 'video') main = `<div class="bubble media media-card">${quote}${vidTileHtml(it)}${capIn}</div>`;
  else if (it.type === 'voice') main = `<div class="bubble voice-bubble">${quote}${waveHtml(it)}<span class="voice-tools"><button type="button" class="voice-speed" data-vspeed aria-label="Voice playback speed">${rateLabel(voiceRate())}</button><button type="button" class="voice-stt" data-stt="${it.id}" aria-label="Turn this voice note into text">${ic('pen', 'ic-sm')}</button></span></div>`;
  else if (it.type === 'poll') main = pollBubbleHtml(it);
  else main = `<div class="bubble">${quote}${linkify(it.text || '')}</div>`;
  const rx = it.reaction || {};
  const rxHtml = Object.keys(rx).length ? `<div class="rx-row">${Object.entries(rx).map(([w, e]) => `<span class="rx-badge" title="${esc(NAME(w))}">${reactionHtml(e)}</span>`).join('')}</div>` : '';
  const time = grp.last ? `<span class="msg-time">${fmtTime(it.created_at)}</span>` : '';
  return elFrom(`<div class="bubble-row ${me ? 'me' : 'them'}${grp.first ? ' first' : ''}${grp.last ? ' last' : ''}" data-react="${it.id}">
    <div class="avatar ${it.from === 'him' ? 'av-him' : 'av-her'}">${avatarHtml(it.from)}</div>
    <div class="bubble-col">${it.type === 'poll' ? quote : ''}${main}${schedChipHtml(it)}${rxHtml}${time}</div>
  </div>`);
}
document.addEventListener('input', e => {
  const t = e.target;
  if (t && t.id === 'chatText') { try { if (t.value) localStorage.setItem('lh.chatDraft', t.value); else localStorage.removeItem('lh.chatDraft'); } catch {} }
});
function restoreChatDraft() {
  try {
    const d = localStorage.getItem('lh.chatDraft');
    const ta = $('chatText');
    if (d && ta && !ta.value) { ta.value = d; ta.dispatchEvent(new Event('input', { bubbles: true })); }
  } catch {}
}
async function sendChat() {
  const ta = $('chatText'); const text = ta.value.trim(); if (!text) return;
  ta.value = ''; ta.style.height = 'auto';
  try { localStorage.removeItem('lh.chatDraft'); } catch {}
  const snd = $('chatSend'); if (snd) snd.classList.remove('ready');
  const payload = { type: 'message', from: ME(), text, happened_on: todayStr(), ...(state.replyTo ? { reply: { id: state.replyTo.id, from: state.replyTo.from, text: previewOf(state.replyTo) } } : {}) };
  state.replyTo = null; setTyping(false, true);
  const rb = $('replyBar'); if (rb) rb.hidden = true;
  // Instant bubble first (no waiting for the next poll), swapped for the
  // server copy as soon as the POST lands; removed + queued if it fails.
  const tempId = 'tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  state.items.unshift({ id: tempId, type: 'message', from: ME(), text, caption: '', media: null, mediaType: null, mime: null, duration: null, happened_on: payload.happened_on, reaction: {}, reply: payload.reply || null, thumb: null, fav: false, created_at: Date.now(), updated_at: Date.now() });
  knownItemIds.add(tempId);
  pendingChatBottom = true; // my just-sent message stays on screen
  renderCurrent();
  try {
    const res = await api('POST', '/api/items', payload);
    state.items = state.items.filter(i => i.id !== tempId); knownItemIds.delete(tempId);
    if (res && res.item) mergeItems([res.item], 'merge');
    saveCache(); pendingChatBottom = true; renderCurrent();
    buzz(18); notifyPush('message');
  } catch (e) {
    state.items = state.items.filter(i => i.id !== tempId); knownItemIds.delete(tempId);
    enqueueItem(payload); pendingChatBottom = true; renderCurrent();
    toast('No signal — will send when you are back ');
  }
}

/* ── MORE (notes / plans / moods / ping / profile) ──────── */
const ACCENTS = {
  rose: { '--acc': '#c21807', '--acc2': '#ef3d7b' },
  sage: { '--acc': '#5b7c4a', '--acc2': '#7fa653' },
  marigold: { '--acc': '#b45309', '--acc2': '#d97706' },
  lavender: { '--acc': '#6d5bd0', '--acc2': '#8b7ff0' },
  plum: { '--acc': '#8e2a63', '--acc2': '#b03060' }
};
function applyAccent(a) {
  const key = ACCENTS[a] ? a : 'rose';
  try { localStorage.setItem('lh.accent', key); } catch {}
  const vars = ACCENTS[key];
  Object.keys(vars).forEach(k => document.documentElement.style.setProperty(k, vars[k]));
}
function applyTextSize(sz) {
  const size = sz === 'l' ? 'l' : sz === 's' ? 's' : 'm';
  try { localStorage.setItem('lh.textSize', size); } catch {}
  document.documentElement.dataset.textsize = size;
}
const eveningOn = () => document.documentElement.dataset.theme === 'evening';
function toggleEvening() {
  const on = !eveningOn();
  try { on ? localStorage.setItem('lh.theme', 'evening') : localStorage.removeItem('lh.theme'); } catch {}
  if (on) document.documentElement.dataset.theme = 'evening'; else delete document.documentElement.dataset.theme;
  try { const mt = document.querySelector('meta[name="theme-color"]'); if (mt) mt.content = on ? '#221830' : '#fbf3e7'; } catch {}
  renderMore();
  toast(on ? 'Evening Keepsake on ' : 'Daylight Keepsake on ');
}
function renderMore() {
  const v = $('view-more');
  v.dataset.sub = state.moreSub || 'menu';
  if (!state.moreSub) {
    const startPrettyMore = state.roomObj && state.roomObj.start ? new Date(state.roomObj.start + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : 'our first day';
    const rowMore = (go, icon, t, s) => `<div class="row" data-go="${go}"><div class="ic">${icon}</div><div class="body"><div class="t">${t}</div><div class="s">${s}</div></div><div class="chev">›</div></div>`;
    const tileMore = (go, icon, t, s) => `<button type="button" class="more-tile" data-go="${go}"><span class="mt-ic">${icon}</span><span class="mt-t">${t}</span><span class="mt-s">${s}</span></button>`;
    v.innerHTML = `
      <div class="more-band">
        <div class="more-avas"><span class="avatar av-him">${avatarHtml('him')}</span><span class="avatar av-her">${avatarHtml('her')}</span><span class="more-heart">${ic('heart', '', true)}</span></div>
        <div class="more-names">${esc(NAME('him'))} & ${esc(NAME('her'))}</div>
      </div>
      <div class="more-prof">
        <span class="avatar av-${ME()}">${avatarHtml(ME())}</span>
        <div class="more-prof-t"><div class="t">${esc(NAME(ME()))}</div><div class="s">Together since ${esc(startPrettyMore)} · ${num(daysTogether())} days</div></div>
        <button type="button" class="btn ghost small" data-go="profile">Edit profile</button>
      </div>
      <div class="more-group">
        <div class="more-ghead"><span>Our space</span><span class="more-gsub">a little world, just us</span></div>
        <div class="more-tiles">
          ${tileMore('map', PIN_SVG, 'Keepsake map', 'places we’ve been')}
          ${tileMore('wrapped', ic('star'), 'December Wrapped', 'our year in numbers')}
          ${tileMore('games', SPARK_SVG, 'Tiny games', 'tic-tac-toe & coin flips')}
          ${tileMore('days', CAL_SVG, 'Our days', 'memory calendar')}
        </div>
      </div>
      <div class="more-group">
        <div class="more-ghead"><span>Letters & lists</span><span class="more-gsub">little words, a bigger us</span></div>
        <div class="more-tiles">
          ${tileMore('letters', ic('book'), 'Sealed letters', state.items.filter(isSealedLetter).length + ' written & waiting')}
          ${tileMore('lists', ic('book'), 'Watch & wallet', 'movies + shared expenses')}
          ${tileMore('firsts', stickerSVG('sprout'), 'Our firsts', 'where our story began')}
          ${tileMore('wyr', ic('heart', '', true), 'Would you rather', 'a daily pair — do we match?')}
        </div>
      </div>
      <div class="more-group">
        <div class="more-ghead"><span>Everyday</span></div>
        <div class="list">
          ${rowMore('notes', ic('mail'), 'Love notes', state.items.filter(i => i.type === 'note' && !isGhost(i)).length + ' saved')}
          ${rowMore('qotd', ic('help'), 'Question memories', 'every daily question + both answers')}
          ${rowMore('plans', stickerSVG('star'), 'Plans & goals', state.plans.filter(p => !p.done).length + ' open')}
          ${rowMore('moods', moodFaceSVG('happy', 'row-face'), 'How we feel', 'track moods together')}
          ${rowMore('ping', ic('heart', '', true), 'Send a ping', 'tap to say “thinking of you”')}
          ${rowMore('search', ic('search'), 'Search memories', 'find any message, photo or note')}
          ${rowMore('sweets', stickerSVG('heart'), 'Sweet words', 'a kind line, ready to send')}
          ${rowMore('wallpaper', ic('image'), 'Chat wallpaper', 'patterns behind your chat')}
          ${rowMore('collage', ic('camera'), 'Collage maker', 'press favorites into one keepsake')}
        </div>
      </div>
      <div class="more-group">
        <div class="more-ghead"><span>Settings</span></div>
        <div class="list">
          ${rowMore('notify', ic('bell'), 'Notifications', pushStateText())}
          ${rowMore('notifytest', ic('send'), 'Send test notification', 'see if alerts reach this phone')}
          ${rowMore('theme', ic('moon'), 'Evening Keepsake', eveningOn() ? 'evening paper on — tap for daylight' : 'off — tap for night paper')}
          ${rowMore('install', ic('download'), 'Install app', 'add Babiii to your home screen')}
          ${rowMore('saver', ic('activity'), 'Data saver', saverOn() ? 'on — smaller previews, lazier voice notes' : 'off — full quality everywhere')}
          ${rowMore('profile', ic('gear'), 'Our profile', 'names, start date, room')}
        </div>
      </div>`;
    v.querySelectorAll('[data-go]').forEach(n => n.addEventListener('click', () => {
      const g = n.dataset.go;
      if (g === 'search') { openSearch(); return; }
      if (g === 'notifytest') { if (!('Notification' in window) || Notification.permission !== 'granted') { toast('Turn Notifications on first (row above) '); subscribePush(); } else { notifyPush('test'); toast('Test sent — watch for the notification '); } return; }
      if (g === 'theme') { toggleEvening(); return; }
      if (g === 'saver') { try { localStorage.setItem('lh.saver', saverOn() ? '0' : '1'); } catch {} toast(saverOn() ? 'Data saver on ' : 'Data saver off '); renderMore(); return; }
      if (g === 'notify') { state.moreSub = 'notify'; renderMore(); lhPushEntry('more', 'notify'); return; }
      if (g === 'install') { installApp(); return; }
      state.moreSub = g; renderMore(); lhPushEntry('more', g);
    }));
    return;
  }
  const back = `<div class="sub-band"><h2 class="sec" style="cursor:pointer" id="moreBack">‹ Back</h2></div>`;
  if (state.moreSub === 'notes') {
    const notes = state.items.filter(i => i.type === 'note' && !isGhost(i)).sort((a, b) => b.created_at - a.created_at);
    let body = notes.length ? `<div class="list">` + notes.map(n => `
      <div class="card" style="position:relative">
        <div class="meta" style="font-size:11px;color:var(--muted);margin-bottom:5px">${esc(NAME(n.from))} · ${esc(n.happened_on || todayStr())}</div>
        ${n.caption && n.caption.startsWith(QOTD_MARK) ? `<div style="font-size:12px;color:var(--muted);font-style:italic;margin-bottom:4px;overflow-wrap:anywhere">${esc(n.caption)}</div>` : ''}
        <div style="font-size:14.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere">${esc(n.text || n.caption || '')}</div>
        ${n.from === ME() ? `<button class="del" data-editnote="${n.id}" aria-label="Edit love note" style="position:absolute;top:10px;right:44px;color:var(--muted)">${ic('pen', 'ic-sm')}</button>` : ''}
        <button class="del" data-delnote="${n.id}" style="position:absolute;top:10px;right:10px;color:var(--muted)">${ic('trash', 'ic-sm')}</button>
      </div>`).join('') + `</div>` : `<div class="empty"><span class="e">${ic('mail', 'empty-art')}</span>Write your first love note.</div>`;
    v.innerHTML = back + `<button class="btn primary block" id="addNote" style="margin-bottom:12px">+ Write a love note</button>` + body;
    $('moreBack').onclick = () => lhGoBackOrMoreMenu();
    $('addNote').onclick = () => openCompose('note');
    v.querySelectorAll('[data-delnote]').forEach(b => b.onclick = () => delItem(b.dataset.delnote));
    v.querySelectorAll('[data-editnote]').forEach(b => b.onclick = () => { const it = state.items.find(x => x.id === b.dataset.editnote); if (it) editMessageText(it); });
  }
  else if (state.moreSub === 'qotd') renderQotdArchive(v, back);
  else if (state.moreSub === 'notify') renderNotify(v, back);
  else if (state.moreSub === 'plans') renderPlans(v, back);
  else if (state.moreSub === 'moods') renderMoods(v, back);
  else if (state.moreSub === 'ping') renderPing(v, back);
  else if (state.moreSub === 'profile') renderProfile(v, back);
  else if (state.moreSub === 'letters') renderLetters(v, back);
  else if (state.moreSub === 'firsts') renderFirsts(v, back);
  else if (state.moreSub === 'wyr') renderWouldYou(v, back);
  else if (state.moreSub === 'map') renderMapPage(v, back);
  else if (state.moreSub === 'wrapped') renderWrapped(v, back);
  else if (state.moreSub === 'games') renderGamesPage(v, back);
  else if (state.moreSub === 'days') renderDays(v, back);
  else if (state.moreSub === 'lists') renderLists(v, back);
  else if (state.moreSub === 'sweets') renderSweets(v, back);
  else if (state.moreSub === 'wallpaper') renderWallpaper(v, back);
  else if (state.moreSub === 'collage') renderCollage(v, back);
}
/* ══════════════════════════════════════════════════════════
   v50: sealed letters, firsts, would-you-rather, sweet words,
   chat wallpaper, collage maker, backup restore, share intake
   ══════════════════════════════════════════════════════════ */
function renderMapPage(v, back) {
  const items = state.items.filter(i => !isGhost(i) && i.place && (i.type === 'photo' || i.type === 'video'));
  let body;
  if (!items.length) {
    body = `<div class="empty pressed-empty"><span class="e">${PIN_SVG}</span>Places will bloom here.<br><span class="muted">Add a place to any photo when you send it, and the map fills in.</span></div>`;
  } else {
    const byPlace = {};
    items.forEach(it => { (byPlace[it.place] = byPlace[it.place] || []).push(it); });
    const places = Object.keys(byPlace).sort((a, b) => byPlace[b].length - byPlace[a].length);
    const cards = places.map(pl => {
      const list = byPlace[pl].slice().sort((a, b) => b.created_at - a.created_at);
      const hero = list[0];
      return `<div class="map-card"><button type="button" class="map-hero" data-open="${hero.id}"><img src="${esc(mediaUrlOf(hero.thumb || hero.media))}" data-mp="${esc(hero.thumb || hero.media)}" loading="lazy" decoding="async" alt=""></button><div class="map-info"><div class="map-place">${esc(pl)}</div><div class="muted map-count">${list.length} moment${list.length === 1 ? '' : 's'} · last ${fmtDay(hero.created_at)}</div>${list.length > 1 ? `<div class="map-strip">${list.slice(1, 7).map(x => `<button type="button" data-open="${x.id}"><img src="${esc(mediaUrlOf(x.thumb || x.media))}" data-mp="${esc(x.thumb || x.media)}" loading="lazy" alt=""></button>`).join('')}</div>` : ''}</div></div>`;
    }).join('');
    const pinPos = [[15, 64], [38, 28], [57, 60], [77, 30], [28, 80], [66, 82], [87, 66], [50, 16]];
    const heroByPlace = pl => byPlace[pl].slice().sort((a, b) => b.created_at - a.created_at)[0];
    const panelPins = places.slice(0, 8).map((pl, i) => { const h = heroByPlace(pl); const pp = pinPos[i % pinPos.length]; return `<button type="button" class="map-pin" style="left:${pp[0]}%;top:${pp[1]}%" data-open="${h.id}" aria-label="${esc(pl)}"><img src="${esc(mediaUrlOf(h.thumb || h.media))}" data-mp="${esc(h.thumb || h.media)}" loading="lazy" alt=""><span>${esc(pl)}</span></button>`; }).join('');
    const panel = `<div class="map-panel"><svg class="map-routes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M8 72 C 25 42, 40 56, 52 36 S 78 30, 90 54"/><path d="M15 64 C 34 76, 52 68, 66 82"/></svg>${panelPins}</div><div class="map-listlabel">Places we've been</div>`;
    body = `<div class="map-wrap">${panel}${cards}</div>`;
  }
  v.innerHTML = back + `<h2 class="sec">Keepsake map</h2>` + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-open]').forEach(n => n.addEventListener('click', () => openViewerById(n.dataset.open, n.querySelector('img'))));
}
function renderWrapped(v, back) {
  const year = new Date().getUTCFullYear();
  const inYear = state.items.filter(i => !isGhost(i) && new Date(i.created_at).getUTCFullYear() === year);
  const photos = inYear.filter(i => i.type === 'photo').length;
  const videos = inYear.filter(i => i.type === 'video').length;
  const voices = inYear.filter(i => i.type === 'voice').length;
  const msgs = inYear.filter(i => i.type === 'message').length;
  const notes = inYear.filter(i => i.type === 'note').length;
  const favs = inYear.filter(i => i.fav).length;
  const places = new Set(inYear.map(i => i.place).filter(Boolean));
  const months = {};
  inYear.forEach(i => { const mk = new Date(i.created_at).toISOString().slice(0, 7); months[mk] = (months[mk] || 0) + 1; });
  let bestMk = null, bestN = 0;
  Object.keys(months).forEach(mk => { if (months[mk] > bestN) { bestN = months[mk]; bestMk = mk; } });
  const monthName = bestMk ? new Date(bestMk + '-15T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '—';
  const moodCounts = {};
  (state.moods || []).forEach(m => {
    if (new Date(m.at).getUTCFullYear() !== year) return;
    let id = m.emoji;
    try { const p = JSON.parse(m.emoji || 'null'); if (p && p.id) id = p.id; } catch {}
    moodCounts[id] = (moodCounts[id] || 0) + 1;
  });
  let topMood = '—', topMoodN = 0;
  Object.keys(moodCounts).forEach(k => { if (moodCounts[k] > topMoodN) { topMoodN = moodCounts[k]; topMood = k; } });
  const hourLabel = hh => hh === 0 ? '12am' : hh < 12 ? hh + 'am' : hh === 12 ? '12pm' : (hh - 12) + 'pm';
  const modeHour = (() => { const hh2 = {}; inYear.filter(i => i.type === 'message').forEach(i => { const h = new Date(i.created_at).getHours(); hh2[h] = (hh2[h] || 0) + 1; }); let bh = null, bn = 0; Object.keys(hh2).forEach(k => { if (hh2[k] > bn) { bn = hh2[k]; bh = +k; } }); return bh === null ? '—' : hourLabel(bh); })();
  const nights = inYear.filter(i => i.type === 'message' && new Date(i.created_at).getHours() >= 23).length;
  const stat = (n, label, sub) => `<div class="wrapped-stat"><b>${n}</b><span>${label}</span><small>${sub}</small></div>`;
  const body = `<div class="wrapped-wrap">
    <div class="wrapped-hero"><div class="wrapped-year">${year}</div><div class="wrapped-sub">A year of us, in numbers</div></div>
    <div class="wrapped-grid">
      ${stat(photos, 'photos sent', 'little pressed moments')}${stat(msgs, 'messages', 'always picked up')}${stat(voices, 'voice notes', 'your voice, my favorite sound')}${stat(notes, 'love notes', 'sealed with love')}
      ${stat(videos, 'videos kept', 'movies of us')}${stat(favs, 'favorites', 'starred & kept')}${stat(places.size, 'places visited', 'pin by pin')}${stat(nights, 'late-night messages', '3am talks')}
    </div>
    <div class="wrapped-highlights">
      <div class="wrapped-hl">${ic('star', 'ic-sm')} Most-loved month: <b>${esc(monthName)}</b> (${bestN} moments)</div>
      <div class="wrapped-hl">${ic('heart', 'ic-sm', true)} Most-felt mood: <b>${esc(topMood === '—' ? '—' : ((MOOD_BY_ID[topMood] || {}).label || topMood))}</b> (${topMoodN}×)</div>
      <div class="wrapped-hl">${ic('moon', 'ic-sm')} Night-owl hour: <b>${esc(modeHour)}</b></div>
    </div>
    <p class="muted" style="text-align:center;font-size:12px">Here’s to next year — same two people, more keepsakes.</p>
  </div>`;
  v.innerHTML = back + `<h2 class="sec">December Wrapped</h2>` + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
}
const TTT_MARK = 'lh.ttt::';
function tttDayNum() { const [y, m, d] = qotdDayStr().split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 86400000); }
function tttFirst() { return tttDayNum() % 2 === 0 ? 'him' : 'her'; }
function tttRound() {
  const key = qotdDayStr();
  const moves = state.items.filter(i => i.type === 'note' && (i.caption || '').startsWith(TTT_MARK + key + '::'))
    .sort((a, b) => a.created_at - b.created_at)
    .map(i => ({ who: i.from, cell: Number((i.caption || '').split('::').pop()) }));
  const board = new Array(9).fill('');
  moves.forEach(mv => { if (mv.cell >= 0 && mv.cell < 9 && !board[mv.cell]) board[mv.cell] = mv.who; });
  return { board, moves, key };
}
function tttWinner(board) {
  const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  for (const [a, b, c] of lines) { if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a]; }
  return board.every(Boolean) ? 'draw' : null;
}
function renderTttHtml() {
  const { board, moves } = tttRound();
  const win = tttWinner(board);
  const first = tttFirst();
  const next = win ? null : (moves.length % 2 === 0 ? first : OTHER(first));
  const myTurn = !win && ME() === next;
  const cells = board.map((val, i) => `<button type="button" class="ttt-cell ${val ? 'taken ' + val : ''}" data-ttt="${i}" ${val || win ? 'disabled' : ''} aria-label="Square ${i + 1}">${val === 'him' ? ic('heart', 'ic-sm', true) + '<span class="ttt-who">Him</span>' : val === 'her' ? ic('heart', 'ic-sm', true) + '<span class="ttt-who">Her</span>' : ''}</button>`).join('');
  let status;
  if (win === ME()) status = 'You win this round!';
  else if (win && win !== 'draw') status = NAME(win) + ' wins this round.';
  else if (win === 'draw') status = 'Cats game — nobody wins today.';
  else status = myTurn ? 'Your move — tap a square.' : 'Waiting for ' + NAME(next) + '…';
  return `<div class="ttt-status">${esc(status)}</div><div class="ttt-board">${cells}</div><div class="ttt-foot muted">New board tomorrow · ${NAME('him')} starts on even days, ${NAME('her')} on odd</div>`;
}
async function tttPlay(cell) {
  const { board, moves, key } = tttRound();
  if (board[cell] || tttWinner(board)) return;
  const first = tttFirst();
  const next = moves.length % 2 === 0 ? first : OTHER(first);
  if (ME() !== next) { errbar('Not your turn yet.'); return; }
  buzz(12);
  const cap = TTT_MARK + key + '::' + cell;
  mergeItems([{ id: 'local-' + Date.now(), type: 'note', from: ME(), text: '', caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} }], 'merge');
  renderCurrent();
  try {
    const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: '', caption: cap, happened_on: todayStr() });
    if (res && res.item) mergeItems([res.item], 'merge');
    saveCache(); renderCurrent();
    if (tttWinner(tttRound().board)) floatHearts();
  } catch (e) { errbar(e.message); renderCurrent(); }
}
const CHALLENGES = [
  'Take a photo of something that made you smile today',
  'Photograph the sky right now',
  'Capture your favourite corner at home',
  'Something red, blue and green in one frame',
  'A silly face — send it to your favourite person',
  'The view from your window, right this minute',
  'Something that smells like a memory',
  'Your hands holding something you love',
  'A texture close-up most people would miss',
  'The colour of today in one photo'
];
function challengePromptForToday() {
  let h = tttDayNum() >>> 0;
  h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h = h >>> 0;
  return CHALLENGES[h % CHALLENGES.length];
}
function renderChallengeHtml() {
  const prompt = challengePromptForToday();
  const today = qotdDayStr();
  const done = state.items.some(i => i.type === 'photo' && i.from === ME() && (i.happened_on || '') === today && (i.caption || '').includes('Daily challenge'));
  return `<div class="challenge-prompt">${esc(prompt)}</div>
    <div class="challenge-state">${done ? 'Done today — come back tomorrow for a new one.' : 'Snap it with the caption <b>Daily challenge</b> and it counts toward your streak.'}
    ${done ? '' : `<button type="button" class="btn primary small" data-challenge="1">Open the camera</button>`}</div>`;
}
function tossCoinHtml() {
  return `<div class="coin-stage" id="coinStage"><div class="coin-face" id="coinFace">?</div></div>
    <div class="coin-btns"><button type="button" class="btn primary" data-coin="heads">Heads — ${esc(NAME('him'))}</button><button type="button" class="btn ghost" data-coin="tails">Tails — ${esc(NAME('her'))}</button></div>
    <div class="coin-status muted" id="coinStatus">Pick a side to flip for.</div>`;
}
function flipCoin(choice) {
  const face = document.getElementById('coinFace'); const st = document.getElementById('coinStatus');
  if (!face) return;
  buzz([20, 60, 20]);
  face.classList.remove('flip'); void face.offsetWidth; face.classList.add('flip');
  const headsWin = Math.random() < 0.5;
  setTimeout(() => {
    face.textContent = headsWin ? NAME('him')[0] : NAME('her')[0];
    face.classList.toggle('tails', !headsWin);
    if (st) st.innerHTML = headsWin
      ? `It’s <b>heads</b> — ${esc(NAME('him'))} gets it.`
      : `It’s <b>tails</b> — ${esc(NAME('her'))} gets it.`;
    floatHearts();
  }, 700);
}
function renderGamesPage(v, back) {
  const open0 = state.gamesOpen || 'ttt';
  const gcard = (id, title, sub, inner) => `<div class="card games-card"><button type="button" class="games-head" data-game="${id}" aria-expanded="${open0 === id}"><span class="games-head-t"><span class="games-title">${title}</span><span class="games-sub">${sub}</span></span><span class="games-chev">›</span></button><div class="games-body" id="gb-${id}" ${open0 === id ? '' : 'hidden'}>${inner}</div></div>`;
  const body = `<div class="games-wrap">
    ${gcard('ttt', 'Tic-tac-toe', 'three in a row, one winner', `<div id="tttMount">${renderTttHtml()}</div>`)}
    ${gcard('coin', 'Decision coin', 'heads or tails decides', tossCoinHtml())}
    ${gcard('challenge', 'Daily photo challenge', 'today’s little mission', renderChallengeHtml())}
    ${gcard('match', 'Memory match', 'find our photo pairs', `<div id="mmMount">${renderMatchHtml()}</div>`)}
    ${gcard('duel', 'Caption duel', 'one photo, two captions', `<div id="duelMount">${renderDuelHtml()}</div>`)}
    ${gcard('scratch', 'Scratch a sweet word', 'a foil-covered surprise', scratchHtml())}
  </div>`;
  v.innerHTML = back + `<h2 class="sec">Tiny games</h2>` + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-game]').forEach(h => h.onclick = () => {
    const id = h.dataset.game; const bd = $('gb-' + id); if (!bd) return;
    const willOpen = bd.hidden;
    v.querySelectorAll('.games-body').forEach(x => x.hidden = true);
    v.querySelectorAll('[data-game]').forEach(x => x.setAttribute('aria-expanded', 'false'));
    if (willOpen) { bd.hidden = false; h.setAttribute('aria-expanded', 'true'); state.gamesOpen = id; }
    else state.gamesOpen = null;
    buzz(8);
  });
  const tttMount = v.querySelector('#tttMount');
  if (tttMount) tttMount.addEventListener('click', e => { const b = e.target.closest('[data-ttt]'); if (b) tttPlay(+b.dataset.ttt); });
  const coinCard = v.querySelector('[data-coin]');
  if (coinCard) v.addEventListener('click', e => { const b = e.target.closest('[data-coin]'); if (b) flipCoin(b.dataset.coin); });
  const chBtn = v.querySelector('[data-challenge]');
  if (chBtn) chBtn.onclick = () => openCompose('photo');
  initMatch(v); initDuel(v); initScratch(v);
}
function seededRng(seed) { let h = (seed >>> 0) || 1; return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return (h % 100000) / 100000; }; }
function renderDays(v, back) {
  const off = state.dayCalOff || 0;
  const parts = todayStr().split('-').map(Number);
  const anchorDate = new Date(Date.UTC(parts[0], parts[1] - 1 + off, 1));
  const calY = anchorDate.getUTCFullYear(), calM = anchorDate.getUTCMonth();
  const daysIn = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(calY, calM, 1)).getUTCDay();
  const byDay = {};
  state.items.filter(i => !isGhost(i)).forEach(it => { const ds = it.happened_on || todayStr(); (byDay[ds] = byDay[ds] || []).push(it); });
  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<div class="mc-day dc-blank"></div>';
  for (let d = 1; d <= daysIn; d++) {
    const ds = calY + '-' + String(calM + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const list = byDay[ds] || [];
    const hasP = list.some(i => i.type === 'photo');
    cells += `<button type="button" class="mc-day dc-day${ds === todayStr() ? ' today' : ''}${list.length ? ' has' : ''}" data-day="${ds}" ${list.length ? '' : 'disabled'}><span class="mc-num">${d}</span>${list.length ? `<span class="dc-dots">${hasP ? '<span class="dc-dot ph"></span>' : ''}<span class="dc-dot"></span></span>` : ''}</button>`;
  }
  const title = anchorDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const mdNow = todayStr().slice(5);
  const otdList = state.items.filter(i => !isGhost(i) && (i.happened_on || '').slice(5) === mdNow && (i.happened_on || '') < todayStr()).sort((a, b) => b.created_at - a.created_at).slice(0, 4);
  const otdHtml = otdList.length ? `<div class="card otd-card" style="margin-top:14px"><div class="otd-head">${ic('heart', '', true)} On this day</div>${otdList.map(it => `<div class="otd-row" data-otdday="${it.id}" role="button"><span class="otd-when">${esc(fmtDay(it.created_at))}</span><span class="otd-txt">${esc(previewOf(it))}</span></div>`).join('')}</div>` : '';
  v.innerHTML = back + `<h2 class="sec">Our days</h2><div class="card">
    <div class="mood-cal-head"><button type="button" class="mc-nav" data-daynav="-1" aria-label="Previous month">‹</button><div class="mc-title">${title}</div><button type="button" class="mc-nav" data-daynav="1" aria-label="Next month"${off >= 0 ? ' disabled' : ''}>›</button></div>
    <div class="mood-cal">${cells}</div>
    <div class="mood-cal-legend">a dot = a memory that day · tap a glowing day to relive it</div>
  </div>${otdHtml}<div id="dayDetail"></div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-daynav]').forEach(b => b.onclick = () => { state.dayCalOff = (state.dayCalOff || 0) + (+b.dataset.daynav); renderDays(v, back); });
  v.querySelectorAll('[data-otdday]').forEach(el => el.onclick = () => jumpToItem(el.dataset.otdday));
  v.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
    const ds = b.dataset.day;
    v.querySelectorAll('[data-day]').forEach(x => x.classList.toggle('sel', x === b));
    const list = (byDay[ds] || []).slice().sort((a, b2) => a.created_at - b2.created_at);
    const det = $('dayDetail'); if (!det) return;
    const ph = list.filter(i => i.type === 'photo');
    const rest = list.filter(i => i.type !== 'photo');
    det.innerHTML = `<div class="card"><div class="card-title">${esc(fmtDay(ds + 'T12:00:00'))}</div>${ph.length ? `<div class="day-photos">${ph.map(i => `<button type="button" class="day-ph" data-dayopen="${i.id}"><img src="${esc(mediaUrlOf(i.thumb || i.media))}" data-mp="${esc(i.thumb || i.media)}" loading="lazy" decoding="async" alt=""></button>`).join('')}</div>` : ''}${rest.map(i => `<div class="day-row">${esc(NAME(i.from))} · ${esc((i.text || i.caption || i.type || '').slice(0, 90))}</div>`).join('')}${!ph.length && !rest.length ? '<div class="muted">A quiet little day.</div>' : ''}</div>`;
    det.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  });
  if (!v.dataset.dayWired) {
    v.dataset.dayWired = '1';
    v.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-dayopen]');
      if (!b) return;
      const it = state.items.find(x => x.id === b.dataset.dayopen);
      if (it) openViewer(it, b.querySelector('img'));
    });
  }
}
const WATCH_MARK = 'lh.watch::', EXP_MARK = 'lh.exp::';
function renderLists(v, back) {
  const watch = state.items.filter(i => i.type === 'note' && (i.caption || '').startsWith(WATCH_MARK)).sort((a, b) => a.created_at - b.created_at);
  const watchHtml = watch.length ? watch.map(it => {
    const seen = (it.caption || '').includes('::x');
    return `<div class="wl-row ${seen ? 'seen' : ''}"><button type="button" class="wl-tog" data-watchtog="${it.id}" aria-label="Toggle watched">${seen ? '✓' : ''}</button><span class="wl-title">${esc(it.text || '')}</span><span class="wl-by">${esc(NAME(it.from))}</span><button type="button" class="wl-del" data-watchdel="${it.id}" aria-label="Remove from list">${ic('trash', 'ic-sm')}</button></div>`;
  }).join('') : '<div class="muted">Nothing queued yet — add your first movie-night pick.</div>';
  const exps = state.items.filter(i => i.type === 'note' && (i.caption || '').startsWith(EXP_MARK)).sort((a, b) => b.created_at - a.created_at);
  let himSum = 0, herSum = 0;
  exps.forEach(it => { const amt = parseFloat(((it.caption || '').slice(EXP_MARK.length).split('::')[0])) || 0; if (it.from === 'him') himSum += amt; else herSum += amt; });
  const diff = himSum - herSum;
  const peso = n => '₱' + Math.round(Math.abs(n)).toLocaleString();
  const settle = Math.abs(diff) < 1 ? 'All settled — nobody owes a peso.' : diff > 0 ? `<b>${esc(NAME('her'))}</b> owes <b>${esc(NAME('him'))}</b> ${peso(diff)}` : `<b>${esc(NAME('him'))}</b> owes <b>${esc(NAME('her'))}</b> ${peso(diff)}`;
  const expHtml = exps.length ? exps.map(it => {
    const amt = parseFloat(((it.caption || '').slice(EXP_MARK.length).split('::')[0])) || 0;
    return `<div class="exp-row"><span class="exp-av avatar av-${it.from}">${avatarHtml(it.from)}</span><span class="exp-amt">${peso(amt)}</span><span class="exp-memo">${esc(it.text || '')}</span><span class="exp-by">${esc(NAME(it.from))} paid</span>${it.from === ME() ? `<button type="button" class="wl-del" data-expdel="${it.id}" aria-label="Remove expense">${ic('trash', 'ic-sm')}</button>` : ''}</div>`;
  }).join('') : '<div class="muted">No expenses yet — souvenir math lives here.</div>';
  v.innerHTML = back + `<h2 class="sec">Watch & wallet</h2>
  <div class="card"><div class="card-title">Watch together</div>
    <div class="wl-add"><input type="text" id="watchTitle" placeholder="Movie or show…" maxlength="120"><button type="button" class="btn primary small" id="watchAdd">Add</button></div>
    <div class="wl-list">${watchHtml}</div>
  </div>
  <div class="card"><div class="card-title">Shared expenses</div>
    <div class="exp-settle"><span>${settle}</span>${Math.abs(diff) >= 1 ? '<button type="button" class="btn primary small" id="expSettleBtn">Settle up</button>' : ''}</div>
    <div class="wl-add"><input type="number" id="expAmt" placeholder="₱ amount" min="1" step="1"><input type="text" id="expMemo" placeholder="what for?" maxlength="120"><button type="button" class="btn primary small" id="expAdd">Log</button></div>
    <div class="exp-list">${expHtml}</div>
    <div class="muted" style="font-size:11px;margin-top:6px">Logged as paid by you. Only your own entries can be removed.</div>
  </div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  const addWatch = async () => {
    const t = (($('watchTitle') || {}).value || '').trim(); if (!t) return;
    buzz(10);
    const cap = WATCH_MARK + 'w';
    const wLocalId = 'local-' + Date.now();
    mergeItems([{ id: wLocalId, type: 'note', from: ME(), text: t, caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} }], 'merge');
    renderCurrent();
    try { const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: t, caption: cap, happened_on: todayStr() }); if (res && res.item) { state.items = state.items.filter(x => x.id !== wLocalId); mergeItems([res.item], 'merge'); } saveCache(); } catch (e) { errbar(e.message); }
    renderCurrent();
  };
  const wa = $('watchAdd'); if (wa) wa.onclick = addWatch;
  const wt = $('watchTitle'); if (wt) wt.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addWatch(); } });
  v.querySelectorAll('[data-watchtog]').forEach(b => b.onclick = async () => {
    const it = state.items.find(x => x.id === b.dataset.watchtog); if (!it) return;
    const seen = (it.caption || '').includes('::x');
    const cap = WATCH_MARK + (seen ? 'w' : 'x');
    it.caption = cap; buzz(8); renderCurrent();
    try { await api('PATCH', '/api/items/' + it.id, { caption: cap }); } catch (e) { it.caption = WATCH_MARK + (seen ? 'x' : 'w'); errbar(e.message); renderCurrent(); }
  });
  const delEntry = id => { const it = state.items.find(x => x.id === id); if (it) scheduleDeletes([it], 'Entry removed'); };
  v.querySelectorAll('[data-watchdel]').forEach(b => b.onclick = () => delEntry(b.dataset.watchdel));
  v.querySelectorAll('[data-expdel]').forEach(b => b.onclick = () => delEntry(b.dataset.expdel));
  const addExp = async () => {
    const amt = parseFloat(($('expAmt') || {}).value);
    const memo = (($('expMemo') || {}).value || '').trim();
    if (!amt || amt <= 0) { errbar('Enter an amount first.'); return; }
    buzz(10);
    const cap = EXP_MARK + amt + '::';
    const eLocalId = 'local-' + Date.now();
    mergeItems([{ id: eLocalId, type: 'note', from: ME(), text: memo || 'Expense', caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} }], 'merge');
    renderCurrent();
    try { const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: memo || 'Expense', caption: cap, happened_on: todayStr() }); if (res && res.item) { state.items = state.items.filter(x => x.id !== eLocalId); mergeItems([res.item], 'merge'); } saveCache(); } catch (e) { errbar(e.message); }
    renderCurrent();
  };
  const ea = $('expAdd'); if (ea) ea.onclick = addExp;
  const settleBtn = $('expSettleBtn');
  if (settleBtn) settleBtn.onclick = async () => {
    const settleAmt = Math.abs(diff); if (!settleAmt) return;
    const payer = diff > 0 ? 'her' : 'him';
    const cap = EXP_MARK + settleAmt + '::';
    const sid = 'local-' + Date.now();
    mergeItems([{ id: sid, type: 'note', from: payer, text: 'Settled up', caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} }], 'merge');
    renderCurrent();
    try {
      const res = await api('POST', '/api/items', { type: 'note', from: payer, text: 'Settled up', caption: cap, happened_on: todayStr() });
      if (res && res.item) { state.items = state.items.filter(x => x.id !== sid); mergeItems([res.item], 'merge'); }
      saveCache(); toast('Settled up '); floatHearts(); buzz([15, 30, 15]);
    } catch (e) { state.items = state.items.filter(x => x.id !== sid); errbar(e.message); }
    renderCurrent();
  };
}
const MM_MARK = 'lh.mm::';
let mmAttempt = 0, mmState = null;
function matchBoard() {
  const photos = state.items.filter(i => !isGhost(i) && i.type === 'photo').sort((a, b) => a.created_at - b.created_at);
  const rng = seededRng(tttDayNum() * 2654435761 + mmAttempt * 97);
  const pool = photos.slice();
  const picked = [];
  while (pool.length && picked.length < 8) { const idx = Math.floor(rng() * pool.length); picked.push(pool.splice(idx, 1)[0]); }
  const deck = [];
  picked.forEach(it => { deck.push({ id: it.id }); deck.push({ id: it.id }); });
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
  return { deck, picked };
}
function mmTimeStr(s) { return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function renderMatchHtml() {
  const { deck, picked } = matchBoard();
  if (picked.length < 4) return '<div class="muted">Add at least 4 photos to play Memory match.</div>';
  mmState = { deck, found: new Set(), open: [], moves: 0, startedAt: 0, done: false };
  const dayN = qotdDayStr();
  const mine = state.items.find(i => i.type === 'note' && i.from === ME() && (i.caption || '').startsWith(MM_MARK + dayN + '::'));
  const theirs = state.items.find(i => i.type === 'note' && i.from !== ME() && (i.caption || '').startsWith(MM_MARK + dayN + '::'));
  const parseT = it => { const n = parseInt(((it && it.caption) || '').split('::').pop(), 10); return isNaN(n) ? null : n; };
  let foot = '';
  const mt2 = parseT(mine), tt2 = parseT(theirs);
  if (mt2 !== null) foot += `<span>You today: ${mmTimeStr(mt2)}</span>`;
  if (tt2 !== null) foot += `<span>${esc(NAME(theirs.from))} today: ${mmTimeStr(tt2)}</span>`;
  return `<div class="mm-status" id="mmStatus">${foot ? foot + ' · ' : ''}Find all ${picked.length} pairs.</div><div class="mm-grid">${deck.map((c, i) => `<button type="button" class="mm-card" data-mm="${i}" aria-label="Card ${i + 1}"><span class="mm-face"></span></button>`).join('')}</div><div class="mm-foot"><button type="button" class="btn ghost small" data-mmreset>Reshuffle the board</button></div>`;
}
function initMatch(v) {
  const mount = v.querySelector('#mmMount'); if (!mount || mount.dataset.wired) return; mount.dataset.wired = '1';
  mount.addEventListener('click', async e => {
    const rb = e.target.closest('[data-mmreset]');
    if (rb) { mmAttempt++; mount.innerHTML = renderMatchHtml(); return; }
    const b = e.target.closest('[data-mm]'); if (!b || !mmState || mmState.done) return;
    const i = +b.dataset.mm; const card = mmState.deck[i];
    if (!card || b.classList.contains('flipped') || b.classList.contains('matched')) return;
    if (!mmState.startedAt) mmState.startedAt = Date.now();
    buzz(6);
    b.classList.add('flipped');
    const item = state.items.find(x => x.id === card.id);
    const face = b.querySelector('.mm-face');
    face.innerHTML = item ? `<img class="mm-img" src="${esc(mediaUrlOf(item.thumb || item.media))}" data-mp="${esc(item.thumb || item.media)}" alt="">` : '';
    mmState.open.push({ i, el: b });
    if (mmState.open.length === 2) {
      mmState.moves++;
      const a = mmState.open[0], c = mmState.open[1];
      mmState.open = [];
      if (mmState.deck[a.i].id === mmState.deck[c.i].id) {
        a.el.classList.add('matched'); c.el.classList.add('matched');
        mmState.found.add(mmState.deck[a.i].id);
        if (mmState.found.size >= mmState.deck.length / 2) {
          mmState.done = true;
          const secs = Math.max(1, Math.round((Date.now() - mmState.startedAt) / 1000));
          floatHearts(); buzz([20, 50, 20]);
          try { const prev = +localStorage.getItem('lh.mmBest') || 0; if (!prev || secs < prev) localStorage.setItem('lh.mmBest', String(secs)); } catch {}
          const st = $('mmStatus'); if (st) st.textContent = 'Finished in ' + mmTimeStr(secs) + ' · ' + mmState.moves + ' moves. ' + (mmState.moves <= mmState.deck.length ? 'Sharp eyes!' : '');
          const cap = MM_MARK + qotdDayStr() + '::' + secs;
          const local = { id: 'local-' + Date.now(), type: 'note', from: ME(), text: '', caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} };
          mergeItems([local], 'merge');
          api('POST', '/api/items', { type: 'note', from: ME(), text: '', caption: cap, happened_on: todayStr() }).then(res => { if (res && res.item) { state.items = state.items.filter(x => x.id !== local.id); mergeItems([res.item], 'merge'); } }).catch(() => {});
        }
      } else {
        setTimeout(() => { [a, c].forEach(o => { o.el.classList.remove('flipped'); const f = o.el.querySelector('.mm-face'); if (f) f.innerHTML = ''; }); }, 650);
      }
    }
  });
}
const DUEL_MARK = 'lh.duel::';
function duelTarget() {
  const photos = state.items.filter(i => !isGhost(i) && i.type === 'photo').sort((a, b) => a.created_at - b.created_at);
  if (!photos.length) return null;
  const rng = seededRng(tttDayNum() * 40503);
  return photos[Math.floor(rng() * photos.length)];
}
function renderDuelHtml() {
  const it = duelTarget();
  if (!it) return '<div class="muted">Send a photo first — today’s duel needs a subject.</div>';
  const day = qotdDayStr();
  const mine = state.items.find(i => i.type === 'note' && i.from === ME() && (i.caption || '').startsWith(DUEL_MARK + day + '::' + it.id));
  const theirs = state.items.find(i => i.type === 'note' && i.from !== ME() && (i.caption || '').startsWith(DUEL_MARK + day + '::' + it.id));
  const capRow = (w, txt) => `<div class="duel-cap"><span class="duel-who">${esc(NAME(w))}</span><span class="duel-txt">${esc(txt || '')}</span></div>`;
  let body;
  if (mine && theirs) body = capRow('him', mine.from === 'him' ? mine.text : theirs.text) + capRow('her', mine.from === 'her' ? mine.text : theirs.text) + `<div class="duel-note">Both captions are in — the verdict is yours to argue over.</div>`;
  else if (mine) body = capRow(ME(), mine.text) + `<div class="duel-note">Waiting for ${esc(NAME(OTHER(ME())))}’s caption…</div>`;
  else body = `<div class="wl-add"><input type="text" id="duelInput" placeholder="Your caption for this photo…" maxlength="120"><button type="button" class="btn primary small" id="duelPost">Post caption</button></div>` + (theirs ? `<div class="duel-note">${esc(NAME(theirs.from))} has captioned — yours stays hidden until you post.</div>` : '');
  return `<button type="button" class="duel-photo" data-duelopen="${it.id}"><img src="${esc(mediaUrlOf(it.thumb || it.media))}" data-mp="${esc(it.thumb || it.media)}" loading="lazy" decoding="async" alt=""></button><div class="duel-caps">${body}</div>`;
}
function initDuel(v) {
  const mount = v.querySelector('#duelMount'); if (!mount || mount.dataset.wired) return; mount.dataset.wired = '1';
  mount.addEventListener('click', async e => {
    const pb = e.target.closest('[data-duelopen]');
    if (pb) { const it = state.items.find(x => x.id === pb.dataset.duelopen); if (it) openViewer(it, pb.querySelector('img')); return; }
    const post = e.target.closest('#duelPost');
    if (!post) return;
    const it = duelTarget(); if (!it) return;
    const inp = $('duelInput'); const txt = inp ? inp.value.trim() : '';
    if (!txt) { errbar('Write a caption first.'); return; }
    buzz(12);
    const cap = DUEL_MARK + qotdDayStr() + '::' + it.id;
    const dLocalId = 'local-' + Date.now();
    mergeItems([{ id: dLocalId, type: 'note', from: ME(), text: txt, caption: cap, happened_on: todayStr(), created_at: Date.now(), reaction: {} }], 'merge');
    renderCurrent();
    try { const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: txt, caption: cap, happened_on: todayStr() }); if (res && res.item) { state.items = state.items.filter(x => x.id !== dLocalId); mergeItems([res.item], 'merge'); } saveCache(); } catch (err) { errbar(err.message); }
    renderCurrent();
  });
}
function scratchHtml() {
  const rng = seededRng(tttDayNum() * 97 + 13);
  const raw = (typeof SWEETS !== 'undefined' && SWEETS.length) ? SWEETS[Math.floor(rng() * SWEETS.length)] : 'You are loved, always.';
  const word = typeof raw === 'string' ? raw : ((raw && (raw.text || raw.t)) || 'You are loved, always.');
  return `<div class="scratch-wrap"><div class="scratch-word">${esc(word)}</div><canvas class="scratch-canvas" id="scratchCanvas" width="640" height="220"></canvas></div><div class="muted scratch-hint">Scratch the foil with your finger.</div>`;
}
function initScratch(v) {
  const cv = v.querySelector('#scratchCanvas'); if (!cv || cv.dataset.wired) return; cv.dataset.wired = '1';
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#d9a521'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = 'rgba(255,255,255,.28)';
  for (let i = 0; i < 70; i++) { ctx.beginPath(); ctx.arc(Math.random() * cv.width, Math.random() * cv.height, 2 + Math.random() * 3, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#8a5a12'; ctx.font = '700 36px Caveat, cursive'; ctx.textAlign = 'center';
  ctx.fillText('scratch here', cv.width / 2, cv.height / 2 + 12);
  let drawing = false, done = false, lastCheck = 0;
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  const scratchAt = p => { ctx.globalCompositeOperation = 'destination-out'; ctx.beginPath(); ctx.arc(p.x, p.y, 30, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; };
  cv.addEventListener('pointerdown', e => { drawing = true; scratchAt(pos(e)); });
  cv.addEventListener('pointermove', e => {
    if (!drawing || done) return;
    scratchAt(pos(e));
    const now = Date.now();
    if (now - lastCheck > 350) {
      lastCheck = now;
      try {
        const id = ctx.getImageData(0, 0, cv.width, cv.height).data;
        let clear = 0, tot = 0;
        for (let i = 3; i < id.length; i += 40) { tot++; if (id[i] < 128) clear++; }
        if (tot && clear / tot > 0.45) {
          done = true; ctx.clearRect(0, 0, cv.width, cv.height);
          const wrap = cv.closest('.games-card'); const h = wrap && wrap.querySelector('.scratch-hint');
          if (h) h.textContent = 'That’s today’s sweet word.';
          floatHearts(); buzz([15, 40, 15]);
        }
      } catch {}
    }
  });
  const stop = () => { drawing = false; };
  cv.addEventListener('pointerup', stop);
  cv.addEventListener('pointercancel', stop);
}
const isOwLetter = it => !!(it && it.type === 'letter' && (it.caption || '').startsWith('ow:'));
function owLabel(it) {
  const k = ((it && it.caption) || '').slice(3);
  return ({ sad: "you're sad", sleep: "you can't sleep", miss: 'you miss me', good: "it's a good day" })[k] || 'you need it most';
}
function renderLetters(v, back) {
  const all = state.items.filter(isSealedLetter);
  const owAll = all.filter(isOwLetter).sort((a, b) => b.created_at - a.created_at);
  const dated = all.filter(i => !isOwLetter(i));
  const locked = dated.filter(i => !letterOpen(i)).sort((a, b) => (a.happened_on < b.happened_on ? -1 : 1));
  const opened = dated.filter(i => letterOpen(i)).sort((a, b) => b.created_at - a.created_at);
  const card = it => letterOpen(it) ? `<div class="card letter-card open ${letterUnfoldedHas(it.id) ? 'unfolded' : 'shut'}" data-letteropen="${it.id}" role="button" title="Tap to open">
      <div class="letter-open-head">${ic('mail', 'ic-sm')} ${esc(NAME(it.from))} · opened ${esc(fmtDay(it.happened_on + 'T12:00:00'))}</div>
      <div class="letter-body">${esc(it.text || '')}</div>
    </div>` : `<div class="card letter-card locked" data-sealopen="${it.id}" role="button" title="Sealed">
      <div class="letter-seal">${ic('heart', '', true)}</div>
      <div class="letter-locked-t">Sealed with love</div>
      <div class="letter-locked-s">From ${esc(NAME(it.from))} — opens ${esc(new Date(it.happened_on + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }))}</div>
    </div>`;
  const owCard = it => `<div class="card letter-card ow-card ${letterUnfoldedHas(it.id) ? 'unfolded' : 'shut'}" data-letteropen="${it.id}" role="button" title="Tap to open">
      <div class="letter-open-head">${ic('mail', 'ic-sm')} ${esc(NAME(it.from))} · open when ${esc(owLabel(it))}</div>
      <div class="letter-body">${esc(it.text || '')}</div>
    </div>`;
  v.innerHTML = back + `<div class="card" style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px">
      <div class="letter-write-t">Write a letter</div>
      <div class="muted" style="font-size:12px">It stays tucked away in Babiii until the day you choose — then it appears here, ready to open.</div>
      <textarea id="letterText" maxlength="4000" placeholder="Dear you…" style="min-height:110px;border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px"></textarea>
      <div class="ow-mode-row">
        <button type="button" class="ow-mode on" data-owmode="date">Opens on a date</button>
        <button type="button" class="ow-mode" data-owmode="when">Open-when envelope</button>
      </div>
      <label class="field" id="letterDateWrap"><span>Opens on</span><input type="date" id="letterDate" value="${qotdDayStr()}" min="${qotdDayStr()}"></label>
      <label class="field" id="letterWhenWrap" hidden><span>Open when</span><select id="letterWhen"><option value="sad">you're sad</option><option value="sleep">you can't sleep</option><option value="miss">you miss me</option><option value="good">it's a good day</option></select></label>
      <button type="button" class="btn primary block" id="letterSeal">${ic('mail', 'ic-sm')} Seal & send</button>
    </div>` +
    (owAll.length ? `<h2 class="sec">Open-when letters</h2>` + owAll.map(owCard).join('') : '') +
    (locked.length ? `<h2 class="sec">Sealed away</h2>` + locked.map(card).join('') : '') +
    (opened.length ? `<h2 class="sec">Opened letters</h2>` + opened.map(card).join('') : '') +
    (!locked.length && !opened.length && !owAll.length ? `<div class="empty"><span class="e">${ic('mail', 'empty-art')}</span>No letters yet — seal your first one above.</div>` : '');
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-owmode]').forEach(b => b.onclick = () => {
    v.querySelectorAll('[data-owmode]').forEach(x => x.classList.toggle('on', x === b));
    const when = b.dataset.owmode === 'when';
    const dw = $('letterDateWrap'), ww = $('letterWhenWrap');
    if (dw) dw.hidden = when;
    if (ww) ww.hidden = !when;
    buzz(8);
  });
  $('letterSeal').onclick = async () => {
    const text = $('letterText').value.trim();
    const owModeEl = document.querySelector('[data-owmode].on');
    const owKey = owModeEl && owModeEl.dataset.owmode === 'when' ? (($('letterWhen') || {}).value || 'sad') : '';
    const date = owKey ? qotdDayStr() : ($('letterDate').value || qotdDayStr());
    if (!text) { toast('Write a few words first '); return; }
    if (!owKey && date < qotdDayStr()) { toast('Pick a date from today onward '); return; }
    const sealBtn = $('letterSeal');
    if (sealBtn) { sealBtn.classList.remove('stamping'); void sealBtn.offsetWidth; sealBtn.classList.add('stamping'); floatHeartsEllipse(sealBtn); }
    try {
      const res = await api('POST', '/api/items', { type: 'letter', from: ME(), text: text.slice(0, 4000), caption: owKey ? 'ow:' + owKey : '', happened_on: date });
      if (res && res.item) mergeItems([res.item], 'merge');
      saveCache();
      toast(owKey ? 'Envelope sealed — ready for when it is needed ' : date <= qotdDayStr() ? 'Letter delivered ' : 'Sealed until ' + fmtDay(date + 'T12:00:00') + ' ');
      floatHearts(); buzz([15, 30, 15]);
      renderLetters($('view-more'), back);
    } catch (e) { errbar(e.message); }
  };
}
function renderFirsts(v, back) {
  const asc = state.items.filter(i => !isGhost(i)).sort((a, b) => a.created_at - b.created_at);
  const fmtD = ts => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const rows = [];
  const start = state.roomObj && state.roomObj.start;
  if (start) rows.push({ icon: ic('heart', '', true), t: 'The day it began', s: fmtD(start + 'T00:00:00') });
  const push = (label, it, icon) => { if (it) rows.push({ icon, t: label, s: fmtD(it.created_at) + ' · by ' + NAME(it.from), id: it.id }); };
  push('First photo together', asc.find(i => i.type === 'photo'), ic('camera'));
  push('First voice note', asc.find(i => i.type === 'voice'), ic('mic'));
  push('First message', asc.find(i => i.type === 'message'), ic('chat'));
  push('First love note', asc.find(i => i.type === 'note'), ic('mail'));
  const m0 = [...state.moods].sort((a, b) => a.at - b.at)[0];
  if (m0) rows.push({ icon: moodFaceSVG((parseMood(m0.emoji) || {}).id || 'happy', 'first-face'), t: 'First mood check-in', s: fmtD(m0.at) + ' · ' + NAME(m0.who), act: () => { state.moreSub = 'moods'; renderMore(); } });
  const p0 = [...state.plans].sort((a, b) => a.at - b.at)[0];
  if (p0) rows.push({ icon: stickerSVG('star'), t: 'First plan: ' + p0.title, s: fmtD(p0.at) + ' · by ' + NAME(p0.by || 'him'), act: () => { state.moreSub = 'plans'; renderMore(); } });
  v.innerHTML = back + `<h2 class="sec">Where our story began</h2>` +
    (rows.length ? `<div class="list">` + rows.map((r, i) => `<div class="row first-row" ${r.id || r.act ? `data-first="${i}" role="button"` : ''}><div class="ic">${r.icon}</div><div class="body"><div class="t">${esc(r.t)}</div><div class="s">${esc(r.s)}</div></div>${r.id || r.act ? '<div class="chev">›</div>' : ''}</div>`).join('') + `</div>` : `<div class="empty"><span class="e">${stickerSVG('sprout', 'empty-art')}</span>Your firsts will gather here as you add them.</div>`);
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-first]').forEach(el => el.onclick = () => { const r = rows[Number(el.dataset.first)]; if (!r) return; if (r.act) r.act(); else if (r.id) jumpToItem(r.id); });
}
const WYR_PAIRS = [
  ['Always fly first-class free', 'Have a bottomless snack drawer'],
  ['Live by the beach forever', 'Live in the mountains forever'],
  ['Never use phones again', 'Never watch a movie together again'],
  ['Know every surprise in advance', 'Always be surprised perfectly'],
  ['Breakfast together every day', 'Dinner together every day'],
  ['Speak every language', 'Play every instrument perfectly'],
  ['Revisit our very first day', 'Peek at our golden years'],
  ['A house always full of friends', 'A tiny cabin nobody can find'],
  ['A perfect photo of each other daily', 'A perfect love note daily'],
  ['Never be late anywhere again', 'Never lose anything again'],
  ['Unlimited data anywhere', 'Perfect signal everywhere'],
  ['Dance perfectly together', 'Sing perfectly together'],
  ['Have a private chef', 'Have a personal driver'],
  ['Know each other’s dreams word-for-word', 'Never have a bad dream again'],
  ['Celebrate every monthsary elaborately', 'One grand anniversary trip a year'],
  ['Always warm sunshine', 'Always cozy rain'],
  ['A garden that never wilts', 'A library that never ends'],
  ['Sunrise together every morning', 'Stargazing together every night'],
  ['Super strength', 'Super speed (for chores races)'],
  ['Never argue again', 'Always make up with pancakes']
];
function renderWouldYou(v, back) {
  const day = qotdDayStr();
  const pair = WYR_PAIRS[qotdDayNumber(day) % WYR_PAIRS.length];
  const mine = state.items.find(i => isWyr(i) && i.from === ME() && (i.caption || '').startsWith(WYR_MARK + day + '::'));
  const theirs = state.items.find(i => isWyr(i) && i.from === OTHER(ME()) && (i.caption || '').startsWith(WYR_MARK + day + '::'));
  const myPick = mine ? (mine.caption.split('::')[2] || '') : '';
  const theirPick = theirs ? (theirs.caption.split('::')[2] || '') : '';
  const both = !!(myPick && theirPick);
  const btn = (k, txt) => `<button type="button" class="wyr-btn ${myPick === k ? 'picked' : ''}" data-wyr="${k}">${esc(txt)}${both && theirPick === k ? `<span class="wyr-they">${esc(NAME(OTHER(ME())))}</span>` : ''}</button>`;
  v.innerHTML = back + `<div class="card wyr-card${both && myPick === theirPick ? ' matched' : ''}" id="wyrCard">
    <div class="wyr-head">${ic('heart', '', true)} Would you rather…</div>
    <div class="wyr-sub">${both ? (myPick === theirPick ? 'You picked the same! Mind meld.' : 'Opposites attract — noted!') : myPick ? 'Waiting for ' + esc(NAME(OTHER(ME()))) + ' to choose…' : theirPick ? esc(NAME(OTHER(ME()))) + ' has chosen — your turn!' : 'You each tap a pick on your own phone.'}</div>
    <div class="wyr-pair">${btn('a', pair[0])}<span class="wyr-vs" aria-hidden="true">${ic('heart', '', true)}</span>${btn('b', pair[1])}</div>
    <div class="muted center" style="font-size:11.5px;margin-top:10px">A new pair every day · tap again to change your mind</div>
  </div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-wyr]').forEach(el => el.onclick = async () => {
    const choice = el.dataset.wyr;
    if (choice === myPick) return;
    buzz(12);
    if (mine) {
      const prevCap = mine.caption;
      mine.caption = WYR_MARK + day + '::' + choice;
      renderWouldYou(v, back);
      try { await api('PATCH', '/api/items/' + mine.id, { caption: mine.caption }); saveCache(); }
      catch (e) { mine.caption = prevCap; errbar(e.message); renderWouldYou(v, back); }
    } else {
      try {
        const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: '', caption: WYR_MARK + day + '::' + choice, happened_on: day });
        if (res && res.item) mergeItems([res.item], 'merge');
        saveCache(); renderWouldYou(v, back);
      } catch (e) { errbar(e.message); }
    }
  });
}
const SWEETS = [
  'You are my favorite hello and the hardest goodbye.',
  'Home was never a place. It is your laugh.',
  'If I had one wish, I would wish us, again and again.',
  'You make ordinary Tuesdays feel like little celebrations.',
  'Being loved by you is my favorite fact about my life.',
  'Your hand in mine still gives me butterflies.',
  'I would find you in every lifetime, in every universe.',
  'Thank you for choosing us, every single day.',
  'You are the calm in my chaos, and the spark in my calm.',
  'Loving you is the easiest thing I have ever done.',
  'Your smile is still my favorite notification.',
  'Growing old with you sounds like the best adventure.',
  'You make my heart do that thing. You know the thing.',
  'Every love song is secretly about you.',
  'I like who I am when I am with you.',
  'You are my today and all of my tomorrows.',
  'Forever sounds short when it is you and me.',
  'Just a reminder: you are so, so loved.'
];
function renderSweets(v, back) {
  let cur = '';
  const pick = () => { let s2 = SWEETS[Math.floor(Math.random() * SWEETS.length)]; if (s2 === cur && SWEETS.length > 1) s2 = SWEETS[(SWEETS.indexOf(s2) + 1) % SWEETS.length]; cur = s2; return s2; };
  v.innerHTML = back + `<div class="card sweets-card">
    <div class="sweets-head">Sweet words, ready to send</div>
    <button type="button" id="sweetHeart" aria-label="Another sweet line">${ic('heart', 'sweet-heart', true)}</button>
    <div class="sweet-text" id="sweetText"></div>
    <button type="button" class="btn primary block" id="sweetSend">Send to ${esc(NAME(OTHER(ME())))} in chat</button>
    <button type="button" class="btn ghost block" id="sweetAnother" style="margin-top:8px">Another one</button>
    <div class="muted center" style="font-size:11.5px;margin-top:8px">Tap the heart for another one</div>
  </div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  const show = () => { const t = $('sweetText'); if (t) { t.textContent = pick(); t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop'); } };
  show();
  $('sweetHeart').onclick = () => { buzz(12); show(); };
  const saEl = $('sweetAnother'); if (saEl) saEl.onclick = () => { buzz(12); show(); };
  $('sweetSend').onclick = async () => {
    const line = (($('sweetText') && $('sweetText').textContent) || pick()).trim();
    if (!line) return;
    try {
      const res = await api('POST', '/api/items', { type: 'message', from: ME(), text: line, happened_on: todayStr() });
      if (res && res.item) mergeItems([res.item], 'merge');
      saveCache(); notifyPush('message');
      toast('Sent '); floatHearts(); buzz(14);
    } catch (e) { errbar(e.message); }
  };
}
function applyChatBg(k) { try { if (k) document.body.dataset.chatbg = k; else delete document.body.dataset.chatbg; } catch {} }
function renderWallpaper(v, back) {
  const opts = [['', 'Pressed paper', 'The classic keepsake page'], ['sprigs', 'Flower sprigs', 'Little pressed stems'], ['hearts', 'Tiny hearts', 'A sprinkling of hearts'], ['lace', 'Lace dots', 'Soft dotted lace']];
  const cur = localStorage.getItem('lh.chatBg') || '';
  v.innerHTML = back + `<h2 class="sec">Chat wallpaper</h2><div class="muted" style="font-size:12px;margin-bottom:10px">A gentle pattern behind your conversation. It changes only on this phone.</div><div class="wp-phone"><div class="wp-phone-in" data-wpp="${cur}"><span class="wp-b theirs">missing you already</span><span class="wp-b mine">come home soon</span><span class="wp-b mine">always</span></div></div><div class="wp-grid">` +
    opts.map(o => `<button type="button" class="wp-sw ${cur === o[0] ? 'on' : ''}" data-wp="${o[0]}"><span class="wp-prev" data-wpp="${o[0]}"></span><span class="wp-name">${o[1]}</span><span class="wp-sub">${o[2]}</span></button>`).join('') + `</div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-wp]').forEach(el => el.onclick = () => {
    const k = el.dataset.wp;
    try { if (k) localStorage.setItem('lh.chatBg', k); else localStorage.removeItem('lh.chatBg'); } catch {}
    applyChatBg(k); buzz(10); renderWallpaper(v, back);
  });
}
function renderCollage(v, back) {
  const favs = state.items.filter(i => i.fav && i.type === 'photo').sort((a, b) => b.created_at - a.created_at);
  const chosen = new Set();
  v.innerHTML = back + `<h2 class="sec">Collage maker</h2>
    <div class="muted" style="font-size:12px;margin-bottom:10px">Pick up to 9 favorite photos, then we press them into one keepsake.</div>
    ${favs.length ? `<div class="col-stage" id="colStage"><span class="col-empty-slot">pick favorites below</span></div><div class="col-grid">${favs.map(it => `<button type="button" class="col-pick" data-col="${it.id}"><img src="${esc(mediaUrlOf(it.thumb || it.media))}" data-mp="${esc(it.thumb || it.media)}" loading="lazy" alt=""><span class="col-check">✓</span></button>`).join('')}</div>
    <div class="col-bar"><span id="colCount">0 picked</span><button type="button" class="btn primary" id="colMake" disabled>Press my collage</button></div>
    <div id="colResult"></div>` : `<div class="empty"><span class="e">${stickerSVG('heart', 'empty-art')}</span>Star some favorite photos first — tap the star on any photo — then come back here.</div>`}`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  if (!favs.length) return;
  const paintCount = () => {
    const c = $('colCount'); if (c) c.textContent = chosen.size + ' picked';
    const b = $('colMake'); if (b) b.disabled = chosen.size < 2;
    const st = $('colStage');
    if (st) {
      const its = favs.filter(i => chosen.has(i.id));
      st.innerHTML = its.length ? its.slice(0, 4).map(i => `<img src="${esc(mediaUrlOf(i.thumb || i.media))}" data-mp="${esc(i.thumb || i.media)}" alt="">`).join('') + (its.length > 4 ? `<span class="col-more">+${its.length - 4} more</span>` : '') : '<span class="col-empty-slot">pick favorites below</span>';
    }
  };
  v.querySelectorAll('[data-col]').forEach(el => el.onclick = () => {
    const id = el.dataset.col;
    if (chosen.has(id)) { chosen.delete(id); el.classList.remove('on'); }
    else if (chosen.size >= 9) { toast('Up to 9 photos in one collage '); return; }
    else { chosen.add(id); el.classList.add('on'); buzz(8); }
    paintCount();
  });
  $('colMake').onclick = async () => {
    const btn = $('colMake'); btn.disabled = true; btn.textContent = 'Pressing…';
    try {
      const its = favs.filter(i => chosen.has(i.id));
      const canvas = document.createElement('canvas'); const S = 1080, gap = 14, pd = 22;
      const cols = its.length <= 2 ? its.length : 3; const rowsN = Math.ceil(its.length / cols);
      canvas.width = S; canvas.height = Math.round(S * rowsN / cols);
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fffdf8'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const cellW = (S - pd * 2 - gap * (cols - 1)) / cols, cellH = (canvas.height - pd * 2 - gap * (rowsN - 1)) / rowsN;
      const load = it => new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = mediaUrlOf(it.media); });
      const imgs = await Promise.all(its.map(load));
      imgs.forEach((im, i) => { if (!im) return; const cx = pd + (i % cols) * (cellW + gap), cy = pd + Math.floor(i / cols) * (cellH + gap); const sc = Math.max(cellW / (im.width || 1), cellH / (im.height || 1)); const w = im.width * sc, h = im.height * sc; ctx.save(); ctx.beginPath(); ctx.rect(cx, cy, cellW, cellH); ctx.clip(); ctx.drawImage(im, cx + (cellW - w) / 2, cy + (cellH - h) / 2, w, h); ctx.restore(); });
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) throw new Error('Could not press that collage — try again.');
      const url = URL.createObjectURL(blob);
      $('colResult').innerHTML = `<div class="card col-result"><img src="${url}" alt="Your collage"><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button type="button" class="btn primary" id="colSave">Save to Babiii</button><button type="button" class="btn ghost" id="colDl">Download</button></div></div>`;
      $('colDl').onclick = () => { const a = document.createElement('a'); a.href = url; a.download = 'babiii-collage.jpg'; document.body.appendChild(a); a.click(); a.remove(); };
      $('colSave').onclick = async () => {
        const sb = $('colSave'); sb.disabled = true; sb.textContent = 'Saving…';
        try {
          const d = await sbUpload(new File([blob], 'collage.jpg', { type: 'image/jpeg' }));
          const res = await api('POST', '/api/items', { type: 'photo', from: ME(), caption: 'Our collage', media: d.url, thumb: d.thumb || null, mediaType: 'image', mime: d.mime || 'image/jpeg', happened_on: todayStr() });
          if (res && res.item) mergeItems([res.item], 'merge');
          saveCache(); toast('Collage saved to your story '); floatHearts(); buzz([15, 30, 15]);
        } catch (e) { errbar(e.message); }
        sb.disabled = false; sb.textContent = 'Save to Babiii';
      };
      btn.disabled = false; btn.textContent = 'Press my collage';
    } catch (e) { errbar(e.message); btn.disabled = false; btn.textContent = 'Press my collage'; }
  };
}
/* store-only zip reader (matches zipStoreBlob) — restore engine */
async function unzipStore(blob) {
  const buf = await blobToU8(blob);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = {}; let p = 0;
  while (p + 30 <= buf.length && dv.getUint32(p, true) === 0x04034b50) {
    const method = dv.getUint16(p + 8, true);
    const csize = dv.getUint32(p + 18, true);
    const nlen = dv.getUint16(p + 26, true);
    const elen = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(buf.subarray(p + 30, p + 30 + nlen));
    const start = p + 30 + nlen + elen;
    if (method === 0) out[name] = buf.slice(start, start + csize);
    p = start + csize;
    if (!csize && !nlen) break;
  }
  return out;
}
async function restoreBackupFile(file, btn) {
  if (!file) return;
  const orig = btn ? btn.textContent : '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Reading backup…'; }
    let data = null, entries = null;
    if (/\.zip$/i.test(file.name) || (file.type || '').includes('zip')) {
      entries = await unzipStore(file);
      const mj = entries['lovehub-data.json'];
      if (!mj) throw new Error('That zip has no Babiii backup data inside.');
      data = JSON.parse(new TextDecoder().decode(mj));
    } else {
      data = JSON.parse(await file.text());
    }
    const items = (data.items || []).filter(it => it && it.id && (!it.room || it.room === state.room));
    const moods = (data.moods || []).filter(m => m && m.id);
    const plans = (data.plans || []).filter(p => p && p.id && (!p.room || p.room === state.room));
    if (!items.length && !moods.length && !plans.length) throw new Error('Nothing restorable in that file for this room.');
    const okGo = await lhConfirm('Found ' + items.length + ' memories, ' + moods.length + ' moods and ' + plans.length + ' plans in this backup. Restore them onto this phone? Items with the same ID are refreshed; nothing is deleted.', { okText: 'Restore' });
    if (!okGo) return;
    let uploaded = 0, failed = 0;
    const fileOf = data.fileOf || {};
    if (entries) {
      const jobs = [];
      items.forEach(it => { ['media', 'thumb'].forEach(k => { const nm = fileOf[it.id + ':' + k]; if (nm && it[k] && entries[nm]) jobs.push({ nm, val: it[k], mime: it.mime }); }); });
      let dn = 0;
      for (const j of jobs) {
        dn++; if (btn) btn.textContent = 'Restoring photos ' + dn + '/' + jobs.length + '…';
        try { await sbStoragePut(mediaPathOf(j.val), new Blob([entries[j.nm]], { type: j.mime || '' }), j.mime || undefined); uploaded++; }
        catch { failed++; }
      }
      const avf = data.avatarFiles || {}; const patch = {};
      if (avf.him && entries[avf.him] && state.roomObj && state.roomObj.avatarHim) { try { await sbStoragePut(mediaPathOf(state.roomObj.avatarHim), new Blob([entries[avf.him]]), undefined); patch.avatarHim = state.roomObj.avatarHim; } catch {} }
      if (avf.her && entries[avf.her] && state.roomObj && state.roomObj.avatarHer) { try { await sbStoragePut(mediaPathOf(state.roomObj.avatarHer), new Blob([entries[avf.her]]), undefined); patch.avatarHer = state.roomObj.avatarHer; } catch {} }
      if (Object.keys(patch).length) { try { const r = await api('POST', '/api/room', { code: state.room, who: ME(), ...patch }); if (r && r.room) state.roomObj = r.room; } catch {} }
    }
    const iso = ms => { const n = Number(ms); return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : undefined; };
    const chunkUpsert = async (table, rows) => {
      for (let i = 0; i < rows.length; i += 100) {
        if (btn) btn.textContent = 'Restoring ' + table + '…';
        await sbFetch(table + '?on_conflict=id', { method: 'POST', body: rows.slice(i, i + 100), prefer: 'resolution=merge-duplicates,return=minimal' });
      }
    };
    await chunkUpsert('items', items.map(it => ({ id: it.id, room_code: state.room, type: it.type, from_who: it.from, text: (it.text || '').toString().slice(0, 4000), caption: (it.caption || '').toString().slice(0, 4000), media: it.media || null, media_type: it.mediaType || null, mime: it.mime || null, duration: it.duration || null, reaction: it.reaction ? JSON.stringify(it.reaction) : null, reply: it.reply ? JSON.stringify(it.reply).slice(0, 600) : null, thumb: it.thumb || null, fav: !!it.fav, place: it.place || null, happened_on: it.happened_on || todayStr(), created_at: iso(it.created_at), updated_at: iso(it.updated_at) })));
    await chunkUpsert('moods', moods.map(m => ({ id: m.id, room_code: state.room, who: m.who, emoji: (m.emoji || '').toString().slice(0, 32), note: (m.note || '').toString().slice(0, 200), at: iso(m.at) })));
    await chunkUpsert('plans', plans.map(p => ({ id: p.id, room_code: state.room, kind: p.kind, title: (p.title || '').toString().slice(0, 200), note: (p.note || '').toString().slice(0, 1000), by_who: p.by, done: !!p.done, checklist: sanitizeChecklist(p.checklist), repeat: sanitizeRepeat(p.repeat), at: iso(p.at) })));
    toast('Restored ' + items.length + ' memories' + (uploaded ? ' + ' + uploaded + ' files' : '') + (failed ? ' (' + failed + ' files failed)' : '') + ' ');
    floatHearts();
    try { await loadAll(); renderAll(); } catch {}
  } catch (e) { errbar('Restore failed: ' + e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = orig || ' Backup (.zip)'; } }
}
function shareIdb() {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open('babiii-share', 1);
    rq.onupgradeneeded = () => { rq.result.createObjectStore('pending', { autoIncrement: true }); };
    rq.onerror = () => reject(rq.error);
    rq.onsuccess = () => resolve(rq.result);
  });
}
async function consumeSharedFiles() {
  try {
    if (!('indexedDB' in window)) return;
    const db = await shareIdb();
    const recs = await new Promise((resolve, reject) => {
      const tx = db.transaction('pending', 'readonly');
      const rq = tx.objectStore('pending').getAll();
      rq.onsuccess = () => resolve(rq.result || []);
      rq.onerror = () => reject(rq.error);
    });
    if (!recs.length) { try { db.close(); } catch {} return; }
    await new Promise(res => { const tx = db.transaction('pending', 'readwrite'); tx.objectStore('pending').clear(); tx.oncomplete = res; tx.onerror = res; });
    try { db.close(); } catch {}
    const files = (recs[0] && recs[0].files) || [];
    const f = files.find(x => x && x.type && String(x.type).startsWith('image/')) || files[0];
    if (!f) return;
    const file = (typeof File !== 'undefined' && f instanceof File) ? f : new File([f], f.name || 'shared-photo.jpg', { type: f.type || 'image/jpeg' });
    openCompose('photo');
    await uploadPending(file, 'photo');
    if (state.compose) paintCompose();
    toast('Photo from your other app — add a caption and share ');
  } catch {}
}
const DATE_IDEAS = [
  'Picnic at the park with our favorite snacks',
  'Movie night — her pick, with popcorn',
  'Cook a new recipe together, phones away',
  'Sunset walk, no destination',
  'Visit a cafe we have never tried',
  'Karaoke night at home',
  'Bike ride to somewhere new',
  'Bookstore date — pick a book for each other',
  'Playground like kids: swings and ice cream',
  'Thrift shop challenge: 200 pesos, funniest finds',
  'Stargazing somewhere quiet outside the city',
  'Make milk tea or coffee drinks from scratch',
  'Board game or card game tournament, loser washes dishes',
  'Photo walk: take 10 photos of each other today',
  'Flea market treasure hunting',
  'Bake something sweet together',
  'Ride around aimlessly with a playlist',
  'Night market: try three new snacks each',
  'Write each other a short letter, read aloud',
  'Arcade or bowling rematch',
  'Plant something together and name it',
  'Recreate our first date, upgraded',
  'Sunrise coffee, no alarms for anything else',
  'Dessert crawl: three stops, one evening'
];
function floatHeartsEllipse(anchor) {
  try {
    if (reducedMotion()) return;
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    const cx = r ? r.left + r.width / 2 : innerWidth / 2, cy = r ? r.top + r.height / 2 : innerHeight / 2;
    for (let i = 0; i < 10; i++) {
      const s = document.createElement('div');
      s.className = 'float-heart'; s.innerHTML = ic('heart', 'fh-heart', true);
      s.style.left = (cx + (Math.random() * 2 - 1) * 46) + 'px';
      s.style.top = (cy + (Math.random() * 2 - 1) * 22) + 'px';
      s.style.setProperty('--fh-size', (12 + Math.random() * 12) + 'px');
      document.body.appendChild(s);
      const dx = (Math.random() * 2 - 1) * 90, dy = -40 - Math.random() * 80;
      const anim = s.animate([
        { transform: 'translate(0,0) scale(.4)', opacity: 0 },
        { opacity: 1, offset: 0.3 },
        { transform: `translate(${dx}px, ${dy}px) scale(1) rotate(${(Math.random() * 2 - 1) * 40}deg)`, opacity: 0 }
      ], { duration: 1300 + Math.random() * 900, easing: 'cubic-bezier(.2,.8,.3,1)' });
      if (anim) anim.onfinish = () => s.remove(); else setTimeout(() => s.remove(), 2200);
    }
  } catch {}
}
let letterUnfolded = null;
function letterUnfoldedHas(id) {
  if (!letterUnfolded) { try { letterUnfolded = new Set(JSON.parse(localStorage.getItem('lh.letterUnfolded') || '[]')); } catch { letterUnfolded = new Set(); } }
  return letterUnfolded.has(id);
}
function markLetterUnfolded(id) {
  if (!letterUnfolded) letterUnfoldedHas(id);
  letterUnfolded.add(id);
  try { localStorage.setItem('lh.letterUnfolded', JSON.stringify([...letterUnfolded])); } catch {}
}
document.addEventListener('click', e => {
  const open = e.target.closest && e.target.closest('[data-letteropen]');
  if (open) {
    const id = open.dataset.letteropen;
    if (letterUnfoldedHas(id)) return;
    buzz([25, 50, 25]);
    floatHeartsEllipse(open);
    open.classList.add('cracking');
    markLetterUnfolded(id);
    setTimeout(() => { open.classList.add('unfolded'); open.classList.remove('shut'); open.classList.remove('cracking'); }, reducedMotion() ? 60 : 520);
    return;
  }
  const sealed = e.target.closest && e.target.closest('[data-sealopen]');
  if (sealed) {
    sealed.classList.remove('shake'); void sealed.offsetWidth; sealed.classList.add('shake');
    buzz(20); toast('Still sealed — it opens on its day.');
  }
});
async function celebratePlan(id) {
  const p = state.plans.find(x => x.id === id); if (!p) return;
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    try {
      toast('Saving the memory…');
      const d = await sbUpload(f);
      const res = await api('POST', '/api/items', { type: 'photo', from: ME(), caption: 'We did it: ' + p.title, media: d.url, thumb: d.thumb || null, mediaType: 'image', mime: d.mime || f.type, happened_on: todayStr() });
      if (res && res.item) mergeItems([res.item], 'merge');
      await api('PUT', '/api/plans/' + id, { done: true });
      const lp = state.plans.find(x => x.id === id); if (lp) lp.done = true;
      saveCache();
      toast('We did it '); floatHearts(); buzz([20, 40, 20]);
      renderMore();
    } catch (e) { errbar(e.message); }
  };
  inp.click();
}
function renderPlans(v, back) {
  const plans = state.plans;
  const open = plans.filter(p => !p.done);
  const done = plans.filter(p => p.done);
  const kindLabel = { date: 'Date', goal: 'Goal', trip: 'Trip', wish: 'Wish' };
  let body = `<div class="plan-chips" id="planChips">
      <button type="button" data-planf="all" class="${(state.planShow || 'all') === 'all' ? 'on' : ''}">All</button>
      <button type="button" data-planf="open" class="${state.planShow === 'open' ? 'on' : ''}">Open</button>
      <button type="button" data-planf="done" class="${state.planShow === 'done' ? 'on' : ''}">Done</button>
    </div>
    <button type="button" class="btn primary block plan-new" id="planNewBtn" ${state.planFormOpen ? 'hidden' : ''}>+ New plan</button>
    <div id="planFormWrap" ${state.planFormOpen ? 'hidden' : ''}>
    <form id="planForm" class="card" style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px">
      <div class="seg" id="planKind" style="align-self:flex-start">
        ${['date', 'goal', 'trip', 'wish'].map(k => `<button type="button" data-k="${k}" class="${k === 'date' ? 'on' : ''}">${kindLabel[k]}</button>`).join('')}
      </div>
      <input type="text" id="planTitle" placeholder="What shall we do together?" maxlength="200" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px">
      <input type="text" id="planNote" placeholder="a little detail (optional)" maxlength="1000" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:13px">
      <input type="text" id="planCl" placeholder="Packing list / to-dos (comma separated, optional)" maxlength="500" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:13px">
      <div class="plan-row">
        <input type="datetime-local" id="planWhen" aria-label="Plan date and time">
        <select id="planRepeat" aria-label="Repeat">
          <option value="none">No repeat</option>
          <option value="monthly">Repeats monthly</option>
          <option value="yearly">Repeats yearly</option>
        </select>
      </div>
      <button type="button" class="btn ghost small" id="planIdea">Surprise me with a date idea</button>
      <button class="btn primary" type="submit">Add to our list</button>
    </form></div>`;
  body += `<div class="card" style="margin-bottom:14px">
    <div class="card-title">Date-night roulette</div>
    <p class="muted" style="font-size:13px;margin:0 0 10px">Can’t decide? Spin the wheel — it lands on the same idea for both phones.</p>
    <div class="roulette-stage" id="rouletteStage"></div>
    <button type="button" data-spin class="btn primary" style="width:100%">Spin the wheel</button>
  </div>`;
  const planShow = state.planShow || 'all';
  if (planShow !== 'done') body += `<h2 class="sec">To do together</h2>` + (open.length ? `<div class="list">` + open.map(p => planRow(p, kindLabel)).join('') + `</div>` : `<div class="empty"><span class="e">${ic('sprout', 'empty-art')}</span>Nothing planned yet — dream something up.</div>`);
  if (done.length && planShow !== 'open') { body += `<h2 class="sec">Done & cherished</h2><div class="list">` + done.map(p => planRow(p, kindLabel)).join('') + `</div>`; }
  v.innerHTML = back + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('planChips').addEventListener('click', e => { const b = e.target.closest('[data-planf]'); if (!b) return; state.planShow = b.dataset.planf; buzz(8); renderPlans(v, back); });
  const pnb = $('planNewBtn');
  if (pnb) pnb.onclick = () => { state.planFormOpen = true; const w = $('planFormWrap'); if (w) w.hidden = false; pnb.hidden = true; buzz(8); const t = $('planTitle'); if (t) t.focus(); };
  let pk = 'date';
  $('planKind').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pk = b.dataset.k; $('planKind').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
  $('planIdea').onclick = () => {
    let idea = DATE_IDEAS[Math.floor(Math.random() * DATE_IDEAS.length)];
    if (DATE_IDEAS.length > 1 && $('planTitle').value.trim() === idea) idea = DATE_IDEAS[(DATE_IDEAS.indexOf(idea) + 1) % DATE_IDEAS.length];
    pk = 'date';
    $('planKind').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.k === 'date'));
    $('planTitle').value = idea; buzz(10);
  };
  $('planForm').addEventListener('submit', async e => {
    e.preventDefault();
    const title = $('planTitle').value.trim(); if (!title) return;
    const checklist = ($('planCl') ? $('planCl').value : '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 20).map(t => ({ t, d: false }));
    const whenMs = ($('planWhen') && $('planWhen').value) ? new Date($('planWhen').value).getTime() : null;
    const repeat = sanitizeRepeat(($('planRepeat') || {}).value);
    try { await api('POST', '/api/plans', { kind: pk, title, note: $('planNote').value.trim(), by: ME(), checklist, repeat, ...(whenMs && !isNaN(whenMs) ? { at: whenMs } : {}) }); $('planTitle').value = ''; $('planNote').value = ''; if ($('planCl')) $('planCl').value = ''; if ($('planWhen')) $('planWhen').value = ''; if ($('planRepeat')) $('planRepeat').value = 'none'; state.planFormOpen = false; renderPlans(v, back); }
    catch (er) { errbar(er.message); }
  });
  v.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => togglePlan(b.dataset.toggle, b.dataset.done === '1'));
  v.querySelectorAll('[data-delplan]').forEach(b => b.onclick = () => delPlan(b.dataset.delplan));
  v.querySelectorAll('[data-didplan]').forEach(b => b.onclick = () => celebratePlan(b.dataset.didplan));
  v.querySelectorAll('[data-cltoggle]').forEach(b => b.onclick = async () => {
    const [pid, cix] = b.dataset.cltoggle.split(':'); const ci = +cix;
    const p = state.plans.find(x => x.id === pid); if (!p || !p.checklist || !p.checklist[ci]) return;
    const cl = p.checklist.map(x => ({ ...x })); cl[ci].d = !cl[ci].d; p.checklist = cl; buzz(8); renderCurrent();
    try { await api('PUT', '/api/plans/' + pid, { checklist: cl }); } catch (e) { errbar(e.message); cl[ci].d = !cl[ci].d; p.checklist = cl; renderCurrent(); }
  });
  v.querySelectorAll('[data-ics]').forEach(b => b.onclick = () => { const p = state.plans.find(x => x.id === b.dataset.ics); if (p) downloadPlanIcs(p); });
  const spinBtn = v.querySelector('[data-spin]');
  if (spinBtn) spinBtn.onclick = () => spinRoulette(v.querySelector('#rouletteStage'));
}
function surpriseMemory() {
  const pool = state.items.filter(i => !isGhost(i) && (i.type === 'photo' || i.type === 'video' || i.type === 'voice'));
  if (!pool.length) { errbar('No memories yet — add a photo first.'); return; }
  const others = pool.filter(i => !viewerItem || i.id !== viewerItem.id);
  const src = others.length ? others : pool;
  const pick = src[Math.floor(Math.random() * src.length)];
  buzz(12); floatHearts();
  openViewer(pick);
}
function planRow(p, kindLabel) {
  return `<div class="plan ${p.done ? 'done' : ''}">
    <div class="chk ${p.done ? 'chk-done' : ''}" data-toggle="${p.id}" data-done="${p.done ? '1' : '0'}" role="button" aria-label="${p.done ? 'Reopen' : 'Mark done'}">${p.done ? '<svg class="chk-svg" viewBox="0 0 24 24" aria-hidden="true"><path class="chk-path" d="M4 12.5l5.5 5.5L20 6.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</div>
    <div style="flex:1;min-width:0">
      <div class="pk">${kindLabel[p.kind] || 'Plan'}${p.by ? ' · ' + esc(NAME(p.by)) : ''}${p.repeat && p.repeat !== 'none' ? ' · ↻ ' + p.repeat : ''}${p.at ? ' · ' + fmtDay(p.at) : ''}</div>
      <div class="pt" style="font-weight:700;font-size:14.5px">${esc(p.title)}</div>
      ${p.note ? `<div class="pn">${esc(p.note)}</div>` : ''}
      ${(p.checklist || []).length ? `<div class="plan-cl">${p.checklist.map((c, ci) => `<button type="button" class="plan-cl-item ${c.d ? 'done' : ''}" data-cltoggle="${p.id}:${ci}" aria-label="Toggle checklist item">${c.d ? '✓' : '·'} ${esc(c.t)}</button>`).join('')}</div>` : ''}
    </div>
    ${p.done ? '' : `<button type="button" class="plan-did" data-didplan="${p.id}" aria-label="Mark as done with a photo memory">${ic('heart', 'ic-sm', true)} We did it</button>`}
    <button type="button" class="cal-ics" data-ics="${p.id}" aria-label="Add to calendar (.ics)">${CAL_SVG}</button>
    <button class="del" data-delplan="${p.id}" aria-label="Delete">${ic('trash', 'ic-sm')}</button>
  </div>`;
}
function downloadPlanIcs(p) {
  let d = p.at ? new Date(p.at) : null;
  if (!d || isNaN(d)) { d = new Date(); d.setHours(19, 0, 0, 0); }
  const pad = n => String(n).padStart(2, '0');
  const fmt = x => x.getUTCFullYear() + pad(x.getUTCMonth() + 1) + pad(x.getUTCDate()) + 'T' + pad(x.getUTCHours()) + pad(x.getUTCMinutes()) + '00Z';
  const start = new Date(d); start.setMinutes(start.getMinutes() - start.getTimezoneOffset());
  const end = new Date(start.getTime() + 3600000);
  const escI = t => String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Babiii//Plans//EN', 'BEGIN:VEVENT',
    'UID:' + p.id + '@babiii', 'DTSTAMP:' + fmt(new Date()), 'DTSTART:' + fmt(start), 'DTEND:' + fmt(end),
    'SUMMARY:' + escI(p.title), ...(p.repeat === 'monthly' ? ['RRULE:FREQ=MONTHLY'] : p.repeat === 'yearly' ? ['RRULE:FREQ=YEARLY'] : []), 'DESCRIPTION:' + escI(p.note || ''),
    'BEGIN:VALARM', 'TRIGGER:-PT60M', 'ACTION:DISPLAY', 'DESCRIPTION:' + escI(p.title), 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'plan.ics'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch {} }, 4000);
  buzz(10);
}
async function togglePlan(id, done) {
  const p = state.plans.find(x => x.id === id);
  const prevDone = p ? p.done : done, prevAt = p ? p.at : null;
  try {
    if (!done && p && p.repeat && p.repeat !== 'none') {
      const base = p.at && !isNaN(p.at) ? new Date(p.at) : new Date();
      const nx = new Date(base);
      if (p.repeat === 'monthly') nx.setMonth(nx.getMonth() + 1); else nx.setFullYear(nx.getFullYear() + 1);
      await api('PUT', '/api/plans/' + id, { done: false, at: nx.getTime() });
      p.at = nx.getTime(); p.done = false;
      saveCache();
      toast('Booked for next ' + (p.repeat === 'monthly' ? 'month' : 'year') + ' '); floatHearts(); buzz([15, 40, 15]);
      renderCurrent();
      return;
    }
    await api('PUT', '/api/plans/' + id, { done: !done });
    if (p) p.done = !done;
    saveCache(); renderCurrent();
  } catch (e) {
    if (p) { p.done = prevDone; p.at = prevAt; }
    errbar(e.message); renderCurrent();
  }
}
async function delPlan(id) { try { await api('DELETE', '/api/plans/' + id); } catch (e) { errbar(e.message); } }

function renderNotify(v, back) {
  const perm = ('Notification' in window) ? Notification.permission : 'unsupported';
  const localTxt = perm === 'granted' ? 'on for this phone' : perm === 'denied' ? 'blocked — allow it in phone settings' : perm === 'unsupported' ? 'not supported on this browser' : 'off — tap below once';
  v.innerHTML = back + `<div class="card np-card">
      <div class="np-title">${ic('bell', 'ic-sm')} Notifications</div>
      <div class="np-row"><span>This phone</span><b id="npLocal">${localTxt}</b></div>
      <div class="np-row"><span>${esc(NAME(OTHER(ME())))}’s phone</span><b id="npPartner">checking…</b></div>
      <p class="np-note">When both phones are on, you get pinged even with Babiii closed — for new messages, photos and monthsary reminders.</p>
      <div class="np-btns"><button type="button" class="btn primary small" id="npEnable">Turn on / re-link</button><button type="button" class="btn ghost small" id="npTest">Send test</button></div>
    </div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('npEnable').onclick = () => { subscribePush(); setTimeout(() => { if (state.moreSub === 'notify') renderMore(); }, 900); };
  $('npTest').onclick = () => {
    if (!('Notification' in window) || Notification.permission !== 'granted') { toast('Turn Notifications on first '); subscribePush(); return; }
    notifyPush('test'); toast('Test sent — watch for the notification ');
  };
  (async () => {
    const el = $('npPartner'); if (!el) return;
    if (!useSupabase) { el.textContent = 'hosted app only'; return; }
    try {
      const rows = await sbFetch('subscriptions?room_code=' + encodeURIComponent(state.room) + '&select=who');
      const has = Array.isArray(rows) && rows.some(r => r.who === OTHER(ME()));
      el.textContent = has ? 'subscribed' : 'not subscribed yet';
    } catch { el.textContent = 'could not check'; }
  })();
  (async () => {
    const el = $('npLocal'); if (!el || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (perm === 'granted' && !sub) el.textContent = 'permission on, link missing — tap re-link';
    } catch {}
  })();
}
function renderQotdArchive(v, back) {
  const byDate = {};
  const customByDate = {};
  state.items.forEach(i => {
    if (i.type !== 'note') return;
    const cap = i.caption || '';
    if (isCustomQ(i)) {
      const d = cap.slice(CUSTOMQ_MARK.length);
      if (d && (!customByDate[d] || i.created_at > customByDate[d].created_at)) customByDate[d] = i;
      return;
    }
    if (cap.startsWith(QOTD_MARK)) {
      const d = i.happened_on || ''; if (!d) return;
      (byDate[d] = byDate[d] || { prompt: cap.slice(QOTD_MARK.length + 3) || '', ans: {} });
      if (!byDate[d].prompt) byDate[d].prompt = cap.slice(QOTD_MARK.length + 3) || '';
      const cur = byDate[d].ans[i.from];
      if (!cur || i.created_at > cur.created_at) byDate[d].ans[i.from] = i;
    }
  });
  Object.keys(customByDate).forEach(d => { (byDate[d] = byDate[d] || { prompt: '', ans: {} }); byDate[d].prompt = customByDate[d].text || byDate[d].prompt; });
  const days = Object.keys(byDate).sort().reverse().slice(0, 90);
  const body = days.length ? `<div class="list">` + days.map(d => {
    const e = byDate[d];
    const dLabel = new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const ansHtml = ['him', 'her'].map(who => {
      const a = e.ans[who];
      return a ? `<div class="qotd-ans"><span class="avatar av-${who} qa-av">${avatarHtml(who)}</span><div class="qa-body"><div class="qa-who">${esc(NAME(who))}</div><div class="qa-txt">“${esc(a.text || '')}”</div></div></div>` : `<div class="qotd-wait">${esc(NAME(who))} hasn't answered this one</div>`;
    }).join('');
    return `<div class="card" style="position:relative"><div class="meta" style="font-size:11px;color:var(--muted);margin-bottom:4px">${esc(dLabel)}</div><div class="qotd-q" style="margin-bottom:8px">“${esc(e.prompt || qotdAutoPrompt(d))}”</div>${ansHtml}</div>`;
  }).join('') + `</div>` : `<div class="empty"><span class="e">${ic('help', 'empty-art')}</span>Your first question memory starts today.</div>`;
  v.innerHTML = back + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
}
function moodTwinsHtml() {
  try {
    const parse = m => { try { const p = JSON.parse(m.emoji || 'null'); if (p && p.id) return p; } catch {} return { id: m.emoji || '?', label: (MOOD_BY_ID[m.emoji] || {}).label || '' }; };
    const byDay = {};
    (state.moods || []).forEach(m => {
      const day = new Date(m.at || Date.now()).toISOString().slice(0, 10);
      (byDay[day] = byDay[day] || {})[m.who] = parse(m);
    });
    let twins = 0; const monthSync = {};
    Object.keys(byDay).forEach(day => {
      const h = byDay[day].him, r = byDay[day].her;
      if (h && r && h.id === r.id) { twins++; const mk = day.slice(0, 7); monthSync[mk] = (monthSync[mk] || 0) + 1; }
    });
    let bestMk = null, bestSync = 0;
    Object.keys(monthSync).forEach(mk => { if (monthSync[mk] > bestSync) { bestSync = monthSync[mk]; bestMk = mk; } });
    if (!twins) return '';
    const monthName = bestMk ? new Date(bestMk + '-15T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    const lastTwin = Object.keys(byDay).filter(day => { const h = byDay[day].him, r = byDay[day].her; return h && r && h.id === r.id; }).sort().pop();
    let exampleHtml = '';
    if (lastTwin) {
      const m2 = byDay[lastTwin];
      exampleHtml = `<div class="twin-example">${moodHtml(m2.him.id)}<span class="twin-mid">${esc(NAME('him'))} &amp; ${esc(NAME('her'))} both felt <b>${esc(m2.him.label || '')}</b></span>${moodHtml(m2.her.id)}</div>`;
    }
    return `<div class="card mood-twins-card"><div class="card-title">Mood twins</div><div class="twin-stats"><div><b>${twins}</b><span>same-mood days</span></div><div><b>${bestSync}</b><span>in-sync days · ${esc(monthName)} wins</span></div></div>${exampleHtml}</div>`;
  } catch { return ''; }
}
function renderMoods(v, back) {
  const myLast = state.moods.find(m => m.who === ME());
  const theirLast = state.moods.find(m => m.who === OTHER(ME()));
  const myParsed = myLast ? parseMood(myLast.emoji) : null;
  let sel = myParsed && myParsed.id ? myParsed.id : 'lovestruck';
  let inten = myParsed && myParsed.intensity ? myParsed.intensity : 3;
  const log = state.moods.slice(0, 12);
  const calOff = state.moodCalOff || 0;
  const calFirst = addMonthsStr(qotdDayStr().slice(0, 8) + '01', calOff);
  const calParts = calFirst.split('-').map(Number);
  const calY = calParts[0], calM = calParts[1];
  const calDim = new Date(Date.UTC(calY, calM, 0)).getUTCDate();
  const calLead = new Date(Date.UTC(calY, calM - 1, 1)).getUTCDay();
  const moodByDay = {};
  state.moods.forEach(m => {
    const dd = new Date(m.at);
    const ds = dd.getFullYear() + '-' + String(dd.getMonth() + 1).padStart(2, '0') + '-' + String(dd.getDate()).padStart(2, '0');
    (moodByDay[ds] = moodByDay[ds] || {});
    if (!moodByDay[ds][m.who]) moodByDay[ds][m.who] = m;
  });
  let calCells = '';
  for (let ci = 0; ci < calLead; ci++) calCells += '<div class="mc-day blank"></div>';
  for (let dayN = 1; dayN <= calDim; dayN++) {
    const ds = calY + '-' + String(calM).padStart(2, '0') + '-' + String(dayN).padStart(2, '0');
    const entry = moodByDay[ds] || {};
    const faces = ['him', 'her'].map(who => entry[who] ? moodHtml(entry[who].emoji, 'mc-face') : '').join('');
    calCells += `<div class="mc-day${ds === qotdDayStr() ? ' today' : ''}"><span class="mc-num">${dayN}</span><span class="mc-faces">${faces}</span></div>`;
  }
  const calHtml = `<div class="card" style="margin-bottom:14px"><div class="mood-cal-head"><button type="button" class="mc-nav" data-calnav="-1" aria-label="Previous month">‹</button><div class="mc-title">${new Date(Date.UTC(calY, calM - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div><button type="button" class="mc-nav" data-calnav="1" aria-label="Next month"${calOff >= 0 ? ' disabled' : ''}>›</button></div><div class="mood-cal">${calCells}</div><div class="mood-cal-legend">${esc(NAME('him'))} first · ${esc(NAME('her'))} second</div></div>`;
  const partnerP = theirLast ? parseMood(theirLast.emoji) : null;
  const pairHalf = w2 => { const mm = state.moods.find(m => m.who === w2); const pp2 = mm ? parseMood(mm.emoji) : null; return `<div class="mpc-half"><span class="avatar av-${w2} mpc-av">${avatarHtml(w2)}</span><span class="mpc-face">${mm ? moodHtml(mm.emoji) : '·'}</span><span class="mpc-word">${pp2 && pp2.id ? esc(MOOD_BY_ID[pp2.id].label) : '—'}</span><span class="mpc-name">${esc(NAME(w2))}</span>${pp2 && pp2.intensity ? `<span class="mood-hearts">${moodHeartsHtml(pp2.intensity)}</span>` : ''}</div>`; };
  const pairHtml = `<div class="card mood-paircard">${pairHalf('him')}<span class="mpc-mid">${ic('heart', '', true)}</span>${pairHalf('her')}</div>`;
  let body = `
    <div class="card" style="margin-bottom:14px">
      <div style="font-weight:700;margin-bottom:2px">Pick today's mood, ${esc(NAME(ME()))}</div>
      <div class="muted" style="font-size:11.5px;margin-bottom:4px">24 little Babiii faces — pick the one that feels like you, then give it hearts.</div>
      <div class="mood-stage" id="moodStage">
        <div class="mood-preview" id="moodPreview" role="button" aria-label="Your mood face — tap to squish">${moodFaceSVG(sel, 'preview-face')}</div>
        <div class="mp-label" id="moodLabel">${esc(MOOD_BY_ID[sel].label)}</div>
        <div class="mp-hearts" id="moodHearts">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" class="${n <= inten ? 'on' : ''}" aria-label="${n} heart${n > 1 ? 's' : ''}">${ic('heart', '', true)}</button>`).join('')}</div>
        <div class="mp-hint">how strong? · tap the face to squish it · it watches your finger</div>
      </div>
      <div class="mood-grid2" id="moodGrid">
        ${MOODS.map(m => `<button type="button" data-mood="${m.id}" class="${m.id === sel ? 'on' : ''}" aria-label="${esc(m.label)}"><span class="mg-face">${moodFaceSVG(m.id)}</span><span class="mg-label">${esc(m.label)}</span></button>`).join('')}
      </div>
      <input type="text" id="moodNote" placeholder="why? (optional)" maxlength="200" style="margin-top:10px;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;font-size:13px;width:100%">
      <button type="button" class="btn primary mood-save" id="moodSave">Save my mood</button>
    </div>
    `;
  body = moodTwinsHtml() + pairHtml + body;
  body += calHtml;
  if (log.length) {
    body += `<h2 class="sec">Recent</h2><div class="mood-log">` + log.map(m => {
      const pp = parseMood(m.emoji);
      const label = pp && pp.id ? `<span style="font-weight:700;font-size:12px;color:var(--pink-deep)">${esc(MOOD_BY_ID[pp.id].label)}</span>` : '';
      return `<div class="m" ${pp && pp.id ? `data-previewmood="${pp.id}" data-previewint="${pp.intensity || ''}" role="button"` : ''}><span class="mf-thumb">${moodHtml(m.emoji)}</span><span class="w">${esc(NAME(m.who))}</span>${label}<span class="t">${esc(m.note || '')}</span><span style="margin-left:auto;font-size:11px;color:var(--muted)">${fmtDay(m.at)}</span></div>`;
    }).join('') + `</div><div class="muted" style="font-size:11px;margin-top:6px">Tap a past face to wear it again.</div>`;
  }
  v.innerHTML = back + body;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  v.querySelectorAll('[data-calnav]').forEach(b => { b.onclick = () => { state.moodCalOff = (state.moodCalOff || 0) + (+b.dataset.calnav); renderMoods(v, back); }; });
  const preview = $('moodPreview'), grid = $('moodGrid'), heartsEl = $('moodHearts'), stage = $('moodStage');
  const paintHearts = () => heartsEl.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.n <= inten));
  const paintSel = pop => {
    grid.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mood === sel));
    preview.innerHTML = moodFaceSVG(sel, 'preview-face');
    $('moodLabel').textContent = MOOD_BY_ID[sel].label;
    if (pop) { preview.classList.remove('pop'); void preview.offsetWidth; preview.classList.add('pop'); }
  };
  grid.addEventListener('click', e => {
    const b = e.target.closest('button[data-mood]'); if (!b) return;
    sel = b.dataset.mood; buzz(10); paintSel(true);
  });
  heartsEl.addEventListener('click', e => {
    const b = e.target.closest('button[data-n]'); if (!b) return;
    inten = +b.dataset.n; buzz(8); paintHearts();
  });
  preview.addEventListener('click', () => {
    buzz(12); floatHearts();
    preview.classList.remove('squish'); void preview.offsetWidth; preview.classList.add('squish');
  });
  const lookAt = e => {
    const r = stage.getBoundingClientRect(); if (!r.width) return;
    const gx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
    const gy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2)));
    const g = preview.querySelector('.mf-look');
    if (g) g.style.transform = `translate(${(gx * 3.4).toFixed(1)}px, ${(gy * 2.6).toFixed(1)}px)`;
    preview.style.transform = `rotate(${(gx * 3).toFixed(1)}deg)`;
  };
  stage.addEventListener('pointermove', lookAt);
  stage.addEventListener('pointerleave', () => {
    const g = preview.querySelector('.mf-look'); if (g) g.style.transform = '';
    preview.style.transform = '';
  });
  $('moodSave').onclick = async () => {
    const note = $('moodNote').value.trim();
    const val = `m:${sel}:${inten}`;
    try {
      const res = await api('POST', '/api/moods', { who: ME(), emoji: val, note });
      const saved = res && res.mood ? res.mood : { id: 'local-' + Date.now(), who: ME(), emoji: val, note, at: Date.now() };
      if (!state.moods.some(x => x.id === saved.id)) state.moods.unshift(saved);
      toast('Mood saved — looking ' + MOOD_BY_ID[sel].label.toLowerCase());
      renderCurrent();
    } catch (er) { errbar(er.message); }
  };
  v.querySelectorAll('[data-previewmood]').forEach(row => row.addEventListener('click', () => {
    sel = row.dataset.previewmood;
    if (row.dataset.previewint) inten = +row.dataset.previewint;
    buzz(10); paintSel(true); paintHearts();
    try { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* older engines */ }
  }));
  paintHearts();
}

function renderPing(v, back) {
  const theirLast = state.pings.filter(p => p.from === OTHER(ME())).slice(0, 1)[0];
  const mine = state.pings.filter(p => p.from === ME()).length;
  const total = state.pings.length;
  v.innerHTML = back + `
    <div class="ping-wrap">
      <button class="ping-btn" id="pingBtn" aria-label="Send a ping">${ic('heart', 'ping-heart', true)}</button>
      <div class="ping-last">${theirLast ? NAME(OTHER(ME())) + ' last pinged you ' + fmtDay(theirLast.at) : 'No pings yet — send the first one '}</div>
      <div class="muted" style="font-size:12px;margin-top:6px">${mine} from you · ${total} total</div>
    </div>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('pingBtn').onclick = async () => {
    try { await api('POST', '/api/pings', { from: ME() }); buzz(20); floatHearts(); toast('Ping sent '); notifyPush('ping'); }
    catch (e) { errbar(e.message); }
  };
}
function printYearbook() {
  let area = document.getElementById('printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  const year = new Date().getFullYear();
  const photos = state.items.filter(i => !isGhost(i) && i.type === 'photo' && new Date(i.created_at).getFullYear() === year).sort((a, b) => a.created_at - b.created_at);
  area.innerHTML = `<h1>Our ${year} — a Babiii yearbook</h1>` + (photos.length ? `<div class="print-grid">${photos.map(it => `<figure><img src="${esc(mediaUrlOf(it.thumb || it.media))}" alt=""><figcaption>${esc(it.caption || '')}<span>${esc(fmtDay(it.created_at))}</span></figcaption></figure>`).join('')}</div>` : '<p>No photos this year yet.</p>');
  window.print();
}
function renderProfile(v, back) {
  const r = state.roomObj || {};
  const statCell = (icn, n, l) => `<div class="stat-cell"><span class="stat-ic">${icn}</span><b>${num(n)}</b><span>${l}</span></div>`;
  const qDaySet = new Set(state.items.filter(i => i.type === 'note' && (i.caption || '').startsWith(QOTD_MARK)).map(i => i.happened_on || '').filter(Boolean));
  const statsHtml = `<div class="card" style="margin-bottom:14px"><div style="font-weight:700;font-size:15px">Our story so far</div><div class="stat-grid">${statCell(ic('camera'), state.items.filter(i => i.type === 'photo').length, 'photos')}${statCell(ic('chat'), state.items.filter(i => i.type === 'message').length, 'messages')}${statCell(ic('mic'), state.items.filter(i => i.type === 'voice').length, 'voice notes')}${statCell(ic('mail'), state.items.filter(i => i.type === 'note' && !isGhost(i)).length, 'love notes')}${statCell(ic('help'), qDaySet.size, 'question days')}${statCell(ic('star'), state.items.filter(i => i.fav).length, 'favorites')}</div>${state.itemsComplete ? '' : '<div class="muted" style="font-size:11px;margin-top:6px">Counting what this phone has loaded so far.</div>'}<div id="storageLine" class="muted" style="font-size:11px;margin-top:6px">Storage on this phone: …</div></div>`;
  const eveOn = document.documentElement.dataset.theme === 'evening';
  v.innerHTML = back + `
    <div class="card set-card">
      <div class="set-h">Looks</div>
      <div class="theme-tiles">
        <button type="button" class="theme-tile${!eveOn ? ' on' : ''}" data-theme-tile="day"><span class="tt-prev tt-day"><span class="tt-card"></span><span class="tt-bar"></span></span><span class="tt-name">Daylight</span>${!eveOn ? '<span class="tt-check">✓</span>' : ''}</button>
        <button type="button" class="theme-tile${eveOn ? ' on' : ''}" data-theme-tile="eve"><span class="tt-prev tt-eve"><span class="tt-card"></span><span class="tt-bar"></span></span><span class="tt-name">Evening</span>${eveOn ? '<span class="tt-check">✓</span>' : ''}</button>
      </div>
      <div class="set-note">Evening paper is calmer at night — saved on this phone only.</div>
    </div>
    <div class="card set-card">
      <div class="set-h">Notifications</div>
      <div class="set-row" data-setopen="notify" role="button"><span class="set-ic">${ic('bell')}</span><span class="set-t"><b>Push alerts</b><small>${esc(pushStateText())}</small></span><span class="set-chev">›</span></div>
      <div class="set-row" id="setNotifTest" role="button"><span class="set-ic">${ic('send')}</span><span class="set-t"><b>Send test</b><small>see if alerts reach this phone</small></span><span class="set-chev">›</span></div>
    </div>
    <div class="card set-card">
      <div class="set-h">Data & room</div>
      <div class="set-row" id="setSaverNow" role="button"><span class="set-ic">${ic('activity')}</span><span class="set-t"><b>Data saver</b><small>${saverOn() ? 'on — smaller previews, lazier voice notes' : 'off — full quality everywhere'}</small></span><span class="saver-sw${saverOn() ? ' on' : ''}"><span class="saver-knob"></span></span></div>
      <div class="set-roomlab">Room code — share with ${esc(NAME(OTHER(ME())))}</div>
      <div class="set-roomrow"><span class="set-roomcode">${esc(r.code || '')}</span><button type="button" class="btn ghost small" id="copyRoom">Copy</button></div>
      <div class="set-row" id="setInstallNow" role="button"><span class="set-ic">${ic('download')}</span><span class="set-t"><b>Install app</b><small>add Babiii to your home screen</small></span><span class="set-chev">›</span></div>
      <div id="storageLine" class="muted" style="font-size:11px;margin-top:10px">Storage on this phone: …</div>
    </div>
    ${statsHtml}
    <div class="card set-card">
      <div class="set-h">Our profile</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <div style="min-width:0"><div style="font-weight:700;font-size:14px">Couple photos</div><div class="muted" style="font-size:12px">shown beside your messages instead of initials</div></div>
        <label class="btn ghost small" style="padding:8px 12px;cursor:pointer;flex:none">${ic('camera', 'ic-sm')} Change mine<input type="file" id="pfAvatar" accept="image/*" hidden></label>
      </div>
      <div class="prof-avas" style="display:flex;gap:28px;margin-top:14px;justify-content:center">
        <div style="text-align:center"><div class="avatar av-him prof-av">${avatarHtml('him')}</div><div style="font-size:11px;color:var(--muted);margin-top:5px">${esc(NAME('him'))}</div></div>
        <div style="text-align:center"><div class="avatar av-her prof-av">${avatarHtml('her')}</div><div style="font-size:11px;color:var(--muted);margin-top:5px">${esc(NAME('her'))}</div></div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:18px">
        <div style="min-width:0"><div style="font-weight:700;font-size:14px">Home cover photo</div><div class="muted" style="font-size:12px">a big photo behind your days on Home — either of you can change it</div></div>
        <label class="btn ghost small" style="padding:8px 12px;cursor:pointer;flex:none">${ic('image', 'ic-sm')} ${r.cover ? 'Change' : 'Add photo'}<input type="file" id="pfCover" accept="image/*" hidden></label>
      </div>
      ${r.cover ? `<div style="margin-top:12px;position:relative"><img src="${esc(mediaUrlOf(r.cover))}" data-mp="${esc(mediaPathOf(r.cover))}" alt="" style="width:100%;height:130px;object-fit:cover;border-radius:14px;display:block"><button type="button" class="btn ghost small" id="pfCoverRemove" style="position:absolute;right:8px;bottom:8px">Remove</button></div>` : ''}
    </div>
    <form id="profileForm" class="card set-card" style="display:flex;flex-direction:column;gap:11px">
      <label class="field"><span>Your name</span><input id="pfName" value="${esc(ME() === 'him' ? (r.nameHim || '') : (r.nameHer || ''))}" maxlength="40"></label>
      <label class="field"><span>${esc(NAME(OTHER(ME())))}'s name</span><input id="pfOther" value="${esc(ME() === 'him' ? (r.nameHer || '') : (r.nameHim || ''))}" maxlength="40"></label>
      <label class="field"><span>When it began</span><input id="pfStart" type="date" value="${esc(r.start || todayStr())}"></label>
      <button class="btn primary" type="submit">Save</button>
    </form>
    <div class="card set-card">
      <div style="font-weight:700;font-size:15px;margin-bottom:8px">Your accent</div>
      <div class="muted" style="font-size:12px;margin-bottom:8px">A little color swap, just on this phone.</div>
      <div class="accent-row">${Object.keys(ACCENTS).map(a => `<button type="button" class="accent-dot ${state.accentSel === a ? 'on' : ''}" data-accent="${a}" style="--acc:${ACCENTS[a]['--acc']}" aria-label="${a} accent"><span></span></button>`).join('')}</div>
      <div style="font-weight:700;font-size:15px;margin:14px 0 8px">Text size</div>
      <div class="textsize-row">${['s', 'm', 'l'].map(sz => `<button type="button" class="textsize-btn ${state.textSizeSel === sz ? 'on' : ''}" data-textsize="${sz}">${sz === 's' ? 'A−' : sz === 'm' ? 'A' : 'A+'}</button>`).join('')}</div>
    </div>
    <div class="card set-card">
      <div style="font-weight:700;font-size:15px;margin-bottom:6px">Auto-lock</div>
      <div class="muted" style="font-size:12px;margin-bottom:8px">Ask for the passcode again after idle time on this phone.</div>
      <select id="autolockSel" style="border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;font-size:14px;width:100%" aria-label="Auto-lock after idle time">
        <option value="0">Off</option><option value="1">After 1 minute</option><option value="5">After 5 minutes</option>
      </select>
    </div>
    <div class="card set-card">
      <div class="set-h">Your memories</div>
      <div class="muted" style="font-size:12px;margin:4px 0 10px">Back up everything (photo files included) to a file — or restore a backup onto this phone.</div>
      <div id="backupLine" class="muted" style="font-size:12px;margin-bottom:8px"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn ghost small" id="exportBtn" style="padding:9px 13px"> Backup (.zip)</button>
        <label class="btn ghost small" style="padding:9px 13px;cursor:pointer">Restore backup<input type="file" id="restoreFile" accept=".zip,.json,application/json,application/zip" hidden></label>
        <button type="button" class="btn ghost small" id="diagBtn" style="padding:9px 13px">${ic('activity', 'ic-sm')} Copy diagnostics</button>
        <button type="button" class="btn ghost small" id="printBtn" style="padding:9px 13px">${ic('image', 'ic-sm')} Print yearbook</button>
      </div>
    </div>
    <button class="btn ghost block" id="signout" style="margin-top:6px">Log out</button>
`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('copyRoom').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(r.code); toast('Room code copied'); };
  v.querySelectorAll('[data-accent]').forEach(b => b.onclick = () => { state.accentSel = b.dataset.accent; applyAccent(b.dataset.accent); buzz(8); renderCurrent(); });
  v.querySelectorAll('[data-textsize]').forEach(b => b.onclick = () => { state.textSizeSel = b.dataset.textsize; applyTextSize(b.dataset.textsize); renderCurrent(); });
  const alsEl = $('autolockSel');
  if (alsEl) {
    try { alsEl.value = localStorage.getItem('lh.autolock') || '0'; } catch { alsEl.value = '0'; }
    alsEl.onchange = () => { try { if (alsEl.value === '0') localStorage.removeItem('lh.autolock'); else localStorage.setItem('lh.autolock', alsEl.value); } catch {} lastActiveAt = Date.now(); toast(alsEl.value === '0' ? 'Auto-lock off ' : 'Auto-lock on '); };
  }
  const printBtnEl = $('printBtn'); if (printBtnEl) printBtnEl.onclick = () => printYearbook();
  $('exportBtn').onclick = () => exportBackupZip($('exportBtn'));
  const rFile = $('restoreFile');
  if (rFile) rFile.onchange = () => { const f = rFile.files && rFile.files[0]; rFile.value = ''; if (f) restoreBackupFile(f, $('exportBtn')); };
  if (navigator.storage && navigator.storage.estimate) { navigator.storage.estimate().then(est => { const el = $('storageLine'); if (el) el.textContent = 'Storage on this phone: ' + fmtBytes(est.usage || 0) + (est.quota ? ' of ' + fmtBytes(est.quota) + ' available' : ''); }).catch(() => {}); }
  try { const lb = +localStorage.getItem('lh.lastBackup') || 0; const bl = $('backupLine'); if (bl) bl.textContent = !lb ? 'No backup yet on this phone — a fresh one keeps your photos safe.' : (() => { const d = Math.floor((Date.now() - lb) / 864e5); return d <= 0 ? 'Backed up today — safe and sound.' : d === 1 ? 'Last backup: yesterday.' : 'Last backup: ' + d + ' days ago' + (d > 30 ? ' — time for a fresh one.' : '.'); })(); } catch {}
  $('diagBtn').onclick = async () => {
    let errs = []; try { errs = JSON.parse(localStorage.getItem(ERR_KEY) || '[]'); } catch {}
    const info = {
      when: new Date().toISOString(), view: state.view, items: state.items.length, online: navigator.onLine,
      signedIn: !!getTokens(), queued: loadOutbox().length, errors: errs,
      version: window.__lhVersion || null,
      signedImages: Object.keys(signedMap).length,
      brokenImages: [...document.images].filter(im => im.complete && im.naturalWidth === 0).length,
      swController: (navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL) || null,
      swCaches: ('caches' in window) ? await caches.keys().catch(() => []) : []
    };
    try { await navigator.clipboard.writeText(JSON.stringify(info, null, 2)); toast('Diagnostics copied '); }
    catch { toast('Could not copy '); }
  };
  const avInp = $('pfAvatar');
  if (avInp) avInp.onchange = async () => {
    const f = avInp.files && avInp.files[0]; if (!f) return;
    try {
      const d = await sbUpload(f);
      const patch = ME() === 'him' ? { avatarHim: d.thumb || d.url } : { avatarHer: d.thumb || d.url };
      const { room } = await api('POST', '/api/room', { code: state.room, who: ME(), ...patch });
      state.roomObj = room;
      await collectAndSign();
      toast('Photo updated ');
      renderProfile(v, back);
    } catch (e) { errbar(e.message); }
  };
  const covInp = $('pfCover');
  if (covInp) covInp.onchange = async () => {
    const f = covInp.files && covInp.files[0]; if (!f) return;
    try {
      const d = await sbUpload(f);
      const { room } = await api('POST', '/api/room', { code: state.room, who: ME(), cover: d.url || d.thumb });
      state.roomObj = room;
      await collectAndSign();
      toast('Cover photo updated ');
      renderProfile(v, back);
    } catch (e) { errbar(e.message); }
  };
  const covRm = $('pfCoverRemove');
  if (covRm) covRm.onclick = async () => {
    try {
      const { room } = await api('POST', '/api/room', { code: state.room, who: ME(), cover: null });
      state.roomObj = room;
      toast('Cover removed — back to purple ');
      renderProfile(v, back);
    } catch (e) { errbar(e.message); }
  };
  $('profileForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const { room } = await api('POST', '/api/room', {
        code: r.code, who: ME(),
        name: $('pfName').value.trim(),
        partner: $('pfOther').value.trim(),
        start: $('pfStart').value
      });
      state.roomObj = room; paintBrand(); toast('Saved '); renderProfile(v, back);
    } catch (er) { errbar(er.message); }
  });
  $('signout').onclick = () => {
    localStorage.removeItem('lh.room'); localStorage.removeItem('lh.who'); localStorage.removeItem('lh.unlocked'); localStorage.removeItem(SB_TOKENS_KEY);
    localStorage.removeItem(CACHE_KEY); localStorage.removeItem(OUTBOX_KEY); localStorage.removeItem(CHAT_SEEN_KEY); localStorage.removeItem('lh.signedMap.v1'); signedMap = {}; __phTryAt = {};
    location.reload();
  };
  v.querySelectorAll('[data-theme-tile]').forEach(b => b.onclick = () => { const wantEve = b.dataset.themeTile === 'eve'; if (wantEve !== (document.documentElement.dataset.theme === 'evening')) toggleEvening(); });
  const setSaverEl = $('setSaverNow');
  if (setSaverEl) setSaverEl.onclick = () => { try { localStorage.setItem('lh.saver', saverOn() ? '0' : '1'); } catch {} toast(saverOn() ? 'Data saver on ' : 'Data saver off '); renderProfile(v, back); };
  const setInstEl = $('setInstallNow');
  if (setInstEl) setInstEl.onclick = () => installApp();
  const setNotifOpen = v.querySelector('[data-setopen="notify"]');
  if (setNotifOpen) setNotifOpen.onclick = () => { state.moreSub = 'notify'; renderMore(); lhPushEntry('more', 'notify'); };
  const setNt = $('setNotifTest');
  if (setNt) setNt.onclick = () => { if (!('Notification' in window) || Notification.permission !== 'granted') { toast('Turn Notifications on first '); subscribePush(); } else { notifyPush('test'); toast('Test sent — watch for the notification '); } };
}

/* ══════════════════════════════════════════════════════════
   COMPOSE (message / photo / video / voice / note)
   ══════════════════════════════════════════════════════════ */
function openCompose(tab, autoPick = false) {
  state.compose = { tab, text: '', media: null, caption: '', happened_on: todayStr() };
  $('composeMask').hidden = false; $('composeSheet').hidden = false;
  document.querySelectorAll('[data-ctab]').forEach(b => b.classList.toggle('on', b.dataset.ctab === tab));
  paintCompose();
  lhPushOverlay('compose');
  // From the chat photo button: open the gallery right away (same tap gesture).
  if (autoPick && (tab === 'photo' || tab === 'video')) { const g = $('cFileGallery'); if (g) g.click(); }
}
function hideComposeSheet() { $('composeMask').hidden = true; $('composeSheet').hidden = true; state.compose = null; stopRec(); }
function closeCompose() { hideComposeSheet(); lhPopOverlay('compose'); }
$('composeMask').addEventListener('click', closeCompose);
document.querySelectorAll('[data-close="compose"]').forEach(b => b.addEventListener('click', closeCompose));
const _pollTabBtn = document.createElement('button');
_pollTabBtn.type = 'button'; _pollTabBtn.dataset.ctab = 'poll'; _pollTabBtn.id = 'composePollTab';
_pollTabBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/></svg> Poll`;
const _ctabs = $('composeTabs'); if (_ctabs) _ctabs.appendChild(_pollTabBtn);
const _doodleTabBtn = document.createElement('button');
_doodleTabBtn.type = 'button'; _doodleTabBtn.dataset.ctab = 'doodle'; _doodleTabBtn.id = 'composeDoodleTab';
_doodleTabBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg> Doodle`;
if (_ctabs) _ctabs.appendChild(_doodleTabBtn);
document.querySelectorAll('[data-ctab]').forEach(b => b.addEventListener('click', () => {
  const c = state.compose;
  if (c && c.tab === 'poll') {
    c.pollQ = ($('cPollQ') || {}).value || c.pollQ || '';
    c.pollOpts = [1, 2, 3, 4].map(n => (($('cPollO' + n) || {}).value) || '');
  }
  state.compose.tab = b.dataset.ctab; paintCompose();
}));

const schedFieldHtml = () => `<label class="field sched-field"><span>Send later (optional)</span><input type="datetime-local" id="cSched"></label>`;
let doodleColor = '#c21807', doodleDrawing = false, doodleLast = null;
function doodlePos(cv, e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; }
function doodleHtml() {
  const cols = ['#c21807', '#ef3d7b', '#4361ee', '#2a9d8f', '#e36414', '#5b4a8a', '#333333'];
  return `<p class="muted note-hint">Draw something for your favourite person, then send it as a keepsake photo.</p>
    <canvas id="doodleCanvas" width="720" height="560"></canvas>
    <div class="doodle-bar">${cols.map(c => `<button type="button" class="doodle-sw${c === doodleColor ? ' on' : ''}" data-dcol="${c}" style="background:${c}" aria-label="Ink color"></button>`).join('')}
      <button type="button" class="btn ghost small" id="doodleClear">Clear</button>
      <button type="button" class="btn primary small" id="doodleSave">Send doodle</button>
    </div>`;
}
document.addEventListener('pointerdown', e => {
  const cv = e.target && e.target.id === 'doodleCanvas' ? e.target : null; if (!cv) return;
  const ctx = cv.getContext('2d');
  if (!cv.dataset.filled) { ctx.fillStyle = '#fffdf7'; ctx.fillRect(0, 0, cv.width, cv.height); cv.dataset.filled = '1'; }
  ctx.strokeStyle = doodleColor; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  doodleDrawing = true; doodleLast = doodlePos(cv, e);
  ctx.beginPath(); ctx.moveTo(doodleLast.x, doodleLast.y); ctx.lineTo(doodleLast.x + 0.1, doodleLast.y + 0.1); ctx.stroke();
});
document.addEventListener('pointermove', e => {
  if (!doodleDrawing) return;
  const cv = document.getElementById('doodleCanvas'); if (!cv || !doodleLast) { doodleDrawing = false; return; }
  const p = doodlePos(cv, e); const ctx = cv.getContext('2d');
  ctx.beginPath(); ctx.moveTo(doodleLast.x, doodleLast.y); ctx.lineTo(p.x, p.y); ctx.stroke();
  doodleLast = p;
});
['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, () => { doodleDrawing = false; doodleLast = null; }));
document.addEventListener('click', async e => {
  const sw = e.target.closest && e.target.closest('[data-dcol]');
  if (sw) { doodleColor = sw.dataset.dcol; document.querySelectorAll('[data-dcol]').forEach(b => b.classList.toggle('on', b === sw)); buzz(6); return; }
  const clearB = e.target.closest && e.target.closest('#doodleClear');
  if (clearB) { const cv = document.getElementById('doodleCanvas'); if (cv) { const ctx = cv.getContext('2d'); ctx.fillStyle = '#fffdf7'; ctx.fillRect(0, 0, cv.width, cv.height); cv.dataset.filled = '1'; } return; }
  const saveB = e.target.closest && e.target.closest('#doodleSave');
  if (saveB) {
    const cv = document.getElementById('doodleCanvas'); if (!cv || !state.compose) return;
    if (!cv.dataset.filled) { errbar('Draw something first.'); return; }
    cv.toBlob(async blob => {
      if (!blob) { errbar('Could not save that doodle.'); return; }
      const f = new File([blob], 'doodle.png', { type: 'image/png' });
      try { await uploadPending(f, 'photo'); } catch (err) { errbar((err && err.message) || 'Doodle upload failed.'); }
    }, 'image/png');
  }
});
function paintCompose() {
  const c = state.compose; const body = $('composeBody');
  let html = '';
  const dateField = `<label class="field" style="margin-top:4px"><span>When did this happen? <em>(places it on your timeline)</em></span><input type="date" id="cDate" value="${esc(c.happened_on)}"></label>`;
  if (c.tab === 'message') {
    html = `<textarea id="cText" placeholder="Write something sweet…" maxlength="4000">${esc(c.text)}</textarea>${dateField}${schedFieldHtml()}`;
  } else if (c.tab === 'note') {
    html = `<input type="text" id="cTitle" placeholder="Title (optional)" maxlength="200" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px">
      <textarea id="cText" placeholder="Dear you…" maxlength="4000" style="min-height:120px">${esc(c.text)}</textarea>${dateField}${schedFieldHtml()}`;
  } else if (c.tab === 'doodle') {
    html = doodleHtml();
  } else if (c.tab === 'poll') {
    html = `<p class="muted note-hint">Ask a question — you both vote right in chat.</p>
      <input type="text" id="cPollQ" placeholder="Question" maxlength="120" value="${esc(c.pollQ || '')}" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px;margin-bottom:8px">
      <div class="poll-form">
        <input type="text" id="cPollO1" placeholder="Option 1" maxlength="60" value="${esc((c.pollOpts && c.pollOpts[0]) || '')}">
        <input type="text" id="cPollO2" placeholder="Option 2" maxlength="60" value="${esc((c.pollOpts && c.pollOpts[1]) || '')}">
        <input type="text" id="cPollO3" placeholder="Option 3 (optional)" maxlength="60" value="${esc((c.pollOpts && c.pollOpts[2]) || '')}">
        <input type="text" id="cPollO4" placeholder="Option 4 (optional)" maxlength="60" value="${esc((c.pollOpts && c.pollOpts[3]) || '')}">
      </div>${dateField}`;
  } else if (c.tab === 'photo' || c.tab === 'video') {
    html = mediaPicker(c.tab) + (c.media ? previewMedia(c) : '') +
      `<textarea id="cCap" placeholder="Say something about it…" maxlength="4000">${esc(c.caption)}</textarea>${c.tab === 'photo' ? `<input type="text" id="cPlace" placeholder="Place — e.g. Samal Island (optional)" maxlength="80" value="${esc(c.place || '')}" style="border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;font-size:14px;margin-top:8px">` : ''}${dateField}`;
  } else if (c.tab === 'voice') {
    html = voiceUI(c) + `<div class="media-pick slim"><button type="button" class="mp-btn" id="pickAudio">${ic('music', 'ic-sm')} Choose an audio file instead</button><input type="file" id="cFileAudio" accept="audio/*" hidden></div>` + (c.media ? previewMedia(c) : '') +
      `<textarea id="cCap" placeholder="A caption for your voice note…" maxlength="4000">${esc(c.caption)}</textarea>${dateField}`;
  }
  const label = { message: 'Share', note: 'Save note', photo: 'Share', video: 'Share', voice: 'Share voice note', poll: 'Share poll', doodle: 'Share' }[c.tab];
  body.innerHTML = html + `<button class="btn primary block" id="cSend">${label}</button>`;

  if (c.tab === 'photo' || c.tab === 'video') wireMediaInput(c.tab);
  if (c.tab === 'voice') {
    wireVoice();
    wireFileInput('cFileAudio', 'voice');
    const ab = $('pickAudio');
    if (ab) ab.onclick = () => $('cFileAudio').click();
  }
  const sendBtn = $('cSend');
  if (sendBtn && c.uploading) { sendBtn.disabled = true; sendBtn.textContent = 'Uploading…'; }
  $('cSend').onclick = () => submitCompose();
}
function mediaPicker(tab) {
  const isPhoto = tab === 'photo';
  const accept = isPhoto ? 'image/*' : 'video/*';
  return `<div class="media-pick" role="button" aria-label="Add a ${isPhoto ? 'photo' : 'video'} — tap to open your gallery">
      <div class="e mp-art">${isPhoto ? ic('camera', 'mp-big') : ic('video', 'mp-big')}</div>
      <div class="mp-title">Add a ${isPhoto ? 'photo' : 'video'}</div>
      <div class="mp-row">
        <button type="button" class="mp-btn" id="pickGallery">${ic('image', 'ic-sm')} Gallery</button>
        <button type="button" class="mp-btn primary" id="pickCamera">${isPhoto ? ic('camera', 'ic-sm') + ' Take photo' : ic('video', 'ic-sm') + ' Record video'}</button>
      </div>
      <input type="file" id="cFileGallery" accept="${accept}" hidden>
      <input type="file" id="cFileCamera" accept="${accept}" capture="environment" hidden>
    </div>`;
}
function previewMedia(c) {
  const src = c.preview || mediaUrlOf(c.media);
  if (c.mediaType === 'video') return `<div class="media-preview"><video src="${esc(src)}" controls style="width:100%"></video></div>`;
  if (c.mediaType === 'audio') return `<div class="media-preview" style="padding:12px"><audio src="${esc(src)}" controls style="width:100%"></audio></div>`;
  return `<div class="media-preview"><img src="${esc(src)}" alt=""></div>`;
}
function voiceUI(c) {
  return `<div class="rec" id="recBox">
    <button class="ping-btn" id="recBtn" aria-label="Tap to record, tap again to stop">${ic('mic', 'rec-mic')}</button>
    <div class="time" id="recTime">00:00</div>
    <div class="muted" style="font-size:12px">tap to record, tap again to stop</div>
  </div>`;
}
function wireFileInput(id, tab) {
  const inp = $(id); if (!inp) return;
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    const plEl = $('cPlace'); if (plEl && state.compose) state.compose.place = plEl.value;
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
  const mp = document.querySelector('.media-pick');
  if (mp) mp.onclick = e => {
    if (e.target.closest('button') || e.target.closest('input')) return;
    buzz(10);
    const art = mp.querySelector('.mp-art svg');
    if (art) { art.classList.remove('flash'); void art.getBoundingClientRect; art.classList.add('flash'); }
    $('cFileGallery').click();
  };
}
async function videoPosterBlob(file) {
  let url = null;
  try {
    url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata';
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('poster timeout')), 8000);
      v.onloadedmetadata = () => { clearTimeout(t); res(); };
      v.onerror = () => { clearTimeout(t); rej(new Error('poster load failed')); };
      v.src = url;
    });
    const dur = v.duration;
    if (Number.isFinite(dur) && dur > 1.2) {
      await new Promise(res => {
        const t = setTimeout(res, 3000);
        v.onseeked = () => { clearTimeout(t); res(); };
        v.onerror = () => { clearTimeout(t); res(); };
        try { v.currentTime = Math.min(1, dur * 0.1 + 0.1); } catch { clearTimeout(t); res(); }
      });
    }
    if (!v.videoWidth || !v.videoHeight) return null;
    const sc = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(v.videoWidth * sc));
    cv.height = Math.max(1, Math.round(v.videoHeight * sc));
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, cv.width, cv.height);
    return await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.82));
  } catch { return null; }
  finally { if (url) { try { URL.revokeObjectURL(url); } catch {} } }
}
/* XHR upload with progress (fetch cannot report upload progress, which made
   slow-network uploads look hung). Generous ceiling for big clips. */
function sbStoragePut(path, blob, type, onProg) {
  return new Promise((resolve, reject) => {
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${path}`, true);
      xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
      xhr.setRequestHeader('Authorization', 'Bearer ' + sbBearer());
      xhr.setRequestHeader('Content-Type', type || 'application/octet-stream');
      xhr.setRequestHeader('x-upsert', 'true');
      if (onProg && xhr.upload) xhr.upload.onprogress = e => { if (e.lengthComputable) onProg(e.loaded / e.total); };
      xhr.timeout = 600000;
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else {
          let msg = 'HTTP ' + xhr.status;
          try { const d = JSON.parse(xhr.responseText); msg = d.message || d.error || msg; } catch {}
          reject(new Error(msg));
        }
      };
      xhr.onerror = () => reject(new Error('network error during upload'));
      xhr.ontimeout = () => reject(new Error('upload timed out — try a faster connection'));
      xhr.send(blob);
    } catch (e) { reject(e); }
  });
}
function rasterizeBoth(file) {
  const url = URL.createObjectURL(file);
  return (async () => {
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      if (!img.naturalWidth) return null;
      const mk = max => {
        const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * sc));
        cv.height = Math.max(1, Math.round(img.naturalHeight * sc));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.85));
      };
      return { main: await mk(1600), thumb: await mk(480) };
    } finally { URL.revokeObjectURL(url); }
  })();
}

async function sbUpload(file, onProg) {
  // Local-dev backend: the Express server stores the file.
  if (!useSupabase) {
    const fd = new FormData(); fd.append('file', file);
    const r = await fetch('/api/upload?room=' + encodeURIComponent(state.room), { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'upload failed');
    return { url: d.url, thumb: null, mime: d.mime || file.type, size: file.size };
  }
  // Supabase Storage, straight from the phone (bypasses Vercel's 4.5 MB limit).
  // Photos are resized on-device (full ≤1600px + a 480px thumbnail) so the
  // timeline stays light; GIFs keep their animation untouched.
  const byMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav' };
  let ext = (String(file.name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || byMime[file.type] || 'bin';
  const safeRoom = String(state.room).replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const id = crypto.randomUUID ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
  let mainBlob = file, thumbBlob = null;
  if (file.type && file.type.startsWith('image/') && file.type !== 'image/gif') {
    try {
      const bmp = await createImageBitmap(file);
      const mk = max => {
        const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(bmp.width * sc));
        cv.height = Math.max(1, Math.round(bmp.height * sc));
        cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
        return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.85));
      };
      mainBlob = await mk(1600); thumbBlob = await mk(480); ext = 'jpg';
      if (bmp.close) bmp.close();
    } catch {
      // Some formats (e.g. HEIC from a camera) fail createImageBitmap in
      // Chrome. Fall back to the <img> decoder (works in Safari); if that
      // also fails, refuse politely instead of storing a photo nobody on
      // the other phone can see (the blue broken-image icon bug).
      try {
        const both = await rasterizeBoth(file);
        if (!both || !both.main) throw new Error('unreadable photo');
        mainBlob = both.main; thumbBlob = both.thumb;
        ext = 'jpg';
      } catch { throw new Error('That photo format cannot be shown in Babiii yet — please pick a JPG or PNG photo '); }
    }
  }
  const path = `${safeRoom}/${id}.${ext}`;
  const thumbPath = `${safeRoom}/thumbs/${id}.jpg`;
  const posterP = file.type && file.type.startsWith('video/') ? videoPosterBlob(file).catch(() => null) : Promise.resolve(null);
  const jobs = [sbStoragePut(path, mainBlob, String(mainBlob.type || file.type || '').split(';')[0].trim() || undefined, onProg)];
  if (thumbBlob) jobs.push(sbStoragePut(thumbPath, thumbBlob, 'image/jpeg').then(() => thumbPath));
  else jobs.push(posterP.then(b => b ? sbStoragePut(thumbPath, b, 'image/jpeg').then(() => thumbPath) : null).catch(() => null));
  const res = await Promise.all(jobs);
  return { url: path, thumb: res[1] || null, mime: file.type, size: file.size };
}
async function uploadPending(file, type) {
  if (!state.compose) return;
  // Big videos are the top cause of "stuck" uploads: warn before starting.
  if (type === 'video' && file.size > 40 * 1024 * 1024) {
    const mb = Math.round(file.size / (1024 * 1024));
    const ok = await lhConfirm(`This video is ${mb} MB. Big videos upload slowly and may not finish on mobile data. Share it anyway?`, { okText: 'Share anyway' });
    if (!ok || !state.compose) return;
  }
  if (state.compose.preview) { try { URL.revokeObjectURL(state.compose.preview); } catch {} }
  state.compose.preview = URL.createObjectURL(file);
  state.compose.uploading = true;
  state.compose.media = null; state.compose.mediaThumb = null;
  paintCompose(); // instant local preview while the upload runs in the background
  const showBar = () => {
    const bodyEl = $('composeBody'); if (!bodyEl) return;
    if (document.getElementById('upBar')) return;
    const html = `<div class="up-wrap"><div class="up-fill" id="upBar"></div></div><div class="up-pct" id="upPct">Uploading… 0%</div>`;
    const prev = bodyEl.querySelector('.media-preview');
    if (prev) prev.insertAdjacentHTML('afterend', html);
    else { const b = $('cSend'); if (b) b.insertAdjacentHTML('beforebegin', html); }
  };
  const setProg = p => {
    showBar();
    const pc = Math.max(0, Math.min(100, Math.round((p || 0) * 100)));
    const bar = document.getElementById('upBar'); if (bar) bar.style.width = pc + '%';
    const pct = document.getElementById('upPct'); if (pct) pct.textContent = 'Uploading… ' + pc + '%';
    const b = $('cSend'); if (b) b.textContent = 'Uploading… ' + pc + '%';
  };
  showBar();
  if (type === 'voice' && !state.compose.duration) {
    const m = await measureAudioSeconds(file).catch(() => null);
    if (m && state.compose) state.compose.duration = Math.max(1, Math.round(m));
  }
  try {
    let d;
    if (useSupabase) {
      d = await sbUpload(file, setProg);
    } else {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/api/upload?room=' + encodeURIComponent(state.room), { method: 'POST', body: fd });
      d = await r.json();
      if (!r.ok) throw new Error(d.error || 'upload failed');
    }
    const mediaType = type === 'voice' ? 'audio' : type === 'video' ? 'video' : 'image';
    if (!state.compose) return;
    state.compose.uploading = false;
    state.compose.media = d.url; state.compose.mediaThumb = d.thumb || null; state.compose.mediaType = mediaType; state.compose.mime = d.mime;
    paintCompose();
    toast('Uploaded ');
  } catch (e) {
    if (state.compose) { state.compose.uploading = false; paintCompose(); }
    errbar('Upload failed: ' + e.message);
  }
}

/* voice recording */
/* Real duration of a recorded/picked audio blob. MediaRecorder WebM files
   report Infinity, so when needed we seek past the end to force the browser
   to reveal the true length. Falls back to null (caller uses wall-clock). */
function measureAudioSeconds(blob) {
  return new Promise(resolve => {
    let done = false;
    const url = URL.createObjectURL(blob);
    const a = new Audio();
    a.preload = 'metadata';
    const finish = v => {
      if (done) return; done = true;
      try { a.pause(); URL.revokeObjectURL(url); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), 4000);
    a.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(a.duration) && a.duration > 0) { clearTimeout(timer); finish(a.duration); }
      else { try { a.currentTime = 1e7; } catch { clearTimeout(timer); finish(null); } }
    });
    a.addEventListener('durationchange', () => {
      if (Number.isFinite(a.duration) && a.duration > 0) { clearTimeout(timer); finish(a.duration); }
    });
    a.addEventListener('error', () => { clearTimeout(timer); finish(null); });
    a.src = url;
  });
}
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
        const mime = String(rec.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        const blob = new Blob(recChunks, { type: mime });
        const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
        const f = new File([blob], 'voice.' + ext, { type: mime });
        const elapsed = Math.max(1, Math.round((Date.now() - recStart) / 1000));
        const measured = await measureAudioSeconds(blob).catch(() => null);
        if (state.compose) state.compose.duration = measured ? Math.max(1, Math.round(measured)) : elapsed;
        await uploadPending(f, 'voice');
        paintCompose();
      };
      recStart = Date.now();
      rec.start();
      btn.style.background = '#ff3b3b'; btn.classList.add('recording'); btn.innerHTML = ic('stop', 'rec-mic', true);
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
  if (c.tab === 'poll') {
    const q = (($('cPollQ') || {}).value || '').trim();
    const opts = [1, 2, 3, 4].map(n => ((($('cPollO' + n) || {}).value) || '').trim()).filter(Boolean).slice(0, 4);
    if (!q) { errbar('Ask a question first.'); return; }
    if (opts.length < 2) { errbar('A poll needs at least two options.'); return; }
    const payload = { type: 'poll', from: ME(), text: q, caption: JSON.stringify(opts), happened_on };
    try { const res = await api('POST', '/api/items', payload); if (res && res.item) mergeItems([res.item], 'merge'); saveCache(); closeCompose(); if (state.view === 'chat') pendingChatBottom = true; renderCurrent(); toast('Poll posted '); notifyPush('message'); }
    catch (e) { enqueueItem(payload); closeCompose(); toast('No signal — will save when you are back '); }
  } else if (c.tab === 'message' || c.tab === 'note') {
    const text = (($('cText') && $('cText').value) || '').trim();
    if (!text && !c.media) { errbar('Write something first '); return; }
    const payload = { type: c.tab, from: ME(), text, happened_on };
    const schedVal = ($('cSched') && $('cSched').value) || '';
    let wasSched = false;
    if (schedVal) {
      const due = new Date(schedVal);
      if (!isNaN(due) && due.getTime() > Date.now()) {
        payload.caption = SCHED_MARK + due.toISOString() + '::' + (payload.caption || '');
        payload.happened_on = due.toISOString().slice(0, 10);
        wasSched = true;
      }
    }
    try { const res = await api('POST', '/api/items', payload); if (res && res.item) mergeItems([res.item], 'merge'); saveCache(); closeCompose(); if (state.view === 'chat') pendingChatBottom = true; renderCurrent(); toast(wasSched ? 'Scheduled — it lands when the time comes ' : 'Saved '); if (c.tab === 'message' && !wasSched) notifyPush('message'); }
    catch (e) { enqueueItem(payload); closeCompose(); toast('No signal — will save when you are back '); }
  } else {
    if (c.uploading) { errbar('Still uploading — give it a moment'); return; }
    if (!c.media) { errbar('Add a ' + c.tab + ' first'); return; }
    const caption = (($('cCap') && $('cCap').value) || '').trim();
    const payload = {
      type: c.tab, from: ME(), caption,
      media: c.media, thumb: c.mediaThumb || null, mediaType: c.mediaType, mime: c.mime, duration: c.duration || null, happened_on,
      place: ((($('cPlace') && $('cPlace').value) || c.place || '').trim().slice(0, 80)) || null
    };
    try {
      const res = await api('POST', '/api/items', payload);
      if (res && res.item) mergeItems([res.item], 'merge');
      saveCache();
      closeCompose(); if (state.view === 'chat') pendingChatBottom = true; renderCurrent(); toast('Shared '); floatHearts(); notifyPush(c.tab);
      collectAndSign().then(n => { if (n > 0) renderCurrent(); }).catch(() => {});
    } catch (e) { enqueueItem(payload); closeCompose(); toast('No signal — will share when you are back '); }
  }
}

/* ── viewer ─────────────────────────────────────────────── */
let viewerSlideshow = null;
let viewerChromeTimer = null;
function viewerMediaList() { return state.items.filter(i => !isGhost(i) && (i.type === 'photo' || i.type === 'video')).sort((a, b) => a.created_at - b.created_at); }
function viewerStep(dir) {
  const list = viewerMediaList(); if (!list.length || !viewerItem) return;
  let i = list.findIndex(x => x.id === viewerItem.id); if (i < 0) i = 0;
  const nx = list[(i + dir + list.length) % list.length];
  if (nx && nx.id !== viewerItem.id) { buzz(6); openViewer(nx); }
}
function stopSlideshow() {
  if (viewerSlideshow) { clearInterval(viewerSlideshow); viewerSlideshow = null; }
  const b = $('viewerPlay'); if (b) b.innerHTML = ic('play', 'ic-sm');
}
function toggleSlideshow() {
  if (viewerSlideshow) { stopSlideshow(); return; }
  buzz(10);
  const b = $('viewerPlay'); if (b) b.innerHTML = ic('stop', 'ic-sm');
  viewerSlideshow = setInterval(() => viewerStep(1), 3000);
}
function buildViewerStrip(it) {
  const strip = $('viewerStrip'); if (!strip) return;
  const day = it.happened_on || '';
  const sameDay = viewerMediaList().filter(x => x.type === 'photo' && (x.happened_on || '') === day);
  const use = sameDay.length >= 2 ? sameDay : viewerMediaList().filter(x => x.type === 'photo');
  strip.innerHTML = use.slice(0, 24).map(x => `<button type="button" class="vstrip-th ${x.id === it.id ? 'on' : ''}" data-vstrip="${x.id}"><img src="${esc(mediaUrlOf(x.thumb || x.media))}" data-mp="${esc(x.thumb || x.media)}" loading="lazy" alt=""></button>`).join('');
  strip.hidden = use.length < 2;
  const on = strip.querySelector('.vstrip-th.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function pokeViewerChrome() {
  const vw = $('viewer'); if (!vw) return;
  vw.classList.remove('chrome-off');
  clearTimeout(viewerChromeTimer);
  viewerChromeTimer = setTimeout(() => vw.classList.add('chrome-off'), 2600);
}
function resetViewerSwipe() {
  const vw = $('viewer'); if (!vw) return;
  vw.style.transition = ''; vw.style.transform = ''; vw.style.opacity = '';
}
function flipIn(fromEl) {
  try {
    if (reducedMotion()) return;
    const img = $('viewerStage').querySelector('img'); if (!img || !fromEl || !fromEl.getBoundingClientRect) return;
    const r1 = fromEl.getBoundingClientRect(), r2 = img.getBoundingClientRect();
    if (!r1.width || !r2.width || r1.width < 8 || r2.width < 8) return;
    const g = img.cloneNode(); g.classList.remove('kb'); g.classList.add('flip-ghost');
    g.style.cssText = `position:fixed;left:${r1.left}px;top:${r1.top}px;width:${r1.width}px;height:${r1.height}px;margin:0;z-index:86;transform-origin:0 0;border-radius:12px;pointer-events:none;object-fit:cover;`;
    document.body.appendChild(g);
    img.style.opacity = '0';
    const dx = r2.left - r1.left, dy = r2.top - r1.top, sx = r2.width / r1.width, sy = r2.height / r1.height;
    const anim = g.animate([{ transform: 'none' }, { transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` }], { duration: 380, easing: 'cubic-bezier(.22,.9,.3,1)', fill: 'forwards' });
    const done = () => { img.style.opacity = ''; if (g.isConnected) g.remove(); };
    if (anim) anim.onfinish = done;
    setTimeout(done, 650);
  } catch {}
}
function syncViewerNav() {
  const it = viewerItem; if (!it) return;
  buildViewerStrip(it);
  const dotsEl = $('viewerDots');
  if (dotsEl) {
    const dlist = viewerMediaList();
    const didx = dlist.findIndex(x => x.id === it.id);
    const dtotal = dlist.length;
    if (dtotal > 1 && didx >= 0) {
      const dwin = 24; const ds0 = Math.max(0, Math.min(didx - Math.floor(dwin / 2), Math.max(0, dtotal - dwin)));
      dotsEl.innerHTML = dlist.slice(ds0, ds0 + dwin).map(x => `<span class="vd${x.id === it.id ? ' on' : ''}"></span>`).join('');
      dotsEl.hidden = false;
    } else dotsEl.hidden = true;
  }
  const isMedia = it.type === 'photo' || it.type === 'video';
  ['viewerPrev', 'viewerNext', 'viewerPlay'].forEach(id => { const b = $(id); if (b) b.hidden = !isMedia; });
}
function setupViewerUI() {
  const vw = $('viewer'); if (!vw || vw.dataset.v51) return; vw.dataset.v51 = '1';
  const mk = (id, cls, label, html) => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = cls; b.setAttribute('aria-label', label); b.innerHTML = html; vw.appendChild(b); return b; };
  const prev = mk('viewerPrev', 'viewer-navbtn prev', 'Previous photo', '‹');
  const next = mk('viewerNext', 'viewer-navbtn next', 'Next photo', '›');
  const play = mk('viewerPlay', 'viewer-x viewer-playbtn', 'Play slideshow', ic('play', 'ic-sm'));
  const shuf = mk('viewerShuffle', 'viewer-x viewer-shufbtn', 'Surprise me — random memory', ic('star', 'ic-sm'));
  const strip = document.createElement('div'); strip.id = 'viewerStrip'; strip.className = 'viewer-strip'; strip.hidden = true; vw.appendChild(strip);
  const dots = document.createElement('div'); dots.id = 'viewerDots'; dots.className = 'viewer-dots'; dots.hidden = true; vw.appendChild(dots);
  prev.onclick = () => { pokeViewerChrome(); viewerStep(-1); };
  next.onclick = () => { pokeViewerChrome(); viewerStep(1); };
  play.onclick = () => { pokeViewerChrome(); toggleSlideshow(); };
  shuf.onclick = () => { pokeViewerChrome(); surpriseMemory(); };
  strip.addEventListener('click', e => { const b = e.target.closest('[data-vstrip]'); if (!b) return; const it = state.items.find(x => x.id === b.dataset.vstrip); if (it) { pokeViewerChrome(); openViewer(it); } });
  vw.addEventListener('pointermove', pokeViewerChrome);
  vw.addEventListener('pointerdown', pokeViewerChrome);
  const stage = $('viewerStage');
  let sy = null, dy = 0;
  stage.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; sy = e.clientY; dy = 0; vw.style.transition = 'none'; });
  stage.addEventListener('pointermove', e => {
    if (sy === null) return;
    dy = e.clientY - sy;
    if (dy > 0) { vw.style.transform = `translateY(${dy}px)`; vw.style.opacity = String(Math.max(0.3, 1 - dy / 650)); }
  });
  const endSwipe = () => {
    if (sy === null) return;
    const closeIt = dy > 110;
    sy = null;
    vw.style.transition = 'transform .38s cubic-bezier(.34,1.3,.64,1), opacity .3s ease';
    if (closeIt) { vw.style.transform = 'translateY(110vh)'; vw.style.opacity = '0'; setTimeout(() => { closeViewer(); resetViewerSwipe(); }, 240); }
    else { vw.style.transform = ''; vw.style.opacity = ''; }
    dy = 0;
  };
  stage.addEventListener('pointerup', endSwipe);
  stage.addEventListener('pointercancel', endSwipe);
}
function openViewerById(id, el) { const it = state.items.find(i => i.id === id); if (it) openViewer(it, el); }
let viewerItem = null;
function openViewer(it, fromEl) {
  viewerItem = it;
  const stage = $('viewerStage'); stage.innerHTML = '';
  const wrap = elFrom(`<div style="display:flex;flex-direction:column;align-items:center;gap:12px"></div>`);
  if (it.type === 'video') wrap.appendChild(elFrom(`<video src="${esc(mediaUrlOf(it.media))}"${it.thumb ? ` poster="${esc(mediaUrlOf(it.thumb))}"` : ''} controls autoplay style="max-width:100%"></video>`));
  else if (it.type === 'voice') wrap.appendChild(elFrom(`<audio src="${esc(mediaUrlOf(it.media))}" controls autoplay preload="metadata" style="width:min(90vw,420px)"></audio>`));
  else if (it.type === 'photo') wrap.appendChild(elFrom(`<img src="${esc(mediaUrlOf(it.media))}" data-mp="${esc(mediaPathOf(it.media))}" alt="">`));
  else wrap.appendChild(elFrom(`<div class="card" style="max-width:420px;white-space:pre-wrap;font-size:15px;line-height:1.5">${esc(it.text || it.caption || '')}</div>`));
  const cap = (it.caption || '').trim();
  if (cap && it.type !== 'note' && it.type !== 'message') wrap.appendChild(elFrom(`<div class="viewer-cap">${esc(cap)}</div>`));
  if (it.place) wrap.appendChild(elFrom(`<div class="viewer-place">${ic('star', 'ic-sm')} ${esc(it.place)}</div>`));
  const vimg = wrap.querySelector('img'); if (vimg && it.type === 'photo') vimg.classList.add('kb');
  stage.appendChild(wrap);
  const fvBtn = $('viewerFav'); if (fvBtn) { fvBtn.innerHTML = starHtml(it.fav); fvBtn.classList.toggle('on', it.fav); }
  const edBtn = $('viewerEdit'); if (edBtn) edBtn.hidden = !(it.from === ME() && ['photo', 'video', 'voice'].includes(it.type));
  const delBtn = $('viewerDel'); if (delBtn) delBtn.hidden = it.from !== ME();
  $('viewer').hidden = false;
  lhPushOverlay('viewer');
  resetViewerSwipe();
  syncViewerNav();
  pokeViewerChrome();
  if (fromEl) flipIn(fromEl);
}
function closeViewer() { stopSlideshow(); $('viewer').hidden = true; resetViewerSwipe(); lhPopOverlay('viewer'); }
$('viewerX').onclick = closeViewer;
$('viewerFav').onclick = () => { const it = viewerItem; if (it) toggleFav(it); };
$('viewerDel').onclick = async () => { const it = viewerItem; if (it && await delItem(it.id)) closeViewer(); };
$('viewerEdit').onclick = () => { const it = viewerItem; if (it) editCaptionOf(it); };
$('viewerShare').onclick = async () => {
  const it = viewerItem; if (!it) return;
  try {
    if (navigator.share) await navigator.share({ title: 'Babiii', text: it.caption || it.text || '', url: location.href.split('#')[0] + '#item=' + it.id });
    else if (navigator.clipboard) { await navigator.clipboard.writeText(it.media || location.href); toast('Link copied '); }
    else toast('Sharing is not supported here ');
  } catch (e) {}
};
$('viewer').addEventListener('click', e => { if (e.target.id === 'viewer') closeViewer(); });

/* ── themed dialogs (pink Babiii bubbles, replaces native confirm/prompt) ── */
let dlgResolve = null, dlgUnderlay = null;
function closeLhDialog(value, fromPop) {
  const mask = $('lhDlgMask'), box = $('lhDlg');
  if (!mask || mask.hidden) return;
  mask.hidden = true; if (box) box.hidden = true;
  const res = dlgResolve; dlgResolve = null;
  if (!fromPop) lhPopOverlay('dlg');
  if (dlgUnderlay) { lhOverlayKind = dlgUnderlay; dlgUnderlay = null; }
  if (res) res(value);
}
function lhDialog(opts) {
  return new Promise(resolve => {
    const mask = $('lhDlgMask'), box = $('lhDlg');
    const titleEl = $('lhDlgTitle'), msgEl = $('lhDlgMsg'), inp = $('lhDlgInput');
    const ok = $('lhDlgOk'), cancel = $('lhDlgCancel');
    if (!mask || !box) return resolve(null);
    titleEl.hidden = !opts.title; titleEl.textContent = opts.title || '';
    msgEl.hidden = !opts.message; msgEl.textContent = opts.message || '';
    inp.hidden = !opts.input; inp.value = opts.initial || '';
    ok.textContent = opts.okText || 'OK';
    cancel.textContent = opts.cancelText || 'Cancel';
    ok.classList.toggle('danger', !!opts.danger);
    dlgResolve = resolve;
    dlgUnderlay = (lhOverlayKind && lhOverlayKind !== 'dlg') ? lhOverlayKind : null;
    mask.hidden = false; box.hidden = false;
    lhPushOverlay('dlg');
    if (opts.input) { try { inp.focus({ preventScroll: true }); inp.select(); } catch { inp.focus(); } kbPollBurst(); }
    else cancel.focus();
  });
}
function lhConfirm(message, opts = {}) { return lhDialog({ message, okText: opts.okText, cancelText: opts.cancelText, danger: opts.danger }); }
function lhPrompt(title, initial = '', opts = {}) { return lhDialog({ title, input: true, initial, okText: opts.okText || 'Save', cancelText: opts.cancelText }); }
const _dlgMaskEl = $('lhDlgMask');
if (_dlgMaskEl) {
  $('lhDlgCancel').onclick = () => closeLhDialog(null);
  $('lhDlgOk').onclick = () => { const inp = $('lhDlgInput'); closeLhDialog(inp.hidden ? true : inp.value); };
  _dlgMaskEl.addEventListener('click', e => { if (e.target === _dlgMaskEl) closeLhDialog(null); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !_dlgMaskEl.hidden) closeLhDialog(null); });
}

/* ── scheduled-message watcher: reveal when due ── */
let schedSeen = null;
function checkSchedFlips() {
  try {
    const pend = new Set(state.items.filter(isSchedPending).map(i => i.id));
    if (schedSeen) {
      for (const id of schedSeen) {
        if (!pend.has(id) && state.items.some(i => i.id === id)) { renderCurrent(); toast('A scheduled keepsake just landed '); break; }
      }
    }
    schedSeen = pend;
  } catch {}
}
/* ── auto-lock: PIN again after idle ── */
let lastActiveAt = Date.now(), autoLockWired = false;
function autolockMins() { try { const v = localStorage.getItem('lh.autolock'); return v === '1' ? 1 : v === '5' ? 5 : 0; } catch { return 0; } }
function relockNow() {
  try { const ob = $('onboardCard'); if (ob && ob.style.display === 'flex') return; } catch {}
  if (typeof state !== 'undefined' && !state.who) return;
  try { $('app').hidden = true; } catch {}
  const ob = $('onboardCard'); if (ob) ob.style.display = 'flex';
  pinEntry = ''; try { paintPin(); } catch {}
  const hint = $('obHint'); if (hint) hint.textContent = 'Welcome back — passcode please ';
  lastActiveAt = Date.now();
}
function setupAutoLock() {
  if (autoLockWired) return; autoLockWired = true;
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { lastActiveAt = Date.now(); }, { passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { const m = autolockMins(); if (m && Date.now() - lastActiveAt > m * 60000) relockNow(); }
  });
  setInterval(() => {
    const m = autolockMins(); if (!m || document.hidden) return;
    if (Date.now() - lastActiveAt > m * 60000) relockNow();
  }, 15000);
}
/* ── undoable delete: 5-second grace before the server row goes ── */
const pendingDeletes = new Map();
let undoDeleteTimer = null, undoBarEl = null;
function ensureUndoBar() {
  if (undoBarEl) return undoBarEl;
  const d = document.createElement('div');
  d.id = 'undoBar'; d.className = 'undo-bar';
  d.innerHTML = '<span id="undoBarTxt"></span><button type="button" id="undoBarBtn">Undo</button>';
  document.body.appendChild(d);
  undoBarEl = d;
  d.querySelector('#undoBarBtn').onclick = () => undoDeletes();
  return d;
}
function hideUndoBar() { if (undoBarEl) { undoBarEl.classList.remove('show'); undoBarEl.style.bottom = ''; } }
function scheduleDeletes(list, label) {
  const items = (list || []).filter(Boolean);
  if (!items.length) return;
  items.forEach(it => pendingDeletes.set(it.id, it));
  state.items = state.items.filter(x => !pendingDeletes.has(x.id));
  items.forEach(it => knownItemIds.delete(it.id));
  saveCache();
  renderCurrent();
  const bar = ensureUndoBar();
  const txt = bar.querySelector('#undoBarTxt');
  if (txt) txt.textContent = label || (items.length === 1 ? 'Message deleted' : items.length + ' items deleted');
  bar.classList.add('show');
  { const bb = document.getElementById('batchBar'); const ib = document.getElementById('installBar'); let liftN = 0;
    if (bb) liftN += 58;
    if (ib && !ib.hidden && ib.offsetHeight > 0) liftN += ib.offsetHeight + 14;
    bar.style.bottom = liftN ? 'calc(var(--nav-h, 64px) + env(safe-area-inset-bottom, 0px) + ' + (14 + liftN) + 'px)' : ''; }
  clearTimeout(undoDeleteTimer);
  undoDeleteTimer = setTimeout(commitDeletes, 5000);
}
function commitDeletes() {
  const items = [...pendingDeletes.values()];
  pendingDeletes.clear();
  hideUndoBar();
  items.forEach(it => { api('DELETE', '/api/items/' + it.id).catch(() => {}); if (useSupabase) deleteMediaFiles(it).catch(() => {}); });
}
function undoDeletes() {
  clearTimeout(undoDeleteTimer);
  const items = [...pendingDeletes.values()];
  pendingDeletes.clear();
  hideUndoBar();
  if (items.length) { mergeItems(items, 'merge'); saveCache(); }
  renderCurrent();
}
async function delItem(id) {
  const it = state.items.find(i => i.id === id);
  if (!it) return false;
  scheduleDeletes([it], 'Message deleted');
  return true;
}
async function deleteMediaFiles(it) {
  // Unsend should take the photo/video/voice file itself off the server,
  // not just its row. Best-effort: a leftover file in the private bucket
  // is invisible to the app either way.
  for (const v of [it.media, it.thumb]) {
    const pth = mediaPathOf(v);
    if (!pth || /^https?:\/\//i.test(String(pth)) || String(pth).startsWith('blob:') || String(pth).startsWith('data:') || String(pth).startsWith('/')) continue;
    try {
      await fetch(SUPABASE_URL + '/storage/v1/object/' + MEDIA_BUCKET + '/' + String(pth).split('/').map(encodeURIComponent).join('/'), {
        method: 'DELETE',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + sbBearer() }
      });
    } catch {}
  }
}

/* ── theme, search, install ─────────────────────────────── */
const VAPID_PUBLIC_KEY = 'BEIwdBoJ-SONd2TrsLix_ByhVuqvxXE24q9f44it-S1ZlE75Y4fjp0ur8tg5ibghW75sAKrRoXQnkAf7gj-2SVQ';
function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function pushStateText() {
  if (!('Notification' in window)) return 'not supported on this browser ';
  if (Notification.permission === 'granted') return 'on — tap to re-link, or test below';
  if (Notification.permission === 'denied') return 'blocked in browser settings ';
  return 'tap to get pinged when she/he writes ';
}
function subKeyOk(sub) {
  try {
    const k = sub && sub.options && sub.options.applicationServerKey;
    if (!k) return true;
    const a = new Uint8Array(k), b = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  } catch { return true; }
}
async function liveSub(reg) {
  let sub = await reg.pushManager.getSubscription();
  if (sub && !subKeyOk(sub)) { try { await sub.unsubscribe(); } catch {} sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
  return sub;
}
async function subscribePush() {
  if (!useSupabase) { toast('Notifications work in the hosted Babiii app '); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { toast('Push is not supported on this browser '); return; }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast(perm === 'denied' ? 'Blocked — tap the ⋮ menu → Site settings → Notifications to allow' : 'Notifications not allowed '); renderMore(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await liveSub(reg);
    const j = sub.toJSON();
    await sbFetch('subscriptions?on_conflict=endpoint', { method: 'POST', body: { room_code: state.room, who: ME(), endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, prefer: 'resolution=merge-duplicates' });
    toast('Notifications on ');
    notifyPush('test'); // immediately proves alerts reach this phone
  } catch (e) { errbar('Could not enable notifications: ' + e.message); }
  renderMore();
}
async function ensurePushQuiet() {
  try {
    if (!useSupabase || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await liveSub(reg);
    const j = sub.toJSON();
    await sbFetch('subscriptions?on_conflict=endpoint', { method: 'POST', body: { room_code: state.room, who: ME(), endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, prefer: 'resolution=merge-duplicates' });
  } catch {}
}
function installApp() {
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall.userChoice.finally(() => { deferredInstall = null; }); return; }
  lhDialog({ title: 'Add Babiii to your home screen', message: 'Android: tap the browser menu (three dots), then Install app. iPhone: tap Share, then Add to Home Screen. Once installed, long-press the Babiii icon for Chat, Add a photo and Today\u2019s question shortcuts.', okText: 'Got it' });
}
/* ── ZIP backup (store-only writer, no library) ─────────── */
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const out = [];
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return new Uint8Array(out);
}
function dosDateTime(d) {
  const dt = d instanceof Date ? d : new Date(d || Date.now());
  const year = Math.max(1980, dt.getFullYear());
  return {
    dosDate: ((year - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate(),
    dosTime: (dt.getHours() << 11) | (dt.getMinutes() << 5) | Math.floor(dt.getSeconds() / 2)
  };
}
function zipStoreBlob(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = utf8Bytes(f.name);
    const data = f.data, crc = crc32(data);
    const { dosDate, dosTime } = dosDateTime(f.date);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Math.min(files.length, 65535), true); end.setUint16(10, Math.min(files.length, 65535), true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
async function blobToU8(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = rej; r.readAsArrayBuffer(blob); });
}
async function fetchMediaBlob(value) {
  const pth = mediaPathOf(value);
  const urls = [];
  const isPath = pth && useSupabase && !/^https?:\/\//i.test(String(pth)) && !String(pth).startsWith('blob:') && !String(pth).startsWith('data:') && !String(pth).startsWith('/');
  if (isPath) urls.push(SUPABASE_URL + '/storage/v1/object/' + MEDIA_BUCKET + '/' + String(pth).split('/').map(encodeURIComponent).join('/'));
  const mu = mediaUrlOf(value);
  if (mu && !urls.includes(mu)) urls.push(mu);
  if (/^https?:\/\//i.test(String(value)) && !urls.includes(value)) urls.push(value);
  for (const u of urls) {
    try {
      const headers = u.includes('/storage/v1/object/') && !u.includes('/object/sign/') && !u.includes('/object/public/')
        ? { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + sbBearer() } : {};
      const r = await fetch(u, { headers });
      if (r.ok) return await r.blob();
    } catch {}
  }
  return null;
}
async function exportBackupZip(btn) {
  const origLabel = btn ? btn.textContent : '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Preparing backup… '; }
    await ensureAllItemsLoaded().catch(() => {});
    try { localStorage.setItem('lh.lastBackup', String(Date.now())); } catch {}
    const stamp = todayStr();
    const files = [], missing = [], usedNames = new Set();
    const safeName = n => (String(n || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80) || 'file');
    let total = 0;
    for (const it of state.items) { if (it.media) total++; if (it.thumb && it.thumb !== it.media) total++; }
    if (state.roomObj && state.roomObj.avatarHim) total++;
    if (state.roomObj && state.roomObj.avatarHer) total++;
    let done = 0;
    const addFile = async (value, folder, base, date) => {
      if (!value) return;
      const pth = mediaPathOf(value);
      let name = safeName(String(pth || value).split('/').pop());
      if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += '.bin';
      let full = folder + base + '-' + name, nTry = 2;
      while (usedNames.has(full)) full = folder + base + '-' + (nTry++) + '-' + name;
      usedNames.add(full);
      const blob = await fetchMediaBlob(value);
      done++;
      if (btn) btn.textContent = `Saving ${done}/${total} files…`;
      if (!blob) { missing.push(full); return null; }
      files.push({ name: full, data: await blobToU8(blob), date });
      return full;
    };
    const fileMap = {};
    for (const it of state.items) {
      const dt = it.created_at ? new Date(it.created_at) : new Date();
      if (it.media) { const fn = await addFile(it.media, 'media/', String(it.id).slice(0, 8), dt); if (fn) fileMap[it.id + ':media'] = fn; }
      if (it.thumb && it.thumb !== it.media) { const fn2 = await addFile(it.thumb, 'media/', String(it.id).slice(0, 8) + '-thumb', dt); if (fn2) fileMap[it.id + ':thumb'] = fn2; }
    }
    const room = state.roomObj || {};
    const roomDate = room.createdAt ? new Date(room.createdAt) : new Date();
    let avHim = null, avHer = null;
    if (room.avatarHim) avHim = await addFile(room.avatarHim, 'avatars/', 'him', roomDate);
    if (room.avatarHer) avHer = await addFile(room.avatarHer, 'avatars/', 'her', roomDate);
    const data = { exportedAt: new Date().toISOString(), app: 'Babiii', version: APP_VERSION, room: state.roomObj, items: state.items, moods: state.moods, plans: state.plans, missingFiles: missing, fileOf: fileMap, avatarFiles: { him: avHim, her: avHer } };
    const readme = [
      'Babiii backup — ' + new Date().toISOString(),
      '',
      'lovehub-data.json every message, photo, video, voice note, love note,',
      ' mood and plan as data (photo/video files live in media/).',
      'media/ the actual photo, video and voice files.',
      'avatars/ profile photos.',
      '',
      missing.length ? ('Files that could not be downloaded this time (' + missing.length + '):\n' + missing.join('\n')) : 'All files downloaded successfully.',
      '',
      'To restore on a new phone: open Babiii, go to Our profile, tap Restore backup, then pick this .zip file.',
      'Made with Babiii '
    ].join('\n');
    files.unshift({ name: 'lovehub-data.json', data: utf8Bytes(JSON.stringify(data, null, 2)), date: new Date() });
    files.splice(1, 0, { name: 'README.txt', data: utf8Bytes(readme), date: new Date() });
    const blob = zipStoreBlob(files);
    if (typeof URL.createObjectURL === 'function') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'lovehub-backup-' + stamp + '.zip';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    }
    toast(`Backup ready ${files.length} files${missing.length ? ' (' + missing.length + ' missing)' : ''}`);
  } catch (e) { errbar('Backup failed: ' + e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = origLabel || ' Backup (.zip)'; } }
}

function closeModalSheet() { $('modal').hidden = true; $('modalMask').hidden = true; lhPopOverlay('search'); }
function openSearch() {
  const m = $('modal');
  m.innerHTML = `<div class="sheet-head"><h2>${ic('search')} Search memories</h2><button class="x" id="searchX" aria-label="Close">✕</button></div>
    <div class="search-box"><input id="searchInput" type="search" placeholder="Search messages, photos, notes…" autocomplete="off"></div>
    <div class="srch-filters" id="srchFilters">${[['all', 'All'], ['photo', 'Photos'], ['message', 'Messages'], ['note', 'Notes'], ['voice', 'Voice'], ['video', 'Videos']].map(([k, l]) => `<button type="button" data-srf="${k}" class="${(state.searchFilter || 'all') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="search-results" id="searchResults"><p class="muted center" style="padding:16px">Type to search everything </p></div>`;
  $('modalMask').hidden = false; m.hidden = false;
  $('searchX').onclick = closeModalSheet;
  const inp = $('searchInput');
  inp.addEventListener('input', () => paintSearchResults(inp.value.trim().toLowerCase()));
  const sfEl = $('srchFilters');
  if (sfEl) sfEl.addEventListener('click', e => { const b = e.target.closest('[data-srf]'); if (!b) return; state.searchFilter = b.dataset.srf; sfEl.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); buzz(8); paintSearchResults(inp.value.trim().toLowerCase()); });
  if (!state.itemsComplete) {
    $('searchResults').innerHTML = '<p class="muted center" style="padding:16px">Loading older memories… </p>';
    ensureAllItemsLoaded().then(() => paintSearchResults(inp.value.trim().toLowerCase())).catch(() => paintSearchResults(inp.value.trim().toLowerCase()));
  }
  setTimeout(() => inp.focus(), 80);
  lhPushOverlay('search');
}
function paintSearchResults(q) {
  const box = $('searchResults'); if (!box) return;
  if (!q) { box.innerHTML = '<p class="muted center" style="padding:16px">Type to search everything </p>'; return; }
  const sf = state.searchFilter || 'all';
  const res = state.items.filter(it => !isGhost(it) && (sf === 'all' || it.type === sf) && ((it.text || '').toLowerCase().includes(q) || (it.caption || '').toLowerCase().includes(q) || (it.place || '').toLowerCase().includes(q))).sort((a, b) => b.created_at - a.created_at).slice(0, 30);
  const hi = txt => { const e1 = esc(txt); const eq = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return eq ? e1.replace(new RegExp('(' + eq + ')', 'ig'), '<mark>$1</mark>') : e1; };
  box.innerHTML = res.length
    ? res.map(it => `<button type="button" class="sr-row" data-sr="${it.id}"><span class="sr-ic">${typeIcon(it.type)}</span><span class="sr-body"><span class="sr-txt">${hi(previewOf(it))}</span><span class="sr-meta">${esc(NAME(it.from))} · ${fmtDay(it.created_at)} · ${fmtTime(it.created_at)}</span></span></button>`).join('')
    : '<p class="muted center" style="padding:16px">Nothing found </p>';
  box.querySelectorAll('[data-sr]').forEach(b => b.onclick = () => jumpToItem(b.dataset.sr));
}
function jumpToItem(id) {
  const it = state.items.find(i => i.id === id); if (!it) return;
  if (isGhost(it)) { goView('home'); return; }
  closeModalSheet();
  if (it.type === 'photo' || it.type === 'video') { openViewer(it); return; }
  if (it.type === 'note') state.tlFilter = 'all';
  goView(it.type === 'note' ? 'timeline' : 'chat');
  chatStickBottom = false;
  chatScrollFreezeUntil = Date.now() + 2500; // don't let media re-pinning fight this jump
  setTimeout(() => {
    const el = document.querySelector('[data-mid="' + id + '"]');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1900); }
    setTimeout(recaptureChatAnchor, 900);
  }, 90);
}
$('searchBtn').addEventListener('click', openSearch);
$('modalMask').addEventListener('click', closeModalSheet);

/* ── nav / fab ──────────────────────────────────────────── */
document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => goView(b.dataset.go)));
/* ── system back button: walk the in-app history stack ── */
let lhCurrentEntry = { v: 'home', sub: null };
let lhOverlayKind = null;
let lhPopGuard = false;
function lhPushEntry(v, sub) {
  sub = sub || null;
  if (lhCurrentEntry.v === v && lhCurrentEntry.sub === sub) return;
  lhCurrentEntry = { v, sub };
  try { history.pushState({ lhView: v, lhSub: sub }, '', '#' + v); } catch (e) {}
}
function lhPushOverlay(kind) {
  if (lhOverlayKind === kind) return;
  lhOverlayKind = kind;
  try { history.pushState({ lhOverlay: kind }, ''); } catch (e) {}
}
function lhPopOverlay(kind) {
  if (lhOverlayKind !== kind) return;
  lhOverlayKind = null;
  lhPopGuard = true;
  try { history.back(); } catch (e) { lhPopGuard = false; }
}
function lhGoBackOrMoreMenu() {
  if (lhCurrentEntry.sub) { try { history.back(); return; } catch (e) {} }
  state.moreSub = null; renderMore();
}
function lhApplyView(v, sub) {
  state.view = v; state.moreSub = (v === 'more') ? (sub || null) : null;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('on', b.dataset.go === v));
  ['home', 'timeline', 'chat', 'more'].forEach(n => { $('view-' + n).hidden = n !== v; });
  document.body.classList.toggle('chat-on', v === 'chat');
  if (v === 'chat') { pendingChatBottom = true; chatUnreadCutoff = Number(localStorage.getItem(CHAT_SEEN_KEY) || 0); localStorage.setItem(CHAT_SEEN_KEY, String(Date.now())); paintChatBadge(); markSeen(); }
  document.body.classList.add('view-enter');
  clearTimeout(window.__veTimer);
  window.__veTimer = setTimeout(() => document.body.classList.remove('view-enter'), 700);
  renderCurrent();
}
function goView(v) {
  const sub = v === 'more' ? (state.moreSub || null) : null;
  lhApplyView(v, sub);
  lhPushEntry(v, sub);
}
const radialWrap = $('radialWrap');
let radialOpen = false;
function hideRadial() {
  radialOpen = false;
  radialWrap.classList.remove('open');
  $('fab').classList.remove('open');
  $('fab').setAttribute('aria-expanded', 'false');
  if (reducedMotion()) radialWrap.hidden = true;
  else setTimeout(() => { if (!radialOpen) radialWrap.hidden = true; }, 300);
}
function closeRadial() { hideRadial(); lhPopOverlay('radial'); }
function openRadial() {
  radialOpen = true;
  radialWrap.hidden = false;
  requestAnimationFrame(() => { radialWrap.classList.add('open'); $('fab').classList.add('open'); });
  $('fab').setAttribute('aria-expanded', 'true');
  lhPushOverlay('radial');
  buzz(8);
}
$('fab').addEventListener('click', () => { radialOpen ? closeRadial() : openRadial(); });
if ($('radialScrim')) $('radialScrim').addEventListener('click', closeRadial);
document.querySelectorAll('[data-radial]').forEach(b => b.addEventListener('click', () => {
  const kind = b.dataset.radial;
  buzz(10);
  closeRadial();
  // after the overlay pop settles, open compose on the picked tab
  setTimeout(() => { if (kind === 'photo') openCompose('photo', true); else openCompose(kind); }, 60);
}));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && radialOpen) closeRadial(); });
$('settingsBtn').addEventListener('click', () => { state.view = 'more'; state.moreSub = 'profile'; goView('more'); });
$('topCouple').addEventListener('click', () => { state.moreSub = 'profile'; goView('more'); });
$('presenceBtn').addEventListener('click', () => toast(state.presence[OTHER(ME())] ? NAME(OTHER(ME())) + ' is online ' : NAME(OTHER(ME())) + ' is offline'));

/* ── floating hearts (delight) ───────────────────────────── */
/* ── Babiii sticker system (v32) ──────────────────────────────────────────
   Illustrated mood faces + SVG stickers/icons replace platform emojis in
   the app's own chrome. A saved mood is 'm:<id>:<intensity 1-5>' in the
   emoji column (e.g. 'm:lovestruck:4'); reactions are 'stk:<kind>'.
   Legacy emoji mood/reaction values still render as plain text. */
const HEART24 = 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z';
const STAR24 = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';
const MOODS = [
  { id: 'lovestruck', label: 'Lovestruck', bg: '#ffe0ec', eyes: 'heart', mouth: 'grin', extra: 'bow' },
  { id: 'joyful', label: 'Joyful', bg: '#fff0c2', eyes: 'sparkle', mouth: 'tongue', extra: 'sparkles' },
  { id: 'happy', label: 'Happy', bg: '#ffe7cf', eyes: 'happy', mouth: 'grin' },
  { id: 'excited', label: 'Excited', bg: '#ffdce9', eyes: 'star', mouth: 'shout', extra: 'sparkles' },
  { id: 'playful', label: 'Playful', bg: '#dff1ff', eyes: 'wink', mouth: 'cat', extra: 'music' },
  { id: 'grateful', label: 'Grateful', bg: '#ffe0ec', eyes: 'happy', mouth: 'smile', extra: 'tear' },
  { id: 'proud', label: 'Proud', bg: '#fff0c2', eyes: 'star', mouth: 'grin', extra: 'crown' },
  { id: 'cool', label: 'Cool', bg: '#d9f5ec', eyes: 'shades', mouth: 'smile' },
  { id: 'calm', label: 'Calm', bg: '#dcf5e9', eyes: 'closed', mouth: 'small', extra: 'leaf' },
  { id: 'shy', label: 'Shy', bg: '#ffe0ec', eyes: 'side', mouth: 'small', extra: 'flower' },
  { id: 'silly', label: 'Silly', bg: '#efe4ff', eyes: 'squeezed', mouth: 'tongue', extra: 'starclip' },
  { id: 'surprised', label: 'Surprised', bg: '#dff1ff', eyes: 'dotbig', mouth: 'o', extra: 'sweat' },
  { id: 'missyou', label: 'Missing you', bg: '#ffdce9', eyes: 'happy', mouth: 'smile', extra: 'heartmini' },
  { id: 'sleepy', label: 'Sleepy', bg: '#e6e9ff', eyes: 'closed', mouth: 'flat', extra: 'zzz' },
  { id: 'tired', label: 'Tired', bg: '#eef0f3', eyes: 'half', mouth: 'flat' },
  { id: 'bored', label: 'Bored', bg: '#f3efe4', eyes: 'dot', mouth: 'flat' },
  { id: 'sad', label: 'Sad', bg: '#dbeafe', eyes: 'dot', mouth: 'frown', extra: 'tear' },
  { id: 'lonely', label: 'Lonely', bg: '#dbeafe', eyes: 'side', mouth: 'frown', extra: 'tear' },
  { id: 'overwhelmed', label: 'Overwhelmed', bg: '#ffe3d3', eyes: 'squeezed', mouth: 'wavy', extra: 'sweat', brows: 'worried' },
  { id: 'nervous', label: 'Nervous', bg: '#fff0c2', eyes: 'dot', mouth: 'wavy', extra: 'sweat', brows: 'worried' },
  { id: 'annoyed', label: 'Annoyed', bg: '#ffe7cf', eyes: 'half', mouth: 'flat', brows: 'angry' },
  { id: 'angry', label: 'Angry', bg: '#ffd9d9', eyes: 'squeezed', mouth: 'shout', brows: 'angry', cheeks: false },
  { id: 'sick', label: 'Sick', bg: '#d9f5ec', eyes: 'squeezed', mouth: 'wavy', extra: 'bandage', cheeks: false },
  { id: 'dreamy', label: 'Dreamy', bg: '#efe4ff', eyes: 'closed', mouth: 'smile', extra: 'sparkles' },
];
const MOOD_BY_ID = {};
MOODS.forEach(m => { MOOD_BY_ID[m.id] = m; });
function mfEyes(kind) {
  const F = '#4a2b3a';
  const S = 'stroke="#7c4a2d" stroke-width="4.2" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  const dot = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${F}" class="mf-blink"/>`;
  switch (kind) {
    case 'happy': return `<path d="M29 52 Q37 42 45 52" ${S}/><path d="M55 52 Q63 42 71 52" ${S}/>`;
    case 'heart': return `<path transform="translate(29.6 42.4) scale(0.63)" d="${HEART24}" fill="#ef3d7b"/><path transform="translate(55.6 42.4) scale(0.63)" d="${HEART24}" fill="#ef3d7b"/>`;
    case 'sparkle': { const q = 'M0 -8.5 L2.4 -2.4 L8.5 0 L2.4 2.4 L0 8.5 L-2.4 2.4 L-8.5 0 L-2.4 -2.4 Z'; return `<path transform="translate(37 50)" d="${q}" fill="#ff9f1a"/><path transform="translate(63 50)" d="${q}" fill="#ff9f1a"/>`; }
    case 'star': { const q = '0,-8.5 2.5,-3.5 8.1,-2.6 4,1.3 5,6.9 0,3.4 -5,6.9 -4,1.3 -8.1,-2.6 -2.5,-3.5'; return `<polygon transform="translate(37 50)" points="${q}" fill="#ffb300"/><polygon transform="translate(63 50)" points="${q}" fill="#ffb300"/>`; }
    case 'wink': return `<path d="M29 52 Q37 42 45 52" ${S}/>${dot(63, 50, 4.4)}`;
    case 'side': return `${dot(40, 50, 4.4)}${dot(66, 50, 4.4)}`;
    case 'dotbig': return `${dot(37, 50, 5.6)}${dot(63, 50, 5.6)}`;
    case 'closed': return `<path d="M29 51 Q37 59 45 51" ${S}/><path d="M55 51 Q63 59 71 51" ${S}/>`;
    case 'squeezed': return `<path d="M30 43 L44 50 L30 57" ${S}/><path d="M70 43 L56 50 L70 57" ${S}/>`;
    case 'half': return `<path d="M30 44.5 H44" ${S}/><path d="M56 44.5 H70" ${S}/>${dot(37, 52, 3.8)}${dot(63, 52, 3.8)}`;
    case 'shades': return `<rect x="25" y="41" width="23" height="16" rx="7" fill="#33324a"/><rect x="52" y="41" width="23" height="16" rx="7" fill="#33324a"/><path d="M48 47 Q50 45 52 47" stroke="#33324a" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M25 45 L17 41 M75 45 L83 41" stroke="#33324a" stroke-width="3.5" stroke-linecap="round"/><path d="M31 45.5 L37 45.5 M58 45.5 L64 45.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".55"/>`;
    default: return `${dot(37, 50, 4.4)}${dot(63, 50, 4.4)}`;
  }
}
function mfMouth(kind) {
  const S = 'stroke="#7c4a2d" stroke-width="4.2" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  switch (kind) {
    case 'grin': return `<path d="M39 64 Q50 81 61 64 Q50 70 39 64 Z" fill="#8a4b3a"/><ellipse cx="50" cy="71.5" rx="5.4" ry="3" fill="#ff8fab"/>`;
    case 'open': return `<ellipse cx="50" cy="70" rx="6" ry="8.5" fill="#8a4b3a"/><ellipse cx="50" cy="74.8" rx="3.6" ry="2.4" fill="#ff8fab"/>`;
    case 'shout': return `<path d="M41 63 L59 63 L55.5 78 Q50 80.5 44.5 78 Z" fill="#8a4b3a"/><ellipse cx="50" cy="75.6" rx="4" ry="2.2" fill="#ff8fab"/>`;
    case 'cat': return `<path d="M41 68 Q45.5 74 50 68 Q54.5 74 59 68" ${S}/>`;
    case 'tongue': return `<path d="M45 68.5 h10 v5.5 a5 5 0 0 1 -10 0 Z" fill="#ff8fab"/><path d="M40 66 Q50 74 60 66" ${S}/>`;
    case 'o': return `<circle cx="50" cy="70" r="5" fill="#8a4b3a"/>`;
    case 'flat': return `<path d="M42 70 H58" ${S}/>`;
    case 'frown': return `<path d="M41 74 Q50 66 59 74" ${S}/>`;
    case 'wavy': return `<path d="M40 70 Q45 65 50 70 Q55 75 60 70" ${S}/>`;
    case 'small': return `<path d="M44 69 Q50 73 56 69" ${S}/>`;
    default: return `<path d="M41 67 Q50 75 59 67" ${S}/>`;
  }
}
function mfExtra(kind) {
  const drop = 'M0 -8 C4.2 -1.8 6.2 1.2 6.2 4.2 A6.2 6.2 0 1 1 -6.2 4.2 C-6.2 1.2 -4.2 -1.8 0 -8 Z';
  const spark = 'M0 -8 L2.3 -2.3 L8 0 L2.3 2.3 L0 8 L-2.3 2.3 L-8 0 L-2.3 -2.3 Z';
  switch (kind) {
    case 'bow': return `<g transform="translate(73 27) rotate(14)"><ellipse cx="-7.5" cy="0" rx="7.5" ry="5" fill="#f06292"/><ellipse cx="7.5" cy="0" rx="7.5" ry="5" fill="#f06292"/><circle r="3.8" fill="#c2185b"/></g>`;
    case 'flower': return `<g transform="translate(25 27)"><circle cx="0" cy="-5.5" r="4.6" fill="#f8bbd0"/><circle cx="5.2" cy="-1.7" r="4.6" fill="#f8bbd0"/><circle cx="3.2" cy="4.5" r="4.6" fill="#f8bbd0"/><circle cx="-3.2" cy="4.5" r="4.6" fill="#f8bbd0"/><circle cx="-5.2" cy="-1.7" r="4.6" fill="#f8bbd0"/><circle r="3.4" fill="#ffd54f"/></g>`;
    case 'crown': return `<g transform="translate(50 25)"><path d="M-13 7 L-11 -8 L-4 -1 L0 -10 L4 -1 L11 -8 L13 7 Z" fill="#ffc93c" stroke="#e8a100" stroke-width="1.6" stroke-linejoin="round"/><circle cx="0" cy="-1" r="2.2" fill="#ef3d7b"/><circle cx="-7" cy="2.5" r="1.7" fill="#42a5f5"/><circle cx="7" cy="2.5" r="1.7" fill="#42a5f5"/></g>`;
    case 'starclip': return `<path transform="translate(76 28)" d="${spark}" fill="#ffb300"/><path transform="translate(21 36) scale(.6)" d="${spark}" fill="#f06292"/>`;
    case 'sparkles': return `<path transform="translate(19 30)" d="${spark}" fill="#ffb300"/><path transform="translate(81 27) scale(.7)" d="${spark}" fill="#f06292"/><path transform="translate(84 42) scale(.45)" d="${spark}" fill="#ffb300"/>`;
    case 'sweat': return `<path transform="translate(79 36)" d="${drop}" fill="#7cc4ff"/>`;
    case 'tear': return `<path transform="translate(29 63) rotate(-12)" d="${drop}" fill="#7cc4ff"/>`;
    case 'zzz': return `<text x="69" y="36" font-size="14" font-weight="800" fill="#8e9aaf">z</text><text x="79" y="27" font-size="10.5" font-weight="800" fill="#8e9aaf">z</text>`;
    case 'music': return `<g transform="translate(77 31)" fill="#9575cd"><ellipse cx="0" cy="7" rx="4.4" ry="3.3" transform="rotate(-18)"/><rect x="3.2" y="-8" width="2.7" height="15"/><path d="M3.2 -8 Q10.5 -6 9.5 -.5 Q7 -4 3.2 -3.4 Z"/></g>`;
    case 'bandage': return `<g transform="translate(63 33) rotate(24)"><rect x="-11" y="-4.6" width="22" height="9.2" rx="4.6" fill="#f3c98b"/><rect x="-4" y="-2.8" width="8" height="5.6" rx="2.4" fill="#ffe3ba"/><circle cx="-7.5" cy="0" r="1.2" fill="#d9a05b"/><circle cx="7.5" cy="0" r="1.2" fill="#d9a05b"/></g>`;
    case 'leaf': return `<g transform="translate(20 33) rotate(-28)"><path d="M0 0 Q2 -11 14 -13 Q15 -2 5 3 Q0 4 0 0 Z" fill="#7bc47f"/><path d="M2 -1 Q7 -6 12 -10" stroke="#4e9a51" stroke-width="1.8" fill="none" stroke-linecap="round"/></g>`;
    case 'heartmini': return `<path transform="translate(42.3 76.3) scale(0.66)" d="${HEART24}" fill="#ef3d7b"/>`;
    default: return '';
  }
}
function moodFaceSVG(id, cls) {
  const m = MOOD_BY_ID[id] || MOODS[0];
  const cheeks = m.cheeks === false ? '' : `<ellipse cx="29" cy="64" rx="6.5" ry="4.2" fill="#ff9ebb" opacity=".55"/><ellipse cx="71" cy="64" rx="6.5" ry="4.2" fill="#ff9ebb" opacity=".55"/>`;
  const brows = m.brows === 'angry'
    ? `<path d="M29 36.5 L45 42.5 M71 36.5 L55 42.5" stroke="#8a5a3b" stroke-width="3.6" fill="none" stroke-linecap="round"/>`
    : m.brows === 'worried'
      ? `<path d="M29 45 L45 39.5 M71 45 L55 39.5" stroke="#8a5a3b" stroke-width="3.6" fill="none" stroke-linecap="round"/>`
      : '';
  return `<svg class="mood-face ${cls || ''}" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" fill="${m.bg}"/><g class="mf-look"><circle cx="50" cy="55" r="33" fill="#ffe1bd"/>${cheeks}${mfEyes(m.eyes)}${brows}${mfMouth(m.mouth)}${mfExtra(m.extra)}</g></svg>`;
}
function parseMood(val) {
  if (!val) return null;
  const mm = /^m:([a-z]+)(?::([1-5]))?$/.exec(val);
  if (mm && MOOD_BY_ID[mm[1]]) return { id: mm[1], intensity: mm[2] ? +mm[2] : 0 };
  return { legacy: val };
}
function moodHtml(val, cls) {
  const p = parseMood(val);
  if (!p) return '<span class="mood-none">·</span>';
  if (p.legacy) return `<span class="legacy-emo">${esc(p.legacy)}</span>`;
  return moodFaceSVG(p.id, cls);
}
const ICON_PATHS = {
  camera: '<path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l1.5-3h3L15 6h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.6"/>',
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  pen: '<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
  reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,6 12,13 2,6"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  sprout: '<path d="M12 22v-8"/><path d="M12 14C12 10 9 7.5 5 7.5c0 3.5 2.5 6 7 6.5Z"/><path d="M12 11c0-3.5 2.5-5.8 7-5.8 0 3.4-2.4 5.7-7 5.8Z"/>',
  help: '<circle cx="12" cy="12" r="9.2"/><path d="M9.4 9.3a2.7 2.7 0 1 1 3.6 2.4c-.8.3-1.1.8-1.1 1.8"/><line x1="12" y1="17.2" x2="12" y2="17.2"/>',
  share2: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/>',
};
ICON_PATHS.heart = `<path d="${HEART24}"/>`;
ICON_PATHS.star = `<path d="${STAR24}"/>`;
ICON_PATHS.bell = '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>';
ICON_PATHS.send = '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>';
ICON_PATHS.download = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
ICON_PATHS.gear = '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>';
ICON_PATHS.moon = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
ICON_PATHS.activity = '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>';
ICON_PATHS.image = '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>';
ICON_PATHS.music = '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>';
ICON_PATHS.stop = '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/>';
ICON_PATHS.play = '<polygon points="6 3 20 12 6 21 6 3"/>';
function ic(name, cls, filled) {
  return `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}
const PIN_SVG = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 12-9 12S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
const CAL_SVG = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
const SPARK_SVG = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17.5l-1.9-6.3L4 10l6.1-1.2z"/><path d="M19 15l.9 2.6L22.5 18.5l-2.6.9L19 22l-.9-2.6L15.5 18.5l2.6-.9z"/></svg>`;
function starHtml(on, cls) {
  return `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" fill="${on ? '#ffb300' : 'none'}" stroke="${on ? '#e8930c' : 'currentColor'}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${STAR24}"/></svg>`;
}
function stickerSVG(kind, cls) {
  if (kind === 'heart') return `<svg class="sticker ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${HEART24}" fill="#f43f7a"/><ellipse cx="8.4" cy="9" rx="2.3" ry="1.45" fill="#fff" opacity=".55" transform="rotate(-24 8.4 9)"/></svg>`;
  if (kind === 'star') return `<svg class="sticker ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR24}" fill="#ffb300" stroke="#e8930c" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
  if (MOOD_BY_ID[kind]) return moodFaceSVG(kind, cls);
  return '';
}
function reactionHtml(val) {
  const mm = /^stk:(.+)$/.exec(val || '');
  if (mm) return stickerSVG(mm[1], 'rx-sticker');
  return esc(val || '');
}
function moodHeartsHtml(n) {
  let out = '';
  for (let i = 1; i <= 5; i++) out += ic('heart', i <= n ? 'mh-on' : 'mh-off', true);
  return out;
}

let tlRevealObs = null;
function setupTimelineReveal(v) {
  try {
    const jumps = document.getElementById('tlJumps');
    if (jumps && !document.getElementById('tlJumpAll')) {
      const jb = document.createElement('button');
      jb.type = 'button'; jb.id = 'tlJumpAll'; jb.textContent = 'All months';
      jb.onclick = () => {
        let cy = new Date().getUTCFullYear(), cm = new Date().getUTCMonth();
        const cur = state.view === 'timeline' ? state.tlFocus : null;
        openMonthYearPicker(cy, cm, (y, m) => {
          const key = y + '-' + String(m + 1).padStart(2, '0');
          const gEl = document.getElementById('tlg-' + key);
          if (gEl) gEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
          else toast('Nothing saved in ' + key + ' yet.');
        });
      };
      jumps.appendChild(jb);
    }
    if (tlRevealObs) { tlRevealObs.disconnect(); tlRevealObs = null; }
    if (reducedMotion() || !window.IntersectionObserver) return;
    document.documentElement.classList.add('tl-anim');
    tlRevealObs = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); tlRevealObs.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });
    v.querySelectorAll('.tl-card, .tl-badge.tl-reveal').forEach(n => tlRevealObs.observe(n));
  } catch {}
}
function openMonthYearPicker(currentY, currentM, onPick) {
  const monthsName = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const nowY = new Date().getUTCFullYear();
  let selY = currentY, selM = currentM;
  const mask = document.createElement('div');
  mask.className = 'mtp-mask'; mask.id = 'mtpMask';
  mask.innerHTML = `<div class="mtp-box card">
    <div class="mtp-head"><span>Jump to a month</span><button type="button" class="x" id="mtpX" aria-label="Close">✕</button></div>
    <div class="mtp-grid">${monthsName.map((n, mi) => `<button type="button" class="mtp-m ${mi === selM ? 'on' : ''}" data-mtp-m="${mi}">${n}</button>`).join('')}</div>
    <div class="mtp-years">${Array.from({ length: Math.max(1, nowY - 2025 + 1) }, (_, i) => nowY - i).map(y => `<button type="button" class="mtp-y ${y === selY ? 'on' : ''}" data-mtp-y="${y}">${y}</button>`).join('')}</div>
    <div class="mtp-row"><button type="button" class="btn ghost" id="mtpCancel">Cancel</button><button type="button" class="btn primary" id="mtpGo">Go there</button></div>
  </div>`;
  document.body.appendChild(mask);
  const paint = () => {
    mask.querySelectorAll('[data-mtp-m]').forEach(b => b.classList.toggle('on', +b.dataset.mtpM === selM));
    mask.querySelectorAll('[data-mtp-y]').forEach(b => b.classList.toggle('on', +b.dataset.mtpY === selY));
  };
  const close = () => mask.remove();
  mask.addEventListener('click', e => {
    if (e.target === mask) { close(); return; }
    const mb = e.target.closest('[data-mtp-m]'); if (mb) { selM = +mb.dataset.mtpM; paint(); return; }
    const yb = e.target.closest('[data-mtp-y]'); if (yb) { selY = +yb.dataset.mtpY; paint(); return; }
  });
  mask.querySelector('#mtpX').onclick = close;
  mask.querySelector('#mtpCancel').onclick = close;
  mask.querySelector('#mtpGo').onclick = () => { close(); onPick(selY, selM); };
}
function seasonalParticleKind() {
  const m = document.documentElement && document.documentElement.dataset ? document.documentElement.dataset.mf : null;
  return m || String(new Date().getMonth());
}
function spawnSeasonalParticle() {
  try {
    if (reducedMotion()) return;
    const host = document.getElementById('seasonFx'); if (!host) return;
    if (host.childElementCount > 26) return;
    const kind = String(seasonalParticleKind());
    const isPetals = ['3', '4', '5', '9', '10'].includes(kind);
    const isLeaves = ['6', '7', '8', '11'].includes(kind);
    const p = document.createElement('div');
    p.className = 'season-p ' + (isPetals ? 'petal' : isLeaves ? 'leaf' : 'glow');
    p.style.left = (Math.random() * 96) + 'vw';
    p.style.animationDuration = (9 + Math.random() * 7) + 's';
    p.style.animationDelay = (-Math.random() * 8) + 's';
    const size = 6 + Math.random() * 9;
    p.style.width = size + 'px'; p.style.height = Math.round(size * (isLeaves ? 0.6 : 1)) + 'px';
    host.appendChild(p);
    setTimeout(() => { if (p.isConnected) p.remove(); }, 18000);
  } catch {}
}
function setupSeasonFx() {
  let host = document.getElementById('seasonFx');
  if (!host) { host = document.createElement('div'); host.id = 'seasonFx'; document.body.appendChild(host); }
  if (host.dataset.on) return; host.dataset.on = '1';
  for (let i = 0; i < 8; i++) setTimeout(spawnSeasonalParticle, i * 900);
  setInterval(spawnSeasonalParticle, 2600);
}
function skeletonHtml(view) {
  if (view === 'chat') return `<div class="skel skel-chat"><div class="skl-row"><div class="skl-bubble w55"></div></div><div class="skl-row me"><div class="skl-bubble w40"></div></div><div class="skl-row"><div class="skl-bubble w62"></div></div><div class="skl-row me"><div class="skl-img"></div></div><div class="skl-row"><div class="skl-bubble w48"></div></div></div>`;
  if (view === 'timeline') return `<div class="skel skel-tl">${[0, 1, 2].map(() => `<div class="skl-tl-month"><div class="skl-badge"></div><div class="skl-tl-card"></div><div class="skl-tl-card half"></div></div>`).join('')}</div>`;
  return `<div class="skel skel-home"><div class="skl-hero"></div><div class="skl-chips"><span></span><span></span><span></span></div><div class="skl-grid">${[0, 1, 2, 3].map(() => `<div class="skl-tile"></div>`).join('')}</div></div>`;
}
function startAmbientHearts() {
  if (reducedMotion()) return;
  const layer = $('floatLayer');
  if (!layer || layer.dataset.on) return;
  layer.dataset.on = '1';
  const heartFills = ['#e5a3b4', '#f2c9ce', '#dda3ae', '#e8b34b', '#aebf9d', '#f7d9de'];
  setInterval(() => {
    if (document.hidden || layer.childElementCount > 22) return;
    const s = document.createElement('span');
    s.className = 'hfloat';
    const fsz = 13 + Math.random() * 15;
    s.innerHTML = `<svg viewBox="0 0 24 24" style="width:100%;height:100%;display:block"><path d="M12 2C7.5 7.5 4.5 11.5 4.5 15.8a7.5 7.5 0 0 0 15 0C19.5 11.5 16.5 7.5 12 2z" fill="${heartFills[Math.floor(Math.random() * heartFills.length)]}"/></svg>`;
    s.style.left = (Math.random() * 96) + 'vw';
    s.style.width = fsz + 'px'; s.style.height = fsz + 'px';
    s.style.animationDuration = (7 + Math.random() * 6) + 's';
    s.style.opacity = (0.35 + Math.random() * 0.45).toFixed(2);
    layer.appendChild(s);
    setTimeout(() => s.remove(), 14000);
  }, 1300);
}
function floatHearts() {
  /* petal burst: petals flutter up from the nav bar, then drift down */
  if (reducedMotion()) return;
  const fills = ['#e5a3b4', '#f2c9ce', '#dda3ae', '#e8b34b', '#aebf9d', '#f7d9de'];
  const PETAL = 'M12 2C7.5 7.5 4.5 11.5 4.5 15.8a7.5 7.5 0 0 0 15 0C19.5 11.5 16.5 7.5 12 2z';
  for (let i = 0; i < 14; i++) {
    const sz = 13 + Math.random() * 15;
    const h = elFrom(`<div style="position:fixed;left:${30 + Math.random() * 40}%;bottom:80px;width:${sz}px;height:${sz}px;pointer-events:none;z-index:85"><svg viewBox="0 0 24 24" style="width:100%;height:100%;display:block"><path d="${PETAL}" fill="${fills[i % fills.length]}"/></svg></div>`);
    document.body.appendChild(h);
    const dx = (Math.random() - 0.5) * 150, dy = -(130 + Math.random() * 170), rot = Math.round((Math.random() - 0.5) * 420);
    h.animate([
      { transform: 'translate(0,0) rotate(0deg) scale(.6)', opacity: 1 },
      { transform: `translate(${Math.round(dx * 0.55)}px,${dy}px) rotate(${Math.round(rot * 0.4)}deg) scale(1.08)`, opacity: 1, offset: .35 },
      { transform: `translate(${Math.round(dx)}px,${Math.round(dy * 0.12 + 90)}px) rotate(${rot}deg) scale(.92)`, opacity: 0 }
    ], { duration: 1700 + Math.random() * 900, easing: 'ease-out' });
    setTimeout(() => h.remove(), 2800);
  }
}

/* ── PWA: register service worker (installable + offline shell) ── */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* no SW, still works online */ });
  });
}

/* ── go ─────────────────────────────────────────────────── */
/* ── system back button: seed the first entry (keeps any deep-link hash),
      then let Android/desktop Back walk views, sub-screens and sheets ── */
/* keyboard inset: Android keeps the layout viewport full-height when the
   keyboard opens, so bottom-anchored sheets/dialogs would hide UNDER it.
   Publish the keyboard height as --kb and lift those sheets by it. */
function syncKbVar() {
  const vv = window.visualViewport;
  const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  document.documentElement.style.setProperty('--kb', kb + 'px');
}
/* Some Android Chromes deliver the final visualViewport size late (or only
   on scroll), so right after a field gains focus we re-measure for ~2s
   while the keyboard animates in — sheets ride up WITH the keyboard
   instead of waiting for the user to scroll and nudge the measurement. */
let kbPollTimer = null;
function kbPollBurst() {
  syncKbVar();
  if (kbPollTimer) clearInterval(kbPollTimer);
  const t0 = Date.now();
  kbPollTimer = setInterval(() => {
    syncKbVar();
    if (Date.now() - t0 > 2200) { clearInterval(kbPollTimer); kbPollTimer = null; syncKbVar(); }
  }, 100);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncKbVar);
  window.visualViewport.addEventListener('scroll', syncKbVar);
}
document.addEventListener('focusin', e => {
  if (e.target && e.target.closest && e.target.closest('input, textarea, select')) kbPollBurst();
});
window.addEventListener('resize', syncKbVar);
syncKbVar();
try {
  const h0 = (location.hash || '').slice(1);
  const v0 = ['home', 'timeline', 'chat', 'more'].includes(h0) ? h0 : (state.view || 'home');
  lhCurrentEntry = { v: v0, sub: null };
  history.replaceState({ lhView: v0, lhSub: null }, '');
} catch (e) {}
window.addEventListener('popstate', e => {
  if (lhPopGuard) { lhPopGuard = false; return; }
  const st = (e && e.state) || {};
  if (lhOverlayKind) {
    const kind = lhOverlayKind; lhOverlayKind = null;
    if (kind === 'compose') hideComposeSheet();
    else if (kind === 'viewer') $('viewer').hidden = true;
    else if (kind === 'search') { $('modal').hidden = true; $('modalMask').hidden = true; }
    else if (kind === 'radial') hideRadial();
    else if (kind === 'dlg') closeLhDialog(null, true);
  }
  if (st && st.lhOverlay) return; // forward onto a spent overlay entry: nothing to reopen
  const v = st && ['home', 'timeline', 'chat', 'more'].includes(st.lhView) ? st.lhView : 'home';
  const sub = v === 'more' ? (st.lhSub || null) : null;
  lhCurrentEntry = { v, sub };
  lhApplyView(v, sub);
});

boot();
