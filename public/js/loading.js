/* =========================================================================
   LOADING — the opening animation, over the page while the app really loads.

   A classic script right after its markup: it has to run before the modules.
   Shown when Kacey starts (a new tab, the Android app), not on every reload,
   not in the Android bubble and not in a framed copy; Nastavení → Úvodní
   animace plays it again (kaceyLoading.play()).

   It never holds the app up: everything loads underneath, a tap or a key
   skips it, a video that will not play becomes the picture, and app.js says
   when it is done (kaceyLoading.done()). Then it leaves — but not in the
   middle of the logo being put together (LOGO seconds), and never later than
   LONGEST after the start. With reduced motion only the finished logo shows.
   ========================================================================= */
(function () {
  var LOGO = 2.2, LONGEST = 12000, STEP = 340;
  var box = document.getElementById('loading');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var film = null, ready = false, step = 0, stepTimer = 0, checkTimer = 0, lastTimer = 0;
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
    if (film && film.tagName === 'VIDEO' && film.currentTime > 0 && film.currentTime < LOGO && !film.ended) return;
    close();
  }
  function close() {
    clearInterval(stepTimer); clearInterval(checkTimer); clearTimeout(lastTimer);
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
    checkTimer = setInterval(leave, 200);
  }

  box.querySelector('.loading__skip').addEventListener('click', close);
  window.kaceyLoading = {
    done: function () { ready = true; leave(); },
    play: function () { close(); ready = true; open(); }
  };

  var q = location.search, seen = false;
  try { seen = sessionStorage.getItem('kacey.started') === '1'; sessionStorage.setItem('kacey.started', '1'); } catch (e) { /* private mode */ }
  var bubble = /[?&]bubble=1\b/.test(q);
  try { bubble = bubble || !!(window.KaceyNative && window.KaceyNative.isBubble && window.KaceyNative.isBubble()); } catch (e) { /* not on Android */ }
  var framed = window.self !== window.top || /[?&](embed|mock)=1\b/.test(q);
  if (/[?&]loading=1\b/.test(q) || !(seen || bubble || framed)) open();
})();
