/* =========================================================================
   THE SIGN-IN and the locked display by the bed (login.html).

   The page Kacey shows before anybody is signed in (core/auth.js). A computer
   and a phone get the password; the kiosk (?kiosk=1 in the address it came
   from, on kaceybody itself) gets the time and, after a tap, the PIN. The
   locked display knows nothing: it asks every 3 s whether a phone has unlocked
   it, and whether the morning would start now — then it plays a chime.
   ========================================================================= */

import { PLACE, themeAt } from './core/sun.js';

var $ = function (id) { return document.getElementById(id); };

/* Where to go afterwards: a path of this site and nothing else. */
var next = (function () {
  var raw = new URLSearchParams(location.search).get('next') || '/';
  try {
    var u = new URL(raw, location.origin);
    if (u.origin !== location.origin || u.pathname === '/login') return '/';
    return u.pathname + u.search + (u.hash || location.hash);
  } catch (e) { return '/'; }
})();
var kiosk = /[?&]kiosk=1\b/.test(next);
var native = window.KaceyNative || null;
var state = null, waitUntil = 0, waitTimer = 0;

function go() { location.replace(next); }

function post(url, body) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { b.ok = r.ok && b.ok; return b; }); })
    .catch(function () { return { ok: false, error: 'Kacey teď neodpovídá. Zkus to za chvíli.' }; });
}

function clock(s) { return s >= 60 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : s + ' s'; }

/* After several wrong tries the server makes everybody wait a little; count it down. */
function hold(seconds) {
  waitUntil = seconds ? Date.now() + seconds * 1000 : 0;
  clearInterval(waitTimer);
  if (!seconds) return paintWait();
  waitTimer = setInterval(paintWait, 500);
  paintWait();
}
function paintWait() {
  var left = Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000));
  var held = waitUntil > 0;
  $('go').disabled = left > 0;
  Array.prototype.forEach.call($('keys').children, function (b) { b.disabled = left > 0; });
  if (left) $('say').textContent = $('pinSay').textContent = 'Další pokus za ' + clock(left) + '.';
  else if (held) { waitUntil = 0; clearInterval(waitTimer); $('say').textContent = $('pinSay').textContent = ''; }
}

function show(id) {
  ['signin', 'broken', 'lock'].forEach(function (x) { $(x).hidden = x !== id; });
}

/* The look by the sun, as everywhere (ui/theme.js). The place of the weather is
   not told before the sign-in, so it is the default one: minutes of difference. */
function paintLook() {
  if (/[?&]theme=(day|evening)\b/.test(location.search)) return;
  var mode = null;
  try { mode = localStorage.getItem('kacey.theme'); } catch (e) { /* private mode */ }
  document.documentElement.setAttribute('data-theme', themeAt(Date.now(), mode || 'auto', PLACE).theme);
}
paintLook();
setInterval(paintLook, 60000);

/* ---- the password ---------------------------------------------------------- */

function deviceName() {
  var ua = navigator.userAgent;
  if (native) return 'Telefon (aplikace Kacey)';
  var os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'počítač';
  var br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Prohlížeč';
  return br + ', ' + os;
}

$('form').addEventListener('submit', function (ev) {
  ev.preventDefault();
  if (waitUntil > Date.now()) return;
  if (!$('password').value) { $('say').textContent = 'Zadej heslo.'; $('password').focus(); return; }
  $('go').disabled = true;
  $('say').textContent = '';
  post('/api/auth/login', { password: $('password').value, name: deviceName(), kind: native && native.setRelayKey ? 'phone' : 'browser', kiosk: kiosk && state && state.local === true })
    .then(function (b) {
      $('go').disabled = false;
      if (b.ok) {
        // The phone app passes notifications on with a key of its own, also while it is locked.
        if (b.relay && native && native.setRelayKey) native.setRelayKey(b.relay);
        return go();
      }
      $('password').select();
      $('say').textContent = b.error || 'Přihlášení se nepovedlo.';
      if (b.wait) hold(b.wait);
    });
});

/* ---- the locked display ------------------------------------------------------ */

var typed = '', idle = 0, touched = 0, rang = 0;
var DOTS = 6, LONGEST = 12;

function paintClock() {
  var d = new Date();
  $('time').textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  $('date').textContent = d.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' });
}
function paintDots() {
  $('dots').textContent = '';
  for (var i = 0; i < Math.max(DOTS, typed.length); i++) {
    var dot = document.createElement('i');
    if (i >= typed.length) dot.className = 'is-empty';
    $('dots').appendChild(dot);
  }
  $('dots').setAttribute('aria-label', 'Zadáno číslic: ' + typed.length);
}
function openPin(on) {
  $('pin').hidden = !on;
  $('lock').classList.toggle('is-open', on);
  typed = '';
  paintDots();
  if (!waitUntil) $('pinSay').textContent = '';
  stay();
}
/* Nobody is typing any more: back to the time alone. */
function stay() { clearTimeout(idle); idle = setTimeout(function () { if (!$('pin').hidden) openPin(false); }, 30000); }

