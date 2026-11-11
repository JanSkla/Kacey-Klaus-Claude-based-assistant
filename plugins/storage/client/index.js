/* =========================================================================
   storage — client entry (Kacey 1: public/js/views/storage.js, the storage
   section and the #stView sheet of index.html, the Úložiště rules of
   styles.css, the `storage` case of net/protocol.js, the static nav entries
   with #navBadgeStorage / #moreStorageMeta).

   - view storage (Úložiště — list, upload with progress, drag-and-drop,
     multi-select, náhled; nav order 62, the file count as its badge);
   - the náhled sheet (sheet.html), appended to <body>;
   - the `storage` frame keeps an open list current (added / removed /
     restored from the other device) and opens the screen for Kacey's
     app_storage open;
   - block recent (Úložiště — the newest files) for the layout mesh;
   - client service storage.v1: { open(id), upload(), snapshot() }.
   ========================================================================= */

import { el, fill } from '/js/sdk/kit.js';
import { createStorageView } from './view.js';
import { size, souboru, when, FROM } from './util.js';
import { viewOf } from '../shared/filekind.js';

export default async function register(k) {
  var VIEW = k.candidate ? 'storage@candidate' : 'storage';
  var ui = null;
  var pending = [];                    // frames that came before the view was ready

  var view = k.view({
    id: 'storage', template: './view.html', css: './view.css', className: 'view--wide',
    enter: function () { if (ui) ui.load(); }
  });

  k.on('storage', function (msg) { if (ui) ui.onFrame(msg); else pending.push(msg); });
  k.events.on('conn', function (st) { if (ui) ui.onConn(st); });

  /* ---- block storage.recent ---------------------------------------------- */
  var hosts = new Set();

  function renderBlock(host) {
    var s = ui ? ui.snapshot() : { loaded: false, failed: false, files: [], total_bytes: 0 };
    var list = s.files.slice(0, 5);
    var body;
    if (list.length) {
      body = el('ul.strecent__list', list.map(function (f) {
        var shows = !!viewOf(f.name);
        return el('li.strecent__row', [
          el('button.strecent__name', {
            type: 'button', title: f.name,
            onclick: function () { if (ui) { if (shows) ui.open(f.id); else k.nav.go('storage'); } }
          }, f.name),
          el('span.strecent__meta.num', size(f.bytes) + ' · ' + when(f.created_at) + (FROM[f.device] ? ' · ' + FROM[f.device] : ''))
        ]);
      }));
    } else {
      body = el('p.muted-3.strecent__empty', s.failed ? 'Úložiště se nepodařilo načíst.'
        : s.loaded ? 'Úložiště je prázdné.' : 'Načítám…');
    }
    fill(host, el('section.card.strecent', { 'data-plugin': 'storage' }, [
      el('div.card__head', [
        el('h2.card__title', 'Úložiště'),
        el('span.muted.num.push', s.loaded && s.files.length ? souboru(s.files.length) + ' · ' + size(s.total_bytes) : '')
      ]),
      el('div.strecent__body', [body]),
      el('div.card__foot.row', [
        el('button.btn.btn--accent.btn--sm', { type: 'button', onclick: function () { if (ui) ui.upload(); } }, 'Nahrát soubory'),
        el('button.btn.btn--sm', { type: 'button', onclick: function () { k.nav.go('storage'); } }, 'Úložiště')
      ])
    ]));
  }

  k.block({
    id: 'recent',
    css: './view.css',
    mount: function (host) { hosts.add(host); renderBlock(host); },
    unmount: function (host) { hosts.delete(host); }
  });

  k.provide('storage.v1', {
    open: function (id) { k.nav.go('storage'); if (ui && id) ui.open(id); },
    upload: function () { if (ui) ui.upload(); },
    snapshot: function () { return ui ? ui.snapshot() : null; }
  });

  /* The náhled sheet: the plugin's own template, appended to <body> like any modal. */
  var sheet = null;
  try {
    var res = await fetch(k.base + 'sheet.html', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var holder = document.createElement('div');
    holder.innerHTML = await res.text();             // the plugin's own template, not user text
    sheet = holder.querySelector('#stView');
  } catch (e) {
    console.error('[plugin storage] sheet.html', e);
  }
  if (!sheet) sheet = el('div.sheet', { id: 'stView', hidden: true });
  // A stale copy (a reload of this plugin on the same page) goes first: ids must stay unique.
  var old = document.getElementById('stView');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  sheet.setAttribute('data-plugin', k.id);
  document.body.appendChild(sheet);

  if (view && view.mounted) await view.mounted;
  if (!k.alive()) { if (sheet.parentNode) sheet.parentNode.removeChild(sheet); return; }

  var section = document.querySelector('.view[data-view="' + VIEW + '"]');
  ui = createStorageView(k, section, sheet);
  ui.onCount(function (n) {
    k.nav.badge('storage', n ? String(n) : '');
    hosts.forEach(renderBlock);
  });
  pending.splice(0).forEach(function (msg) { ui.onFrame(msg); });
  // The count in the nav, before anyone opens the screen (Kacey 1 did the same).
  ui.load();

  k.onDispose(function () {
    if (ui) ui.destroy();
    hosts.clear();
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
  });
}
