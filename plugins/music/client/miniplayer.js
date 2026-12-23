/* =========================================================================
   music — the mini player in the header and the window Hraje.

   What is playing on kaceybody, from nowplayingd. The status comes from the
   plugin's server (the `music.status` frame and GET /p/music/status); the
   controls and the turntable sprite sheet go through /p/music/… . Only the
   full-screen visual itself is nowplayingd's own page on its port (framed on
   the kiosk, a tab elsewhere).

   In the header it is a bar with the title and Pauza / Hrát. Tapped, it opens
   the window: how far the song is, the turntable, the place in the song, the
   volume, Zpět · Dál · Celá obrazovka. Nothing playing (or nowplayingd down),
   the bar says so and leads to the player's own page.
   ========================================================================= */

import { el, fill, openModal, ui } from '/js/sdk/kit.js';

var VOLUME_STEP = 5;
var SEEK_STEP = 5;          // the arrow keys move five seconds, thirty with Shift

export function createMiniPlayer(k, opts) {
  var bar = null;            // the header bar: { box, title, artist, play, open }
  var win = null;            // the open window and its parts
  var status = null, show = true;
  var playing = false;
  var progressBase = 0, progressAt = 0, duration = 0;
  var touched = 0;           // when the place in the song was last dragged
  var sheet = null, anim = null, position = 0, drawnFrame = -1, lastDrawAt = 0, sheetSrc = null;
  var raf = 0;
  var listeners = [];

  /* ---- the turntable (nowplayingd's web/index.html advance()) ---------- */
  function loadDeck(meta) {
    var src = meta && meta.src ? '/p/music/np' + (meta.src.charAt(0) === '/' ? '' : '/') + meta.src : null;
    if (src === sheetSrc) return;
    sheetSrc = src;
    if (!src) { sheet = null; anim = null; clearAll(); return; }
    var image = new Image();
    image.onload = function () {
      if (sheetSrc !== src) return;          // a newer track won
      sheet = image;
      anim = meta;
      position = playing ? 0 : meta.loop_start;
      drawnFrame = -1;
      lastDrawAt = performance.now();
    };
    image.src = src;
  }
  function clearAll() {
    if (!win) return;
    win.deck.hidden = true;
    win.canvas.getContext('2d').clearRect(0, 0, win.canvas.width, win.canvas.height);
  }
  function advance(now) {
    var dt = now - lastDrawAt;
    lastDrawAt = now;
    if (!sheet || !anim) return;
    if (playing) position += dt / anim.duration_ms;
    if (position >= anim.frames) {
      var span = Math.max(anim.frames - anim.loop_start, 1);
      position = anim.loop_start + ((position - anim.loop_start) % span);
    }
    var f = Math.floor(position);
    if (f === drawnFrame) return;
    drawnFrame = f;
    var g = win.canvas.getContext('2d');
    win.deck.hidden = false;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, anim.width, anim.height);
    g.drawImage(sheet, f % anim.cols * anim.width, Math.floor(f / anim.cols) * anim.height, anim.width, anim.height, 0, 0, anim.width, anim.height);
  }

  function mmss(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  function tick(now) {
    raf = 0;
    if (!win) return;
    advance(now);
    if (duration > 0 && now - touched > 1500) paintTime(elapsedNow());
    raf = requestAnimationFrame(tick);
  }
  function paintTime(ms) {
    var at = Math.floor(ms / 1000);
    if (win.at === at) return;
    win.at = at;
    win.seek.update({ value: at });
    var n = win.panel.querySelector('.panel__n');
    if (n) n.textContent = mmss(at * 1000);
  }

  function elapsedNow() {
    return Math.min(progressBase + (playing ? performance.now() - progressAt : 0), duration);
  }

  /* ---- render ---------------------------------------------------------- */
  function render() {
    listeners.forEach(function (fn) { try { fn(status, show); } catch (e) { console.error('[plugin music]', e); } });
    var track = show && status && status.track;
    playing = !!(track && status.playing);
    progressBase = track && status.progress_ms || 0;
    progressAt = performance.now();
    duration = track && track.duration_ms || 0;
    paintBar(track);
    if (win && !track) win.close();
    else if (win) paintWindow(track);
  }

  function paintBar(track) {
    if (!bar) return;
    bar.box.hidden = !show;
    bar.box.classList.toggle('is-idle', !track);
    bar.title.textContent = track ? track.title || 'Neznámá skladba' : 'Nic nehraje';
    bar.artist.textContent = track ? track.artist || '' : status ? '' : '· přehrávač neodpovídá';
    fill(bar.play, track ? ui.icon(playing ? 'pause' : 'play') : 'Otevřít');
    bar.play.setAttribute('aria-label', !track ? 'Otevřít přehrávač' : playing ? 'Pozastavit' : 'Přehrát');
    bar.open.title = track ? 'Klepnutí: přehrávač · dvojklepnutí: celá obrazovka' : 'Otevřít přehrávač';
  }

  function paintWindow(track) {
    loadDeck(status.vinyl);
    win.title.textContent = playing ? 'Hraje' : 'Pozastaveno';
    win.panel.update({
      number: mmss(elapsedNow()), title: track.title || 'Neznámá skladba',
      text: [track.artist, duration ? 'celkem ' + mmss(duration) : null, status.device].filter(Boolean).join(', ')
    });
    win.toggle.update({ label: playing ? 'Pauza' : 'Hrát' });
    win.seek.update({ max: Math.max(1, Math.floor(duration / 1000)), disabled: !(duration > 0) });
    win.seek.firstChild.max = String(Math.max(1, Math.floor(duration / 1000)));
    win.at = -1;
    var volume = status.volume_percent;
    win.volumeRow.hidden = typeof volume !== 'number';
    if (typeof volume === 'number' && document.activeElement !== win.volume.firstChild) win.volume.update({ value: volume });
    showError(status.spotify_error || '');
  }

  function idle() { return !(show && status && status.track); }

  function showError(text) {
    if (!win) { if (text) ui.toast(text); return; }
    win.error.textContent = text;
    win.error.hidden = !text;
  }

  /* ---- the window ---------------------------------------------------------- */
  function open() {
    if (win) return;
    if (idle()) { opts.openVisual(); return; }
    var w = win = { at: -1 };
    w.toggle = ui.button({ label: 'Pauza', kind: 'accent', onClick: toggle });
    w.panel = ui.panel({ class: 'panel--band playwin__now', number: '0:00', title: ' ', children: w.toggle });
    w.canvas = el('canvas', { width: '400', height: '225' });
    w.deck = el('div.playwin__deck', { 'aria-hidden': 'true', hidden: true }, w.canvas);
    w.seek = ui.slider({ label: 'Pozice ve skladbě', min: 0, max: 1, step: 1, value: 0,
      format: function (v) { return mmss(v * 1000) + (duration ? ' z ' + mmss(duration) : ''); },
      onInput: function () { touched = performance.now(); },
      onChange: function (v) { touched = 0; seekTo(v * 1000); } });
    w.seek.firstChild.addEventListener('keydown', function (ev) {
      var step = { ArrowLeft: -SEEK_STEP, ArrowDown: -SEEK_STEP, ArrowRight: SEEK_STEP, ArrowUp: SEEK_STEP }[ev.key];
      if (!step) return;
      ev.preventDefault();
      seekTo(elapsedNow() + step * (ev.shiftKey ? 6 : 1) * 1000);
    });
    w.volume = ui.slider({ label: 'Hlasitost', min: 0, max: 100, step: VOLUME_STEP, value: 0, unit: '%',
      onChange: function (v) { return post('volume', { percent: v }); } });
    w.volumeRow = el('div.playwin__row', [el('span', 'Hlasitost'), w.volume]);
    w.error = el('p.playwin__error', { role: 'alert', hidden: true });
    var modal = openModal({
      title: 'Hraje',
      mount: function (body) {
        fill(body, [
          w.panel, w.deck,
          el('div.playwin__row', [el('span', 'Pozice ve skladbě'), w.seek]),
          w.volumeRow, w.error,
          el('div.row', [
            ui.button({ label: 'Zpět', onClick: function () { return action('previous'); } }),
            ui.button({ label: 'Dál', onClick: function () { return action('next'); } }),
            ui.button({ label: 'Celá obrazovka', onClick: function () { w.close(); opts.openVisual(); } })
          ]),
          el('p.muted-3', 'Když Kacey poslouchá, hudba se ztlumí na ' + opts.duck() + ' %. Změníš to v Pluginech u Hudby.')
        ]);
      },
      onClose: function () { win = null; sheet = null; sheetSrc = null; if (raf) cancelAnimationFrame(raf); raf = 0; }
    });
    w.close = modal.close;
    w.title = modal.el.querySelector('.sheet__title');
    drawnFrame = -1;
    paintWindow(status.track);
    raf = requestAnimationFrame(tick);
  }

  /* ---- controls (through the plugin: /p/music/player|seek|volume) ------- */
  function post(path, body) {
    return k.api(path, { method: 'POST', body: body }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) { if (data && typeof data === 'object' && !data.dryRun) status = data; render(); }
        else showError(data.error || 'Příkaz se nepovedl.');
        return res.ok;
      });
    }).catch(function () { showError('Přehrávač neodpovídá.'); return false; });
  }
  function toggle() { return post('player', { action: playing ? 'pause' : 'play' }); }
  function action(a) { return post('player', { action: a }); }

  function seekTo(ms) {
    if (!(duration > 0)) return;
    ms = Math.max(0, Math.min(Math.round(ms), duration - 1000));
    progressBase = ms; progressAt = performance.now();
    post('seek', { position_ms: ms });
  }

  return {
    /** Put the bar into the header chip's node. */
    mount: function (node) {
      bar = { title: el('b'), artist: el('span.mini__artist') };
      bar.open = el('button.mini__open', { type: 'button', 'aria-haspopup': 'dialog', onclick: open,
        // Double-click goes straight to the vinyl, full screen.
        ondblclick: function (ev) { ev.preventDefault(); if (!idle()) { if (win) win.close(); opts.openVisual(); } } },
        el('span.mini__text', [bar.title, ' ', bar.artist]));
      bar.play = el('button.mini__play', { type: 'button', onclick: function () { if (idle()) opts.openVisual(); else toggle(); } });
      bar.box = el('span.mini', [bar.open, bar.play]);
      fill(node, bar.box);
      render();
    },
    unmount: function () {
      if (win) win.close();
      bar = null;
    },
    /** A status from the server: { show, status }. */
    set: function (next) {
      if (!next) return;
      if (typeof next.show === 'boolean') show = next.show;
      status = next.status || null;
      render();
    },
    open: open,
    get status() { return status; },
    get show() { return show; },
    onRender: function (fn) { listeners.push(fn); },
    toggle: toggle,
    action: action
  };
}
