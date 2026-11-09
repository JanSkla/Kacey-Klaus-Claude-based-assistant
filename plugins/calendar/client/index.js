/* =========================================================================
   calendar — client entry (Kacey 1: public/js/ui/calendar.js, the
   data-view="calendar" section and the #sickPanel sheet of index.html, the
   home rail's "Dnes" card).

   - view: calendar (nav entry Kalendář, order 10, primary; the badge is the
     day of the month — the logical day, like the calendar);
   - block: today (Dnes — the agenda on a phone, the day lane on a desktop;
     the home rail's slot calendar.today and any layout cell);
   - block: next (Další v kalendáři — the next timed event or task today,
     "Zeptat se na to");
   - the sick-days sheet (sick.html), a modal .sheet of the plugin's own on
     <body> (sheets are not a layout surface);
   - client service calendar.v1 for the shell's views that are not plugins
     yet (main rail, brief, morning) and the tasks plugin's "why" panel:
     { openDay(date, eventId?), nextUp(), todayEvents(), todaySummary(),
       renderDayTimeline(host, opts), refresh() }.

   Data: GET /api/calendar (this plugin's server), the legacy app section
   `calOn` (Zdroje) through the kit's store, tasks through the tasks
   plugin's client service tasks.v1, the routine through store.data.routine
   (the routine plugin's section) and POST /api/routine/alter.
   ========================================================================= */

import { clock } from '/js/sdk/kit.js';
import {
  startCalendar, disposeCalendar, initCalendarView, initSickSheet, enterCalendar,
  mountTodayBlock, unmountTodayBlock, mountNextBlock, unmountNextBlock,
  openDay, nextUp, todayEvents, todaySummary, renderDayTimeline, refreshCalendar
} from './calendar.js';

export default async function register(k) {
  var view = k.view({
    id: 'calendar',
    template: './view.html',
    css: './view.css',
    className: 'view--cal',
    mount: function () { initCalendarView(); },
    enter: function () { enterCalendar(); }
  });

  /* The sheet: the plugin's own template, appended to <body> like any modal. */
  var holder = document.createElement('div');
  try {
    var res = await fetch(k.base + 'sick.html', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    holder.innerHTML = await res.text();             // the plugin's own template, not user text
  } catch (e) {
    console.error('[plugin calendar] sick.html', e);
  }
  // A stale copy (a reload of this plugin on the same page) goes first: ids must stay unique.
  var old = document.getElementById('sickPanel');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  var sheet = holder.querySelector('#sickPanel');
  if (sheet) {
    sheet.setAttribute('data-plugin', k.id);
    document.body.appendChild(sheet);
  }

  startCalendar(k);
  initSickSheet();
  k.onDispose(function () {
    disposeCalendar();
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
  });

  k.provide('calendar.v1', {
    openDay: openDay,
    nextUp: nextUp,
    todayEvents: todayEvents,
    todaySummary: todaySummary,
    renderDayTimeline: renderDayTimeline,
    refresh: refreshCalendar
  });

  /* In the home rail's slot the host is the card itself; in a layout cell, a card inside it. */
  function cardIn(host) {
    if (host.classList.contains('card')) return host;
    var card = document.createElement('section');
    card.className = 'card';
    host.appendChild(card);
    return card;
  }
  function cardOf(host) { return host.classList.contains('card') ? host : host.querySelector('section.card'); }

  k.block({
    id: 'today',
    css: './view.css',
    mount: function (host) { mountTodayBlock(cardIn(host)); },
    unmount: function (host) { unmountTodayBlock(cardOf(host)); }
  });
  k.block({
    id: 'next',
    css: './view.css',
    mount: function (host) { mountNextBlock(cardIn(host)); },
    unmount: function (host) { unmountNextBlock(cardOf(host)); }
  });

  /* The nav's badge: the day of the month (the logical day). */
  function badge() { k.nav.badge('calendar', String(Number(clock.today().slice(8)))); }
  badge();
  k.events.on('day', badge);
  k.events.on('clock', badge);

  return view && view.mounted;
}
