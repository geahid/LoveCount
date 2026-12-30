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
const ITEM_PAGE_SIZE = 250;
const APP_VERSION = 'v31';
window.__lhVersion = APP_VERSION;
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
  if (signedMap[p]) return signedMap[p];
  // Not signed (yet): fall back to the public object URL for storage paths so
  // photos never render as broken icons while signing is in flight/failed.
  // Once signing lands, every render swaps in the short-lived signed URL.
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
    if (msrc.indexOf('/object/sign/') >= 0 && !t.dataset.pubFbk) { t.dataset.pubFbk = '1'; t.src = publicObjectUrl(mp); return; }
    if (msrc.indexOf('/object/public/') >= 0 && signedMap[mp] && !t.dataset.signFbk) { t.dataset.signFbk = '1'; t.src = signedMap[mp]; return; }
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
    if (src.indexOf('/object/sign/') >= 0 && !t.dataset.pubFbk) { t.dataset.pubFbk = '1'; t.src = publicObjectUrl(p); return; }
    if (src.indexOf('/object/public/') >= 0 && signedMap[p] && !t.dataset.signFbk) { t.dataset.signFbk = '1'; t.src = signedMap[p]; return; }
    t.remove(); // reveal the initial-letter fallback behind the photo
    logErr('avatar load failed: ' + p);
    return;
  }
  if (src.indexOf('/object/sign/') >= 0 && !t.dataset.pubFbk) {
    t.dataset.pubFbk = '1';
    t.src = publicObjectUrl(p);
    return;
  }
  if (src.indexOf('/object/public/') >= 0 && signedMap[p] && !t.dataset.signFbk) {
    t.dataset.signFbk = '1';
    t.src = signedMap[p];
    return;
  }
  logErr('img load failed: ' + p + ' (' + (src.indexOf('/object/sign/') >= 0 ? 'signed' : 'public') + ')');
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
async function signMediaPaths(paths, _retried = false) {
  let signedCount = 0;
  const need = [...new Set((paths || []).filter(p => p && useSupabase && !signedMap[p] && !String(p).startsWith('http') && !String(p).startsWith('blob:') && !String(p).startsWith('data:') && !String(p).startsWith('/')))];
  for (let i = 0; i < need.length; i += 200) {
    try {
      const r = await fetchTimeout(SUPABASE_URL + '/storage/v1/object/sign/lovecount-media', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + sbBearer(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: need.slice(i, i + 200), expiresIn: 604800 })
      }, 10000);
      if (r.status === 401 && !_retried && getTokens()) {
        if (await sbRefresh()) return signMediaPaths(paths, true);
      }
      if (!r.ok) { logErr('media sign failed: HTTP ' + r.status); return signedCount; }
      const d = await r.json();
      (Array.isArray(d) ? d : []).forEach(o => { if (o && o.signedURL) { signedMap[o.path] = o.signedURL.startsWith('http') ? o.signedURL : SUPABASE_URL + o.signedURL; signedCount++; } });
    } catch (e) { logErr('media sign failed: ' + ((e && e.message) || e)); return signedCount; }
  }
  return signedCount;
}
async function collectAndSign() {
  if (!useSupabase) return 0;
  const paths = [];
  state.items.forEach(it => { if (it.media) paths.push(mediaPathOf(it.media)); if (it.thumb) paths.push(mediaPathOf(it.thumb)); });
  const r = state.roomObj || {};
  if (r.avatarHim) paths.push(mediaPathOf(r.avatarHim));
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
function enqueueItem(body) { const q = loadOutbox(); q.push({ kind: 'item', body, ts: Date.now() }); saveOutbox(q); }
let outboxBusy = false;
async function processOutbox() {
  if (outboxBusy || !state.room || !state.who) return;
  outboxBusy = true;
  try {
    let q = loadOutbox(); let sent = 0;
    for (const job of [...q]) {
      try { await api('POST', '/api/items', job.body); q = q.filter(x => x !== job); sent++; }
      catch { break; }
    }
    saveOutbox(q);
    if (sent) { toast('Sent ' + sent + ' queued message' + (sent > 1 ? 's' : '') + ' 💌'); pollOnce(); }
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
const sbTs = v => (v == null ? null : Date.parse(v) || null);
const roomFromRow = r => ({ code: r.code, start: r.start, createdBy: r.created_by, createdAt: sbTs(r.created_at), nameHim: r.name_him, nameHer: r.name_her, avatarHim: r.avatar_him || null, avatarHer: r.avatar_her || null });
const parseReaction = v => { if (!v) return {}; if (typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch { return {}; } };
const parseReply = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const itemFromRow = r => ({ id: r.id, room: r.room_code, type: r.type, from: r.from_who, text: r.text || '', caption: r.caption || '', media: r.media, mediaType: r.media_type, mime: r.mime, duration: r.duration, happened_on: r.happened_on, reaction: parseReaction(r.reaction), reply: parseReply(r.reply), thumb: r.thumb || null, fav: !!r.fav, updated_at: sbTs(r.updated_at), created_at: sbTs(r.created_at) });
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
      if (body.avatarHim !== undefined) row.avatar_him = body.avatarHim || null;
      if (body.avatarHer !== undefined) row.avatar_her = body.avatarHer || null;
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
        thumb: b.thumb || null,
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
  const lastPartner = state.items.filter(i => i.from === other && ['message', 'photo', 'video', 'voice'].includes(i.type)).reduce((m, i) => Math.max(m, i.created_at || 0), 0);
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
          toast('💌 ' + NAME(it.from) + ' ' + label);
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
        toast('💗 ' + NAME(latest.from) + ' is thinking of you');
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
    const msg = `Happy ${ord(monthsaryNumber())} monthsary, ${NAME(ME())} & ${NAME(OTHER(ME()))}! 💗`;
    toast(msg); floatHearts();
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      try {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(msg, { body: 'Another month of us — tap to open Babiii 💌', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'lh-monthsary' });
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
  'If today had a title in our story, what would it be?'
];
function qotdPromptText() {
  const n = QOTD_PROMPTS.length;
  return QOTD_PROMPTS[((daysTogether() % n) + n) % n];
}
async function saveQotdAnswer() {
  const ta = $('qotdText'); if (!ta) return;
  const ans = ta.value.trim().slice(0, 500);
  if (!ans) { toast('Write a little answer first 💌'); return; }
  const btn = $('qotdSave');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const mine = state.items.find(i => i.type === 'note' && i.from === ME() && i.happened_on === todayStr() && (i.caption || '').startsWith(QOTD_MARK));
    if (mine) {
      const old = mine.text; mine.text = ans;
      const res = await api('PATCH', '/api/items/' + mine.id, { text: ans });
      if (res && res.item) mine.text = res.item.text || ans;
      toast('Answer updated 💗');
    } else {
      const res = await api('POST', '/api/items', { type: 'note', from: ME(), text: ans, caption: QOTD_MARK + ' — ' + qotdPromptText(), happened_on: todayStr() });
      if (res && res.item) mergeItems([res.item], 'merge');
      toast('Answer saved 💌');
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
    errbar('Still loading… check your connection 💔');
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
  if (hydrateCache()) { setBootProgress(65, 'Opening your saved memories… 💗'); renderAll(); }
  else setBootProgress(20, 'Loading your memories… 💗');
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
  $('obHint').textContent = 'Checking… 💗';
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
    $('obHint').textContent = (e && (e.status === 401 || /401/.test(String(e.message)))) ? 'Wrong passcode 💔 try again' : 'Could not check your passcode — check connection 💔';
    buzz(90);
    pinEntry = '';
    setTimeout(paintPin, 400);
    return;
  }
  unlockBusy = false;
  localStorage.setItem('lh.unlocked', '1');
  $('obHint').textContent = 'Welcome home 💗';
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
      $('obHint').textContent = 'Enter your passcode to continue 💗';
      return;
    }
    if (t.exp && Date.now() > t.exp - 60000) await sbRefresh();
  }
  armSplashFailsafe();
  if (hydrateCache()) { setBootProgress(65, 'Opening your saved memories… 💗'); renderAll(); }
  else setBootProgress(30, 'Welcome home 💗…');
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
  finally { renderAll(); }
  connectLive();
  applyDeepLink();
  checkMonthsaryLocal();
  ensurePushQuiet();
  startAmbientHearts();
  setInterval(tickHome, 1000 * 30); // keep countdowns fresh
}

let loadingOlderItems = false;
const sortItemsDesc = arr => arr.sort((a, b) => ((b.created_at || 0) - (a.created_at || 0)) || String(b.id).localeCompare(String(a.id)));
// When a 'page' fetch began: items created after this moment must survive
// the page merge even though the (older) snapshot doesn't contain them —
// otherwise a save made during the initial load silently vanishes.
let pageFetchStartedAt = 0;
function mergeItems(incoming = [], mode = 'merge') {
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
    setBootProgress(78, 'Almost there… 💗');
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
}
function paintPresence() {
  const on = state.presence[OTHER(ME())];
  $('presenceDot').classList.toggle('on', !!on);
  $('presenceBtn').title = on ? NAME(OTHER(ME())) + ' is online 💚' : NAME(OTHER(ME())) + ' is offline';
  paintTypingRow();
  paintSeen();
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
  const plus = state.itemsComplete ? '' : '+';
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

  const recent = state.items.slice().sort((a, b) => b.created_at - a.created_at).slice(0, 3);
  const moodOf = w => state.moods.find(m => m.who === w);
  const himMood = moodOf('him'), herMood = moodOf('her');
  const qDraftEl = $('qotdText');
  const qDraft = qDraftEl ? qDraftEl.value : null;
  const qToday = todayStr();
  const qAnswer = w => state.items.find(i => i.type === 'note' && i.from === w && i.happened_on === qToday && (i.caption || '').startsWith(QOTD_MARK));
  const myQ = qAnswer(ME()), partnerQ = qAnswer(OTHER(ME()));
  const qotdCard = `<div class="qotd-card" id="qotdCard">
      <div class="qotd-head">❓ Question of the day</div>
      <div class="qotd-q">“${esc(qotdPromptText())}”</div>
      ${partnerQ ? `<div class="qotd-ans"><div class="qa-who">${esc(NAME(OTHER(ME())))}</div><div class="qa-txt">“${esc(partnerQ.text || '')}”</div></div>` : `<div class="qotd-wait">${esc(NAME(OTHER(ME())))} hasn't answered yet — yours first? 💭</div>`}
      <textarea id="qotdText" rows="2" maxlength="500" placeholder="${myQ ? 'Edit your answer…' : 'Your answer…'}" aria-label="Your answer to today's question">${esc(myQ ? (myQ.text || '') : '')}</textarea>
      <button type="button" class="btn primary small" id="qotdSave">${myQ ? 'Update answer' : 'Save answer 💌'}</button>
    </div>`;
  const msBanner = isMonthsaryToday() ? `<div class="ms-banner">🎉 Happy ${ord(monthsaryNumber())} monthsary! 💗<div class="ms-banner-sub">${esc(NAME('him'))} & ${esc(NAME('her'))} — another beautiful month of us</div></div>` : '';

  v.innerHTML = `
    <div class="hero home-hero">
      <div class="hh-avs"><span class="avatar av-him">${avatarHtml('him')}</span><span class="hh-heart">💗</span><span class="avatar av-her">${avatarHtml('her')}</span></div>
      <div class="who">${esc(NAME('him'))} <b>&</b> ${esc(NAME('her'))}</div>
      <div class="hh-sub">our little corner of forever ✨</div>
    </div>
    ${msBanner}
    <div class="ring-wrap">
      <svg viewBox="0 0 200 200">
        <defs><linearGradient id="rg" x1="0" y1="0" x2="200" y2="200" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ff9ec3"/><stop offset="1" stop-color="#d0125a"/></linearGradient></defs>
        <circle class="ring-bg" cx="100" cy="100" r="86"/>
        <circle class="ring-fg" cx="100" cy="100" r="86" stroke-dasharray="${C}" style="--off:${C * (1 - ring)}" stroke-dashoffset="${C * (1 - ring)}"/>
      </svg>
      <div class="ring-center">
        <div class="ring-days" id="homeDays">${num(days)}</div>
        <div class="ring-label">days together</div>
      </div>
    </div>
    <div class="milestones">${msCard}${anCard}</div>
    ${progress}
    <div class="mood-card" id="homeMoods" role="button" aria-label="How we feel — tap to update">
      <div class="mood-head"><span>💗 How we feel</span><span class="mood-edit">tap to update ›</span></div>
      <div class="mood-pair">
        ${[['him', himMood], ['her', herMood]].map(([w, m]) => `
        <div class="mood-who">
          <div class="mood-av avatar av-${w}">${avatarHtml(w)}</div>
          <div class="mood-name">${esc(NAME(w))}</div>
          <div class="mood-emoji">${m ? esc(m.emoji || '💗') : '·'}</div>
          ${m && m.note ? `<div class="mood-note">“${esc(m.note)}”</div>` : ''}
          <div class="mood-when">${m ? fmtDay(m.at) : 'no mood yet'}</div>
        </div>`).join('')}
      </div>
    </div>
    ${qotdCard}
    <div class="quick">
      <div class="q" data-q="photo"><div class="e">📸</div><div class="c">${memories}${plus}</div><div class="l">memories</div></div>
      <div class="q" data-q="chat"><div class="e">💬</div><div class="c">${msgs}${plus}</div><div class="l">messages</div></div>
      <div class="q" data-q="all"><div class="e">🎙️</div><div class="c">${voice + notes}${plus}</div><div class="l">notes & voice</div></div>
    </div>
    <h2 class="sec">Latest moments <small>tap Timeline for all</small></h2>
    <div id="homeRecent"></div>
  `;
  v.querySelectorAll('[data-q]').forEach(el => el.addEventListener('click', () => {
    const q = el.dataset.q;
    if (q === 'chat') goView('chat');
    else { state.tlFilter = q === 'photo' ? 'photo' : 'all'; goView('timeline'); }
  }));
  $('homeMoods').addEventListener('click', () => { state.moreSub = 'moods'; goView('more'); });
  const hhHeart = v.querySelector('.hh-heart');
  if (hhHeart) hhHeart.onclick = () => { buzz(15); floatHearts(); hhHeart.classList.remove('burst'); void hhHeart.offsetWidth; hhHeart.classList.add('burst'); setTimeout(() => hhHeart.classList.remove('burst'), 400); };
  $('homeRecent').appendChild(renderRecent(recent));
  const qtEl = $('qotdText');
  if (qtEl && qDraft !== null) qtEl.value = qDraft;
  const qsBtn = $('qotdSave');
  if (qsBtn) qsBtn.onclick = () => saveQotdAnswer();
  countUpDays(days);
}
const num = n => new Intl.NumberFormat('en-US').format(n);
function renderRecent(items) {
  if (!items.length) return elFrom(`<div class="empty"><span class="e">💞</span>Your story starts with the first thing you add.</div>`);
  const wrap = elFrom(`<div class="list"></div>`);
  items.forEach(it => {
    let thumb = '';
    if (it.type === 'photo') thumb = `<img src="${esc(mediaUrlOf(it.thumb || it.media))}" loading="lazy" decoding="async" style="width:46px;height:46px;border-radius:12px;object-fit:cover" alt="">`;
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
let lastHomeRenderKey = '';
function tickHome() {
  if (state.view !== 'home' || document.hidden) return;
  const key = daysTogether() + '|' + (state.roomObj && state.roomObj.start ? daysUntil(nextMonthsary()) : '');
  if (key === lastHomeRenderKey) return;
  lastHomeRenderKey = key;
  renderHome();
}

/* ── TIMELINE (auto-arranged by monthsary / anniversary) ── */
function renderTimeline() {
  const v = $('view-timeline');
  if (!state.items.length) {
    v.innerHTML = `<div class="empty"><span class="e">📖</span>Nothing here yet.<br>Add photos, messages, videos or voice notes and they’ll arrange themselves by your monthsaries & anniversaries.</div>`;
    return;
  }
  const start = state.roomObj && state.roomObj.start;
  const groups = {};
  const tlItems = state.tlFilter === 'all' ? state.items : state.tlFilter === 'fav' ? state.items.filter(i => i.fav) : state.items.filter(i => i.type === state.tlFilter);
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
      ${[['all', 'All ✨'], ['photo', '📷 Photos'], ['video', '🎬 Videos'], ['voice', '🎙️ Voice'], ['message', '💬 Messages'], ['note', '💌 Notes'], ['fav', '⭐ Favorites']].map(([k, l]) => `<button type="button" data-f="${k}" class="${state.tlFilter === k ? 'on' : ''}">${l}</button>`).join('')}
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
  if (!state.itemsComplete) html += `<button type="button" class="btn ghost block" id="loadOlderTl" style="margin:4px 0 18px">${loadingOlderItems ? 'Loading older memories…' : '💗 Load older memories'}</button>`;
  v.innerHTML = html;
  const loadTlBtn = $('loadOlderTl');
  if (loadTlBtn) loadTlBtn.onclick = () => loadOlderItems();
  $('tlChips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlFilter = b.dataset.f; renderTimeline(); buzz(8);
  });
  $('tlSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.tlMode = b.dataset.m; renderTimeline();
  });
  v.querySelectorAll('[data-fav]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.fav); if (it) toggleFav(it); }));
  v.querySelectorAll('[data-editcap]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); const it = state.items.find(x => x.id === n.dataset.editcap); if (it) editCaptionOf(it); }));
  v.querySelectorAll('[data-delitem]').forEach(n => n.addEventListener('click', e => { e.stopPropagation(); delItem(n.dataset.delitem); }));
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
  if (it.type === 'photo') media = `<img class="tl-media" src="${esc(mediaUrlOf(it.thumb || it.media))}" data-open="${it.id}" loading="lazy" decoding="async" alt="">`;
  else if (it.type === 'video') media = `<video class="tl-media" src="${esc(mediaUrlOf(it.media))}" data-open="${it.id}" controls preload="metadata"></video>`;
  else if (it.type === 'voice') media = `<audio class="tl-audio" src="${esc(mediaUrlOf(it.media))}" controls preload="metadata"></audio>${it.duration ? `<div class="voice-dur">🎙️ ${fmtClock(it.duration)}</div>` : ''}`;
  const cap = it.caption || it.text || '';
  const label = { message: 'Message', photo: 'Photo', video: 'Video', voice: 'Voice note', note: 'Love note' }[it.type] || '';
  return `<div class="tl-item" data-mid="${it.id}">
    <div class="tl-rail"><div class="tl-dot"></div></div>
    <div class="tl-card">
      <div class="meta"><span class="who">${esc(who)}</span><span>·</span><span>${esc(date)}</span><span>·</span><span class="tl-type">${label}</span><span class="tl-acts">${it.from === ME() && ['photo', 'video', 'voice'].includes(it.type) ? `<button type="button" class="tl-act" data-editcap="${it.id}" aria-label="Edit caption">✏️</button>` : ''}${it.from === ME() ? `<button type="button" class="tl-act" data-delitem="${it.id}" aria-label="Unsend / delete this">🗑</button>` : ''}<button type="button" class="tl-act ${it.fav ? 'on' : ''}" data-fav="${it.id}" aria-label="${it.fav ? 'Remove from favorites' : 'Add to favorites'}">${it.fav ? '⭐' : '☆'}</button></span></div>
      ${cap ? `<div class="txt">${esc(cap)}</div>` : ''}
      ${media}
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
    if (!it || !it.media) return;
    const url = mediaUrlOf(it.media);
    if (url && el.getAttribute('src') !== url) {
      el.src = url;
      if (url.indexOf('/object/sign/') >= 0) delete el.dataset.pubFbk;
    }
  });
  scroll.querySelectorAll('img[data-mp]').forEach(el => {
    const pth = el.dataset.mp;
    if (pth && signedMap[pth] && el.getAttribute('src') !== signedMap[pth]) el.src = signedMap[pth];
  });
}
const chatRowSig = (it, first, last) => [it.type, it.text || '', it.caption || '', it.media || '', it.thumb || '', it.duration || '', JSON.stringify(it.reaction || {}), JSON.stringify(it.reply || null), first ? 1 : 0, last ? 1 : 0].join('|');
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
      const b = elFrom(`<button type="button" class="load-older" id="loadOlderChat">${loadingOlderItems ? 'Loading older messages…' : '💗 Older messages'}</button>`);
      b.onclick = () => loadOlderItems();
      return b;
    }
  });
  let lastDay = '';
  chat.forEach((it, idx) => {
    const day = fmtDay(it.created_at);
    if (day !== lastDay) { desired.push({ key: 'day:' + day, sig: day, make: () => elFrom(`<div class="day-sep"><span>${day}</span></div>`) }); lastDay = day; }
    const first = !sameGroup(chat[idx - 1], it), last = !sameGroup(it, chat[idx + 1]);
    desired.push({ key: 'row:' + it.id, sig: chatRowSig(it, first, last), make: () => chatBubble(it, { first, last }) });
  });
  if (!chat.length) desired.push({
    key: 'empty', sig: 'x',
    make: () => elFrom(`<div class="chat-empty"><div class="av-stack"><span class="avatar av-him">${avatarHtml('him')}</span><span class="avatar av-her">${avatarHtml('her')}</span></div><div class="ce-title">Say hello to ${esc(NAME(OTHER(ME())))} 👋</div><div class="ce-sub">Your messages, photos, videos and voice notes will live here.</div></div>`)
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
function wireChatShell() {
  const scroll = $('chatScroll');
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
  scroll.addEventListener('pointerdown', e => {
    const row = e.target.closest('[data-react]');
    if (!row || e.target.closest('a') || e.target.closest('button') || e.target.closest('audio') || e.target.closest('video')) return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFiredAt = Date.now(); buzz(18);
      const it = state.items.find(x => x.id === row.dataset.react); if (!it) return;
      closeActions();
      const bar = elFrom(`<div class="chat-actions" id="chatActions">
        ${['❤️', '😂', '😮', '🥹', '👍'].map(em => `<button type="button" data-em="${em}">${em}</button>`).join('')}
        <span class="ca-sep"></span>
        <button type="button" data-act="reply" aria-label="Reply to this message">↩</button>
        <button type="button" data-act="fav" aria-label="${it.fav ? 'Remove from favorites' : 'Add to favorites'}">${it.fav ? '⭐' : '☆'}</button>
        ${it.from === ME() && it.type === 'message' ? '<button type="button" data-act="edit" aria-label="Edit message">✏️</button>' : ''}${it.from === ME() && ['photo', 'video', 'voice'].includes(it.type) ? '<button type="button" data-act="editcap" aria-label="Edit caption">💬</button>' : ''}${it.from === ME() ? '<button type="button" data-act="del" aria-label="Delete this message">🗑</button>' : ''}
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
  const chat = state.items.filter(i => ['message', 'photo', 'video', 'voice'].includes(i.type))
    .sort((a, b) => a.created_at - b.created_at);
  // Build the shell (input bar + listeners) once; after that, renders only
  // reconcile bubble rows — sends/uploads/polls no longer rebuild (blink)
  // the whole chat or reload every photo in it.
  if (!(prevScrollEl && $('chatText') && $('chatSend'))) {
    v.innerHTML = `<div class="chat-wrap"><div class="chat-scroll" id="chatScroll"></div><button class="chat-down" id="chatDown" aria-label="Scroll to newest messages">↓</button>
    <div class="reply-bar" id="replyBar" hidden><span>↩</span><span class="rb-txt" id="replyBarText"></span><button type="button" id="replyCancel" aria-label="Cancel reply">✕</button></div>
    <div class="chat-input">
      <button class="oi" id="chatAttach" aria-label="Send a photo or video"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l4-4 4 4 3-3 5 5"/><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/></svg></button>
      <button class="oi" id="chatVoice" aria-label="Send a voice note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <div class="pill">
        <textarea id="chatText" rows="1" placeholder="Message ${esc(NAME(OTHER(ME())))}…"></textarea>
        <button class="send" id="chatSend" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l16-8-6 16-3-6z"/></svg></button>
      </div>
    </div></div>`;
    wireChatShell();
    const ta = $('chatText');
    if (prevDraft) { ta.value = prevDraft; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; $('chatSend').classList.toggle('ready', ta.value.trim().length > 0); }
    if (prevFocus) { try { ta.focus({ preventScroll: true }); } catch { ta.focus(); } }
  }
  syncChatRows($('chatScroll'), chat);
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
function toggleHeart(it) { return setReaction(it, '❤️'); }
async function toggleFav(it) {
  const next = !it.fav;
  it.fav = next; buzz(20);
  renderCurrent();
  const fv = $('viewerFav');
  if (fv && viewerItem === it) fv.textContent = next ? '⭐' : '☆';
  try {
    const res = await api('PATCH', '/api/items/' + it.id, { fav: next });
    if (res && res.item && typeof res.item.fav === 'boolean' && res.item.fav !== it.fav) { it.fav = res.item.fav; renderCurrent(); }
  } catch (e) { it.fav = !next; errbar(e.message); renderCurrent(); if (fv && viewerItem === it) fv.textContent = it.fav ? '⭐' : '☆'; }
}
async function editCaptionOf(it) {
  const cur = it.caption || '';
  const nv = await lhPrompt('Edit caption', cur);
  if (nv === null) return;
  const clean = nv.trim().slice(0, 4000);
  if (clean === cur) return;
  const old = it.caption; it.caption = clean;
  renderCurrent(); syncViewerCaption(it);
  try { await api('PATCH', '/api/items/' + it.id, { caption: clean }); toast('Caption saved 💗'); }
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
const typeIcon = t => ({ message: '💬', photo: '📷', video: '🎬', voice: '🎙️', note: '💌' }[t] || '💬');
const previewOf = it => it.type === 'photo' ? '📷 Photo' : it.type === 'video' ? '🎬 Video' : it.type === 'voice' ? '🎙️ Voice note' : (it.text || it.caption || '').slice(0, 80);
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
  return `<span class="av-init">${initial}</span><img src="${esc(mediaUrlOf(a))}"${mp} loading="lazy" decoding="async" alt="">`;
}
function setReply(it) {
  state.replyTo = it; buzz(10);
  const bar = $('replyBar');
  if (bar) { bar.hidden = false; const t = $('replyBarText'); if (t) t.textContent = replyLabel(it); }
  const ta = $('chatText'); if (ta) ta.focus();
}
function chatBubble(it, grp = {}) {
  const me = it.from === ME();
  let main = '', cap = '';
  if (it.type === 'photo') main = `<div class="bubble media"><img src="${esc(mediaUrlOf(it.media))}" data-open="${it.id}" loading="lazy" decoding="async" alt=""></div>`;
  else if (it.type === 'video') main = `<div class="bubble media"><video src="${esc(mediaUrlOf(it.media))}" data-open="${it.id}" controls preload="metadata"></video></div>`;
  else if (it.type === 'voice') main = `<div class="bubble"><audio src="${esc(mediaUrlOf(it.media))}" controls preload="metadata"></audio>${it.duration ? `<div class="voice-dur">🎙️ ${fmtClock(it.duration)}</div>` : ''}</div>`;
  else main = `<div class="bubble">${linkify(it.text || '')}</div>`;
  const quote = it.reply ? `<div class="quote"><div class="q-from">${esc(NAME(it.reply.from))}</div><div class="q-text">${esc(it.reply.text || '')}</div></div>` : '';
  if ((it.type === 'photo' || it.type === 'video') && it.caption) cap = `<div class="cap-bubble">${linkify(it.caption)}</div>`;
  const rx = it.reaction || {};
  const rxHtml = Object.keys(rx).length ? `<div class="rx-row">${Object.entries(rx).map(([w, e]) => `<span class="rx-badge" title="${esc(NAME(w))}">${esc(e)}</span>`).join('')}</div>` : '';
  const time = grp.last ? `<span class="msg-time">${fmtTime(it.created_at)}</span>` : '';
  return elFrom(`<div class="bubble-row ${me ? 'me' : 'them'}${grp.first ? ' first' : ''}${grp.last ? ' last' : ''}" data-react="${it.id}">
    <div class="avatar ${it.from === 'him' ? 'av-him' : 'av-her'}">${avatarHtml(it.from)}</div>
    <div class="bubble-col">${quote}${main}${cap}${rxHtml}${time}</div>
  </div>`);
}
async function sendChat() {
  const ta = $('chatText'); const text = ta.value.trim(); if (!text) return;
  ta.value = ''; ta.style.height = 'auto';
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
    toast('No signal — will send when you are back 📴');
  }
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
        <div class="row" data-go="notify"><div class="ic">🔔</div><div class="body"><div class="t">Notifications</div><div class="s">${pushStateText()}</div></div><div class="chev">›</div></div>
        <div class="row" data-go="notifytest"><div class="ic">🧪</div><div class="body"><div class="t">Send test notification</div><div class="s">see if alerts reach this phone</div></div><div class="chev">›</div></div>
        <div class="row" data-go="install"><div class="ic">📲</div><div class="body"><div class="t">Install app</div><div class="s">add Babiii to your home screen</div></div><div class="chev">›</div></div>
        <div class="row" data-go="profile"><div class="ic">⚙️</div><div class="body"><div class="t">Our profile</div><div class="s">names, start date, room</div></div><div class="chev">›</div></div>
      </div>`;
    v.querySelectorAll('[data-go]').forEach(n => n.addEventListener('click', () => {
      const g = n.dataset.go;
      if (g === 'search') { openSearch(); return; }
      if (g === 'notifytest') { if (!('Notification' in window) || Notification.permission !== 'granted') { toast('Turn Notifications on first (row above) 🔔'); subscribePush(); } else { notifyPush('test'); toast('Test sent — watch for the notification 🔔'); } return; }
      if (g === 'notify') { subscribePush(); return; }
      if (g === 'install') { installApp(); return; }
      state.moreSub = g; renderMore(); lhPushEntry('more', g);
    }));
    return;
  }
  const back = `<h2 class="sec" style="cursor:pointer" id="moreBack">‹ Back</h2>`;
  if (state.moreSub === 'notes') {
    const notes = state.items.filter(i => i.type === 'note').sort((a, b) => b.created_at - a.created_at);
    let body = notes.length ? `<div class="list">` + notes.map(n => `
      <div class="card" style="position:relative">
        <div class="meta" style="font-size:11px;color:var(--muted);margin-bottom:5px">${esc(NAME(n.from))} · ${esc(n.happened_on || todayStr())}</div>
        ${n.caption && n.caption.startsWith(QOTD_MARK) ? `<div style="font-size:12px;color:var(--muted);font-style:italic;margin-bottom:4px;overflow-wrap:anywhere">${esc(n.caption)}</div>` : ''}
        <div style="font-size:14.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere">${esc(n.text || n.caption || '')}</div>
        <button class="del" data-delnote="${n.id}" style="position:absolute;top:10px;right:10px;color:var(--muted)">🗑</button>
      </div>`).join('') + `</div>` : `<div class="empty"><span class="e">💌</span>Write your first love note.</div>`;
    v.innerHTML = back + `<button class="btn primary block" id="addNote" style="margin-bottom:12px">+ Write a love note</button>` + body;
    $('moreBack').onclick = () => lhGoBackOrMoreMenu();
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
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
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
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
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
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('pingBtn').onclick = async () => {
    try { await api('POST', '/api/pings', { from: ME() }); buzz(20); floatHearts(); toast('Ping sent 💗'); notifyPush('ping'); }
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
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div style="min-width:0"><div style="font-weight:700;font-size:15px">Couple photos</div><div class="muted" style="font-size:12px">shown beside your messages instead of initials</div></div>
        <label class="btn ghost small" style="padding:8px 12px;cursor:pointer">📷 Change mine<input type="file" id="pfAvatar" accept="image/*" hidden></label>
      </div>
      <div style="display:flex;gap:22px;margin-top:12px;justify-content:center">
        <div style="text-align:center"><div class="avatar av-him prof-av">${avatarHtml('him')}</div><div style="font-size:11px;color:var(--muted);margin-top:5px">${esc(NAME('him'))}</div></div>
        <div style="text-align:center"><div class="avatar av-her prof-av">${avatarHtml('her')}</div><div style="font-size:11px;color:var(--muted);margin-top:5px">${esc(NAME('her'))}</div></div>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div style="font-weight:700;font-size:15px">Your memories</div>
      <div class="muted" style="font-size:12px;margin:4px 0 10px">Download everything as a file, or copy a quick diagnosis if something looks broken.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn ghost small" id="exportBtn" style="padding:9px 13px">⬇ Backup (.zip)</button>
        <button type="button" class="btn ghost small" id="diagBtn" style="padding:9px 13px">🩺 Copy diagnostics</button>
      </div>
    </div>
    <form id="profileForm" class="card" style="display:flex;flex-direction:column;gap:11px">
      <label class="field"><span>Your name</span><input id="pfName" value="${esc(ME() === 'him' ? (r.nameHim || '') : (r.nameHer || ''))}" maxlength="40"></label>
      <label class="field"><span>${esc(NAME(OTHER(ME())))}'s name</span><input id="pfOther" value="${esc(ME() === 'him' ? (r.nameHer || '') : (r.nameHim || ''))}" maxlength="40"></label>
      <label class="field"><span>When it began</span><input id="pfStart" type="date" value="${esc(r.start || todayStr())}"></label>
      <button class="btn primary" type="submit">Save</button>
    </form>
    <button class="btn ghost block" id="signout" style="margin-top:14px;color:#c0392b">Sign out of this phone</button>`;
  $('moreBack').onclick = () => lhGoBackOrMoreMenu();
  $('copyRoom').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(r.code); toast('Room code copied'); };
  $('exportBtn').onclick = () => exportBackupZip($('exportBtn'));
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
    try { await navigator.clipboard.writeText(JSON.stringify(info, null, 2)); toast('Diagnostics copied 🩺'); }
    catch { toast('Could not copy 💔'); }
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
      toast('Photo updated 💗');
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
      state.roomObj = room; paintBrand(); toast('Saved 💗'); renderProfile(v, back);
    } catch (er) { errbar(er.message); }
  });
  $('signout').onclick = () => {
    localStorage.removeItem('lh.room'); localStorage.removeItem('lh.who'); localStorage.removeItem('lh.unlocked'); localStorage.removeItem(SB_TOKENS_KEY);
    localStorage.removeItem(CACHE_KEY); localStorage.removeItem(OUTBOX_KEY); localStorage.removeItem(CHAT_SEEN_KEY); signedMap = {};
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
  lhPushOverlay('compose');
  // From the chat photo button: open the gallery right away (same tap gesture).
  if (autoPick && (tab === 'photo' || tab === 'video')) { const g = $('cFileGallery'); if (g) g.click(); }
}
function hideComposeSheet() { $('composeMask').hidden = true; $('composeSheet').hidden = true; state.compose = null; stopRec(); }
function closeCompose() { hideComposeSheet(); lhPopOverlay('compose'); }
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
  const src = c.preview || mediaUrlOf(c.media);
  if (c.mediaType === 'video') return `<div class="media-preview"><video src="${esc(src)}" controls style="width:100%"></video></div>`;
  if (c.mediaType === 'audio') return `<div class="media-preview" style="padding:12px"><audio src="${esc(src)}" controls style="width:100%"></audio></div>`;
  return `<div class="media-preview"><img src="${esc(src)}" alt=""></div>`;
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
async function sbStoragePut(path, blob, type) {
  const r = await fetchTimeout(`${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${path}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + sbBearer(),
      'Content-Type': type || 'application/octet-stream',
      'x-upsert': 'true'
    },
    body: blob
  }, 120000);
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try { const d = await r.json(); msg = d.message || d.error || msg; } catch {}
    throw new Error(msg);
  }
}
async function rasterizeImage(file, maxPx) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    if (!img.naturalWidth) return null;
    const sc = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * sc));
    cv.height = Math.max(1, Math.round(img.naturalHeight * sc));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}
