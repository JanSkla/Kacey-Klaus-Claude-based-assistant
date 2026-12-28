/* =========================================================================
   ÚLOŽIŠTĚ — any file up from one device, down on another.
   (Ported from Kacey 1 public/js/views/storage.js, KC 1.0.23. Behaviour and
   texts unchanged; element lookups are scoped to this plugin's own section
   and sheet, so a candidate's copy can sit beside the live one.)

   One list of files on kaceybody, newest first (or by name, or by size): the
   name, how big, when and from which device it came. A file goes up by
   Nahrát soubory, or dropped anywhere on the list on a computer; it goes up
   as the File itself, so the server streams it to disk and the row shows the
   real progress. One upload at a time, the rest wait in line.

   A picture, video, sound, PDF or text opens in the náhled (shared/filekind.js
   says which): its name, or Zobrazit, shows it as it is, ‹ › step through the
   others that open. Any other name is the download; on a computer each row
   also has Stáhnout and a two-tap Smazat. The tick boxes pick several:
   Stáhnout and Smazat then work on all of them (a phone deletes this way
   only). Deleting toasts with Vrátit — the server keeps a deleted file for a
   day. On a phone (1.0.7) Stáhnout fetches the file through the page and
   saves it under its own name, the row counting the percent; an iPhone app
   from the home screen gets it in the share sheet.

   A `storage` frame says a file came or went on the other device; the list
   follows, and a file from the other device toasts.
   ========================================================================= */

import { el, fill, say, isOnline, ui } from '/js/sdk/kit.js';
import { viewOf } from '../shared/filekind.js';
import { size, souboru, plural, when, FROM, ext, fold, device, apiPath, linkPath } from './util.js';

var LEGACY_SORT_KEY = 'kacey.storage.sort';
var TEXT_BYTES = 1024 * 1024;        // a text shows its first megabyte
var TABLE_ROWS = 1000;

/**
 * The Úložiště screen inside `section` (the view's <section>, filled from
 * view.html) with its náhled sheet `sheet` (moved to <body> by index.js).
 * Returns { load, onFrame, isUploading, destroy }.
 */
