/* =========================================================================
   LOADING — the opening animation, over the page while the app really loads.

   A classic script right after its markup: it has to run before the modules.
   Shown every time the page loads, a reload and the Android bubble too: until
   the plugins are in there is only a bare frame to look at. Not in a framed
   copy and not with ?mock=1; Nastavení → Úvodní animace plays it again
   (kaceyLoading.play()).

   It never holds the app up: everything loads underneath, a tap or a key
   skips it, a video that will not play becomes the picture, and app.js says
   when everything is in (kaceyLoading.done()). Then it leaves — but not in the
   middle of the logo being put together (LOGO seconds; HOLD is the most it may
   take, a film can stall), and never later than LONGEST after the start. A film
   that has not started by LATE leaves the squares to say that something is
   going on. With reduced motion only the finished logo shows.
   ========================================================================= */
(function () {
  var LOGO = 2.2, HOLD = 3000, LATE = 1500, LONGEST = 30000, STEP = 340;
  var box = document.getElementById('loading');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var film = null, ready = 0, step = 0, stepTimer = 0, checkTimer = 0, lastTimer = 0, lateTimer = 0;
  if (!box) return;
  var dots = box.querySelectorAll('.loading__bar i');

  function picture(src, next) {
    var img = new Image();
    img.className = 'loading__film';
    img.alt = '';
    img.onerror = function () { if (next) swap(picture(next)); };
    img.src = src;
    return img;
  }
  function swap(node) {
    if (film && film.parentNode) film.parentNode.removeChild(film);
    film = node;
    box.insertBefore(node, box.firstChild);
    if (node.tagName !== 'VIDEO') bar();
  }
  function still() { swap(picture('loading/kacey-loading-konec.jpg')); }
  function movie() {
    var v = document.createElement('video');
    v.className = 'loading__film';
    v.muted = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    var failed = function () { if (film === v) swap(picture('loading/kacey-loading.webp', 'loading/kacey-loading-konec.jpg')); };
    v.onerror = failed;
    v.ontimeupdate = function () { if (v.currentTime >= LOGO) { bar(); leave(); } };
    v.src = 'loading/kacey-loading.mp4';
    swap(v);
    var p = v.play();
    if (p && p.catch) p.catch(function () { if (film === v) still(); });     // autoplay refused
  }
  /* The five squares under the finished logo: one more every 340 ms, round and round. */
  function bar() {
    if (stepTimer) return;
    var paint = function () {
      for (var i = 0; i < dots.length; i++) dots[i].style.opacity = reduce || i < step ? 1 : 0.25;
      step = (step + 1) % (dots.length + 1);
    };
    paint();
    box.setAttribute('data-bar', '1');
    stepTimer = reduce ? -1 : setInterval(paint, STEP);
  }
  /* Out of the way once the app is there, unless the logo is just being drawn. */
  function leave() {
    if (!ready || box.hidden) return;
    var drawing = film && film.tagName === 'VIDEO' && film.currentTime > 0 && film.currentTime < LOGO && !film.ended;
    if (drawing && Date.now() - ready < HOLD) return;
    close();
  }
  function close() {
    clearInterval(stepTimer); clearInterval(checkTimer); clearTimeout(lastTimer); clearTimeout(lateTimer);
    stepTimer = 0; step = 0;
    box.hidden = true;
    box.removeAttribute('data-bar');
    if (film) { if (film.pause) film.pause(); if (film.parentNode) film.parentNode.removeChild(film); film = null; }
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(ev) {
    if (['Shift', 'Control', 'Alt', 'Meta'].indexOf(ev.key) !== -1) return;
    close();
  }
  function open() {
    box.hidden = false;
    if (reduce) still(); else movie();
    document.addEventListener('keydown', onKey, true);
    lastTimer = setTimeout(close, LONGEST);
    lateTimer = setTimeout(function () { if (film && !film.currentTime) bar(); }, LATE);
    checkTimer = setInterval(leave, 200);
  }

  box.querySelector('.loading__skip').addEventListener('click', close);
  window.kaceyLoading = {
    done: function () { ready = ready || Date.now(); leave(); },
    play: function () { close(); ready = Date.now(); open(); }
  };

  var q = location.search;
  var framed = window.self !== window.top || /[?&](embed|mock)=1\b/.test(q);
  if (/[?&]loading=1\b/.test(q) || !framed) open();
})();
