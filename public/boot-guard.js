/* LoveHub boot guard — runs BEFORE app.js on purpose.
   If the main script fails to load/run (stale cache, old browser, update
   glitch), this tiny watchdog still:
   1. animates the splash progress bar so loading is visible,
   2. reveals the app after 9s instead of trapping the user forever,
   3. after 14s with no sign of the main app (__lhBooted), shows a one-tap
      "fix & reopen" recovery that clears the service-worker cache.
   It stops itself as soon as the real app has booted and hidden the splash. */
(function () {
  var LIMIT = 9000;
  var DEAD = 14000;
  var t0 = Date.now();

  function splash() { return document.getElementById('bootSplash'); }
  function booted() { try { return !!window.__lhBooted; } catch (e) { return false; } }

  function showFixOverlay() {
    if (document.getElementById('lhFixOverlay')) return;
    var wrap = document.createElement('div');
    wrap.id = 'lhFixOverlay';
    var heart = document.createElement('div');
    heart.className = 'lh-fix-heart';
    heart.textContent = '💔';
    var title = document.createElement('div');
    title.className = 'lh-fix-title';
    title.textContent = 'LoveHub got stuck while loading';
    var sub = document.createElement('div');
    sub.className = 'lh-fix-sub';
    sub.textContent = 'This can happen once after a big update. Tap below to clear the saved app files and reopen fresh — your memories on the server are safe 💗';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bs-fix-btn';
    btn.textContent = 'Tap to fix & reopen 💗';
    btn.onclick = function () {
      function go() { location.reload(); }
      try {
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.getRegistrations()
            .then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })
            .then(function () { return caches.keys(); })
            .then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })
            .then(go, go);
        } else { go(); }
      } catch (e) { go(); }
    };
    wrap.appendChild(heart); wrap.appendChild(title); wrap.appendChild(sub); wrap.appendChild(btn);
    document.body.appendChild(wrap);
  }

  function pinScreenUp() {
    var oc = document.getElementById('onboardCard');
    var app = document.getElementById('app');
    return !!(oc && app && app.hidden && getComputedStyle(oc).display !== 'none');
  }

  function tick() {
    var bs = splash();
    if (!bs) return;
    var isBooted = booted();
    var elapsed = Date.now() - t0;
    if (isBooted && bs.hidden) return; // real app owns the screen now
    if (!isBooted && elapsed >= DEAD) { showFixOverlay(); return; }
    if (pinScreenUp()) {           // PIN lock is the intended screen: reveal it
      if (!bs.hidden) bs.hidden = true;
      setTimeout(tick, 400);
      return;
    }
    if (bs.hidden) { setTimeout(tick, 400); return; } // already revealed; wait for boot/DEAD
    var f = document.getElementById('bsFill');
    if (f) {                        // creep toward 90% so the bar visibly moves
      var cur = parseFloat(f.style.width) || 0;
      var target = Math.min(90, Math.round((elapsed / LIMIT) * 90));
      if (target > cur) f.style.width = target + '%';
    }
    if (elapsed >= LIMIT) {         // never trap anyone again
      bs.hidden = true;
      if (!isBooted) {
        var eb = document.getElementById('errbar');
        if (eb) {
          eb.textContent = 'LoveHub took too long to load — tap “fix & reopen” when it appears 💔';
          eb.hidden = false;
          setTimeout(function () { eb.hidden = true; }, 9000);
        }
      }
      setTimeout(tick, 400);
      return;
    }
    setTimeout(tick, 200);
  }

  if (splash()) setTimeout(tick, 200);
  else document.addEventListener('DOMContentLoaded', function () { setTimeout(tick, 200); });
})();
