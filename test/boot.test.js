'use strict';

/* Boot regression tests: simulate a returning phone opening LoveHub.
   The boot splash must ALWAYS clear — instantly from the phone cache,
   normally on a healthy network, via the 9s failsafe on a hanging network,
   and via boot-guard.js alone if app.js never runs. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const guardJs = fs.readFileSync(path.join(ROOT, 'public/boot-guard.js'), 'utf8');

const SAMPLE_ITEM = {
  id: '11111111-1111-4111-8111-111111111111', room: 'geahid-sheamir', type: 'message',
  from: 'her', text: 'hello from the test 💗', caption: '', media: null, mediaType: null,
  mime: null, duration: null, happened_on: '2026-12-30', reaction: {}, reply: null,
  thumb: null, created_at: Date.now() - 60000, updated_at: Date.now() - 60000
};

function restData(url) {
  if (url.includes('/rest/v1/rooms')) return [{ code: 'geahid-sheamir', start: '2025-05-10', name_him: 'Geahid', name_her: 'Sheamir', created_by: 'him', created_at: new Date().toISOString(), avatar_him: null, avatar_her: null }];
  if (url.includes('/rest/v1/items')) return [SAMPLE_ITEM];
  return [];
}

function makeWindow({ cache = false, fetchMode = 'ok', evalApp = true } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e.detail && e.detail.message || e.message || e)));
  vc.on('error', m => errors.push(String(m)));
  const dom = new JSDOM(html, {
    url: 'https://lovecount-one.vercel.app/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const w = dom.window;
  w.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  if (!w.AbortController && typeof AbortController !== 'undefined') w.AbortController = AbortController;
  w.fetch = url => {
    const u = String(url);
    if (fetchMode === 'hang' && (u.includes('/rest/v1/') || u.includes('/storage/v1/') || u.includes('/functions/v1/'))) {
      return new Promise(() => {});
    }
    const data = restData(u);
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data });
  };
  const ls = w.localStorage;
  ls.setItem('lh.room', 'geahid-sheamir');
  ls.setItem('lh.who', 'him');
  ls.setItem('lh.unlocked', '1');
  ls.setItem('lh.sbTokens', JSON.stringify({ access_token: 'test-access', refresh_token: 'test-refresh', exp: Date.now() + 3600000 }));
  if (cache) {
    ls.setItem('lh.cache.v1', JSON.stringify({
      roomObj: { code: 'geahid-sheamir', start: '2025-05-10', nameHim: 'Geahid', nameHer: 'Sheamir', avatarHim: null, avatarHer: null, createdBy: 'him' },
      items: [SAMPLE_ITEM], moods: [], plans: [], itemsComplete: true, ts: Date.now()
    }));
  }
  w.eval(guardJs);
  if (evalApp) w.eval(appJs);
  const relevantErrors = errors.filter(e => !/not implemented/i.test(e));
  return { w, errors: relevantErrors };
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${label}`);
}

test('boots instantly from phone cache while the network hangs', async () => {
  const { w, errors } = makeWindow({ cache: true, fetchMode: 'hang' });
  try {
    await waitFor(() => w.document.getElementById('bootSplash').hidden === true, 3000, 'splash to clear from cache');
    assert.equal(w.document.getElementById('app').hidden, false);
    assert.ok(w.document.getElementById('chatText'), 'chat (landing) should render from cache');
    assert.deepEqual(errors, []);
  } finally { w.close(); }
});

test('boots normally when the network is healthy', async () => {
  const { w, errors } = makeWindow({ cache: false, fetchMode: 'ok' });
  try {
    await waitFor(() => w.document.getElementById('bootSplash').hidden === true, 5000, 'splash to clear after loadAll');
    assert.equal(w.document.getElementById('app').hidden, false);
    assert.ok(w.document.getElementById('chatText'));
    assert.deepEqual(errors, []);
  } finally { w.close(); }
});

test('failsafe reveals the app when network hangs and there is no cache', async () => {
  const { w } = makeWindow({ cache: false, fetchMode: 'hang' });
  try {
    await waitFor(() => w.document.getElementById('bootSplash').hidden === true, 13000, 'failsafe to clear splash');
    assert.equal(w.document.getElementById('app').hidden, false);
  } finally { w.close(); }
});

test('boot guard alone reveals the app and offers recovery if app.js never runs', async () => {
  const { w } = makeWindow({ cache: false, fetchMode: 'ok', evalApp: false });
  try {
    await waitFor(() => w.document.getElementById('bootSplash').hidden === true, 11000, 'guard to reveal screen');
    await waitFor(() => !!w.document.getElementById('lhFixOverlay'), 16000, 'guard recovery overlay');
  } finally { w.close(); }
});