export function createStorageView(k, section, sheet) {
  var ORIGIN = 'p' + Math.random().toString(36).slice(2, 10);
  var VIEW = k.candidate ? 'storage@candidate' : 'storage';

  var files = [];
  var totals = { total_bytes: 0, free_bytes: null, max_file_bytes: 4 * 1024 * 1024 * 1024 };
  var loaded = false, failed = false;
  var find = '', sort = 'new';
  var picked = {};                     // id → true
  var armed = null, armTimer = 0;      // a row's id, or 'sel' for the selection bar
  var queue = [];                      // uploads: { key, file, name, size, state, sent, error, xhr }
  var uploading = false;
  var fresh = {};                      // ids that just arrived from the other device
  var shownNow = [];                   // the list as drawn: the náhled's ‹ › follow it
  var viewing = null;                  // the id open in the náhled
  var viewArmed = false, viewTimer = 0;
  var onCount = null;                  // (n) → nav badge, set by index.js

  /* `$` of Kacey 1, scoped: the view's own ids live in its section or its sheet. */
  function $(id) { return sheet.id === id ? sheet : section.querySelector('#' + id) || sheet.querySelector('#' + id); }
  function currentView() { return k.nav.current(); }
  function go(v) { k.nav.go(v); }

  function downloadUrl(f) { return linkPath(k, 'api/storage/' + encodeURIComponent(f.id) + '/download'); }
  function viewUrl(f) { return linkPath(k, 'api/storage/' + encodeURIComponent(f.id) + '/view'); }

  /* ---- loading ------------------------------------------------------------------ */

  function load() {
    return fetch(apiPath(k, 'api/storage'), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.error);
        files = j.files || [];
        totals = { total_bytes: j.total_bytes || 0, free_bytes: j.free_bytes, max_file_bytes: j.max_file_bytes || totals.max_file_bytes };
        // A file deleted on the other device cannot stay picked here.
        var have = {};
        files.forEach(function (f) { have[f.id] = true; });
        Object.keys(picked).forEach(function (id) { if (!have[id]) delete picked[id]; });
        if (viewing && !have[viewing]) closeView();
        loaded = true; failed = false;
        render();
      })
      .catch(function () { failed = true; render(); });
  }

  /* ---- picking ------------------------------------------------------------------- */

  function pickedFiles() { return files.filter(function (f) { return picked[f.id]; }); }

  function toggle(id) {
    if (picked[id]) delete picked[id]; else picked[id] = true;
    disarm();
    render();
  }

  function clearPick() { picked = {}; disarm(); render(); }

  function arm(what) {
    armed = what;
    clearTimeout(armTimer);
    armTimer = setTimeout(function () { armed = null; render(); }, 4000);
    render();
  }

  function disarm() { armed = null; clearTimeout(armTimer); }

  /* ---- downloading ----------------------------------------------------------------
     On a computer a download is the plain link, as it always was.
     On a phone (1.0.7) the page fetches the file itself and hands it over as a
     File under its own name: a link the browser follows on its own goes through
     the installed app's service worker and the browser's download rules, and a
     phone dropped it. Up to PAGE_MAX the bytes come through the page (the row
     shows how far); a bigger file goes by the link, which the server now lets
     through (no sandbox, octet-stream). An iPhone app from the home screen
     cannot save a download at all: there the file goes to the share sheet
     (Uložit do Souborů, Uložit obrázek). */

  var PAGE_MAX = 300 * 1024 * 1024;
  var getting = {};                    // id → { got, total } while the page fetches it
  var aborts = [];                     // AbortControllers of those fetches

  /* The phone app saves a plain link itself, streamed to the disk (android/
     Downloads.kt); a file made by the page would go through its memory whole. */
  function appSaves() { var app = window.KaceyNative; return !!(app && app.saveFile); }
  function viaPage() { return !appSaves() && device() === 'phone' && typeof fetch === 'function' && typeof Blob === 'function'; }
  function isIOS() {
    var nav = window.navigator || {};
    return /iP(hone|ad|od)/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  }
  function homeScreen() {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }
  /* The share sheet: only where a download cannot be saved (iPhone, from the home screen). */
  function viaShare(files) {
    var nav = window.navigator;
    if (!isIOS() || !homeScreen() || !nav.share || !nav.canShare) return false;
    try { return nav.canShare({ files: files }); } catch (e) { return false; }
  }

  /* The plain links, one after another: a browser takes a quick burst of clicks as one. */
  function downloadLinks(list) {
    list.forEach(function (f, i) {
      setTimeout(function () {
        var a = el('a', { href: downloadUrl(f), download: f.name, hidden: true });
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { a.remove(); }, 1000);
      }, i * 350);
    });
    if (list.length > 1) say('Stahuji ' + souboru(list.length) + '. Prohlížeč se může zeptat, jestli smí stáhnout víc souborů najednou.');
  }

  function downloadMany(list) {
    list = (list || []).filter(Boolean);
    if (!list.length) return;
    if (!isOnline()) { say('Jsi offline, stáhnout půjde, až se připojím.'); return; }
    if (!viaPage()) { downloadLinks(list); return; }
    var big = list.filter(function (f) { return f.bytes > PAGE_MAX; });
    var small = list.filter(function (f) { return f.bytes <= PAGE_MAX && !getting[f.id]; });
    if (big.length) {
      downloadLinks(big);
      if (isIOS() && homeScreen()) say('Soubory nad ' + size(PAGE_MAX) + ' aplikace z plochy na iPhonu neuloží. Otevři Kacey v Safari a stáhni je tam.');
    }
    if (small.length) fetchAll(small);
  }

  /* What a row says while its file comes down. */
  function gettingText(f) {
    var g = getting[f.id];
    if (!g) return '';
    var pct = g.total ? Math.min(100, Math.round(g.got / g.total * 100)) : 0;
    return 'stahuji ' + pct + ' %, ' + size(g.got) + ' z ' + size(g.total);
  }
  function rowMeta(f) { return gettingText(f) || [FROM[f.device], when(f.created_at)].filter(Boolean).join(', '); }

  /* Progress without rebuilding the list (like an upload). */
  function paintGetting(f) {
    var row = section.querySelector('[data-file="' + f.id + '"]');
    var txt = row && row.querySelector('.rowbtn__meta');
    if (txt) txt.textContent = rowMeta(f);
    if (viewing === f.id) paintViewDownload(f);
  }

  function paintViewDownload(f) {
    var a = $('stViewDownload'), g = getting[f.id];
    a.textContent = g ? 'Stahuji ' + (g.total ? Math.min(100, Math.round(g.got / g.total * 100)) : 0) + ' %' : 'Stáhnout';
    if (g) a.setAttribute('aria-busy', 'true'); else a.removeAttribute('aria-busy');
  }

  function fetchFile(f) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    if (ctl) aborts.push(ctl);
    getting[f.id] = { got: 0, total: f.bytes };
    paintGetting(f);
    var painted = 0;
    return fetch(apiPath(k, 'api/storage/' + encodeURIComponent(f.id) + '/download'), { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (r.status === 404) { var gone = new Error('gone'); gone.gone = true; throw gone; }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        if (!r.body || !r.body.getReader) return r.blob();
        var reader = r.body.getReader(), parts = [];
        var pump = function () {
          return reader.read().then(function (x) {
            if (x.done) return new Blob(parts);
            parts.push(x.value);
            if (getting[f.id]) getting[f.id].got += x.value.length;
            var t = Date.now();
            if (t - painted > 150) { painted = t; paintGetting(f); }
            return pump();
          });
        };
        return pump();
      })
      .then(function (blob) {
        if (blob.size !== f.bytes && f.bytes) throw new Error('short');
        return blob;
      })
      .finally(function () {
        delete getting[f.id];
        aborts = aborts.filter(function (c) { return c !== ctl; });
        paintGetting(f);
      });
  }

  /* The name exactly as stored; octet-stream, so nothing renames it by its type. */
  function asFile(blob, f, typed) {
    var type = typed ? (f.type || 'application/octet-stream') : 'application/octet-stream';
    try { return new File([blob], f.name, { type: type }); } catch (e) { var b = blob.slice(0, blob.size, type); b.name = f.name; return b; }
  }

  function saveBlob(file) {
    var url = URL.createObjectURL(file);
    var a = el('a', { href: url, download: file.name, hidden: true });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 60000);
  }

  function shareFiles(files) {
    return window.navigator.share({ files: files }).catch(function (e) {
      if (e && e.name === 'AbortError') return;                 // the owner closed the sheet
      if (e && e.name === 'NotAllowedError') {                  // the tap is too long ago: one more
        say(files.length === 1 ? '„' + files[0].name + '“ mám připravený.' : souboru(files.length) + ' mám připravené.',
          { label: 'Uložit', run: function () { shareFiles(files); } });
        return;
      }
      files.forEach(saveBlob);
    });
  }

  function fetchAll(list) {
    var got = [], lost = [], missing = [];
    var share = null;                    // decided on the first file: the share sheet, or a download each
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () {
        return fetchFile(f).then(function (blob) {
          if (share === null) share = viaShare([asFile(blob, f, true)]);
          var file = asFile(blob, f, share);
          if (share) got.push(file); else { saveBlob(file); got.push(file); }
        }, function (err) {
          if (err && err.name === 'AbortError') return;
          if (err && err.gone) missing.push(f); else lost.push(f);
        });
      });
    });
    return chain.then(function () {
      if (share && got.length) shareFiles(got);
      if (missing.length) {
        say(missing.length === 1 ? 'Soubor „' + missing[0].name + '“ už v úložišti není, možná ho někdo smazal.'
          : souboru(missing.length) + ' už v úložišti není, možná je někdo smazal.');
        load();
      } else if (lost.length) {
        say((lost.length === 1 ? 'Soubor „' + lost[0].name + '“ se nepodařilo stáhnout' : souboru(lost.length) + ' se nepodařilo stáhnout')
          + (isOnline() ? ', spojení se přerušilo.' : ', jsi offline.'),
          isOnline() ? { label: 'Zkusit znovu', run: function () { downloadMany(lost); } } : null);
      } else if (!share && got.length > 1) {
        say('Stáhla jsem ' + souboru(got.length) + '.');
      }
    });
  }

  /* ---- deleting --------------------------------------------------------------------- */

  function remove(list) {
    disarm();
    if (!list.length) return;
    if (!isOnline()) { render(); say('Jsi offline, smazat půjde, až se připojím.'); return; }
    var ids = list.map(function (f) { return f.id; });
    fetch(apiPath(k, 'api/storage/delete'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids, origin: ORIGIN })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error);
      files = files.filter(function (f) { return ids.indexOf(f.id) === -1; });
      ids.forEach(function (id) { delete picked[id]; });
      totals.total_bytes = files.reduce(function (s, f) { return s + f.bytes; }, 0);
      render();
      say(list.length === 1 ? 'Soubor „' + list[0].name + '“ smazán.' : 'Smazáno ' + souboru(list.length) + '.', {
        label: 'Vrátit',
        run: function () {
          fetch(apiPath(k, 'api/storage/restore'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids, origin: ORIGIN })
          }).then(function (r) { return r.json(); }).then(function (kk) {
            if (!kk.ok) throw new Error(kk.error);
            load();
            say(kk.files.length === 1 ? 'Soubor „' + kk.files[0].name + '“ je zpátky.' : souboru(kk.files.length) + ' zpátky.');
          }).catch(function () { say('Vrátit se nepovedlo.'); });
        }
      });
    }).catch(function (err) { render(); say('Smazat se nepovedlo, ' + (err.message || 'zkus to znovu') + '.'); });
  }

  /* ---- uploading -------------------------------------------------------------------- */

  function addUploads(list) {
    list = Array.prototype.slice.call(list || []);
    if (!list.length) return;
    if (!isOnline()) { say('Jsi offline, nahrát půjde, až se připojím.'); return; }
    var free = totals.free_bytes;
    list.forEach(function (file) {
      var u = { key: 'u' + Math.random().toString(36).slice(2), file: file, name: file.name || 'soubor', size: file.size, state: 'wait', sent: 0, error: '' };
      if (file.size > totals.max_file_bytes) { u.state = 'failed'; u.error = 'Větší než ' + size(totals.max_file_bytes) + ', tohle se sem nevejde.'; u.final = true; }
      else if (free != null && file.size > free) { u.state = 'failed'; u.error = 'Na disku není dost místa (volno ' + size(free) + ').'; u.final = true; }
      queue.push(u);
    });
    render();
    next();
  }

  function next() {
    if (uploading) return;
    var u = queue.find(function (x) { return x.state === 'wait'; });
    if (!u) return;
    uploading = true;
    u.state = 'up'; u.sent = 0;
    var xhr = new XMLHttpRequest();
    u.xhr = xhr;
    xhr.open('POST', apiPath(k, 'api/storage'));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(u.name));
    xhr.setRequestHeader('X-File-Type', encodeURIComponent(u.file.type || ''));
    xhr.setRequestHeader('X-Device', device());
    xhr.setRequestHeader('X-Origin', ORIGIN);
    var painted = 0;
    xhr.upload.onprogress = function (ev) {
      u.sent = ev.loaded;
      // The row repaints at most ten times a second.
      var t = Date.now();
      if (t - painted > 100) { painted = t; paintUpload(u); }
    };
    var done = function (error) {
      uploading = false;
      u.xhr = null;
      if (error === null) {
        queue = queue.filter(function (x) { return x !== u; });
      } else if (error === 'cancel') {
        queue = queue.filter(function (x) { return x !== u; });
      } else {
        u.state = 'failed'; u.error = error;
      }
      render();
      next();
    };
    xhr.onload = function () {
      var j = null;
      try { j = JSON.parse(xhr.responseText); } catch (e) { /* not JSON */ }
      if (xhr.status === 200 && j && j.ok) {
        if (!files.some(function (f) { return f.id === j.file.id; })) files.unshift(j.file);
        totals.total_bytes += j.file.bytes;
        if (totals.free_bytes != null) totals.free_bytes = Math.max(0, totals.free_bytes - j.file.bytes);
        done(null);
        if (!queue.some(function (x) { return x.state === 'wait' || x.state === 'up'; })) {
          say(queue.length ? 'Nahráno. Co nešlo, je v seznamu nahoře.' : 'Nahráno. Stáhneš si to na kterémkoli zařízení.');
        }
      } else {
        done((j && j.error) || 'Soubor se nepodařilo uložit.');
      }
    };
    xhr.onerror = function () {
      u.offline = !isOnline();
      done(u.offline ? 'Jsi offline, nahraje se samo, až se připojím.' : 'Spojení se přerušilo.');
    };
    xhr.onabort = function () { done('cancel'); };
    xhr.send(u.file);
  }

  function cancelUpload(u) {
    if (u.xhr) { u.xhr.abort(); return; }
    queue = queue.filter(function (x) { return x !== u; });
    render();
  }

  function retry(u) {
    if (!isOnline()) { say('Jsi offline, nahrát půjde, až se připojím.'); return; }
    u.state = 'wait'; u.error = ''; u.sent = 0;
    render();
    next();
  }

  /* ---- the list ------------------------------------------------------------------------ */

  function link(label, opts) { return el((opts.href ? 'a' : 'button') + '.linkbtn', opts.href ? opts : Object.assign({ type: 'button' }, opts), label); }

  function progress(u) {
    var pct = u.size ? Math.min(100, Math.round(u.sent / u.size * 100)) : 0;
    return 'nahrávám ' + pct + ' %, ' + size(u.sent) + ' z ' + size(u.size);
  }

  function uploadRow(u) {
    var bad = u.state === 'failed';
    var node = ui.row({
      title: u.name,
      meta: u.state === 'up' ? progress(u) : u.state === 'wait' ? size(u.size) + ', čeká, až se nahraje předchozí'
        : 'Neuloženo: ' + u.error.charAt(0).toLowerCase() + u.error.slice(1).replace(/\.$/, '') + '.',
      trailing: [u.state === 'up' ? ui.bar({ value: u.sent, max: u.size || 1, label: 'Nahrávám ' + u.name }) : null,
        bad && !u.final ? link('Zkusit znovu', { onclick: function () { retry(u); } }) : null,
        link(bad ? 'Zahodit' : 'Zrušit', { onclick: function () { cancelUpload(u); } })].filter(Boolean)
    });
    node.classList.add('st__row');
    node.classList.toggle('is-err', bad);
    node.classList.toggle('is-waiting', u.state === 'wait');
    node.setAttribute('data-upload', u.key);
    return node;
  }

  /* Progress without rebuilding the list, so a click in it is never lost. */
  function paintUpload(u) {
    var row = section.querySelector('[data-upload="' + u.key + '"]');
    if (!row) return;
    var bar = row.querySelector('.bar__fill'), txt = row.querySelector('.rowbtn__meta');
    if (bar) bar.style.width = (u.size ? Math.min(100, u.sent / u.size * 100) : 0) + '%';
    if (txt) txt.textContent = progress(u);
  }

  function fileRow(f) {
    var shows = !!viewOf(f.name);
    var node = ui.row({
      title: f.name, meta: rowMeta(f),
      onClick: function () { openView(f.id); },
      leading: ui.check({ on: !!picked[f.id], label: 'Vybrat ' + f.name, onChange: function () { toggle(f.id); } }),
      trailing: [el('span.num', size(f.bytes)),
        shows ? link('Zobrazit', { 'aria-label': 'Zobrazit ' + f.name, onclick: function () { openView(f.id); } }) : null,
        el('a.linkbtn' + (shows ? '.desk-only' : ''), { href: downloadUrl(f), download: f.name, 'data-st-id': f.id, 'aria-label': 'Stáhnout ' + f.name }, 'Stáhnout')].filter(Boolean)
    });
    node.classList.add('st__row');
    node.setAttribute('data-file', f.id);
    node.classList.toggle('is-new', !!fresh[f.id]);
    return node;
  }

  /* The first row: everything at once, or how much is picked. */
  function allRow(shown) {
    var list = pickedFiles(), n = list.length;
    var everything = shown.length > 0 && shown.every(function (f) { return picked[f.id]; });
    function flip() {
      if (everything) picked = {}; else shown.forEach(function (f) { picked[f.id] = true; });
      disarm();
      render();
    }
    var node = ui.row({
      title: n ? 'Vybráno ' + n + ', ' + size(list.reduce(function (t, f) { return t + f.bytes; }, 0)) : 'Vybrat vše',
      onClick: flip, leading: ui.check({ on: everything, label: everything ? 'Zrušit výběr' : 'Vybrat všechny soubory', onChange: flip })
    });
    node.classList.add('st__all');
    return node;
  }

  function sorted(list) {
    var out = list.slice();
    if (sort === 'name') out.sort(function (a, b) { return a.name.localeCompare(b.name, 'cs', { numeric: true, sensitivity: 'base' }); });
    else if (sort === 'size') out.sort(function (a, b) { return b.bytes - a.bytes; });
    return out;
  }

  function paintCounts() {
    var n = files.length;
    if (k.viewNote) k.viewNote('storage', loaded && n ? souboru(n) + ', ' + size(totals.total_bytes) : '');
    $('stStatCount').textContent = String(n);
    $('stStatMeta').textContent = !loaded ? ''
      : (n ? size(totals.total_bytes) : 'zatím nic') + (totals.free_bytes != null ? ', na disku je volno ' + size(totals.free_bytes) : '');
    if (loaded && onCount) onCount(n);
  }

  function paintSelection() {
    var n = pickedFiles().length;
    $('stSel').hidden = !n;
    $('stActs').hidden = !!n;
    if (!n) return;
    $('stSelDownload').textContent = n > 1 ? 'Stáhnout (' + n + ')' : 'Stáhnout';
    var del = $('stSelDelete');
    var sure = armed === 'sel';
    del.textContent = sure ? (n > 1 ? 'Opravdu smazat ' + n + '?' : 'Opravdu smazat?') : 'Smazat';
    del.classList.toggle('btn--dangerfill', sure);
    del.classList.toggle('btn--dangerghost', !sure);
  }

  function render() {
    paintCounts();
    var list = $('stList');
    var want = fold(find.trim());
    var shown = loaded ? sorted(want ? files.filter(function (f) { return fold(f.name).indexOf(want) !== -1; }) : files) : [];
    shownNow = shown;
    if (viewing) paintView(false);
    paintSelection();
    if (!loaded) {
      fill(list, failed
        ? el('div.galempty', [el('span.galempty__mark.galempty__mark--err', { 'aria-hidden': 'true' }),
          el('h3', isOnline() ? 'Úložiště se nepodařilo načíst.' : 'Jsi offline.'),
          el('p', 'Soubory jsou uložené na kaceybody. Ukážu je, až se spojení vrátí.'),
          el('button.btn', { type: 'button', onclick: load }, 'Zkusit znovu')])
        : el('p.muted-3', 'Načítám úložiště…'));
      return;
    }
    var kids = queue.map(uploadRow);
    if (shown.length) kids.push(allRow(shown));
    kids = kids.concat(shown.map(fileRow));
    if (!files.length && !queue.length) {
      kids.push(el('div.galempty.stempty', [
        el('span.galempty__mark.galempty__mark--tray', { 'aria-hidden': 'true' }),
        el('h3', 'Úložiště je prázdné.'),
        el('p', 'Nahraj sem cokoliv, třeba fotku, PDF, video nebo archiv, a stáhneš si to na kterémkoli zařízení. Soubory tu zůstanou, dokud je nesmažeš.'),
        el('button.btn.btn--accent', { type: 'button', onclick: function () { $('stFile').click(); } }, 'Nahrát soubory')
      ]));
    } else if (want && !shown.length) {
      kids.push(el('div.galempty.stempty', [
        el('h3', 'Žádný soubor se tak nejmenuje.'),
        el('button.btn', { type: 'button', onclick: function () { find = ''; $('stQuery').value = ''; render(); } }, 'Zrušit hledání')
      ]));
    }
    fill(list, kids);
  }

  /* ---- the other device ---------------------------------------------------------------- */

  function onFrame(msg) {
    // Kacey's app_storage open: the screen, and the file in the náhled if it opens.
    if (msg.event === 'open') {
      go(VIEW);
      if (!msg.id) return;
      var show = function () { var f = byId(msg.id); if (f && viewOf(f.name)) openView(f.id); };
      if (byId(msg.id)) show(); else load().then(show);
      return;
    }
    if (!loaded) return;
    var mine = msg.origin === ORIGIN;
    if (msg.event === 'added' && msg.file) {
      if (files.some(function (f) { return f.id === msg.file.id; })) return;
      files.unshift(msg.file);
      totals.total_bytes += msg.file.bytes;
      if (!mine) {
        fresh[msg.file.id] = true;
        setTimeout(function () { delete fresh[msg.file.id]; if (currentView() === VIEW) render(); }, 2400);
        say('Nový soubor ' + (FROM[msg.file.device] || '') + ': „' + msg.file.name + '“.', null,
          currentView() === VIEW ? null : function () { go(VIEW); });
      }
      render();
    } else if (msg.event === 'removed' && !mine) {
      var open = viewing && (msg.ids || []).indexOf(viewing) !== -1 ? byId(viewing) : null;
      if (open) { closeView(); say('Soubor „' + open.name + '“ byl smazán na druhém zařízení.'); }
      files = files.filter(function (f) { return (msg.ids || []).indexOf(f.id) === -1; });
      (msg.ids || []).forEach(function (id) { delete picked[id]; });
      totals.total_bytes = files.reduce(function (s, f) { return s + f.bytes; }, 0);
      render();
    } else if (msg.event === 'restored' && !mine) {
      load();
    }
  }

  /* ---- the náhled ---------------------------------------------------------------------------
     One file shown as it is, in a sheet: a picture or a video contained on --bg, a sound
     with its player, a PDF in the browser's own viewer (a phone opens it in a tab), a
     text in its first megabyte, a CSV as a table. ‹ › and ←/→ go through the files in the
     list that open, in its order; Escape closes. */

  function byId(id) { return files.find(function (f) { return f.id === id; }); }
  function openable() { return shownNow; }

  function openView(id) {
    viewing = id;
    viewDisarm();
    paintView(true);
    $('stView').hidden = false;
    $('stViewClose').focus();
  }

  function closeView() {
    $('stView').hidden = true;
    viewing = null;
    viewDisarm();
    fill($('stViewStage'), null);       // a video or a sound stops with the sheet
  }

  function stepView(d) {
    var list = openable();
    var i = list.findIndex(function (f) { return f.id === viewing; });
    if (i < 0 || list.length < 2) return;
    viewing = list[(i + d + list.length) % list.length].id;
    viewDisarm();
    paintView(true);
  }

  function viewDisarm() { viewArmed = false; clearTimeout(viewTimer); }

  function paintViewDelete() {
    var del = $('stViewDelete');
    del.textContent = viewArmed ? 'Opravdu smazat?' : 'Smazat';
    del.classList.toggle('btn--dangerfill', viewArmed);
    del.classList.toggle('btn--dangerghost', !viewArmed);
  }

  /** The head and foot; the content itself only when `full` (a repaint of the list must not restart a video). */
  function paintView(full) {
    var f = byId(viewing), v = f && viewOf(f.name);
    if (!f) { closeView(); return; }
    var list = openable();
    var i = list.findIndex(function (x) { return x.id === f.id; });
    $('stViewName').textContent = f.name;
    $('stViewName').title = f.name;
    $('stViewPos').textContent = 'Soubor' + (list.length > 1 && i >= 0 ? ' ' + (i + 1) + '/' + list.length : '');
    $('stPrev').disabled = $('stNext').disabled = list.length < 2 || i < 0;
    $('stViewMeta').textContent = [size(f.bytes), FROM[f.device], when(f.created_at)].filter(Boolean).join(', ');
    $('stViewDownload').href = downloadUrl(f);
    $('stViewDownload').setAttribute('download', f.name);
    $('stViewDownload').setAttribute('data-st-id', f.id);
    paintViewDownload(f);
    paintViewDelete();
    if (!full) return;
    if (v) stage(f, v);
    else fill($('stViewStage'), viewFail(f, 'Tenhle soubor ukázat neumím.', 'Stáhni si ho a otevři v aplikaci, která ho zná.', false));
  }

  function viewFail(f, title, text, canDownload) {
    return el('div.galempty.fview__fail', [
      el('span.galempty__mark.galempty__mark--err', { 'aria-hidden': 'true' }),
      el('h3', title),
      el('p', text),
      canDownload ? el('a.btn', { href: downloadUrl(f), download: f.name, 'data-st-id': f.id }, 'Stáhnout') : null
    ]);
  }

  function stage(f, v) {
    var host = $('stViewStage');
    host.setAttribute('data-kind', v.kind);
    if (!isOnline()) { fill(host, viewFail(f, 'Jsi offline.', 'Soubor je na kaceybody. Ukážu ho, až se spojení vrátí.')); return; }
    var cannot = function () {
      if (viewing !== f.id) return;
      fill(host, viewFail(f, 'Tenhle soubor ukázat neumím.', 'Prohlížeč jeho obsah nepřečetl. Stáhni si ho a otevři v aplikaci, která ho zná.', true));
    };
    if (v.kind === 'image') {
      fill(host, el('div.fview__media', el('img', { src: viewUrl(f), alt: f.name, onerror: cannot })));
    } else if (v.kind === 'video') {
      fill(host, el('div.fview__media', el('video', { src: viewUrl(f), controls: true, playsinline: true, preload: 'metadata', onerror: cannot })));
    } else if (v.kind === 'audio') {
      fill(host, el('div.fview__media.fview__audio', [
        el('p.label', 'Zvuk ' + v.ext.toUpperCase()),
        el('p.fview__audioname', f.name),
        el('audio', { src: viewUrl(f), controls: true, preload: 'metadata', onerror: cannot })
      ]));
    } else if (v.kind === 'pdf') {
      // A phone has no PDF viewer in a page: the PDF opens in a tab of its own.
      fill(host, device() === 'phone'
        ? el('div.galempty.fview__fail', [
            el('h3', 'PDF se otevře v prohlížeči.'),
            el('p', 'Telefon ho neumí ukázat přímo tady, otevře ho na nové kartě.'),
            el('a.btn.btn--accent', { href: viewUrl(f), target: '_blank', rel: 'noopener' }, 'Otevřít PDF')])
        : el('iframe.fview__frame', { src: viewUrl(f), title: f.name }));
    } else {
      showText(f, v, host);
    }
  }

  /* UTF-8, or the Czech Windows code page an older Excel still saves in. A cut-off
     megabyte may end inside a character: up to three bytes are let go. */
  function decode(bytes, cut) {
    for (var i = 0; i <= (cut ? 3 : 0); i++) {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.length - i)); } catch (e) { /* try shorter */ }
    }
    try { return new TextDecoder('windows-1250').decode(bytes); } catch (e) { return new TextDecoder('utf-8').decode(bytes); }
  }

  function parseTable(text, sep, max) {
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length && rows.length <= max; i++) {
      var c = text[i];
      if (q) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else q = false;
      } else if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
    return rows;
  }

  function tableOf(text, e) {
    var first = text.split('\n', 1)[0];
    var count = function (ch) { return first.split(ch).length - 1; };
    var sep = e === 'tsv' ? '\t' : [';', '\t', ','].reduce(function (best, ch) { return count(ch) > count(best) ? ch : best; }, ',');
    return parseTable(text, sep, TABLE_ROWS + 1);
  }

  function showText(f, v, host) {
    if (!f.bytes) { fill(host, el('p.empty.fview__empty', 'Soubor je prázdný.')); return; }
    fill(host, el('p.empty.fview__empty', 'Načítám obsah…'));
    var id = f.id;
    fetch(apiPath(k, 'api/storage/' + encodeURIComponent(f.id) + '/view'), { headers: { Range: 'bytes=0-' + (TEXT_BYTES - 1) }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.arrayBuffer(); })
      .then(function (buf) {
        if (viewing !== id) return;
        var bytes = new Uint8Array(buf);
        var cut = f.bytes > bytes.length;
        // A nul byte early on: whatever the name says, this is not text.
        if (bytes.subarray(0, 8192).indexOf(0) !== -1) {
          fill(host, viewFail(f, 'Tohle není čitelný text.', 'Soubor se jmenuje jako text, ale uvnitř je něco jiného. Stáhni si ho.', true));
          return;
        }
        var text = decode(bytes, cut).replace(/^﻿/, '');
        var note = cut ? 'Ukazuji prvních ' + size(bytes.length) + ' z ' + size(f.bytes) + ', celý soubor si stáhni.' : '';
        if (v.kind === 'table') {
          var rows = tableOf(text, v.ext);
          if (cut && rows.length <= TABLE_ROWS) rows.pop();      // the last row was cut in half
          if (rows.length > TABLE_ROWS) { rows = rows.slice(0, TABLE_ROWS); note = 'Ukazuji prvních ' + TABLE_ROWS.toLocaleString('cs-CZ') + ' řádků, celý soubor si stáhni.'; }
          var cols = rows.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
          var cellOf = function (tag, s) { return el(tag + (/^\s*[-+]?[\d\s]+([.,]\d+)?\s*$/.test(s || '') ? '.is-num' : ''), { title: s && s.length > 40 ? s : null }, s || ''); };
          var padded = function (r) { var out = r.slice(); while (out.length < cols) out.push(''); return out; };
          fill(host, [
            note ? el('p.fview__note', note) : null,
            el('div.fview__tablewrap', el('table.fview__table', [
              el('thead', el('tr', padded(rows[0] || []).map(function (s) { return el('th', s); }))),
              el('tbody', rows.slice(1).map(function (r) { return el('tr', padded(r).map(function (s) { return cellOf('td', s); })); }))
            ]))
          ]);
          return;
        }
        if (v.ext === 'json' && !cut) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* shown as it is */ } }
        fill(host, [
          note ? el('p.fview__note', note) : null,
          text.trim() ? el('pre.fview__text', text) : el('p.empty.fview__empty', 'Soubor je prázdný.')
        ]);
      })
      .catch(function () {
        if (viewing !== id) return;
        fill(host, isOnline()
          ? viewFail(f, 'Obsah se nepodařilo načíst.', 'Zkus soubor otevřít znovu, nebo si ho stáhni.', true)
          : viewFail(f, 'Jsi offline.', 'Soubor je na kaceybody. Ukážu ho, až se spojení vrátí.'));
      });
  }

  /* ---- wiring ---------------------------------------------------------------------------- */

  var offs = [];
  function listen(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    offs.push(function () { target.removeEventListener(type, fn, opts); });
  }

  // This device's order: k.settings (device scope), falling back once to Kacey 1's key.
  var s0 = k.settings.get('sort', null);
  if (s0 !== 'name' && s0 !== 'size' && s0 !== 'new') {
    try { s0 = localStorage.getItem(LEGACY_SORT_KEY); } catch (e) { s0 = null; }
    if (s0 === 'name' || s0 === 'size') k.settings.set('sort', s0);
  }
  if (s0 === 'name' || s0 === 'size') sort = s0;

  section.querySelectorAll('[data-st-sort]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-st-sort') === sort));
    listen(b, 'click', function () {
      sort = b.getAttribute('data-st-sort');
      k.settings.set('sort', sort);
      section.querySelectorAll('[data-st-sort]').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      render();
    });
  });
  listen($('stQuery'), 'input', function () { find = $('stQuery').value; render(); });

  listen($('stUpload'), 'click', function () { $('stFile').click(); });
  listen($('stFile'), 'change', function () { addUploads($('stFile').files); $('stFile').value = ''; });

  listen($('stSelDownload'), 'click', function () { downloadMany(pickedFiles()); });
  listen($('stSelDelete'), 'click', function () { if (armed === 'sel') remove(pickedFiles()); else arm('sel'); });
  listen($('stSelClear'), 'click', clearPick);
  listen(document, 'keydown', function (ev) {
    if (!$('stView').hidden) {
      // A player's own arrows seek; everywhere else they step through the files.
      var media = ev.target && /^(VIDEO|AUDIO)$/.test(ev.target.tagName);
      if (ev.key === 'Escape') { ev.stopPropagation(); closeView(); }
      else if (ev.key === 'ArrowLeft' && !media) stepView(-1);
      else if (ev.key === 'ArrowRight' && !media) stepView(1);
      return;
    }
    if (ev.key === 'Escape' && currentView() === VIEW && pickedFiles().length) { ev.stopPropagation(); clearPick(); }
  }, true);

  // The náhled.
  listen($('stViewClose'), 'click', closeView);
  listen($('stPrev'), 'click', function () { stepView(-1); });
  listen($('stNext'), 'click', function () { stepView(1); });
  listen($('stView'), 'click', function (ev) { if (ev.target === $('stView')) closeView(); });
  listen($('stViewDelete'), 'click', function () {
    var f = byId(viewing);
    if (!f) return;
    if (viewArmed) { closeView(); remove([f]); return; }
    viewArmed = true;
    clearTimeout(viewTimer);
    viewTimer = setTimeout(function () { viewArmed = false; paintViewDelete(); }, 4000);
    paintViewDelete();
  });

  // Files dragged anywhere over the list card.
  var card = $('stCard'), depth = 0;
  var dropOff = function () { depth = 0; $('stDrop').hidden = true; };
  listen(card, 'dragenter', function (ev) {
    if (!ev.dataTransfer || Array.prototype.indexOf.call(ev.dataTransfer.types, 'Files') < 0) return;
    ev.preventDefault(); depth++; $('stDrop').hidden = false;
  });
  listen(card, 'dragover', function (ev) { if (!$('stDrop').hidden) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; } });
  listen(card, 'dragleave', function () { if (--depth <= 0) dropOff(); });
  listen(card, 'drop', function (ev) { ev.preventDefault(); dropOff(); addUploads(ev.dataTransfer.files); });

  // Leaving mid-upload would lose it: the browser asks first.
  listen(window, 'beforeunload', function (ev) { if (uploading) { ev.preventDefault(); ev.returnValue = ''; } });

  // Offline, a download link would only fail in the browser's own bar: say why instead.
  // On a phone the page takes the file down itself (downloadMany), a computer follows the link.
  var offlineGet = function (ev) {
    var a = ev.target.closest && ev.target.closest('a[download]');
    if (!a) return;
    if (!isOnline()) { ev.preventDefault(); say('Jsi offline, stáhnout půjde, až se připojím.'); return; }
    if (!viaPage()) return;
    var f = byId(a.getAttribute('data-st-id'));
    if (!f) return;
    ev.preventDefault();
    if (getting[f.id]) return;          // already on its way
    downloadMany([f]);
  };
  listen($('stList'), 'click', offlineGet);
  listen($('stView'), 'click', offlineGet);

  /* The connection came back (core bus 'conn'): reload, and what failed only
     because the connection went goes up again by itself. */
  var away = false;
  function onConn(st) {
    if (st === 'offline') { away = true; return; }
    if (st !== 'online') return;
    if (away || failed) { away = false; load(); }
    var again = queue.filter(function (u) { return u.state === 'failed' && !u.final && u.offline; });
    again.forEach(function (u) { u.state = 'wait'; u.error = ''; u.sent = 0; u.offline = false; });
    if (again.length) { render(); next(); }
  }

  function destroy() {
    queue.forEach(function (u) { if (u.xhr) { try { u.xhr.abort(); } catch (e) { /* gone */ } } });
    aborts.forEach(function (c) { try { c.abort(); } catch (e) { /* gone */ } });
    aborts = [];
    clearTimeout(armTimer); clearTimeout(viewTimer);
    offs.forEach(function (off) { try { off(); } catch (e) { /* gone */ } });
    offs = [];
  }

  return {
    load: load,
    onFrame: onFrame,
    onConn: onConn,
    closeView: function () { if (viewing) closeView(); },
    isUploading: function () { return uploading; },
    onCount: function (fn) { onCount = fn; },
    /* For the block and the client service: the list as this page has it. */
    snapshot: function () { return { loaded: loaded, failed: failed, files: files.slice(), total_bytes: totals.total_bytes, free_bytes: totals.free_bytes }; },
    upload: function () { $('stFile').click(); },
    open: function (id) { onFrame({ event: 'open', id: id || null }); },
    destroy: destroy
  };
}
