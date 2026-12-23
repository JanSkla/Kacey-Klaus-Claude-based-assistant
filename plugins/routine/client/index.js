/* =========================================================================
   routine — client entry (Kacey 1: public/js/views/routine.js and the
   #routinePanel sheet of index.html).

   - the window Plánovač rutiny (planner.js): the default week painted by
     hours and quarters, wake / sleep hours, notes / room / teacher / class
     type; opened through the client service below;
   - block: today (Rutina dnes) — today's blocks as the date really has
     them (core/routine-day.js effectiveDay: overrides applied), with
     "Upravit rutinu";
   - client service routine.v1 for the shell's not-yet-ported calendar
     (its "Upravit rutinu" button): { open(show?), blocksFor(day),
     dayIndexOfDate(date), CATS }.

   Data: the legacy app section `routine` through the kit's store
   (GET /api/app, PUT /api/app/routine with origin) — owned by this
   plugin's server. The routine bar on a calendar date (+ Blok, Nemoc /
   volno, Obnovit výchozí) stays with the calendar and writes through
   POST /api/routine/alter, served by this plugin.
   ========================================================================= */

import { el, ui, store, routineCats, routineDay, clock, hhmm } from '/js/sdk/kit.js';
import { initRoutine, disposeRoutine, openRoutine, blocksFor, dayIndexOfDate } from './planner.js';

var CATS = routineCats.CATS;

export default async function register(k) {
  /* The planner's styles serve the block too; one link for both. */
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = k.base + 'view.css';
  link.setAttribute('data-plugin', k.id);
  document.head.appendChild(link);
  k.onDispose(function () { if (link.parentNode) link.parentNode.removeChild(link); });

  initRoutine();
  k.onDispose(disposeRoutine);

  k.provide('routine.v1', {
    open: function (show) { openRoutine(show !== false); },
    blocksFor: blocksFor,
    dayIndexOfDate: dayIndexOfDate,
    CATS: CATS
  });

  /* ---- Rutina dnes ------------------------------------------------------ */
  var hosts = new Set();

  function paint(entry) {
    var day = clock.today();
    var view = routineDay.effectiveDay(store.data.routine || {}, day);
    var at = new Date(), now = at.getHours() * 60 + at.getMinutes();
    if (at.getDate() !== Number(day.slice(8))) now += 1440;      // after midnight it is still the same day
    var rows = view.blocks.map(function (b) {
      var off = !routineDay.isActive(b);
      var cat = CATS[b.cat] || { label: b.cat, color: 'var(--line2)' };
      var where = [b.room, b.who].filter(Boolean).join(' · ');
      return ui.row({
        title: b.note || cat.label, color: cat.color, past: off || b.e <= now, trailing: hhmm(b.s),
        meta: [off ? 'zrušeno' : '', off && b.reason, b.room, b.who].filter(Boolean).join(', ') || null
      });
    });
    entry.card.update({ body: rows.length ? el('div.lines', rows) : ui.empty({ inline: true, text: 'Dnes nic natřeného. Rutinu namaluješ v plánovači.' }) });
    entry.state.textContent = view.altered ? 'dnes upraveno' : '';
  }

  function renderAll() {
    if (!k.alive()) return;
    hosts.forEach(function (entry) { if (entry.card.isConnected) paint(entry); });
  }

  k.block({
    id: 'today',
    mount: function (host) {
      var state = el('span.card__aside');
      var card = ui.card({
        host: host, title: 'Rutina dnes', meta: state,
        action: { label: 'Upravit', onClick: function () { openRoutine(true); } },
        scroll: true, body: []
      });
      var entry = { card: card, state: state };
      card.__routineToday = entry;
      hosts.add(entry);
      paint(entry);
    },
    unmount: function (host) {
      var card = host.classList.contains('card') ? host : host.querySelector('section.card');
      if (card && card.__routineToday) { hosts.delete(card.__routineToday); card.__routineToday = null; }
    }
  });

  store.onChange(renderAll);
  k.events.on('clock', renderAll);
  k.onDispose(function () { hosts.clear(); });
}
