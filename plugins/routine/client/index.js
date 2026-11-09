/* =========================================================================
   routine — client entry (Kacey 1: public/js/views/routine.js and the
   #routinePanel sheet of index.html).

   - the planner sheet (planner.html + planner.js): the default week painted
     in 15-minute slots, wake / sleep hours, notes / room / teacher / class
     type. A modal .sheet of the plugin's own on <body> (sheets are not a
     layout surface); opened through the client service below;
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

import { el, fill, store, routineCats, routineDay, clock, hhmm } from '/js/sdk/kit.js';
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

  /* The sheet: the plugin's own template, appended to <body> like any modal. */
  var holder = document.createElement('div');
  holder.setAttribute('data-plugin', k.id);
  try {
    var res = await fetch(k.base + 'planner.html', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    holder.innerHTML = await res.text();             // the plugin's own template, not user text
  } catch (e) {
    console.error('[plugin routine] planner.html', e);
  }
  // A stale copy (a reload of this plugin on the same page) goes first: ids must stay unique.
  var old = document.getElementById('routinePanel');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  var sheet = holder.querySelector('#routinePanel');
  if (sheet) {
    document.body.appendChild(sheet);
    initRoutine();
  }
  k.onDispose(function () {
    disposeRoutine();
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
  });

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
    var rows = view.blocks.map(function (b) {
      var off = !routineDay.isActive(b);
      var cat = CATS[b.cat] || { label: b.cat, color: 'var(--line2)' };
      var where = [b.room, b.who].filter(Boolean).join(' · ');
      return el('div.rtoday__row' + (off ? '.is-off' : ''), [
        el('span.rtoday__time.num', hhmm(b.s) + '–' + hhmm(b.e)),
        el('i.swatch', { style: 'background:' + cat.color }),
        el('span.rtoday__name', [
          el('b', b.note || cat.label),
          where ? el('em', where) : null,
          off && b.reason ? el('em', b.reason) : null
        ])
      ]);
    });
    fill(entry.list, rows.length ? rows : el('p.empty', 'Dnes nic natřeného. Rutinu namaluješ v plánovači.'));
    entry.state.textContent = view.altered ? 'dnes upraveno' : '';
  }

  function renderAll() {
    if (!k.alive()) return;
    hosts.forEach(function (entry) { if (entry.card.isConnected) paint(entry); });
  }

  k.block({
    id: 'today',
    mount: function (host) {
      // In a shell slot the host is the card itself; in a layout cell, a card inside it.
      var card = host.classList.contains('card') ? host : host.appendChild(document.createElement('section'));
      card.classList.add('card', 'rtoday');
      var list = el('div.card__body.card__body--scroll.rtoday__list');
      var state = el('span.muted-3.rtoday__state');
      fill(card, [
        el('div.card__head', [
          el('h2.card__title', 'Rutina dnes'),
          state,
          el('button.link.push', { type: 'button', onclick: function () { openRoutine(true); } }, 'Upravit rutinu')
        ]),
        list
      ]);
      var entry = { card: card, list: list, state: state };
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