function press(k) {
  if (waitUntil > Date.now()) return;
  stay();
  $('pinSay').textContent = '';
  if (k === 'del') typed = typed.slice(0, -1);
  else if (k === 'ok') return sendPin();
  else if (typed.length < LONGEST) typed += k;
  paintDots();
}
function sendPin() {
  if (typed.length < DOTS) { $('pinSay').textContent = 'PIN má aspoň 6 číslic.'; return; }
  var pin = typed;
  typed = '';
  paintDots();
  post('/api/auth/pin', { pin: pin }).then(function (b) {
    if (b.ok) return go();
    $('pinSay').textContent = b.error || 'Nepovedlo se to.';
    if (b.wait) hold(b.wait);
  });
}

function buildKeys() {
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = k === 'del' ? 'Smazat' : k === 'ok' ? 'OK' : k;
    if (k === 'del' || k === 'ok') b.className = 'is-word' + (k === 'ok' ? ' is-go' : '');
    if (k === 'ok') b.setAttribute('aria-label', 'Odemknout');
    b.addEventListener('click', function () { press(k); });
    $('keys').appendChild(b);
  });
}

/* A soft chime, two notes, for a minute: the morning, without a word of it. */
function ring() {
  $('lock').classList.add('is-ringing');
  setTimeout(function () { $('lock').classList.remove('is-ringing'); }, 60000);
  try {
    var ac = new (window.AudioContext || window.webkitAudioContext)();
    for (var n = 0; n < 12; n++) {
      [659.3, 880].forEach(function (hz, i) {
        var at = ac.currentTime + n * 5 + i * 0.5, o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(Math.min(0.3, 0.05 + n * 0.03), at + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.4);
        o.connect(g); g.connect(ac.destination);
        o.start(at); o.stop(at + 1.5);
      });
    }
    setTimeout(function () { ac.close(); }, 65000);
  } catch (e) { /* no sound here; the word on the screen still blinks */ }
}

function startLock() {
  var id = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(12)), function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  buildKeys();
  paintDots();
  paintClock();
  setInterval(paintClock, 1000);
  setInterval(function () {
    fetch('/api/auth/wait?id=' + id, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
      if (!b) return;
      if (b.open) return go();
      if (b.chime && b.chime !== rang) { rang = b.chime; ring(); }
    }).catch(function () { /* Kacey restarts: keep the time on */ });
  }, 3000);

  $('face').addEventListener('click', function () { if (state.pin) openPin($('pin').hidden); else show('signin'); });
  $('toPassword').addEventListener('click', function () { show('signin'); $('password').focus(); });
  $('toPin').hidden = false;
  $('toPin').textContent = state.pin ? 'Zpátky na PIN' : 'Zpátky';
  $('toPin').addEventListener('click', function () { $('password').value = ''; show('lock'); });
  document.addEventListener('keydown', function (ev) {
    if ($('lock').hidden || !state.pin || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (/^\d$/.test(ev.key)) { if ($('pin').hidden) openPin(true); press(ev.key); }
    else if (ev.key === 'Backspace') press('del');
    else if (ev.key === 'Enter' && !$('pin').hidden && document.activeElement.tagName !== 'BUTTON') press('ok');
    else if (ev.key === 'Escape') openPin(false);
  });
  /* The panel sleeps by itself; a touch wakes it, or there would be nothing to type the PIN on. */
  ['pointerdown', 'pointermove', 'keydown'].forEach(function (type) {
    document.addEventListener(type, function () {
      if (Date.now() - touched < 10000) return;
      touched = Date.now();
      fetch('/api/auth/touch', { method: 'POST' }).catch(function () {});
    }, { passive: true });
  });
  show('lock');
}

/* ---- start --------------------------------------------------------------------- */

(function start() {
  fetch('/api/auth/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (s) {
    state = s;
    if (s.state === 'off' || s.signedIn) return go();
    if (s.state === 'broken') return show('broken');
    if (kiosk && s.local) startLock();
    else { show('signin'); $('password').focus(); }
    if (s.wait) hold(s.wait);
  }).catch(function () {
    show('signin');
    $('say').textContent = 'Kacey teď neodpovídá. Zkouším to znovu…';
    setTimeout(function () { location.reload(); }, 5000);
  });
})();
