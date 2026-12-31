'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('syntax and shipped security contracts', () => {
  for (const file of ['public/app.js', 'public/boot-guard.js', 'public/sw.js', 'server/index.js', 'server/db.js', 'server/live.js']) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
  }

  const app = read('public/app.js');
  const css = read('public/styles.css');
  const manifest = read('public/manifest.webmanifest');
  const indexPage = read('public/index.html');
  assert.equal(app.includes('1005'), false, 'prod browser bundle must not contain the passcode');
  assert.equal(app.includes('PASSCODE'), false, 'prod browser bundle must not compare a client-side passcode');
  assert.match(app, /functions\/v1\/unlock/);
  assert.doesNotMatch(app, /object\/sign\/lovecount-media/, 'signed endpoint must not be called (bucket public, direct URLs)');
  assert.match(app, /lh\.outbox/);
  assert.match(app, /loadOlderItems/);
  assert.match(app, /fetchTimeout\(/, 'requests must be time-boxed');
  assert.match(app, /armSplashFailsafe/, 'boot splash needs a failsafe');
  assert.match(app, /collectAndSign\(\)\.then/, 'media signing must not block first render');
  assert.match(app, /setBootProgress\(/, 'splash progress milestones');
  assert.match(app, /__lhBooted/, 'app must signal boot-guard.js');
  assert.match(app, /loading="lazy"/, 'timeline/chat images must lazy-load');
  assert.match(app, /object\/public\//, 'media fallback URL for unsigned paths');
  assert.match(app, /APP_VERSION = 'v77'/);
  assert.match(app, /recent-rail/, 'home recent moments render as a polaroid rail');
  assert.match(app, /home-pair/, 'home mood + next plan sit as a pair');
  assert.match(app, /qotdSurprise/, 'question card gets a Surprise me action');
  assert.match(app, /chat-head2/, 'chat gets a couple header');
  assert.match(app, /media-card/, 'chat media renders as a photo card');
  assert.match(app, /tl-polaroid/, 'timeline photos render as polaroids');
  assert.match(app, /tlJumpFab/, 'timeline gets a month-jump button');
  assert.match(css, /recent-rail/, 'v58 home rail styles');
  assert.match(css, /tl-jump-fab/, 'v58 month jump styles');
  assert.match(app, /radialWrap/, 'fab opens a radial quick-capture fan');
  assert.match(app, /data-radial/, 'radial items pick a compose tab');
  assert.match(app, /lhPushOverlay\('radial'\)/, 'radial participates in system-back handling');
  assert.match(css, /radial-item/, 'v59 radial fan styles');
  assert.match(css, /v60 clean pastel purple/, 'v60 clean restyle must ship');
  assert.match(css, /#seasonFx \{ display: none/, 'v60 clears seasonal decoration');
  assert.match(read('.claude/skills/diagnosing-bugs/SKILL.md'), /feedback loop/i, 'agent skills must stay installed');
  assert.match(read('AGENTS.md'), /Release flow/, 'agent guide must stay installed');
  assert.match(app, /img load failed/, 'broken images must be logged for diagnostics');
  assert.match(app, /refreshInFlight/, 'token refresh must be single-flight');
  assert.match(app, /chatStickBottom/, 'chat must stick to newest message until reader scrolls up');
  assert.match(app, /pendingChatBottom/, 'opening chat must land on the newest message');
  assert.match(app, /fresh\.length && state\.view === 'chat'/, 'a fresh incoming message must jump the chat to the bottom');
  assert.match(app, /syncChatRows/, 'chat must patch rows in place, not rebuild (blink fix)');
  assert.match(app, /durFixed/, 'voice players must repair bogus recorded durations');
  assert.match(app, /measureAudioSeconds/, 'voice duration must be measured from the recording');
  assert.match(app, /homeMoods/, 'home must show both moods');
  assert.match(app, /class="countdown-card"/, 'home dates must sit in one full-width countdown card');
  assert.doesNotMatch(app, /glass-card|days-glass/, 'liquid glass removed - solid style restored');
  assert.match(app, /avatarHim: d\.thumb/, 'avatars must store the lightweight thumbnail');
  assert.match(app, /lhPushEntry/, 'navigation must push history for the system back button');
  assert.match(app, /popstate/, 'system back must walk the in-app stack');
  assert.doesNotMatch(app, /replaceState\(null/, 'goView must not replace history entries');
  assert.match(app, /av-init/, 'avatars need an initial-letter fallback');
  assert.match(app, /rasterizeBoth/, 'undecodable photos must convert or be refused, never stored broken');
  assert.match(app, /toggleFav/, 'favorites must be toggleable');
  assert.match(app, /Question of the day/, 'daily question card must exist');
  assert.match(app, /checkMonthsaryLocal/, 'monthsary local celebration must exist');
  assert.match(app, /zipStoreBlob/, 'backup must be a real zip archive');
  assert.match(app, /lhConfirm/, 'confirmations must use the themed dialog');
  assert.match(app, /lhPrompt/, 'text edits must use the themed dialog');
  assert.doesNotMatch(app, /(?<![A-Za-z_.])confirm\(/, 'no native confirm() dialogs');
  assert.doesNotMatch(app, /(?<![A-Za-z_.])prompt\(/, 'no native prompt() dialogs');
  assert.match(css, /lh-dlg/, 'themed dialog styles must ship');
  assert.match(css, /@keyframes bsDraw/, 'splash heart must draw itself');
  assert.match(css, /@keyframes bsFloat/, 'splash petals must float');
  assert.match(app, /syncKbVar/, 'keyboard inset must be tracked');
  assert.match(app, /kbPollBurst/, 'keyboard inset must keep re-measuring while the keyboard animates in');
  assert.match(css, /--kb/, 'sheets must ride above the keyboard');
  assert.match(manifest, /"name": "Babiii/, 'PWA install name must be Babiii');
  assert.match(indexPage, /<title>Babiii/, 'page title must be Babiii');
  assert.doesNotMatch(indexPage, /LoveHub/, 'no old brand name in the page');
  assert.match(app, /view-enter/, 'view transitions must exist');
  assert.match(app, /moodFaceSVG/, 'illustrated mood faces must exist');
  assert.match(app, /stk:heart/, 'sticker reactions must exist');
  assert.doesNotMatch(indexPage, /💬 Message/, 'compose tabs use icons, not emoji');
  assert.doesNotMatch(app, /[\u{1F300}-\u{1FAFF}]/u, 'no emoji glyphs left in app chrome');
  assert.doesNotMatch(indexPage, /[\u{1F300}-\u{1FAFF}]/u, 'no emoji glyphs left in the page');
  assert.match(app, /QOTD_MARK = '❓ Question of the day'/, 'QOTD data marker must stay intact');
  assert.match(app, /qotdDayStr/, 'daily question keyed to the Manila date (no UTC flip bug)');
  assert.match(app, /Ask your own/, 'ask-your-own question entry point must exist');
  assert.match(app, /lh\.askq::/, 'custom question storage marker must exist');
  assert.match(css, /qotd-ask/, 'ask button must be styled');
  assert.match(css, /\.dash-top/, 'dashboard top row must be styled');
  assert.match(app, /home-strip/, 'scrolling days strip must exist');
  assert.match(app, /dataset\.mf/, 'seasonal flowers month key must exist');
  assert.match(css, /data-mf="4"/, 'monthsary-month flower tint must ship');
  assert.match(app, /lh\.theme/, 'evening theme persistence must exist');
  assert.match(css, /lhShimmer/, 'paper loading shimmer must exist');
  assert.match(css, /data-theme="evening"/, 'evening keepsake theme must ship');
  assert.match(app, /home-greet/, 'time greeting must exist');
  assert.match(app, /otd-card|On this day/, 'on-this-day card must exist');
  assert.match(app, /chatUnreadCutoff/, 'new-messages ribbon cutoff must exist');
  assert.match(app, /setAppBadge/, 'app icon badge must exist');
  assert.match(app, /refreshOutboxPill/, 'offline queue pill must exist');
  assert.match(app, /tlGrid/, 'timeline grid toggle must exist');
  assert.match(app, /renderQotdArchive/, 'question archive must exist');
  assert.match(app, /renderNotify/, 'notifications health page must exist');
  assert.match(css, /mood-cal/, 'mood calendar must be styled');
  assert.match(css, /new-sep/, 'new messages ribbon must be styled');
  assert.match(app, /data-vspeed/, 'voice speed control must exist');
  assert.match(app, /isSealedLetter/, 'sealed letters must exist');
  assert.match(app, /restoreBackupFile/, 'backup restore must exist');
  assert.match(app, /loveStreak/, 'streak flower must exist');
  assert.match(app, /lh\.chatBg/, 'chat wallpaper must exist');
  assert.doesNotMatch(app, /findBar/, 'find in chat was removed in v50');
  assert.match(app, /celebratePlan/, 'plan celebration must exist');
  assert.match(app, /DATE_IDEAS/, 'date ideas must exist');
  assert.match(app, /mp-big/, 'compose picker art must be svg');
  assert.doesNotMatch(indexPage, /data-ctab="video"/, 'video sending must be removed');
  assert.match(app, /function vidTileHtml/, 'videos render as poster tiles');
  assert.match(app, /videoPosterBlob/, 'video posters captured at upload');
  assert.match(app, /XMLHttpRequest/, 'uploads report progress via XHR');
  assert.doesNotMatch(app, /<video[^>]*preload="metadata"[^>]*data-open/, 'no inline videos in lists');
  assert.match(app, /fixBrokenImgs/, 'tiles must convert back to real images');
  assert.match(app, /imgPlaceholder/, 'broken images become placeholder tiles');
  assert.match(app, /repairPlaceholders/, 'stuck photo tiles must be healed by the sweeper');
  assert.doesNotMatch(app, /if \(signedMap\[p\]\) return signedMap\[p\]/, 'media URLs must be direct public URLs, never signed preferences');
  assert.match(app, /img\.src = publicObjectUrl\(el\.dataset\.mp\)/, 'tiles must convert back via direct public URLs');
  assert.match(app, /data-mp="\$\{esc\(mediaPathOf\(it\.media\)\)\}"/, 'viewer photo must carry data-mp for healing');
  assert.match(app, /delete signedMap/, 'failed media paths must be evicted from the retired signed cache');
  assert.match(app, /lh\.signedMap\.v1/, 'legacy signed cache load must stay inert and harmless');
  assert.match(css, /\.toast \{ background: #fbe3e6/, 'toast must be a blush keepsake note');
  assert.match(app, /contextmenu/, 'native long-press image menu must be suppressed');
  assert.match(app, /swiping/, 'swipe-to-reply must exist');
  assert.match(app, /viewerDel/, 'viewer unsend must exist');
  assert.match(app, /waveHtml/, 'waveform player must exist');
  assert.match(app, /downloadPlanIcs/, 'ics export must exist');
  assert.match(app, /moodTwinsHtml/, 'mood twins must exist');
  assert.match(app, /spinRoulette/, 'roulette must exist');
  assert.match(app, /seasonalHeroArt/, 'seasonal hero art must exist');
  assert.match(app, /countdown-card/, 'home countdown card must exist');
  assert.match(app, /today-sheet/, 'home today sheet must exist');
  assert.match(app, /quickline/, 'home quickline must exist');
  assert.match(app, /scheduleDeletes/, 'undo delete must exist');
  assert.match(app, /isSchedPending/, 'scheduled messages must exist');
  assert.match(app, /setupPullRefresh/, 'pull-to-refresh must exist');
  assert.match(app, /renderDays/, 'memory calendar must exist');
  assert.match(app, /renderLists/, 'watch & wallet must exist');
  assert.match(app, /matchBoard/, 'memory match must exist');
  assert.match(app, /duelTarget/, 'caption duel must exist');
  assert.match(app, /setupAutoLock/, 'auto-lock must exist');
  assert.match(app, /printYearbook/, 'print yearbook must exist');
  assert.match(app, /sanitizeRepeat/, 'recurring plans must exist');
  assert.match(app, /isOwLetter/, 'open-when letters must exist');
  assert.match(app, /liveSub/, 'push must re-link stale subscriptions');
  assert.match(app, /data-pollvote/, 'chat polls must exist');
  assert.match(app, /renderGamesPage/, 'games page must exist');
  assert.match(app, /data-delitem/, 'timeline unsend must exist');
  assert.match(app, /notifyPush\('test'\)/, 'enabling push must self-test');
  assert.match(app, /ResizeObserver/, 'chat must re-pin while photos/videos settle');
  assert.match(app, /tmp-/, 'chat send must be optimistic');

  const indexHtml = read('public/index.html');
  assert.ok(indexHtml.indexOf('boot-guard.js') > -1 && indexHtml.indexOf('boot-guard.js') < indexHtml.indexOf('app.js'), 'boot-guard must load before app.js');
  assert.match(indexHtml, /id="bsFill"/);
  assert.match(indexHtml, /id="bsStatus"/);
  assert.match(read('public/boot-guard.js'), /lhFixOverlay/);

  const sw = read('public/sw.js');
  assert.match(sw, /babiii-v77/);
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /addEventListener\('notificationclick'/);

  const vercel = JSON.parse(read('vercel.json'));
  const headerKeys = vercel.headers.flatMap(entry => entry.headers.map(h => h.key));
  for (const key of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy']) {
    assert.ok(headerKeys.includes(key), `missing security header ${key}`);
  }

  const migration = read('supabase/migrations/20261230030000_secure_sessions_push_seen.sql');
  for (const needle of ['app_secrets', 'subscriptions', 'seen_at', 'avatar_him', 'thumb', 'lovehub auth all', 'public = false']) {
    assert.ok(migration.includes(needle), `migration missing ${needle}`);
  }
  assert.match(migration, /drop policy if exists "lovecount anon all"/);
});

let server;
let base;
let room;
const pin = process.env.LOVE_PIN || '1005';

async function api(method, pathname, body) {
  const res = await fetch(base + pathname, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function waitForServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/items?room=__health__`, { signal: AbortSignal.timeout(1000) });
      if (res.status === 400 || res.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error('local server did not start');
}

before(async () => {
  const port = 30000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  room = `test${process.pid}${Date.now()}`.slice(0, 40);
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), LOVE_PIN: pin },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitForServer();
});

after(() => {
  if (server && !server.killed) server.kill('SIGTERM');
});

test('local unlock, avatars, paging, single item, edit stamps and seen receipts', async () => {
  const wrong = await api('POST', '/api/unlock', { pin: '0000', who: 'him', room });
  assert.equal(wrong.status, 401);

  const right = await api('POST', '/api/unlock', { pin, who: 'him', room });
  assert.equal(right.status, 200);
  assert.equal(right.data.ok, true);

  const createdRoom = await api('POST', '/api/room', {
    code: room,
    who: 'him',
    name: 'Test Him',
    partner: 'Test Her',
    start: '2025-05-10',
    avatarHim: `${room}/avatars/him.jpg`,
    avatarHer: `${room}/avatars/her.jpg`
  });
  assert.equal(createdRoom.status, 200);
  assert.equal(createdRoom.data.room.avatarHim, `${room}/avatars/him.jpg`);
  assert.equal(createdRoom.data.room.avatarHer, `${room}/avatars/her.jpg`);

  const items = [];
  for (const [i, text] of ['first', 'second', 'third'].entries()) {
    const created = await api('POST', `/api/items?room=${encodeURIComponent(room)}`, {
      type: 'message',
      from: i === 1 ? 'her' : 'him',
      text,
      thumb: `${room}/thumbs/${i}.jpg`,
      happened_on: '2026-12-30'
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.item.thumb, `${room}/thumbs/${i}.jpg`);
    assert.ok(created.data.item.created_at);
    assert.ok(created.data.item.updated_at >= created.data.item.created_at);
    items.push(created.data.item);
    await sleep(8);
  }

  const firstPage = await api('GET', `/api/items?room=${encodeURIComponent(room)}&limit=2`);
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.data.items.length, 2);
  assert.equal(firstPage.data.hasMore, true);
  assert.equal(firstPage.data.items[0].text, 'third');

  const oldestInFirstPage = firstPage.data.items[firstPage.data.items.length - 1];
  const older = await api('GET', `/api/items?room=${encodeURIComponent(room)}&limit=2&before=${encodeURIComponent(new Date(oldestInFirstPage.created_at + 1).toISOString())}`);
  assert.equal(older.status, 200);
  assert.ok(older.data.items.some(i => i.id === items[0].id), 'before cursor should reach the oldest item');

  const since = await api('GET', `/api/items?room=${encodeURIComponent(room)}&since=${items[2].updated_at}`);
  assert.ok(since.data.items.some(i => i.id === items[2].id));

  const single = await api('GET', `/api/items/${items[1].id}?room=${encodeURIComponent(room)}`);
  assert.equal(single.status, 200);
  assert.equal(single.data.item.text, 'second');

  await sleep(8);
  const patched = await api('PATCH', `/api/items/${items[1].id}?room=${encodeURIComponent(room)}`, {
    text: 'second (edited)',
    reaction: { him: '❤️' }
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.item.text, 'second (edited)');
  assert.ok(patched.data.item.updated_at > items[1].updated_at);

  const seenTs = patched.data.item.updated_at;
  const seen = await api('POST', `/api/seen?room=${encodeURIComponent(room)}`, { who: 'her', ts: seenTs });
  assert.equal(seen.status, 200);
  assert.equal(seen.data.seen.her, seenTs);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const stream = await fetch(`${base}/api/stream?room=${encodeURIComponent(room)}&who=him`, { signal: controller.signal });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let received = '';
    while (!received.includes(String(seenTs)) && received.length < 20000) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
    assert.match(received, /"seen"\s*:\s*\{[^}]*"her"\s*:/);
    assert.ok(received.includes(String(seenTs)), 'SSE presence should carry the seen timestamp');
    await reader.cancel().catch(() => {});
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
});
