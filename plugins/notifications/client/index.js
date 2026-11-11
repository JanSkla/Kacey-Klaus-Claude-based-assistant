/* =========================================================================
   notifications — client entry.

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
}