async function sbUpload(file) {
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
        mainBlob = await rasterizeImage(file, 1600);
        thumbBlob = await rasterizeImage(file, 480);
        if (!mainBlob) throw new Error('unreadable photo');
        ext = 'jpg';
      } catch { throw new Error('That photo format cannot be shown in Babiii yet — please pick a JPG or PNG photo 💗'); }
    }
  }
  const path = `${safeRoom}/${id}.${ext}`;
  const thumb = thumbBlob ? `${safeRoom}/thumbs/${id}.jpg` : null;
  await Promise.all([
    sbStoragePut(path, mainBlob, String(mainBlob.type || file.type || '').split(';')[0].trim() || undefined),
    thumb ? sbStoragePut(thumb, thumbBlob, 'image/jpeg') : Promise.resolve()
  ]);
  return { url: path, thumb, mime: file.type, size: file.size };
}
async function uploadPending(file, type) {
  if (!state.compose) return;
  if (state.compose.preview) { try { URL.revokeObjectURL(state.compose.preview); } catch {} }
  state.compose.preview = URL.createObjectURL(file);
  paintCompose(); // instant local preview while the upload runs in the background
  if (type === 'voice' && !state.compose.duration) {
    const m = await measureAudioSeconds(file).catch(() => null);
    if (m && state.compose) state.compose.duration = Math.max(1, Math.round(m));
  }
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
    if (!state.compose) return;
    state.compose.media = d.url; state.compose.mediaThumb = d.thumb || null; state.compose.mediaType = mediaType; state.compose.mime = d.mime;
    paintCompose();
    toast('Uploaded ✔');
  } catch (e) { errbar('Upload failed: ' + e.message); }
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
    const payload = { type: c.tab, from: ME(), text, happened_on };
    try { const res = await api('POST', '/api/items', payload); if (res && res.item) mergeItems([res.item], 'merge'); saveCache(); closeCompose(); if (state.view === 'chat') pendingChatBottom = true; renderCurrent(); toast('Saved 💗'); if (c.tab === 'message') notifyPush('message'); }
    catch (e) { enqueueItem(payload); closeCompose(); toast('No signal — will save when you are back 📴'); }
  } else {
    if (!c.media) { errbar('Add a ' + c.tab + ' first'); return; }
    const caption = (($('cCap') && $('cCap').value) || '').trim();
    const payload = {
      type: c.tab, from: ME(), caption,
      media: c.media, thumb: c.mediaThumb || null, mediaType: c.mediaType, mime: c.mime, duration: c.duration || null, happened_on
    };
    try {
      const res = await api('POST', '/api/items', payload);
      if (res && res.item) mergeItems([res.item], 'merge');
      saveCache();
      closeCompose(); if (state.view === 'chat') pendingChatBottom = true; renderCurrent(); toast('Shared 💗'); notifyPush(c.tab);
      collectAndSign().then(n => { if (n > 0) renderCurrent(); }).catch(() => {});
    } catch (e) { enqueueItem(payload); closeCompose(); toast('No signal — will share when you are back 📴'); }
  }
}

