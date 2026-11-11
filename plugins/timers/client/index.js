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

import { el, fill, mmss, store, currentView } from '/js/sdk/kit.js';
import { mountView, unmountView, render, onRender, startTimer, activeTimers, toggle, dispose } from './timers.js';

var BLOCK_QUICK = [300, 600, 900, 1800];

export default async function register(k) {
  var VIEW = k.candidate ? 'timer@candidate' : 'timer';

  k.view({
    id: 'timer', template: './view.html', css: './view.css', className: 'view--split',
    mount: function (section) { mountView(section); },
    enter: function () { render(); },
    unmount: function () { unmountView(); }
  });

  store.onChange(function () { if (k.alive() && currentView() === VIEW) render(); });

  /* ---- block timers.running ---------------------------------------------- */
  var hosts = new Set();

  function paint(host) {
    var list = activeTimers();
    var body = list.length ? el('div.tmblock__list', list.slice(0, 4).map(function (t) {
      var done = t.left === 0;
      return el('div.tmblock__row' + (done ? '.is-done' : t.running ? '' : '.is-paused'), [
        el('b', t.label || ('časovač ' + mmss(t.total))),
        el('button.link', { type: 'button', onclick: function () { toggle(t.id); } }, done ? 'Znovu' : t.running ? 'Pauza' : 'Pokračovat'),
        el('span.tmblock__left', mmss(t.left))
      ]);
    })) : el('p.muted-3.tmblock__list', 'Nic neběží.');
    fill(host, el('section.card.tmblock', { 'data-plugin': 'timers' }, [
      el('div.card__head', [
        el('h2.card__title', 'Časovače'),
        el('button.link.push', { type: 'button', onclick: function () { k.nav.go('timer'); } }, 'Otevřít')
      ]),
      body,
      el('div.card__foot.row.tmblock__quick', BLOCK_QUICK.map(function (secs) {
        return el('button.btn.btn--sm', { type: 'button', onclick: function () { startTimer(secs, ''); } }, (secs / 60) + ' min');
      }))
    ]));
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
