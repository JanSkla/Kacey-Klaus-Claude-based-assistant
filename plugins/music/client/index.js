/* =========================================================================
   music — client. (Kacey 1: public/js/views/miniplayer.js, the #mini markup
   and #visualOverlay in public/index.html, the .mini/.visualover rules in
   styles.css, the Controller's "Hudba — Spotify" source switch.)

     chip      music.mini   the header mini player (desktop; the phone hides it)
     block     music.now    "Hraje": what plays, Pauza/Hrát, Otevřít (new)
     takeover  music.vinyl  nowplayingd's visual over the kiosk page; holds the
                            screen lit (POST /api/screen/vinyl every 30 s)
     group     music        Hudba — Spotify (showPlayer) + ztlumení (duckPercent)

   Data: GET /p/music/status at start, then the `music.status` frame.
   ========================================================================= */

import { el, fill, ui, KIOSK } from '/js/sdk/kit.js';
import { createMiniPlayer } from './miniplayer.js';

var HOLD_EVERY_MS = 30000;

export default function register(k) {
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = k.base + 'view.css';
  link.setAttribute('data-plugin', k.id);
  document.head.appendChild(link);
  k.onDispose(function () { if (link.parentNode) link.parentNode.removeChild(link); });

  var port = 8081;
  var settings = { showPlayer: true, duckPercent: 20 };
  var visualUrl = function () { return location.protocol + '//' + (location.hostname || 'localhost') + ':' + port; };

  /* ---- the vinyl on the whole screen ------------------------------------
     The kiosk has no tabs (cage 0.2 crashes on a second window): the visual
     is a takeover over the page. Elsewhere it is a tab of its own. While it
     is up the bedside screen stays lit, said again every 30 s so a page that
     goes away stops holding by itself (the hold expires after 90 s). */
  var frame = null, holdTimer = 0;
  function sendHold(on) {
    k.api('vinyl', { method: 'POST', body: { on: on } }).catch(function () { /* Kacey away */ });
  }
  function openVisual() {
    if (KIOSK && k.takeovers.show('vinyl')) return;
    window.open(visualUrl(), 'kacey-vinyl');
  }
  k.takeover({
    id: 'vinyl', priority: 10, roles: ['kiosk'],
    mount: function (node) {
      frame = el('iframe.visualover__frame#visualFrame', { title: 'Hudba' });
      node.appendChild(el('div.visualover#visualOverlay', [frame]));
    },
    enter: function () {
      frame.src = visualUrl() + '/';
      sendHold(true);
      clearInterval(holdTimer);
      holdTimer = setInterval(function () { sendHold(true); }, HOLD_EVERY_MS);
    },
    leave: function () {
      if (frame) frame.removeAttribute('src');   // stop drawing a record nobody sees
      clearInterval(holdTimer);
      holdTimer = 0;
      sendHold(false);
    },
    unmount: function () { frame = null; }
  });
  function onMessage(ev) {
    if (ev.origin !== visualUrl() || !ev.data) return;
    if (ev.data.type === 'kacey-close-visual' || ev.data.type === 'kacey:close-visual' || ev.data === 'kacey:close-visual') {
      k.takeovers.hide('vinyl');
    }
  }
  window.addEventListener('message', onMessage);
  k.onDispose(function () {
    window.removeEventListener('message', onMessage);
    if (holdTimer) { clearInterval(holdTimer); sendHold(false); }
  });

  /* ---- the header mini player ------------------------------------------ */
  var mini = createMiniPlayer(k, {
    duck: function () { return settings.duckPercent; },
    openVisual: openVisual
  });
  k.headerChip({
    id: 'mini', order: 10,
    mount: function (node) { mini.mount(node); },
    unmount: function () { mini.unmount(); }
  });

  /* ---- the "Hraje" block ------------------------------------------------- */
  var blocks = new Set();
  function paintBlock(host) {
    var st = mini.status, track = st && st.track;
    var title = !mini.show ? 'Přehrávač je vypnutý' : track ? (track.title || 'Neznámá skladba') : 'Nic nehraje';
    var meta = !mini.show ? 'zapneš ho v Pluginech u Hudby' : track ? (track.artist || '') : (st ? 'kaceybody' : 'přehrávač neodpovídá');
    var on = mini.show && track;
    ui.card({
      host: host, data: { plugin: 'music' }, title: 'Hraje', bare: true,
      action: on ? [{ label: st.playing ? 'Pauza' : 'Hrát', onClick: function () { mini.toggle(); } },
        { label: 'Dál', onClick: function () { mini.action('next'); } }] : null,
      body: el('div.lines', ui.row({ title: title, meta: meta, trailing: on ? (st.playing ? 'hraje' : 'pozastaveno') : null, onClick: mini.show ? mini.open : null }))
    });
  }
  k.block({
    id: 'now',
    mount: function (host) { blocks.add(host); paintBlock(host); },
    unmount: function (host) { blocks.delete(host); }
  });
  mini.onRender(function () { blocks.forEach(paintBlock); });

  /* ---- settings: Hudba — Spotify, ztlumení ------------------------------ */
  function putSettings(values) {
    return k.api.json('/api/plugins/' + encodeURIComponent(k.id) + '/settings', { method: 'PUT', body: { values: values } })
      .then(function (b) { if (b && b.ok && b.values) settings = b.values; })
      .catch(function () { k.ui.toast('Nastavení hudby se neuložilo.'); });
  }
  k.settingsGroup({
    id: 'music',
    mount: function (host) {
      function draw() {
        fill(host, el('div.lines', [
          ui.setting({ title: 'Přehrávač v horní liště', meta: 'co hraje na Spotify, barvy obalu jdou do světel',
            control: ui['switch']({ on: settings.showPlayer !== false, label: 'Přehrávač v horní liště', onChange: function (on) { return putSettings({ showPlayer: on }); } }) }),
          ui.setting({ title: 'Když Kacey poslouchá', meta: 'hudba se ztlumí na',
            control: ui.slider({ label: 'Hlasitost hudby, když Kacey poslouchá', min: 0, max: 100, step: 5, unit: '%', value: settings.duckPercent, onChange: function (n) { return putSettings({ duckPercent: n }); } }) })
        ]));
      }
      k.api.json('/api/plugins/' + encodeURIComponent(k.id) + '/settings')
        .then(function (b) { if (b && b.ok && b.values) settings = b.values; })
        .catch(function () { /* defaults */ })
        .then(draw);
    }
  });

  /* ---- data ------------------------------------------------------------- */
  k.api.json('status').then(function (b) {
    if (!b || !b.ok) return;
    if (b.port) port = b.port;
    mini.set({ show: b.show, status: b.status });
  }).catch(function () { mini.set({ status: null }); });
  k.on('music.status', function (f) { mini.set({ show: f.show, status: f.status }); });
}