/* ── viewer ─────────────────────────────────────────────── */
function openViewerById(id) { const it = state.items.find(i => i.id === id); if (it) openViewer(it); }
let viewerItem = null;
function openViewer(it) {
  viewerItem = it;
  const stage = $('viewerStage'); stage.innerHTML = '';
  const wrap = elFrom(`<div style="display:flex;flex-direction:column;align-items:center;gap:12px"></div>`);
  if (it.type === 'video') wrap.appendChild(elFrom(`<video src="${esc(mediaUrlOf(it.media))}" controls autoplay style="max-width:100%"></video>`));
  else if (it.type === 'voice') wrap.appendChild(elFrom(`<audio src="${esc(mediaUrlOf(it.media))}" controls autoplay preload="metadata" style="width:min(90vw,420px)"></audio>`));
  else if (it.type === 'photo') wrap.appendChild(elFrom(`<img src="${esc(mediaUrlOf(it.media))}" alt="">`));
  else wrap.appendChild(elFrom(`<div class="card" style="max-width:420px;white-space:pre-wrap;font-size:15px;line-height:1.5">${esc(it.text || it.caption || '')}</div>`));
  const cap = (it.caption || '').trim();
  if (cap && it.type !== 'note' && it.type !== 'message') wrap.appendChild(elFrom(`<div class="viewer-cap">${esc(cap)}</div>`));
  stage.appendChild(wrap);
  const fvBtn = $('viewerFav'); if (fvBtn) fvBtn.textContent = it.fav ? '⭐' : '☆';
  const edBtn = $('viewerEdit'); if (edBtn) edBtn.hidden = !(it.from === ME() && ['photo', 'video', 'voice'].includes(it.type));
  const delBtn = $('viewerDel'); if (delBtn) delBtn.hidden = it.from !== ME();
  $('viewer').hidden = false;
  lhPushOverlay('viewer');
}
function closeViewer() { $('viewer').hidden = true; lhPopOverlay('viewer'); }
$('viewerX').onclick = closeViewer;
$('viewerFav').onclick = () => { const it = viewerItem; if (it) toggleFav(it); };
$('viewerDel').onclick = async () => { const it = viewerItem; if (it && await delItem(it.id)) closeViewer(); };
$('viewerEdit').onclick = () => { const it = viewerItem; if (it) editCaptionOf(it); };
$('viewerShare').onclick = async () => {
  const it = viewerItem; if (!it) return;
  try {
    if (navigator.share) await navigator.share({ title: 'Babiii 💗', text: it.caption || it.text || '', url: location.href.split('#')[0] + '#item=' + it.id });
    else if (navigator.clipboard) { await navigator.clipboard.writeText(it.media || location.href); toast('Link copied 🔗'); }
    else toast('Sharing is not supported here 💔');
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

async function delItem(id) {
  if (!(await lhConfirm('Delete this? Unsend it for both of you 💌', { okText: 'Unsend 🗑', danger: true }))) return false;
  const it = state.items.find(i => i.id === id);
  try {
    await api('DELETE', '/api/items/' + id);
    state.items = state.items.filter(i => i.id !== id);
    knownItemIds.delete(id);
    saveCache();
    renderCurrent();
    toast('Unsend done 💌');
    if (it && useSupabase) deleteMediaFiles(it).catch(() => {});
    return true;
  } catch (e) { errbar(e.message); return false; }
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
  if (!('Notification' in window)) return 'not supported on this browser 💔';
  if (Notification.permission === 'granted') return 'on 🔔 — tap to re-link, or test below';
  if (Notification.permission === 'denied') return 'blocked in browser settings ⚙️';
  return 'tap to get pinged when she/he writes 💗';
}
async function subscribePush() {
  if (!useSupabase) { toast('Notifications work in the hosted Babiii app 💌'); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { toast('Push is not supported on this browser 💔'); return; }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast(perm === 'denied' ? 'Blocked 🔕 — tap the ⋮ menu → Site settings → Notifications to allow' : 'Notifications not allowed 🔕'); renderMore(); return; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    await sbFetch('subscriptions?on_conflict=endpoint', { method: 'POST', body: { room_code: state.room, who: ME(), endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, prefer: 'resolution=merge-duplicates' });
    toast('Notifications on 🔔');
    notifyPush('test'); // immediately proves alerts reach this phone
  } catch (e) { errbar('Could not enable notifications: ' + e.message); }
  renderMore();
}
async function ensurePushQuiet() {
  try {
    if (!useSupabase || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    await sbFetch('subscriptions?on_conflict=endpoint', { method: 'POST', body: { room_code: state.room, who: ME(), endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, prefer: 'resolution=merge-duplicates' });
  } catch {}
}
function installApp() {
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall.userChoice.finally(() => { deferredInstall = null; }); return; }
  toast('If Babiii is not installed yet: tap your browser menu ⋮ → “Install app” — on iPhone: Share → Add to Home Screen 📲');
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
    if (btn) { btn.disabled = true; btn.textContent = 'Preparing backup… 💌'; }
    await ensureAllItemsLoaded().catch(() => {});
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
      if (!blob) { missing.push(full); return; }
      files.push({ name: full, data: await blobToU8(blob), date });
    };
    for (const it of state.items) {
      const dt = it.created_at ? new Date(it.created_at) : new Date();
      if (it.media) await addFile(it.media, 'media/', String(it.id).slice(0, 8), dt);
      if (it.thumb && it.thumb !== it.media) await addFile(it.thumb, 'media/', String(it.id).slice(0, 8) + '-thumb', dt);
    }
    const room = state.roomObj || {};
    const roomDate = room.createdAt ? new Date(room.createdAt) : new Date();
    if (room.avatarHim) await addFile(room.avatarHim, 'avatars/', 'him', roomDate);
    if (room.avatarHer) await addFile(room.avatarHer, 'avatars/', 'her', roomDate);
    const data = { exportedAt: new Date().toISOString(), app: 'Babiii', version: APP_VERSION, room: state.roomObj, items: state.items, moods: state.moods, plans: state.plans, missingFiles: missing };
    const readme = [
      'Babiii backup — ' + new Date().toISOString(),
      '',
      'lovehub-data.json  every message, photo, video, voice note, love note,',
      '                   mood and plan as data (photo/video files live in media/).',
      'media/             the actual photo, video and voice files.',
      'avatars/           profile photos.',
      '',
      missing.length ? ('Files that could not be downloaded this time (' + missing.length + '):\n' + missing.join('\n')) : 'All files downloaded successfully.',
      '',
      'Made with Babiii 💗'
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
    toast(`Backup ready 💾 ${files.length} files${missing.length ? ' (' + missing.length + ' missing)' : ''}`);
  } catch (e) { errbar('Backup failed: ' + e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = origLabel || '⬇ Backup (.zip)'; } }
}

function closeModalSheet() { $('modal').hidden = true; $('modalMask').hidden = true; lhPopOverlay('search'); }
function openSearch() {
  const m = $('modal');
  m.innerHTML = `<div class="sheet-head"><h2>🔍 Search memories</h2><button class="x" id="searchX" aria-label="Close">✕</button></div>
    <div class="search-box"><input id="searchInput" type="search" placeholder="Search messages, photos, notes…" autocomplete="off"></div>
    <div class="search-results" id="searchResults"><p class="muted center" style="padding:16px">Type to search everything 💗</p></div>`;
  $('modalMask').hidden = false; m.hidden = false;
  $('searchX').onclick = closeModalSheet;
  const inp = $('searchInput');
  inp.addEventListener('input', () => paintSearchResults(inp.value.trim().toLowerCase()));
  if (!state.itemsComplete) {
    $('searchResults').innerHTML = '<p class="muted center" style="padding:16px">Loading older memories… 💗</p>';
    ensureAllItemsLoaded().then(() => paintSearchResults(inp.value.trim().toLowerCase())).catch(() => paintSearchResults(inp.value.trim().toLowerCase()));
  }
  setTimeout(() => inp.focus(), 80);
  lhPushOverlay('search');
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
  if (v === 'chat') { pendingChatBottom = true; localStorage.setItem(CHAT_SEEN_KEY, String(Date.now())); paintChatBadge(); markSeen(); }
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
    else if (kind === 'dlg') closeLhDialog(null, true);
  }
  if (st && st.lhOverlay) return; // forward onto a spent overlay entry: nothing to reopen
  const v = st && ['home', 'timeline', 'chat', 'more'].includes(st.lhView) ? st.lhView : 'home';
  const sub = v === 'more' ? (st.lhSub || null) : null;
  lhCurrentEntry = { v, sub };
  lhApplyView(v, sub);
});

boot();
