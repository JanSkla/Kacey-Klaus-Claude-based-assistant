/* =========================================================================
   calendar — client entry (Kacey 1: public/js/ui/calendar.js, the
   data-view="calendar" section of index.html, the home rail's "Dnes" card).

   - view: calendar (nav entry Kalendář, order 10, primary; the badge is the
     day of the month — the logical day, like the calendar);
   - block: today (Dnes — the day's events and routine blocks as lines;
     the home rail's slot calendar.today and any layout cell);
   - block: next (Další v kalendáři — the next timed event or task today,
     "Zeptat se na to");
   - client service calendar.v1 for the shell's views that are not plugins
     yet (main rail, brief, morning) and the tasks plugin's "why" panel:
     { openDay(date, eventId?), nextUp(), nextCard(), todayEvents(), todaySummary(),
       renderDayTimeline(host, opts), refresh() }.

   Data: GET /api/calendar (this plugin's server), the legacy app section
   `calOn` (Zdroje) through the kit's store, tasks through the tasks
   plugin's client service tasks.v1, the routine through store.data.routine
   (the routine plugin's section) and POST /api/routine/alter.
   ========================================================================= */

import { clock } from '/js/sdk/kit.js';
import {
  startCalendar, disposeCalendar, initCalendarView, enterCalendar, openMenu,
  mountTodayBlock, unmountTodayBlock, mountNextBlock, unmountNextBlock,
  openDay, nextUp, nextCard, todayEvents, todaySummary, renderDayTimeline, refreshCalendar
} from './calendar.js';

export default async function register(k) {
  var view = k.view({
    id: 'calendar',
    template: './view.html',
    css: './view.css',
    className: 'view--cal',
    actions: [{ icon: 'more', label: 'Nabídka kalendáře', onClick: openMenu }],
    mount: function () { initCalendarView(); },
    enter: function () { enterCalendar(); }
  });

  startCalendar(k);
  k.onDispose(disposeCalendar);

  k.provide('calendar.v1', {
    openDay: openDay,
    nextUp: nextUp,
    nextCard: nextCard,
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
