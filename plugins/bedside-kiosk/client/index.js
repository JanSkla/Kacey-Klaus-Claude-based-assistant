/* =========================================================================
   bedside-kiosk — client. (Kacey 1: public/js/ui/screenlock.js + the
   #screenLock button in public/index.html; the Controller's "Druhý monitor"
   group in public/js/views/controller.js.)

     chip   bedside-kiosk.lock      the square screen-lock button
     group  bedside-kiosk.monitor   the screen lock and the second monitor
                                    (Moonlight), in Nastavení and in Pluginy

   The lock's state lives on the server (core screen service,
   /api/screen/lock); every change comes back as the core `screen_lock`
   frame, which protocol.js puts on the client bus.
   ========================================================================= */

import { el, fill, say } from '/js/sdk/kit.js';
import { lockSvg, lockLabels, lockView, monitorView } from './monitor.js';

export default function register(k) {
  /* ---- the screen lock (header chip) ---------------------------------- */
  var locked = false;
  var btn = null;
  var monitor = null;          // GET /api/monitor, or null before the first answer
  var busy = null;             // 'on' / 'off' while a toggle is in flight
  var hosts = [];              // Nastavení and the plugin's window may both show it
  var poll = 0;

  function render() {
    paint();
    if (!btn) return;
    var l = lockLabels(locked);
    btn.setAttribute('aria-pressed', String(locked));
    btn.setAttribute('aria-label', l.aria);
    btn.title = l.title;
    /* `hidden` is an HTML attribute — an SVG group is switched by display. */
    btn.querySelector('#screenLockOpen').style.display = locked ? 'none' : '';
    btn.querySelector('#screenLockShut').style.display = locked ? '' : 'none';
  }

  function read() {
    fetch('/api/screen/lock').then(function (r) { return r.json(); })
      .then(function (d) { locked = !!d.lock; render(); })
      .catch(function () { /* the button stays as it is */ });
  }

  function setLock(on) {
    locked = on;                     // answer the press at once, confirm below
    render();
    fetch('/api/screen/lock', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: on })
    }).then(function (r) { return r.json(); })
      .then(function (d) { locked = !!d.lock; render(); })
      .catch(function () { read(); });
  }

  /* protocol.js puts the core screen_lock frame on the client bus. */
  k.events.on('screen_lock', function (msg) { locked = !!(msg && msg.on); render(); });

  k.headerChip({
    id: 'lock', order: 90,
    mount: function (node) {
      btn = el('button.iconbtn#screenLock', { type: 'button', 'aria-pressed': 'false',
        onclick: function () { setLock(!locked); } });
      btn.innerHTML = lockSvg();
      node.appendChild(btn);
      render();
      read();
    },
    unmount: function () { btn = null; }
  });

  /* ---- the second monitor (settings group) ----------------------------- */

  function paint() {
    hosts = hosts.filter(function (h) { return h.isConnected; });
    hosts.forEach(function (h) {
      fill(h, [lockView(k.ui, locked, setLock)].concat(monitorView(k.ui, monitor, busy, function (on) { setMonitor(on); })));
    });
  }

  function load() {
    return fetch('/api/monitor').then(function (r) { return r.json(); })
      .then(function (d) { monitor = d; paint(); })
      .catch(function () { /* offline: keep the last answer */ });
  }

  function setMonitor(on) {
    busy = on ? 'on' : 'off';
    paint();
    fetch('/api/monitor', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: on })
    }).then(function (r) { return r.json(); }).then(function (d) {
      monitor = d;
      if (d.error) say(d.error);
      else say(on ? 'Druhý monitor zapnutý, obrazovka u postele teď patří počítači.' : 'Druhý monitor vypnutý, zpátky je Kacey.');
    }).catch(function (e) { say('Druhý monitor nejde přepnout: ' + e.message); })
      .then(function () { busy = null; paint(); });
  }

  k.events.on('bedside-kiosk.monitor', function (s) { if (s && !busy) { monitor = s; paint(); } });

  k.settingsGroup({
    id: 'monitor',
    mount: function (host) {
      hosts.push(host);
      paint();
      load();
      /* The kiosk is hidden behind Moonlight while it runs, so this is mostly
         read from another screen: polled while the group can be seen. */
      if (!poll) poll = setInterval(function () {
        if (!hosts.length) { clearInterval(poll); poll = 0; return; }
        if (!busy && hosts.some(function (h) { return h.offsetParent; })) load();
      }, 5000);
    },
    unmount: function (host) {
      hosts = hosts.filter(function (h) { return h !== host; });
      if (!hosts.length) { clearInterval(poll); poll = 0; }
    }
  });
}
