/* =========================================================================
   timers — client entry (Kacey 1: public/js/views/timers.js, the
   data-view="timer" section of index.html, the timer rules of styles.css,
   the static sidenav / more-sheet entries).

   - view timer (#timer — Časovače: Rychle, Vlastní, Uložené, the running
     rail); the hash route stays Kacey 1's;
   - block running (Časovače — what runs now, a few quick starts);
   - client service timers.v1: { start(secs, name?), active() }.

   Data: the legacy app section `timers` ({ presets }) through the kit's
   store, owned by this plugin's server. Running timers are page-local.
   ========================================================================= */

import { el, ui, mmss, store, currentView } from '/js/sdk/kit.js';
import { mountView, unmountView, render, onRender, onCount, startTimer, activeTimers, toggle, dispose } from './timers.js';

var BLOCK_QUICK = [300, 600, 900, 1800];

export default async function register(k) {
  var VIEW = k.candidate ? 'timer@candidate' : 'timer';

  k.view({
    id: 'timer', template: './view.html', css: './view.css', className: 'view--wide',
    mount: function (section) { mountView(section); },
    enter: function () { render(); },
    unmount: function () { unmountView(); }
  });

  onCount(function (n) {
    k.nav.badge('timer', n ? String(n) : '');
    if (k.viewNote) k.viewNote('timer', n ? n + ' běží' : '');
  });
  store.onChange(function () { if (k.alive() && currentView() === VIEW) render(); });

  /* ---- block timers.running ---------------------------------------------- */
  var hosts = new Set();

  function paint(host) {
    var list = activeTimers();
    var body = el('div.lines', list.length ? list.slice(0, 4).map(function (t) {
      var done = t.left === 0, name = t.label || 'Časovač ' + mmss(t.total);
      return ui.row({
        title: name, meta: done ? 'doběhl' : t.running ? null : 'stojí', onClick: function () { k.nav.go('timer'); },
        trailing: [el('button.linkbtn', { type: 'button', 'aria-label': (done ? 'Znovu' : t.running ? 'Pauza' : 'Pokračovat') + ': ' + name, onclick: function () { toggle(t.id); } },
          done ? 'Znovu' : t.running ? 'Pauza' : 'Pokračovat'), el('span.num', mmss(t.left))]
      });
    }) : ui.row({ title: 'Nic neběží', onClick: function () { k.nav.go('timer'); } }));
    ui.card({
      host: host, data: { plugin: 'timers' }, title: 'Časovače',
      bare: true, body: body,
      foot: BLOCK_QUICK.map(function (secs) {
        return { label: (secs / 60) + ' min', onClick: function () { startTimer(secs, ''); } };
      })
    });
  }

  var off = onRender(function () { if (k.alive()) hosts.forEach(function (h) { if (h.isConnected) paint(h); }); });

  k.block({
    id: 'running',
    css: './view.css',
    mount: function (host) { hosts.add(host); paint(host); },
    unmount: function (host) { hosts.delete(host); }
  });

  k.provide('timers.v1', {
    /** (secs, name?) — start a page-local timer */
    start: function (secs, name) { var s = Math.round(Number(secs)); if (s > 0) startTimer(s, name || ''); },
    /** () -> [{ id, label, total, left, running }] */
    active: function () { return activeTimers().slice(); }
  });

  k.onDispose(function () { off(); dispose(); });
}
