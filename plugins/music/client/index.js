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

import { el, fill, KIOSK } from '/js/sdk/kit.js';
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
    visualUrl: visualUrl,
    inline: function () { return KIOSK; },
    openVisual: openVisual
  });
  var html = fetch(k.base + 'mini.html').then(function (r) { return r.text(); }).catch(function () { return ''; });
  k.headerChip({
    id: 'mini', order: 10,
    mount: function (node) {
      html.then(function (h) { if (h && k.alive()) mini.mount(node, h); });
    },
    unmount: function () { mini.unmount(); }
  });

  /* ---- the "Hraje" block ------------------------------------------------- */
  var blocks = new Set();
  function paintBlock(host) {
    var st = mini.status, track = st && st.track;
    var title = !mini.show ? 'Přehrávač je vypnutý' : track ? (track.title || 'Neznámá skladba') : 'Nic nehraje';
    var meta = !mini.show ? 'Pluginy → Hudba' : track ? (track.artist || '') : (st ? 'kaceybody' : 'přehrávač neodpovídá');
    var foot = el('div.musicnow__foot');
    if (mini.show && track) {
      foot.appendChild(el('button.btn.btn--sm', { type: 'button', onclick: function () { mini.toggle(); } }, st.playing ? 'Pauza' : 'Hrát'));
      foot.appendChild(el('button.btn.btn--sm', { type: 'button', onclick: function () { mini.action('next'); } }, 'Dál'));
    }
    if (mini.show) foot.appendChild(el('button.btn.btn--sm', { type: 'button', onclick: openVisual }, 'Otevřít'));
    fill(host, el('div.card', { 'data-plugin': 'music' }, [
      el('div.card__head', [el('span.card__title', 'Hraje'),
        el('span.card__meta', track ? (st.playing ? 'hraje' : 'pozastaveno') + (st.device ? ' · ' + st.device : '') : '')]),
      el('div.musicnow__body', [el('p.musicnow__title', title), el('span.muted-3', meta)]),
      foot
    ]));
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
        var box = el('input', { type: 'checkbox' });
        box.checked = settings.showPlayer !== false;
        box.addEventListener('change', function () { putSettings({ showPlayer: box.checked }).then(draw); });
        var pct = el('input.input', { type: 'number', min: '0', max: '100', step: '5', value: String(settings.duckPercent),
          'aria-label': 'Hlasitost hudby, když Kacey poslouchá (%)', style: 'width:72px' });
        pct.addEventListener('change', function () {
          var n = Math.max(0, Math.min(100, Math.round(Number(pct.value))));
          if (Number.isFinite(n)) putSettings({ duckPercent: n }).then(draw);
        });
        fill(host, [
          el('label.row', [box, el('span', [el('span.strong', 'Hudba — Spotify'),
            el('span.muted-3', ' · nowplayingd :' + port + ' · barvy obalu do světel')])]),
          el('label.row', [el('span', [el('span.strong', 'Když Kacey poslouchá'), el('span.muted-3', ' · hudba ztiší na')]), pct, el('span', '%')])
        ]);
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
    if (b.port) { port = b.port; mini.refreshLink(); }
    mini.set({ show: b.show, status: b.status });
  }).catch(function () { mini.set({ status: null }); });
  k.on('music.status', function (f) { mini.set({ show: f.show, status: f.status }); });
}
