/* =========================================================================
   notifications — client entry.

   - view watch (Hlídač zpráv — client/watch.js, watch.html, watch.css) with the
     dialog Hlídat zprávy and the flash (watch-sheet.html), appended to <body>;
     frames `watchers`, `watch_hit`, `watch_ask`; the active count as its badge.

   Kacey 1 had no screen for the phone's notifications (the Oznámení / DMs
   screens are out of the port's scope, DECISIONS.md — a later part of this
   plugin, designed first). The page only got the `notifications` frame and
   ignored it; this entry keeps the latest unread counts from that frame and
   offers them to other plugin UIs:

   client service notifications.v1:
     unread() -> { all, dm } | null   (null until the first frame / fetch)
     refresh() -> Promise<{ all, dm }> (GET /api/notifications/apps)
     onChange(fn) -> off              (fn({ all, dm, fresh, removed }))
   ========================================================================= */

import { createWatch } from './watch.js';

export default async function register(k) {
  var counts = null;
  var listeners = new Set();

  function set(next, extra) {
    if (!next || typeof next.all !== 'number') return;
    counts = { all: next.all, dm: next.dm || 0 };
    listeners.forEach(function (fn) {
      try { fn(Object.assign({}, counts, extra || {})); } catch (e) { console.warn('[notifications] listener', e); }
    });
  }

  k.on('notifications', function (f) {
    set(f && f.unread, { fresh: (f && f.fresh) || [], removed: (f && f.removed) || 0 });
  });

  async function refresh() {
    try {
      var r = await fetch('/api/notifications/apps');
      if (r.ok) { var j = await r.json(); set(j.unread); }
    } catch (e) { /* offline: keep the last counts */ }
    return counts;
  }

  k.provide('notifications.v1', {
    unread: function () { return counts ? Object.assign({}, counts) : null; },
    refresh: refresh,
    onChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.add(fn);
      return function () { listeners.delete(fn); };
    }
  });

  /* ---- hlídač zpráv --------------------------------------------------------- */
  var ui = null;
  var pending = [];                    // frames that came before the screen was ready
  function onFrame(name) {
    return function (msg) { if (ui) ui[name](msg); else pending.push([name, msg]); };
  }
  k.on('watchers', onFrame('onList'));
  k.on('watch_hit', onFrame('onHit'));
  k.on('watch_ask', onFrame('ask'));
  k.events.on('conn', function (st) { if (ui) ui.onConn(st); });

  var view = k.view({
    id: 'watch', template: './watch.html', css: './watch.css', className: 'view--wide',
    enter: function () { if (ui) ui.load(); }
  });

  var res = await fetch(k.base + 'watch-sheet.html', { cache: 'no-cache' });
  if (!res.ok) throw new Error('watch-sheet.html: HTTP ' + res.status);
  var layer = document.createElement('div');
  layer.setAttribute('data-plugin', k.id);
  layer.innerHTML = await res.text();              // the plugin's own template, not user text
  if (view && view.mounted) await view.mounted;
  if (!k.alive()) return;
  document.body.appendChild(layer);

  ui = createWatch(k, document.querySelector('.view[data-view="' + (k.candidate ? 'watch@candidate' : 'watch') + '"]'), layer);
  pending.splice(0).forEach(function (p) { ui[p[0]](p[1]); });
  ui.load();                           // the badge in the nav, before anyone opens the screen
  k.onDispose(function () {
    if (ui) ui.destroy();
    if (layer.parentNode) layer.parentNode.removeChild(layer);
  });
}
