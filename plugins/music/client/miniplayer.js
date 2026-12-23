/* =========================================================================
   music — the mini player in the header (Claude Design "MiniVinyl").
   Moved from Kacey 1 public/js/views/miniplayer.js (KC 1.0.23).

   What is playing on kaceybody, from nowplayingd. Kacey 2: the status comes
   from the plugin's server (the `music.status` frame and GET /p/music/status)
   instead of every browser opening :8081/ws; the controls and the turntable
   sprite sheet go through /p/music/… . Only the full-screen visual itself is
   still nowplayingd's own page on its port (framed on the kiosk, a tab
   elsewhere).

   Collapsed it is a 250×34 bar: a window onto the live turntable, the title,
   and Pauza/Hrát. Tapped, it drops a panel with the turntable at full size,
   progress, transport and volume. Nothing playing (or nowplayingd down), it
   stays as an idle bar: "Nic nehraje" and Otevřít.
   ========================================================================= */

import { iconHtml } from '/js/sdk/ui.js';

var VOLUME_STEP = 5;
var SEEK_STEP = 5000;       // arrow keys move five seconds, thirty with Shift

export function createMiniPlayer(k, opts) {
  var root = null;
  var q = function (id) { return root ? root.querySelector('#' + id) : null; };
  var status = null, show = true;
  var playing = false;
  var progressBase = 0, progressAt = 0, duration = 0;
  var seekingTo = null;
  var volumePending = null, volumeTimer = 0;
  var sheet = null, anim = null, position = 0, drawnFrame = -1, lastDrawAt = 0, sheetSrc = null;
  var canvases = [];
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
    canvases.forEach(function (c) { if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height); });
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
    var col = f % anim.cols, row = Math.floor(f / anim.cols);
    canvases.forEach(function (c) {
      if (!c) return;
      var g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, anim.width, anim.height);
      g.drawImage(sheet, col * anim.width, row * anim.height, anim.width, anim.height, 0, 0, anim.width, anim.height);
    });
  }

  function mmss(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  function tick(now) {
    raf = 0;
    if (!root) return;
    if (status) {
      advance(now);
      if (!q('miniDrop').hidden && duration > 0) {
        var elapsed = seekingTo !== null ? seekingTo : elapsedNow();
        var pct = (Math.min(elapsed / duration, 1) * 100) + '%';
        q('miniFill').style.width = pct;
        q('miniThumb').style.left = pct;
        q('miniNow').textContent = mmss(elapsed);
        q('miniEnd').textContent = mmss(duration);
        var seek = q('miniSeek');
        seek.setAttribute('aria-valuemax', String(Math.round(duration / 1000)));
        seek.setAttribute('aria-valuenow', String(Math.round(elapsed / 1000)));
        seek.setAttribute('aria-valuetext', mmss(elapsed) + ' z ' + mmss(duration));
      }
    }
    raf = requestAnimationFrame(tick);
  }

  function elapsedNow() {
    return Math.min(progressBase + (playing ? performance.now() - progressAt : 0), duration);
  }

  /* ---- render ---------------------------------------------------------- */
  function render() {
    listeners.forEach(function (fn) { try { fn(status, show); } catch (e) { console.error('[plugin music]', e); } });
    if (!root) return;
    var track = status && status.track;
    q('mini').hidden = !show;
    q('mini').classList.toggle('is-idle', !track);
    if (!show) { setOpen(false); return; }
    if (!track) { renderIdle(); return; }

    playing = !!status.playing;
    progressBase = status.progress_ms || 0;
    progressAt = performance.now();
    duration = track.duration_ms || 0;
    loadDeck(status.vinyl);

    q('miniTitle').textContent = track.title || 'Neznámá skladba';
    q('miniArtist').textContent = track.artist || '';
    q('miniBigTitle').textContent = track.title || 'Neznámá skladba';
    q('miniBigArtist').textContent = track.artist || '';
    q('miniPlay').innerHTML = iconHtml(playing ? 'pause' : 'play');
    q('miniPlay').setAttribute('aria-label', playing ? 'Pozastavit' : 'Přehrát');
    q('miniOpen').title = 'Klepnutí: přehrávač · dvojklepnutí: celá obrazovka';
    q('miniToggle').textContent = playing ? 'Pauza' : 'Přehrát';
    q('miniState').textContent = (playing ? 'HRAJE' : 'POZASTAVENO') + (status.device ? ' · ' + status.device : '');
    q('miniSeek').classList.toggle('is-paused', !playing);

    var volume = volumePending !== null ? volumePending : status.volume_percent;
    q('miniVol').hidden = typeof volume !== 'number';
    if (typeof volume === 'number') {
      q('miniVolFill').style.width = volume + '%';
      q('miniVolNum').textContent = volume + ' %';
    }
    q('miniError').textContent = status.spotify_error || '';
    q('miniError').hidden = !status.spotify_error;
  }

  function renderIdle() {
    setOpen(false);
    playing = false;
    duration = 0;
    loadDeck(null);
    q('miniTitle').textContent = 'Nic nehraje';
    q('miniArtist').textContent = status ? '' : '· přehrávač neodpovídá';
    q('miniPlay').textContent = 'Otevřít';
    q('miniPlay').setAttribute('aria-label', 'Otevřít přehrávač');
    q('miniOpen').title = 'Otevřít přehrávač';
  }

  function idle() { return !(status && status.track); }

  function setOpen(open) {
    if (!root) return;
    q('miniDrop').hidden = !open;
    q('miniOpen').setAttribute('aria-expanded', String(open));
  }

  function showError(text) {
    if (!root) return;
    q('miniError').textContent = text;
    q('miniError').hidden = false;
  }

  /* ---- controls (through the plugin: /p/music/player|seek|volume) ------- */
  function post(path, body) {
    return k.api(path, { method: 'POST', body: body }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) { if (data && typeof data === 'object' && !data.dryRun) status = data; render(); }
        else showError(data.error || 'Příkaz se nepovedl.');
      });
    }).catch(function () { showError('nowplayingd neodpovídá.'); });
  }
  function toggle() { return post('player', { action: playing ? 'pause' : 'play' }); }
  function action(a) { return post('player', { action: a }); }

  function seekTo(ms) {
    if (!(duration > 0)) return;
    ms = Math.max(0, Math.min(Math.round(ms), duration - 1000));
    progressBase = ms; progressAt = performance.now();
    post('seek', { position_ms: ms });
  }

  function initSeek() {
    var bar = q('miniSeek');
    var tip = q('miniTip');
    function at(ev) {
      var r = bar.getBoundingClientRect();
      return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * duration;
    }
    function showTip(ev) {
      if (!(duration > 0)) { tip.hidden = true; return; }
      var ms = seekingTo !== null ? seekingTo : at(ev);
      tip.textContent = mmss(ms);
      tip.style.left = 'clamp(0px, calc(' + (ms / duration * 100) + '% - 22px), calc(100% - 44px))';
      tip.hidden = false;
    }
    bar.addEventListener('pointerdown', function (ev) {
      if (!(duration > 0) || ev.button !== 0) return;
      ev.preventDefault();
      bar.setPointerCapture(ev.pointerId);
      bar.classList.add('is-seeking');
      seekingTo = at(ev);
      showTip(ev);
    });
    bar.addEventListener('pointermove', function (ev) {
      if (seekingTo !== null) seekingTo = at(ev);
      showTip(ev);
    });
    bar.addEventListener('pointerleave', function () { if (seekingTo === null) tip.hidden = true; });
    function end(ev, commit) {
      if (seekingTo === null) return;
      var target = ev && ev.clientX !== undefined ? at(ev) : seekingTo;
      seekingTo = null;
      bar.classList.remove('is-seeking');
      tip.hidden = true;
      if (commit) seekTo(target);
    }
    bar.addEventListener('pointerup', function (ev) { end(ev, true); });
    bar.addEventListener('pointercancel', function () { end(null, false); });
    bar.addEventListener('keydown', function (ev) {
      if (!(duration > 0)) return;
      var step = { ArrowLeft: -SEEK_STEP, ArrowDown: -SEEK_STEP, ArrowRight: SEEK_STEP, ArrowUp: SEEK_STEP }[ev.key];
      if (ev.key === 'Home') { ev.preventDefault(); seekTo(0); return; }
      if (ev.key === 'End') { ev.preventDefault(); seekTo(duration); return; }
      if (!step) return;
      ev.preventDefault();
      seekTo(elapsedNow() + step * (ev.shiftKey ? 6 : 1));
    });
  }

  function nudgeVolume(delta) {
    var base = volumePending !== null ? volumePending : (status && status.volume_percent) || 0;
    volumePending = Math.max(0, Math.min(100, Math.round((base + delta) / VOLUME_STEP) * VOLUME_STEP));
    render();
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(function () {
      post('volume', { percent: volumePending }).then(function () { volumePending = null; render(); });
    }, 300);
  }

  function onKey(ev) { if (ev.key === 'Escape') setOpen(false); }
  function onDown(ev) {
    if (root && !q('miniDrop').hidden && !q('mini').contains(ev.target)) setOpen(false);
  }

  return {
    /** Put the bar into the header chip's node (markup: mini.html). */
    mount: function (node, html) {
      node.innerHTML = html;
      root = node;
      canvases = [q('miniBig')];
      sheetSrc = null;
      q('miniLink').href = opts.visualUrl();
      q('miniLink').addEventListener('click', function (ev) {
        if (!opts.inline()) return;           // a tab of its own (the link's own target)
        ev.preventDefault();
        setOpen(false);
        opts.openVisual();
      });
      q('miniOpen').addEventListener('click', function () {
        if (idle()) { setOpen(false); opts.openVisual(); return; }
        setOpen(q('miniDrop').hidden);
      });
      /* Double-click goes straight to the vinyl, full screen. */
      q('miniOpen').addEventListener('dblclick', function (ev) {
        ev.preventDefault();
        if (!idle()) { setOpen(false); opts.openVisual(); }
      });
      initSeek();
      q('miniClose').addEventListener('click', function () { setOpen(false); });
      q('miniPlay').addEventListener('click', function () { if (idle()) opts.openVisual(); else toggle(); });
      q('miniToggle').addEventListener('click', toggle);
      q('miniPrev').addEventListener('click', function () { action('previous'); });
      q('miniNext').addEventListener('click', function () { action('next'); });
      q('miniVolDown').addEventListener('click', function () { nudgeVolume(-VOLUME_STEP); });
      q('miniVolUp').addEventListener('click', function () { nudgeVolume(VOLUME_STEP); });
      document.addEventListener('keydown', onKey);
      document.addEventListener('pointerdown', onDown);
      render();
      if (!raf) raf = requestAnimationFrame(tick);
    },
    unmount: function () {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      root = null;
      canvases = [];
    },
    /** A status from the server: { show, status }. */
    set: function (next) {
      if (!next) return;
      if (typeof next.show === 'boolean') show = next.show;
      status = next.status || null;
      render();
    },
    refreshLink: function () { if (root) q('miniLink').href = opts.visualUrl(); },
    get status() { return status; },
    get show() { return show; },
    onRender: function (fn) { listeners.push(fn); },
    toggle: toggle,
    action: action
  };
}
