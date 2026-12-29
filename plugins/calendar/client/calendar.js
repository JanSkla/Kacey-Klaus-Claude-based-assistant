/* =========================================================================
   THE CALENDAR.

   Reads /api/calendar, which reads klaus_memory's `calendar_event` table
   directly. Writes go through /api/calendar/:id/{update,delete}, which run
   klaus_memory rather than touching SQLite — conflicts, updated_at and the
   external write-through all belong to it.

   Three things draw from the same fetched month:
     - the month grid, which says which days hold anything;
     - the day lane, the waking day fitted to the page, with the week's routine
       and the day's real events in one column;
     - the "Today" panel on the main view.

   Tasks with a due date are drawn here too, from the store rather than the
   server: one with a time as a small box beside the events, one with only a
   date above the hours. Tapping one ticks it off. They are a "source" of their
   own in Zdroje, so they can be switched off like any calendar.

   Kacey also writes the calendar through conversation, so net/protocol.js
   emits 'calendar:refresh' on the bus when one of her calendar tools
   finishes; otherwise an open view would sit on rows that are no longer true.

   Kacey 2: the calendar plugin's client (plugins/calendar). Its markup is
   view.html; its windows are k.ui.sheet. The home rail's
   "Dnes" panel is the block calendar.today, "Další v kalendáři" the block
   calendar.next. Imports only the kit and its own files.

   An event can be unsure (Kacey's own flag, `tentative` in the payload): it is
   drawn dashed with a "?" after its title, and its window settles it.

   The routine under the events is the date's own, not just its weekday's: a
   block cancelled or moved for that day is drawn hollow, one added for it
   carries a "+", and a finished day is drawn from its cemented copy (sent with
   the month). Tapping a block changes it for that one date; "Nemoc / volno"
   cancels a range of days. Everything goes through /api/routine/alter — the
   same alter() Kacey's app_routine_alter calls (plugins/routine) — except
   amending a cemented day, which only Kacey can do.

   Transfers (Byt → Škola) and events' places come from the location plugin's
   client service (location.v1); what a transfer looks like is transfers.js.
   Without that plugin, or when it fails, the lane is as if there were none.

   Titles come from the model and from external calendars, so every one of them
   reaches the DOM through textContent.
   ========================================================================= */

import {
  $, el, fill, ui, hhmm as fmtMin, store, go, say, routineCats, routineDay as routineDayLib, due,
  openSheet, closeSheet, psheet, submit, clock
} from '/js/sdk/kit.js';
import { LINE, covers, dayShapes, dayStart, hm, lasting, place, worldChanges } from './transfers.js';

var CATS = routineCats.CATS, CATEGORY_KEYS = routineCats.CATEGORY_KEYS, KINDS = routineCats.KINDS;
var effectiveDay = routineDayLib.effectiveDay, isActive = routineDayLib.isActive, activeBlocks = routineDayLib.activeBlocks;
var bucketOf = due.bucketOf, parseDue = due.parseDue;
var sheetOpen = psheet.isOpen;

/* The plugin's client ctx (k), set by initCalendar. Other plugins are reached
   through their client services only (k.use): tasks.v1 for the lane's tasks
   (without it, the store's copy, read-only), routine.v1 for the planner. */
var K = null;
function tasksSvc() { return K ? K.use('tasks.v1') : null; }
function tasks() { var s = tasksSvc(); return s ? s.tasks() : []; }   // no plugin, no tasks: the store may still hold the old list
function toggleTask(id) { var s = tasksSvc(); if (s) s.toggleTask(id); }

var DOW_SHORT = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'];
var MON = ['ledna', 'února', 'března', 'dubna', 'května', 'června',
           'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
var MON_NOM = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen',
               'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

var month = null;          // 'YYYY-MM'; null = whatever the server calls current
var selected = null;       // 'YYYY-MM-DD' — the first day shown in the lane
var span = 1;              // how many days the lane shows, 1..7
var payload = null;        // the month the grid is showing
var loadFailed = false;    // the last read failed: with nothing to show, the cards say so
var payloads = {};         // every month fetched since the last refresh, by 'YYYY-MM'
var fetching = {};         // months on their way
var loading = false;
var dragAnchor = null;     // the day a drag across the month grid started on
var fetchedAt = 0;         // when the server last answered, for a page coming back
var STALE_MS = 10 * 60000; // back after longer than this: fetch again, Kacey may have written

/* A range can run past the end of the month on screen — a week from the 29th
   is mostly next month — so the lane reads days from whichever fetched month
   holds them, and asks for a missing one rather than drawing it empty. */

/* ---- helpers ------------------------------------------------------------ */

function shiftMonth(m, delta) {
  var p = m.split('-').map(Number);
  var d = new Date(p[0], p[1] - 1 + delta, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

function clockOf(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function minutesOf(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return 0;
  return d.getHours() * 60 + d.getMinutes();
}

/** Monday-first weekday index of a 'YYYY-MM-DD'. */
function dowOf(date) {
  var p = date.split('-').map(Number);
  return (new Date(p[0], p[1] - 1, p[2]).getDay() + 6) % 7;
}

/** The calendar source an event belongs to — what the sources filter switches. */
function sourceOf(e) {
  return String(e.source || e.origin || 'jiné');
}

/* A stable colour per source. The first source is the text colour (it is the
   personal one in every setup seen so far); the rest take the category hues,
   so a colour does not change meaning when a calendar is added. */
var SOURCE_COLOURS = ['var(--ink)', '#8E6CF0', '#1D9E92', '#D99A1C', '#E0609C', '#3F9E58'];
var sourceOrder = [];

/* A transfer's route, and "mimo známou lokaci": data colours like the sources'. */
var WAY = '#78a9ff', MIMO = '#a56eff';

function colourFor(source) {
  if (source === TASKS) return 'var(--ink)';
  var i = sourceOrder.indexOf(source);
  if (i === -1) { sourceOrder.push(source); i = sourceOrder.length - 1; }
  return SOURCE_COLOURS[i % SOURCE_COLOURS.length];
}

/* An unsure event ("?" on a poster, "maybe Saturday") — Kacey's own flag, sent
   by /api/calendar. Dotted instead of solid, and a "?" before the title.
   An invitation the owner has not said yes to in Google (`response`
   needsAction, or "Možná" = tentative, read at each sync) is drawn the same
   way; once accepted there, the next sync takes the "?" away. */
function invited(e) { return !!(e && (e.response === 'needsAction' || e.response === 'tentative')); }
function unsure(e) { return !!(e && (e.tentative || invited(e))); }
function unsureWhy(e) {
  if (e.response === 'needsAction') return 'nepotvrzeno';
  if (e.response === 'tentative') return 'možná';
  return 'nejisté';
}
function unsureMark(e) {
  return unsure(e) ? el('span.unsure', { title: unsureWhy(e), 'aria-label': unsureWhy(e) }, '?') : null;
}
/* The day timeline's edge (the morning screen). */
function edge(width, e) {
  return 'border-left:' + width + 'px ' + (unsure(e) ? 'dotted ' : 'solid ') + colourFor(sourceOf(e));
}
function unsureWord(e) { return unsure(e) ? unsureWhy(e) + ' · ' : ''; }

function sourceEnabled(source) {
  var on = store.data.calOn || {};
  return on[source] !== false;      // unknown sources default to visible
}

/** 'YYYY-MM-DD' plus n days. Local dates at noon, so no DST edge can move it. */
function addDays(date, n) {
  var p = date.split('-').map(Number);
  var d = new Date(p[0], p[1] - 1, p[2] + n, 12);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function mondayOf(date) { return addDays(date, -dowOf(date)); }

function rangeDays() {
  var out = [];
  for (var i = 0; i < span; i++) out.push(addDays(selected, i));
  return out;
}

function dayRecord(date) {
  var p = payloads[date.slice(0, 7)];
  if (!p) { fetchMissing(date.slice(0, 7)); return null; }
  for (var i = 0; i < p.days.length; i++) {
    if (p.days[i].date === date) return p.days[i];
  }
  return null;
}

function eventsOn(date) {
  var rec = dayRecord(date);
  if (!rec) return [];
  return rec.events.filter(function (e) { return sourceEnabled(sourceOf(e)); });
}

/** A routine block's room and teacher, "T2:C2-85 · Fischer J.", or ''. */
function whereOf(r) { return [r.room, r.who].filter(Boolean).join(' · '); }

/* ---- the routine on a date ----------------------------------------------- */

/** 'čt 8. 10.' */
function dayWord(date) {
  var p = date.split('-').map(Number);
  return DOW_SHORT[dowOf(date)] + ' ' + p[2] + '. ' + p[1] + '.';
}

/**
 * One date's routine: its cemented copy once the day is over, otherwise the
 * default week with that date's overrides, resolved by the same code the
 * server uses. kind: 'live' (changeable here), 'cemented' (only Kacey can
 * amend it), 'unrecorded' (before the history began — drawn as the default).
 */
function routineDay(date) {
  var p = payloads[date.slice(0, 7)];
  var r = p && p.routine;
  var snap = r && r.days && r.days[date];
  if (snap) {
    return { date: date, kind: 'cemented', blocks: snap.blocks || [], stale: [],
             altered: !!snap.altered, amended_at: snap.amended_at || null };
  }
  var v = effectiveDay(store.data.routine, date);
  var today = payload && payload.today;
  // A day just over and not fetched cemented yet is history all the same.
  if (today && date < today) v.kind = (r && r.since && date >= r.since) ? 'cemented' : 'unrecorded';
  return v;
}

var GONE = { cancelled: true, moved_out: true };

/** '17. 9.' — how the block editor names the one date it changes. */
function dateShort(date) {
  var p = date.split('-').map(Number);
  return p[2] + '. ' + p[1] + '.';
}

/* The block whose editor is open, so the lane can mark it across repaints. */
var openKey = null;

function blockKey(day, r) {
  return day.date + ':' + (r.override_id ? 'o' + r.override_id : 't' + r.s + r.cat);
}

function markOpen(key) {
  openKey = key;
  var lane = $('dayLane');
  if (!lane) return;
  lane.querySelectorAll('.lblock[data-rkey]').forEach(function (n) {
    var on = !!key && n.getAttribute('data-rkey') === key;
    n.classList.toggle('is-selected', on);
    n.setAttribute('aria-pressed', String(on));
  });
}

/* The other half of a move: the add it went to, or the cancel it came from.
   Only what the app document carries (today onwards) — older halves are
   simply not named. */
function moveTwin(r) {
  if (r.group_kind !== 'move' || !r.group_id) return null;
  return (store.data.routine.overrides || []).filter(function (o) {
    return o.group_id === r.group_id && o.id !== r.override_id;
  })[0] || null;
}

/** 'čt 18. 18:00' (where it went) or 'út 17. 9. 07:30' (where it came from). */
function twinWord(r, withMonth) {
  var o = moveTwin(r);
  if (!o) return '';
  var p = o.date.split('-').map(Number);
  return DOW_SHORT[dowOf(o.date)] + ' ' + p[2] + '.' + (withMonth ? ' ' + p[1] + '.' : '') + ' ' + fmtMin(o.slot_from * 15);
}

/** The block's fill and edge: hollow and dashed once it is not happening. The
    added half of a side-by-side pair is filled stronger, so it reads as on top.
    A class's type (`r.kind`) is a tag over the top of the edge, `tag` px tall
    (8–16, by the block's height). The edge is painted as a background layer
    under a transparent border, so the tag can sit on it: a child element there
    would be clipped by the block's overflow. */
function rpaint(r, width, color, strong, tag) {
  if (GONE[r.state]) return 'background:transparent;border-left:' + width + 'px dashed ' + color;
  var k = KINDS[r.kind];
  var layers = (k && tag ? 'linear-gradient(' + k.color + ',' + k.color + ') 0 0/' + width + 'px ' + tag + 'px no-repeat border-box,' : '') +
    'linear-gradient(' + color + ',' + color + ') 0 0/' + width + 'px 100% no-repeat border-box ' + color + (strong ? '33' : '1f');
  return 'background:' + layers + ';border-left:' + width + 'px solid transparent';
}

/** The tag's height for a block `px` tall: 8–16. */
function tagH(px) { return Math.min(16, Math.max(8, px - 2)); }

/** What happened to a routine block, or its time: the second half of its line. */
function rtimeLine(r) {
  if (r.state === 'moved_out') { var to = twinWord(r, false); return to ? 'přesunuto na ' + to : 'přesunuto jinam'; }
  if (r.state === 'cancelled') return 'zrušeno' + (r.reason ? ', ' + r.reason : '');
  var from = r.state === 'moved_in' ? twinWord(r, true) : '';
  return spanText(r.s, r.e) + (from ? ', z ' + from : '');
}

/* ---- tasks in the calendar ---------------------------------------------- */

var TASKS = 'úkoly';       // their row in Zdroje, and their key in the calOn section

/** Tasks due on `date`, each with its parsed due (`p`); [] when switched off. */
function tasksOn(date) {
  if (!sourceEnabled(TASKS)) return [];
  return tasks().map(function (t) { return { t: t, p: parseDue(t.due_at) }; })
    .filter(function (x) { return x.p && x.p.date === date; });
}
function timedTasksOn(date) { return tasksOn(date).filter(function (x) { return x.p.time; }); }
function dayTasksOn(date) { return tasksOn(date).filter(function (x) { return !x.p.time; }); }

/** How much a day holds, for its little squares in the week strip and the month. */
function dayCount(date, rec) {
  return (rec ? rec.events.filter(function (e) { return sourceEnabled(sourceOf(e)); }).length : 0) +
    tasksOn(date).filter(function (x) { return !x.t.done; }).length;
}

function tickTask(t) {
  toggleTask(t.id);
  say((t.done ? 'Zpět mezi nehotové: ' : 'Hotovo: ') + t.label);
}

/** A task in the calendar: a small box and its name, never as tall as an event. */
function taskMark(x, cls, attrs, bare) {
  var t = x.t, late = bucketOf(t) === 'overdue';
  return el('button.ltask' + (cls || '') + (t.done ? '.is-done' : '') + (late ? '.is-late' : ''), Object.assign({
    type: 'button', 'aria-pressed': String(!!t.done), 'aria-label': 'Úkol ' + t.label,
    title: (x.p.time ? x.p.time + ' ' : '') + t.label + (late ? ', po termínu' : '') + '. Klepnutím ' + (t.done ? 'vrátíš.' : 'odškrtneš.'),
    onclick: function () { tickTask(t); }
  }, attrs), [el('i.ltask__box', { 'aria-hidden': 'true' }), bare ? null : el('span', t.label)]);
}

/* ---- transfers and places (the location plugin) ---------------------------- */

var loc = null;            // its client service, while the plugin is on
var locOff = null;         // takes the onChange subscription back
var locAsk = 0;            // which answers still count: another change makes the older ones late
var trips = {};            // the transfers by date, as last read
var tripsAsked = {};       // dates that are up to date or on their way
var coming = [];           // from today on: today's trips for the blocks, planned changes of the world location
var comingFor = null;      // the day `coming` was read for
var eventPlace = {};       // event_id -> { place_id, name } or null (has none)
var placesAsked = {};
var COMING_DAYS = 60;

/** The service came, went, or was replaced (a plugin switched on or off). */
function attachLocation() {
  var next = (K && K.use('location.v1')) || null;
  if (next === loc) return;
  if (locOff) { try { locOff(); } catch (err) { /* its plugin is gone */ } }
  loc = next; locOff = null;
  locAsk++;
  trips = {}; tripsAsked = {}; coming = []; comingFor = null; eventPlace = {}; placesAsked = {};
  if (!loc) return;
  try { locOff = loc.onChange(locationChanged) || null; } catch (err) { console.warn('[calendar] location.v1 onChange', err); }
}

/* Something about places changed: ask again, and keep drawing what is here until it answers. */
function locationChanged() {
  if (!K || !K.alive()) return;
  locAsk++;
  tripsAsked = {}; placesAsked = {}; comingFor = null;
  repaintLocation();
}

function repaintLocation() {
  if (!payload) return;
  renderLane();
  renderWhere();
  renderBlocks();
  K.events.emit('calendar:painted');
}

/** One question to the service. It may be missing a method, throw or fail: then there is nothing to draw. */
function askLocation(name, args, done, failed) {
  var ask = locAsk;
  Promise.resolve().then(function () { return loc[name].apply(loc, args); }).then(function (out) {
    if (ask === locAsk && loc) done(out);
  }).catch(function (err) {
    if (ask !== locAsk) return;
    console.warn('[calendar] location.v1 ' + name, err);
    failed();                      // asked again with the next repaint (every minute)
  });
}

/** Read what the shown days (and today, for the blocks) still miss. */
function loadLocation(dates) {
  if (!loc || !payload) return;
  var today = payload.today;
  if (comingFor !== today) {
    comingFor = today;
    askLocation('transfers', [dayStart(today), dayStart(addDays(today, COMING_DAYS))], function (rows) {
      coming = rows || [];
      renderWhere(); renderBlocks();
      K.events.emit('calendar:painted');
    }, function () { comingFor = null; });
  }
  var miss = dates.filter(function (d) { return !tripsAsked[d]; });
  if (miss.length) {
    miss.forEach(function (d) { tripsAsked[d] = true; });
    askLocation('transfers', [dayStart(miss[0]), dayStart(addDays(miss[miss.length - 1], 1))], function (rows) {
      miss.forEach(function (d) { trips[d] = rows || []; });
      renderLane();
    }, function () { miss.forEach(function (d) { delete tripsAsked[d]; }); });
  }
  var ids = [];
  dates.forEach(function (d) { eventsOn(d).forEach(function (e) { if (!placesAsked[e.event_id]) { placesAsked[e.event_id] = true; ids.push(e.event_id); } }); });
  if (ids.length) {
    askLocation('eventPlaces', [ids], function (map) {
      ids.forEach(function (id) { eventPlace[id] = (map && map[id]) || null; });
      renderLane();
    }, function () { ids.forEach(function (id) { delete placesAsked[id]; }); });
  }
}

function locationState() {
  try { return (loc && loc.state()) || null; } catch (err) { return null; }
}

/** The transfers of one date as blocks (transfers.js). */
function tripsOn(date, rows) {
  if (!loc) return [];
  var st = locationState();
  return dayShapes(rows || trips[date], { date: date, now: Date.now(), tracked: !st || st.enabled !== false });
}

function placeOf(e) { return (loc && eventPlace[e.event_id] && eventPlace[e.event_id].name) || ''; }

function openTransfer(opts) {
  hideCard();
  try { loc.openTransfer(opts); } catch (err) { say('Přesun teď nejde otevřít.'); }
}

/** "Kde budu" in the side column: where the owner lives and is now, and where they move next. */
function renderWhere() {
  var box = $('calWhere');
  if (!box) return;
  var st = locationState(), next = loc ? worldChanges(coming, Date.now()).slice(0, 3) : [];
  box.hidden = !(st && (st.enabled || st.world)) && !next.length;
  if (box.hidden) { fill($('calWhereLines'), []); return; }
  var pin = function (name) { return [ui.icon('pin', 12), name]; };
  var home = st && st.world ? st.world.name : '';
  fill($('calWhereLines'), [
    ui.row({ title: 'Bydlím', trailing: home ? pin(home) : 'neznámá' }),
    st ? ui.row({ title: 'Teď', trailing: stateTag(st) }) : null,
    next.length && home ? ui.row({ title: next[0].until, trailing: pin(home) }) : null
  ].concat(next.map(function (c) {
    return ui.row({ title: c.from, trailing: pin(c.name), onClick: function () { openTransfer({ id: c.id }); } });
  })));
}

function stateTag(st) {
  var tag = !st.enabled ? 'off' : st.tag === 'place' && st.place ? 'place' : st.tag === 'on_way' || st.tag === 'away' ? st.tag : 'unknown';
  var word = { off: 'sledování vypnuto', place: st.place && st.place.name, on_way: 'na cestě', away: 'mimo známou lokaci', unknown: 'poloha neznámá' }[tag];
  return el('span.wheretag', [el('i', { 'data-tag': tag, style: tag === 'on_way' ? 'background:' + WAY : tag === 'away' ? 'background:' + MIMO : null, 'aria-hidden': 'true' }), word]);
}

/* ---- loading ------------------------------------------------------------ */

async function fetchMonth(m) {
  var url = '/api/calendar' + (m ? '?month=' + encodeURIComponent(m) : '');
  var res = await fetch(url);
  var body = await res.json();
  if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
  payloads[body.month] = body;
  fetchedAt = Date.now();
  if (body.sync && !(sync && sync.running && sync.running.mine)) setSync(body.sync, false);
  return body;
}

/* ---- syncing with Google and TimeTree -------------------------------------
   klaus_memory's mirror is what the calendar reads; the sync refreshes it.
   It runs every night (the night run's first step) and on Synchronizovat
   here. The strip says how the last one went and how many invitations still
   wait for an answer. */

var sync = null;           // { last, running } from the month, POST /api/calendar/sync, the calendar_sync frame
var syncSeenAt = null;     // the last finished sync this page has redrawn for

function whenWord(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var day = new Date(); day.setHours(0, 0, 0, 0);
  var then = new Date(d); then.setHours(0, 0, 0, 0);
  var diff = Math.round((day - then) / 86400000);
  var t = clockOf(iso);
  if (diff === 0) return 'dnes ' + t;
  if (diff === 1) return 'včera ' + t;
  return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + t;
}

function invitesWord(n) {
  if (n === 1) return '1 pozvánka čeká na odpověď';
  if (n >= 2 && n <= 4) return n + ' pozvánky čekají na odpověď';
  return n + ' pozvánek čeká na odpověď';
}

var syncPoll = null;       // while a sync this page did not start runs: asks now and then, in case its end frame is missed

/** A new state arrived. `redraw`: a finished sync this page has not seen yet
    reloads the month, so the "?" follow what was answered in Google. */
function setSync(s, redraw) {
  sync = s;
  var at = s && s.last && !s.running ? s.last.at : null;
  var fresh = redraw && at && at !== syncSeenAt;
  if (at) syncSeenAt = at;
  if (fresh) refreshCalendar();
  watchSync();
  renderSync();
}

/* The night's sync (or another page's) ends with a `calendar_sync` frame, but
   a socket that dropped meanwhile never brings it: ask every 5 s until done. */
function watchSync() {
  var mine = sync && sync.running && sync.running.mine;
  if (sync && sync.running && !mine) {
    if (!syncPoll) syncPoll = setInterval(pollSync, 5000);
  } else if (syncPoll) {
    clearInterval(syncPoll);
    syncPoll = null;
  }
}

async function pollSync() {
  try {
    var res = await fetch('/api/calendar/sync');
    if (!res.ok) return;
    var s = await res.json();
    if (sync && sync.running && sync.running.mine) return;   // this page's own POST answers
    setSync({ last: s.last, running: s.running }, true);
  } catch (err) { /* offline: the next tick, or the reconnect, asks again */ }
}

/** The sync as one line of a list: { title, meta, err, disabled }. */
function syncLine() {
  var s = sync || {}, last = s.last;
  var offline = navigator.onLine === false;
  var title = 'Synchronizovat teď', meta, err = false;
  if (s.running) {
    title = 'Synchronizuji…';
    meta = s.running.by === 'night' ? 'běží noční synchronizace' : 'Google a TimeTree';
  } else if (offline) {
    var ok = last && (last.last_ok_at || (last.ok && last.at));
    meta = 'jsi offline' + (ok ? ', platí stav z ' + whenWord(ok) : '');
  } else if (!last) {
    meta = 'zatím neproběhla, poprvé v noci';
  } else if (!last.ok) {
    err = true;
    meta = 'nepovedla se ' + whenWord(last.at) + ', ' + (last.error_cs || 'kalendář neodpověděl') +
      (last.last_ok_at ? '. Platí stav z ' + whenWord(last.last_ok_at) : '');
  } else {
    meta = 'naposledy ' + whenWord(last.at) + (last.invites ? ', ' + invitesWord(last.invites) : '');
  }
  return { title: title, meta: meta, err: err, disabled: !!s.running || offline };
}

function syncRow() {
  var l = syncLine();
  var row = ui.row({ title: l.title, meta: l.meta, class: l.err ? 'is-err' : '', onClick: runSync });
  row.disabled = l.disabled;
  return row;
}

function reload() { refreshCalendar(); say('Kalendář načten znovu.'); }

function renderSync() {
  var host = $('calSync');
  if (!host) return;
  var had = host.contains(document.activeElement);
  fill(host, [syncRow(), ui.row({ title: 'Načíst znovu', onClick: reload })]);
  if (had && host.firstChild && !host.firstChild.disabled) host.firstChild.focus({ preventScroll: true });
  if (menuPaint) menuPaint();
}

async function runSync() {
  if (sync && sync.running) return;
  if (navigator.onLine === false) { renderSync(); say('Jsi offline — synchronizovat půjde, až se připojíš.'); return; }
  var before = sync && sync.last;
  setSync({ last: before, running: { by: 'user', started_at: new Date().toISOString(), mine: true } }, false);
  try {
    var res = await fetch('/api/calendar/sync', { method: 'POST' });
    var out = null;
    try { out = await res.json(); } catch (err) { /* a proxy's HTML page: the server is down */ }
    var last = out && out.last;
    if (!last) throw new Error(out && out.error ? out.error : 'server kaceybody neodpovídá');
    setSync({ last: last, running: null }, true);
    say(last.ok
      ? 'Kalendář synchronizován' + (last.invites ? ' · ' + invitesWord(last.invites) + '.' : '.')
      : 'Synchronizace se nepovedla — ' + (last.error_cs || 'kalendář neodpověděl') + '.');
  } catch (err) {
    setSync({ last: before, running: null }, false);
    say(navigator.onLine === false ? 'Jsi offline — synchronizovat půjde, až se připojíš.'
      : 'Synchronizace se nepovedla — ' + (/fetch|network/i.test(err.message) ? 'server kaceybody neodpovídá' : err.message) + '.');
  }
}

/* Offline and back: the strip says so at once, and on return asks how the
   last sync went (a frame sent while away never arrived). */
function onConnectivity() {
  renderSync();
  if (navigator.onLine !== false) pollSync();
}

/** A range reached into a month nobody has fetched: get it, then redraw. */
function fetchMissing(m) {
  if (fetching[m] || payloads[m]) return;
  fetching[m] = true;
  fetchMonth(m)
    .then(function () { if (payload) render(); })
    .catch(function () { /* the lane just shows those days empty */ })
    .finally(function () { delete fetching[m]; });
}

/** Everything again from the server — Kacey may have just written to it. */
export async function refreshCalendar() {
  payloads = {};
  loadSourceTotals();
  return showMonth(month);
}

/* What a card says before it has any calendar to show. */
function noPayloadText() { return loadFailed ? 'Kalendář teď nejde načíst.' : 'Načítám kalendář…'; }

async function showMonth(m) {
  if (loading) return;
  loading = true;
  try {
    var body = (m && payloads[m]) || await fetchMonth(m);
    payload = body;
    loadFailed = false;
    month = body.month;
    if (!selected || (selected.slice(0, 7) !== month && addDays(selected, span - 1).slice(0, 7) !== month)) {
      selected = (body.today && body.today.slice(0, 7) === month) ? body.today : month + '-01';
    }
    // Learn the colour order from the data, most-used source first, so it is
    // the same on every load rather than whichever event happened to be first.
    var counts = {};
    payload.days.forEach(function (d) {
      d.events.forEach(function (e) { var s = sourceOf(e); counts[s] = (counts[s] || 0) + 1; });
    });
    sourceOrder = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    render();
  } catch (err) {
    if ($('calMeta')) { $('calMeta').textContent = 'nejde načíst'; $('calMeta').title = err.message; }
    loadFailed = true;
    if (!payload) renderBlocks();
  } finally {
    loading = false;
  }
}

/* ---- the month grid ----------------------------------------------------- */

function renderMonth() {
  var host = $('calBody');
  if (!host || !payload) return;

  var nodes = DOW_SHORT.map(function (d) { return el('span.monthgrid__dow', d); });

  /* Whole weeks: the days before the 1st and after the last belong to the
     neighbours, grey, and take you there.
     Press on a day and drag across others to compare up to seven side by
     side. The drag is mouse only; a tap (and Enter on a focused day, which
     fires click with no mousedown) shows that one day. Mid-drag nothing is
     rebuilt — markRange() only moves classes — because replacing the buttons
     under the pointer loses the mouseenter the next day was about to get. */
  var days = {};
  payload.days.forEach(function (d) { days[d.date] = d; });
  var first = mondayOf(payload.days[0].date);
  var count = Math.ceil((daysBetween(first, payload.days[payload.days.length - 1].date) + 1) / 7) * 7;
  for (var i = 0; i < count; i++) nodes.push(monthDay(addDays(first, i), days));

  fill(host, nodes);
  markRange();

  var name = MON_NOM[Number(month.slice(5)) - 1] + ' ' + month.slice(0, 4);
  $('calMonth').textContent = $('calMonthSheetTitle').textContent = name;
  $('calMonthToggle').textContent = MON_NOM[Number(selected.slice(5, 7)) - 1] + ' ' + selected.slice(0, 4);
  $('calMeta').textContent = plural(payload.monthEvents, 'událost', 'události', 'událostí');
  $('calMeta').title = payload.total + ' celkem';

  /* Months that hold anything, so an empty stretch does not have to be clicked
     through one month at a time. */
  var others = (payload.monthsWithEvents || []).filter(function (m) { return m.month !== month; }).slice(-8);
  $('calJumpWrap').hidden = others.length === 0;
  fill($('calJump'), others.map(function (m) {
    return ui.row({ title: monthName(m.month), trailing: plural(m.count, 'událost', 'události', 'událostí'), onClick: function () { showMonth(m.month); } });
  }));
}

function monthDay(date, days) {
  var own = days[date];
  return el('button.day' + (own && dayCount(date, own) ? '.has-events' : '') + (own ? '' : '.is-out') + (date === payload.today ? '.is-today' : ''), {
    type: 'button', 'data-date': date, 'aria-label': due.dayWords(date),
    onmousedown: function (ev) {
      if (ev.button !== 0 || !own) return;
      ev.preventDefault();
      dragAnchor = date;
      showRange(date, 1);
    },
    onmouseenter: function () {
      if (!dragAnchor) return;
      var lo = date < dragAnchor ? date : dragAnchor;
      var hi = date < dragAnchor ? dragAnchor : date;
      // Seven at most: the far end follows the pointer, the anchor stays put.
      if (daysBetween(lo, hi) > 6) { if (date > dragAnchor) hi = addDays(lo, 6); else lo = addDays(hi, -6); }
      showRange(lo, daysBetween(lo, hi) + 1);
    },
    onclick: function (ev) {
      if (!own) moveTo(date, 1);
      else if (ev.detail === 0) showRange(date, 1);
      if (sheetOpen($('calMonthSheet'))) closeSheet();     // the phone's month window folds once you pick
    }
  }, String(Number(date.slice(8))));
}

function daysBetween(a, b) {
  var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((new Date(pb[0], pb[1] - 1, pb[2], 12) - new Date(pa[0], pa[1] - 1, pa[2], 12)) / 86400000);
}

function markRange() {
  var last = addDays(selected, span - 1);
  var days = $('calBody').querySelectorAll('.day');
  for (var i = 0; i < days.length; i++) {
    var date = days[i].getAttribute('data-date');
    var inside = date >= selected && date <= last;
    days[i].classList.toggle('is-selected', inside && span === 1);
    days[i].classList.toggle('is-inrange', inside && span > 1);
    days[i].setAttribute('aria-pressed', String(inside));
  }
}

/** Point the lane at a new range without rebuilding the month grid. */
function showRange(start, n) {
  hideCard();
  selected = start; span = n;
  markRange(); renderSpans(); renderLane(); renderWeek();
}

/* ---- the phone's week strip ----------------------------------------------
   A phone shows the week around the range instead of the whole month; the
   month opens in a window from its name. Up to three squares say how much a
   day holds. Desktop never shows the strip. */

function renderWeek() {
  var host = $('calWeek');
  if (!host || !payload) return;
  var start = mondayOf(selected), last = addDays(selected, span - 1);
  var nodes = [];
  for (var i = 0; i < 7; i++) {
    (function (date) {
      var n = Math.min(3, dayCount(date, dayRecord(date)));
      var inside = date >= selected && date <= last;
      nodes.push(el('button.weekday' + (date === payload.today ? '.is-today' : '') + (inside ? '.is-inrange' : '') + (i > 4 ? '.is-weekend' : ''), {
        type: 'button', 'aria-pressed': String(inside), 'aria-label': due.dayWords(date),
        onclick: function () { moveTo(span >= 5 ? mondayOf(date) : date, span); }
      }, [
        el('span', DOW_SHORT[i]),
        el('b', String(Number(date.slice(8)))),
        el('i', { 'aria-hidden': 'true' }, [n > 0 ? el('u') : null, n > 1 ? el('u') : null, n > 2 ? el('u') : null])
      ]));
    })(addDays(start, i));
  }
  fill(host, nodes);
}

function renderSpans() {
  var opts = $('calSpans').querySelectorAll('[data-span]');
  for (var i = 0; i < opts.length; i++) {
    opts[i].setAttribute('aria-pressed', String(Number(opts[i].getAttribute('data-span')) === span));
  }
}

/* Each source's events, all time (GET /api/calendar/sources): "osobní, 41 událostí",
   the same number as in Nastavení. Until it answers, this month's. */
var sourceTotals = null;

function loadSourceTotals() {
  fetch('/api/calendar/sources').then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
    if (!b || !b.sources) return;
    sourceTotals = {};
    b.sources.forEach(function (x) { sourceTotals[x.source] = x.count; });
    renderSources();
  }).catch(function () { /* the month's counts stay */ });
}

function sourceCounts() {
  var counts = {};
  payload.days.forEach(function (d) {
    d.events.forEach(function (e) { var s = sourceOf(e); counts[s] = (counts[s] || 0) + 1; });
  });
  if (sourceTotals) Object.keys(sourceTotals).forEach(function (s) { counts[s] = sourceTotals[s]; });
  return counts;
}

var sourceRows = {};       // name -> { row, sw }: a switch keeps its node (and the focus) across repaints

function renderSources() {
  var host = $('calSources');
  if (!host || !payload) return;
  var counts = sourceCounts();
  // Tasks are always offered: a month with none can still get some.
  var names = Object.keys(counts).sort().concat([TASKS]);
  var nTasks = tasks().filter(function (t) { return (t.due_at || '').slice(0, 7) === month; }).length;

  if (host.childNodes.length !== names.length || names.some(function (s) { return !sourceRows[s] || !host.contains(sourceRows[s].row); })) {
    sourceRows = {};
    fill(host, names.map(function (s) {
      var sw = ui.switch({ on: sourceEnabled(s), label: s, onChange: function (on) {
        store.patch('calOn', function (prev) {
          var next = Object.assign({}, prev || {});
          next[s] = on;
          return next;
        });
        render();
      } });
      var name = s.charAt(0).toUpperCase() + s.slice(1);
      sourceRows[s] = { sw: sw, row: ui.setting({ title: [el('i.swatch', { style: 'background:' + colourFor(s), 'aria-hidden': 'true' }), name], control: sw }) };
      return sourceRows[s].row;
    }));
  }
  names.forEach(function (s) {
    sourceRows[s].sw.update({ on: sourceEnabled(s) });
    sourceRows[s].row.update({ meta: s === TASKS ? plural(nTasks, 'úkol', 'úkoly', 'úkolů') + ' v měsíci' : plural(counts[s], 'událost', 'události', 'událostí') });
  });
}

/** "Říjen", or "Říjen 2027" outside the shown year. */
function monthName(ym) {
  var p = ym.split('-').map(Number), n = MON_NOM[p[1] - 1];
  return n.charAt(0).toUpperCase() + n.slice(1) + (String(p[0]) !== String(month).slice(0, 4) ? ' ' + p[0] : '');
}

/* ---- the phone's "⋯": everything the side column holds on the web -------- */

var menuPaint = null;

export function openMenu() {
  if (!payload) { say(noPayloadText()); return; }
  var then = function (fn) { return function () { hideCard(); fn(); }; };
  openWindow({
    title: 'Kalendář',
    mount: function (body) {
      menuPaint = function () {
        var d = routineDay(selected), n = d.blocks.filter(function (x) { return x.state !== 'template'; }).length;
        var on = Object.keys(sourceCounts()).concat([TASKS]).filter(sourceEnabled).length;
        fill(body, el('div.lines', [
          ui.row({ title: 'Vybrat den v měsíci', onClick: then(function () { openSheet($('calMonthSheet')); }) }),
          ui.row({ title: 'Upravit rutinu', meta: 'výchozí týden', onClick: then(openPlanner) }),
          ui.row({ title: 'Nemoc nebo volno', meta: 'zruší rutinu na pár dní', onClick: openSick }),
          span === 1 && d.kind === 'live'
            ? ui.row({ title: 'Obnovit výchozí rutinu', trailing: d.altered ? changeCount(n) : 'beze změn', onClick: d.altered ? then(resetRoutine) : null })
            : null,
          ui.row({ title: 'Zdroje kalendáře', trailing: on + (on === 1 ? ' zapnutý' : on > 1 && on < 5 ? ' zapnuté' : ' zapnutých'), onClick: then(function () { openSheet($('calSourcesSheet')); }) }),
          syncRow(),
          ui.row({ title: 'Načíst znovu', onClick: then(reload) })
        ]));
      };
      menuPaint();
    },
    onClose: function () { menuPaint = null; }
  });
}

/* ---- the lane: one day, or up to seven side by side ----------------------
   The whole waking day fits the space there is; only a very low window makes
   it scroll. The routine and the events share the lane: an event inside a
   routine block lies on it, two at once stand side by side, and a task with a
   time is a small box beside them. */

/** The lane's minute window: the waking day in whole hours, never clipping an event. */
function laneBounds(dates) {
  var routine = store.data.routine;
  var start = Math.floor(routine.wake / 60) * 60, end = Math.ceil((routine.sleep + 30) / 60) * 60;
  dates.forEach(function (date) {
    eventsOn(date).forEach(function (e) {
      if (e.all_day) return;
      var s = minutesOf(e.starts_at);
      start = Math.min(start, Math.floor(s / 60) * 60);
      end = Math.max(end, Math.ceil(endOf(e) / 60) * 60);
    });
    timedTasksOn(date).forEach(function (x) {
      start = Math.min(start, Math.floor(x.p.minutes / 60) * 60);
      end = Math.max(end, Math.ceil((x.p.minutes + 30) / 60) * 60);
    });
  });
  start = Math.max(0, start); end = Math.min(1440, Math.max(end, start + 120));
  // A trip after midnight is still this day's (it ends at 04:00), so only a trip draws the lane past 24:00.
  dates.forEach(function (date) {
    tripsOn(date).forEach(function (t) {
      start = Math.min(start, Math.floor(t.s / 60) * 60);
      end = Math.max(end, Math.ceil(t.e / 60) * 60);
    });
  });
  var wrap = $('laneWrap');
  var room = wrap && wrap.clientHeight ? wrap.clientHeight - 26 : 640;
  var ppm = Math.min(56 / 60, Math.max(26 / 60, room / (end - start)));
  return {
    start: start, end: end, ppm: ppm, px: Math.round((end - start) * ppm),
    top: function (m) { return Math.round((Math.max(m, start) - start) * ppm); },
    height: function (a, b) { return Math.round((Math.min(b, end) - Math.max(a, start)) * ppm); }
  };
}

/** Where a timed event ends; one with no end (or ending at midnight) is half an hour long. */
function endOf(e) {
  var s = minutesOf(e.starts_at), en = e.ends_at ? minutesOf(e.ends_at) : s + 30;
  return en <= s ? s + 30 : en;
}

/** "9:00 až 12:00" */
function spanText(s, e) { return clock9(s) + ' až ' + clock9(e); }

/** The hours (every other one) and the hours of sleep, dotted. */
function laneFrame(b) {
  var routine = store.data.routine;
  var nodes = [];
  for (var h = Math.ceil(b.start / 120) * 2; h < b.end / 60; h++) {
    if (h % 2) continue;
    nodes.push(el('div.tick', { style: 'top:' + b.top(h * 60) + 'px' }, b.top(h * 60) < 8 && h * 60 !== b.start ? null : el('span', (h % 24) + ':00')));
  }
  if (routine.wake > b.start) {
    nodes.push(el('div.sleepband', { style: 'top:0;height:' + b.top(routine.wake) + 'px' }, el('span', 'spánek do ' + clock9(routine.wake))));
  }
  if (routine.sleep < b.end) {
    nodes.push(el('div.sleepband', { style: 'top:' + b.top(routine.sleep) + 'px;height:' + (b.px - b.top(routine.sleep)) + 'px' }, el('span', 'spánek od ' + clock9(routine.sleep))));
  }
  return nodes;
}

/** Things that overlap stand side by side: sets i.col of i.of on each. */
function columns(items) {
  var group = [], ends = [], reach = -1;
  function flush() { group.forEach(function (i) { i.of = ends.length; }); group = []; ends = []; reach = -1; }
  items.sort(function (a, b) { return a.s - b.s || b.e - a.e; }).forEach(function (i) {
    if (i.s >= reach) flush();
    var c = 0;
    while (ends[c] > i.s) c++;
    ends[c] = i.ve; i.col = c; group.push(i); reach = Math.max(reach, i.ve);
  });
  flush();
  return items;
}

/** One day's column of the lane. `multi`: a narrow one among others. */
function laneDay(date, b, multi) {
  var today = payload.today, isToday = date === today, nowMin = nowMinutes();
  var least = Math.ceil(18 / b.ppm);           // nothing is drawn lower than one line of text
  var day = routineDay(date), next = isToday ? nextUp() : null, routes = tripsOn(date);
  var item = function (s, e, more) { return Object.assign({ s: s, e: e, ve: Math.max(e, s + least) }, more); };

  // The routine's „Cesta“ is the same trip once a transfer says when it really was.
  var blocks = columns(day.blocks.filter(function (r) { return CATS[r.cat] && r.e > b.start && r.s < b.end && !(r.cat === 'commute' && covers(routes, r)); })
    .map(function (r) { return item(r.s, r.e, { r: r, gone: !!GONE[r.state] }); }));
  var events = columns(eventsOn(date).filter(function (e) { return !e.all_day; })
    .map(function (e) { return item(minutesOf(e.starts_at), endOf(e), { ev: e }); })
    .concat(routes.filter(function (t) { return t.kind !== 'mark'; }).map(function (t) { return Object.assign(item(t.s, t.e, { way: t }), { ve: Math.max(t.e, t.s + Math.floor(LINE / b.ppm)) }); })));
  // An event on a block leaves it its first line; one that would cover that line steps aside.
  events.forEach(function (i) {
    blocks.forEach(function (x) {
      // A trip starts where a short block ends: only the time they really share counts.
      if (!(x.s < i.ve && i.s < (i.way ? x.e : x.ve))) return;
      i.over = true;
      if (b.top(i.s) - b.top(x.s) < 22) { i.aside = true; x.under = true; }
    });
  });

  // The tasks' boxes first: whatever they stand beside makes room for them.
  var bottom = -1;
  var marks = timedTasksOn(date).sort(function (a, c) { return a.p.minutes - c.p.minutes; }).map(function (x) {
    var top = Math.min(b.px - 20, Math.max(b.top(x.p.minutes), bottom + 2));
    bottom = top + 20;
    return { top: top, node: taskMark(x, multi ? '.ltask--bare' : '', { style: 'top:' + top + 'px' }, multi) };
  });

  // A mark is one moment: it takes no width from what goes on, and its words step aside from a first line.
  var moments = routes.filter(function (t) { return t.kind === 'mark'; }).map(function (t) {
    var y = b.top(t.s);
    var busy = blocks.concat(events).some(function (i) { return Math.abs(b.top(i.s) - y) < 22; });
    return wayBlock(t, b, 'left:0;right:0', { right: busy });
  });

  function draw(i) {
    var top = b.top(i.s), h = Math.max(18, b.height(i.s, i.e) - 2);
    var beside = marks.some(function (m) { return m.top < top + h && top < m.top + 20; });
    var L = !i.over ? '0px' : multi ? '10px' : !i.aside ? '12px' : beside ? '24%' : '34%';
    var R = beside && !multi && !i.r ? '46%' : '0px';
    var room = '(100% - ' + L + ' - ' + R + ')';
    var across = 'left:calc(' + L + ' + ' + room + ' * ' + i.col + ' / ' + i.of + ');width:calc(' + room + ' / ' + i.of + (i.of > 1 ? ' - 2px' : '') + ')';
    if (i.way) return wayBlock(i.way, b, across, { multi: multi, over: i.over, mark: beside && multi });
    var past = isToday ? i.e <= nowMin : date < today, on = isToday && i.s <= nowMin && !past;
    // At most one block in the main colour: a trip under way takes it.
    var hot = !!(next && next.event && next.event === i.ev) && !routes.some(function (t) { return t.kind === 'go'; });
    var small = h < 30, tiny = h < 16;
    var spec, attrs = { type: 'button',
      style: 'top:' + top + 'px;height:' + h + 'px;' + across };
    var name, meta, where = null, kind = null;
    if (i.ev) {
      var e = i.ev;
      spec = '.lblock--event' + (unsure(e) ? '.is-tentative' : '');
      attrs.style += ';--slot:' + colourFor(sourceOf(e));
      name = (e.title || '(bez názvu)') + (unsure(e) ? ' ?' : '');
      meta = hot ? inWords(i.s - nowMin) : on ? 'zbývá ' + lasting(i.e - nowMin) : spanText(i.s, i.e);
      var at = placeOf(e);
      if (h >= 44) where = at || null;
      else if (at) meta += ', ' + at;
      attrs.title = [name, spanText(i.s, i.e), at, unsure(e) ? unsureWhy(e) : '', sourceOf(e)].filter(Boolean).join(', ');
      attrs.onclick = function () { openEvent(e); };
    } else {
      var r = i.r, cat = CATS[r.cat], key = blockKey(day, r);
      var wait = r.src === 'added' && r.overlap === 'pending';
      spec = (i.gone ? '.is-off' : '') + (r.src === 'added' ? '.is-added' : '') + (i.under && !multi ? '.is-under' : '') + (wait ? '.is-waiting' : '') + (key === openKey ? '.is-selected' : '');
      attrs.style += ';--slot:' + cat.color;
      attrs['data-rkey'] = key;
      name = (wait ? '! ' : r.src === 'added' ? '+ ' : '') + (r.note || cat.label);
      meta = rtimeLine(r);
      where = i.gone || h < 44 ? null : multi ? r.room : [r.room, r.who].filter(Boolean).join(', ');
      if (KINDS[r.kind] && !i.gone) kind = el('i.lblock__kind', { style: 'background:' + KINDS[r.kind].color, 'aria-hidden': 'true' });
      attrs.title = [r.note || cat.label, meta, KINDS[r.kind] ? KINDS[r.kind].label : '', whereOf(r), wait ? 'překryv čeká na Kacey' : ''].filter(Boolean).join(', ');
      attrs.onclick = function () { openBlock(day, r); };
    }
    return el('button.lblock' + spec + (past || i.gone ? '.is-past' : '') + (hot ? '.is-now' : '') + (small ? '.is-small' : '') + (tiny ? '.is-tiny' : '') +
      (beside && multi ? '.has-mark' : ''), attrs, [
      kind,
      el('span.lblock__name', [name, where ? el('small', where) : null]),
      multi || (beside && i.aside) ? null : el('span.lblock__meta', meta)
    ]);
  }

  return blocks.map(draw).concat(events.map(draw), moments, marks.map(function (m) { return m.node; }));
}

/** A transfer: the route on the left (a thin line with a stop at each end), its parts under the words. */
function wayBlock(t, b, across, o) {
  var p = place(t, b), px = function (x) { return 'top:' + x.top + 'px;height:' + x.h + 'px'; };
  var narrow = span >= 5, color = t.tone === 'mimo' ? MIMO : WAY;
  var attrs = { type: 'button', 'data-way': t.id, title: t.tip, 'aria-label': (t.kind === 'mark' ? '' : 'Přesun ') + t.tip,
    style: 'top:' + p.top + 'px;height:' + p.h + 'px;' + across + ';--way:' + color, onclick: function () { openTransfer({ id: t.id }); } };
  if (t.kind === 'mark') return el('button.lway.lway--mark' + (o.right ? '.is-right' : ''), attrs, el('span', t.name));
  return el('button.lway.is-' + t.kind + (t.tone === 'off' || (t.past && t.kind !== 'lost') ? '.is-off' : '') + (t.past ? '.is-past' : '') + (o.over ? '.is-over' : '') + (o.multi ? '.is-multi' : '') + (p.over ? '.is-front' : '') + (p.tight ? '.is-tight' : '') + (o.mark ? '.has-mark' : ''), attrs, [
    p.parts.map(function (x) { return el('i.lway__part.is-' + x.role + (x.open ? '.is-open' : '') + (x.tail ? '.is-tail' : ''), { style: px(x), 'aria-hidden': 'true' }); }),
    el('i.lway__rail' + (p.rail.start ? '.has-start' : '') + (p.rail.end ? '.has-end' : '') + (p.parts[0].open ? '.is-open' : ''), { style: px(p.rail), 'aria-hidden': 'true' }),
    p.line === null ? null : el('i.lway__line', { style: 'top:' + p.line + 'px', 'aria-hidden': 'true' }),
    el('span.lway__text' + (p.text.one ? '.is-one' : '') + (p.text.middle ? '.is-middle' : ''), { style: px(p.text) + (p.text.middle ? ';line-height:' + p.text.h + 'px' : '') }, [
      el('b' + (t.strike ? '.is-gone' : ''), t.name),
      narrow || (o.multi && p.text.one) ? null : el('span.lway__meta', p.meta),
      p.sub && !narrow ? el('span.lway__sub', p.sub) : null
    ]),
    p.note && !narrow ? el('span.lway__plan', { style: 'top:' + p.note.top + 'px' }, p.note.text) : null,
    p.ask !== null && !narrow ? el('b.lway__ask', { style: 'top:' + p.ask + 'px' }, t.sub) : null
  ]);
}

function renderLane() {
  var host = $('dayLane');
  if (!host || !payload || !selected) return;
  var dates = rangeDays(), multi = span > 1, today = payload.today;
  loadLocation(dates);
  $('calAddWay').hidden = !loc;
  // A repaint (every minute, and after each change of place) must not take the keyboard's place away.
  var held = host.contains(document.activeElement) ? document.activeElement.getAttribute('data-way') : null;

  // Above the hours: the days' names, what lasts all day, tasks with no time.
  var grid = 'grid-template-columns:repeat(' + span + ',minmax(0,1fr))';
  $('dayCols').hidden = !multi;
  $('dayCols').setAttribute('style', grid);
  fill($('dayCols'), !multi ? [] : dates.map(function (date) {
    return el('button.colhead' + (date === today ? '.is-today' : ''), {
      type: 'button', title: 'Otevřít jen tento den', onclick: function () { showRange(date, 1); }
    }, DOW_SHORT[dowOf(date)] + ' ' + Number(date.slice(8)) + '.');
  }));
  var allDay = [], loose = [];
  dates.forEach(function (date) {
    eventsOn(date).filter(function (e) { return e.all_day; }).forEach(function (e) {
      allDay.push(el('button.allday' + (unsure(e) ? '.is-tentative' : ''), {
        type: 'button', style: '--slot:' + colourFor(sourceOf(e)), onclick: function () { openEvent(e); }
      }, [el('span', (e.title || '(bez názvu)') + (unsure(e) ? ' ?' : '') + (multi ? ', ' + dateShort(date) : '')), el('em', 'celý den')]));
    });
    loose = loose.concat(dayTasksOn(date).map(function (x) { return taskMark(x, '.ltask--loose', multi ? { 'data-day': DOW_SHORT[dowOf(date)] } : null); }));
  });
  fill($('dayAllDay'), allDay.concat(loose.length ? [el('div.loosetasks', loose)] : []));

  var b = laneBounds(dates);
  host.style.height = b.px + 'px';
  var nowMin = nowMinutes();
  var nodes = laneFrame(b).concat([el('div.lanecols' + (span >= 5 ? '.lanecols--narrow' : ''), { style: grid }, dates.map(function (date) {
    return el('div.lanecol', laneDay(date, b, multi));
  }))]);
  if (dates.indexOf(today) !== -1 && nowMin >= b.start && nowMin <= b.end) {
    nodes.push(el('div.nowline', { style: 'top:' + b.top(nowMin) + 'px' }, el('span', hm(nowMin))));
  }
  fill(host, nodes);
  if (held) host.querySelectorAll('[data-way]').forEach(function (n) { if (n.getAttribute('data-way') === held) n.focus({ preventScroll: true }); });

  var last = dates[dates.length - 1], sameMonth = last.slice(0, 7) === selected.slice(0, 7);
  $('dayLabel').textContent = !multi ? due.dayWords(selected)
    : Number(selected.slice(8)) + '.' + (sameMonth ? '' : ' ' + MON[Number(selected.slice(5, 7)) - 1]) + ' až ' + Number(last.slice(8)) + '. ' + MON[Number(last.slice(5, 7)) - 1];
  renderRoutineBar();
}

/* ---- the windows over the calendar ---------------------------------------- */

var openWin = null;        // the window this plugin has open

function openWindow(opts) {
  hideCard();
  var mine = ui.sheet(Object.assign({}, opts, { onClose: function () {
    if (openWin === mine) openWin = null;
    markOpen(null);
    if (opts.onClose) opts.onClose();
  } }));
  openWin = mine;
  return mine;
}

function hideCard() {
  if (openWin) openWin.close();
}

function button(label, fn, kind) { return ui.button({ label: label, kind: kind, onClick: fn }); }
function sentence(parts) { return parts.filter(Boolean).join(', ') + '.'; }

/* An event: renaming, the question mark, deleting. Creating and moving stay in
   the conversation, where Kacey can check the routine and the other calendars
   first — which is the whole reason she has the tool. */
function openEvent(e) {
  var name = ui.field({ label: 'Název', value: e.title || '', onEnter: function () { save(); } });
  function save() { writeEvent(e.event_id, 'update', { title: name.control.value }); }
  var date = String(e.starts_at || selected).slice(0, 10);
  if (!e.all_day) { var d = new Date(e.starts_at); date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  var hours = e.all_day ? 'celý den' : spanText(minutesOf(e.starts_at), endOf(e));
  var pending = null;      // the delete waits for a second tap
  var del = button('Smazat', function () {
    if (!pending) {
      del.update({ label: 'Opravdu smazat?' });
      pending = setTimeout(function () { pending = null; del.update({ label: 'Smazat' }); }, 4000);
      return;
    }
    clearTimeout(pending); pending = null;
    writeEvent(e.event_id, 'delete');
  }, 'danger');

  // Its place and the reminders there: the location plugin draws them.
  var spot = loc && loc.mountEventPlace ? el('div.cal__place') : null, placed = null;
  openWindow({ title: 'Událost', onClose: function () {
    try { if (placed && placed.destroy) placed.destroy(); else if (typeof placed === 'function') placed(); } catch (err) { console.warn('[calendar] location.v1 mountEventPlace', err); }
    placed = null;
  }, mount: function (body) {
    fill(body, [
      el('p.muted-3', sentence([due.dayWords(date), hours, unsure(e) ? unsureWhy(e) : '']) + ' Zdroj: ' + sourceOf(e) + '.'),
      /* An invitation says where it is answered: in Google, not here. */
      invited(e) ? el('p.muted', e.response === 'tentative'
        ? 'Na pozvánku je odpověď „Možná“. Až ji v Google Kalendáři změníš na Ano, otazník po synchronizaci zmizí.'
        : 'Pozvánka čeká na tvou odpověď. Přijmi ji v Google Kalendáři, otazník po synchronizaci zmizí.') : null,
      e.tentative && e.tentative_note ? el('p.muted', e.tentative_note) : null,
      name,
      spot,
      el('div.row', [
        button('Uložit název', save, 'accent'),
        /* Settling an unsure event (or making one unsure) is Kacey's own flag, so
           it can happen here as well as in the conversation. An open invitation
           is settled in Google, so it gets no button of its own. */
        invited(e) && !e.tentative ? null : button(e.tentative ? 'Potvrdit' : 'S otazníkem', function () { writeEvent(e.event_id, 'tentative', { tentative: !e.tentative }); }),
        button('Zeptat se na to', function () { askAbout(e.title); }),
        del
      ]),
      el('p.muted-3', 'Vytvářet a přesouvat události jde v konverzaci, Kacey nejdřív zkontroluje rutinu a ostatní kalendáře.')
    ]);
    if (spot) try { placed = loc.mountEventPlace(spot, e); } catch (err) { console.warn('[calendar] location.v1 mountEventPlace', err); spot.remove(); }
  } });
}

/** The question the panel and the "Další v kalendáři" block ask, too. */
function askAbout(title) {
  hideCard();
  go('main');
  submit('Co potřebuju na "' + (title || 'tu událost') + '"?');
}

async function writeEvent(id, action, body) {
  try {
    var res = await fetch('/api/calendar/' + encodeURIComponent(id) + '/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    var out = await res.json();
    if (!res.ok || out.ok === false) throw new Error(out.error || ('HTTP ' + res.status));
    hideCard();
    say(action === 'delete' ? 'Událost smazána.'
      : action === 'tentative' ? (body.tentative ? 'Zatím s otazníkem.' : 'Potvrzeno.')
      : 'Název uložen.');
    refreshCalendar();
  } catch (err) {
    // A fetch that never got an answer is a TypeError: offline, or the server is restarting.
    say(err instanceof TypeError || navigator.onLine === false
      ? 'Jsi offline, událost teď změnit nejde. Okno zůstává otevřené.'
      : 'Nepovedlo se: ' + err.message);
  }
}

/* ---- changing the routine for one date ------------------------------------
   The same operations Kacey has (app_routine_alter), through the same server
   function. The default week is not touched; the planner still owns that. */

function openPlanner() {
  var r = K && K.use('routine.v1');
  if (r && r.open) r.open(true);
  else say('Plugin Rutina je vypnutý. Zapneš ho na stránce Pluginy.');
}

function resetRoutine() {
  alterRoutine({ op: 'reset', dates: [selected] }, 'Výchozí rutina obnovena pro ' + dateShort(selected));
}

/** Ask Kacey in the conversation — overlaps and history are hers to decide
    (an Opus turn), sent as if typed (the kit's submit). The calendar stays;
    the toast leads to her answer. */
function askKacey(text) {
  hideCard();
  submit(text);
  say('Otázka odešla Kacey do konverzace.', { label: 'Otevřít', run: function () { go('main'); } });
}

function overlapQuestion(day, r) {
  var added = r.src === 'added' ? [r] : day.blocks.filter(function (x) {
    return x.src === 'added' && x.overlap === 'pending' && x.s < r.e && r.s < x.e;
  });
  var under = day.blocks.filter(function (x) {
    return x.src === 'template' && isActive(x) && added.some(function (a) { return x.s < a.e && a.s < x.e; });
  });
  var word = function (x) { return (x.note || CATS[x.cat].label) + ' ' + fmtMin(x.s) + '–' + fmtMin(x.e); };
  return 'V rutině se ' + dayWord(day.date) + ' překrývá ' + added.map(word).join(', ') +
    ' (přidané jen na ten den' + (added[0] && added[0].override_id ? ', #' + added[0].override_id : '') + ') s výchozím ' +
    under.map(word).join(', ') + '. Rozhodni, jestli ten výchozí blok na ten den zrušit, nebo nechat obojí.';
}

function blockQuestion(day, r) {
  return 'Chci v rutině něco změnit ' + dayWord(day.date) + ': ' + (r.note || CATS[r.cat].label) + ' ' +
    fmtMin(r.s) + '–' + fmtMin(r.e) + '. Zeptej se mě, co s tím.';
}

function historyQuestion(day, r) {
  return 'Chci opravit rutinu ' + dayWord(day.date) + ', ten den už je zapsaný v historii: ' + (r.note || CATS[r.cat].label) + ' ' +
    fmtMin(r.s) + '–' + fmtMin(r.e) + '. Zeptej se mě, co se ten den doopravdy stalo, a oprav ho.';
}

/** The undo for what one alter() just wrote: its new overrides, removed again
    (a sick range as its whole group; a move goes with either half). */
function undoOf(before) {
  var fresh = (store.data.routine.overrides || []).filter(function (o) { return !before[o.id]; });
  if (!fresh.length) return null;
  var range = fresh.filter(function (o) { return o.group_kind === 'range' && o.group_id; })[0];
  return function () {
    if (range) { alterRoutine({ op: 'reset', group_id: range.group_id }, 'Vráceno.'); return; }
    var seen = {};
    fresh.forEach(function (o) {
      if (o.group_id && seen[o.group_id]) return;
      if (o.group_id) seen[o.group_id] = true;
      alterRoutine({ op: 'remove', id: o.id }, 'Vráceno.');
    });
  };
}

/**
 * One change through /api/routine/alter, then a toast. `message` replaces the
 * server's summary; `undo` offers "Vrátit" for what was just written.
 */
/* `open` (optional): the toast line becomes a button that shows the day it changed. */
async function alterRoutine(op, message, undo, open) {
  var before = {};
  (store.data.routine.overrides || []).forEach(function (o) { before[o.id] = true; });
  try {
    var res = await fetch('/api/routine/alter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(op)
    });
    var out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || ('HTTP ' + res.status));
    hideCard();
    await store.load();                // the overrides are in the app document; load() repaints
    var back = undo ? undoOf(before) : null;
    say(message || out.summary, back ? { label: 'Vrátit', run: back } : null, open || null);
    return out;
  } catch (err) {
    say('Nepovedlo se: ' + err.message);
    return null;
  }
}

/** The week's dates that are still live — where a block can move to. */
function liveWeek(date) {
  var out = [];
  for (var i = 0; i < 7; i++) {
    var d = addDays(mondayOf(date), i);
    if (!payload || d >= payload.today) out.push(d);
  }
  return out;
}

function timeInput(mins) {
  return ui.input({ kind: 'time', step: 900, value: fmtMin(Math.min(mins, 1439)) });
}

function minutesIn(input) {
  var p = String(input.value || '').split(':').map(Number);
  return p.length === 2 && !isNaN(p[0]) ? p[0] * 60 + p[1] : NaN;
}

/** A tapped routine block: what can change about it on this one date. */
function openBlock(day, r) {
  var cat = CATS[r.cat];
  var ds = dateShort(day.date);
  var gone = !!GONE[r.state];
  var label = r.note || cat.label;
  var mode = day.kind !== 'live' ? 'past' : gone ? 'cancelled' : r.src === 'added' ? 'added' : 'base';
  var kind = mode === 'past' ? '' : mode === 'cancelled' ? 'zrušeno ' + ds : mode === 'added' ? 'jen ' + ds : 'výchozí týden';
  var from = r.state === 'moved_in' ? twinWord(r, true) : '';
  var to = r.state === 'moved_out' ? twinWord(r, false) : '';
  var extra = [to ? 'přesunuto na ' + to : r.reason, from ? 'přesunuto z ' + from : '', KINDS[r.kind] ? KINDS[r.kind].label : '', r.room, r.who].filter(Boolean);
  var close = function () { return button('Zavřít', hideCard); };
  var ask = function (text) { return button('Zeptat se Kacey', function () { askKacey(text); }); };
  var parts;

  if (mode === 'base') {
    var why = ui.field({ label: 'Proč ho rušíš (nepovinné)', placeholder: 'nemoc, výlet', maxlength: 120, onEnter: cancel });
    var week = liveWeek(day.date);
    var target = ui.field({ label: 'Den', control: ui.select({ options: week.map(function (d) { return { value: d, label: dayWord(d) }; }), value: day.date }) });
    var s = ui.field({ label: 'Od', control: timeInput(r.s) }), e = ui.field({ label: 'Do', control: timeInput(r.e) });
    // Moving the start keeps the length, like dragging the block would.
    s.control.addEventListener('change', function () {
      var m = minutesIn(s.control);
      if (!isNaN(m)) e.control.value = fmtMin(Math.min(1439, m + (r.e - r.s)));
    });
    parts = [
      why,
      el('div.row', [button('Zrušit jen tento den', cancel, 'accent'), ask(blockQuestion(day, r))]),
      el('h3.sideh', 'Přesunout'),
      el('div.fieldrow', [target, s, e]),
      el('div.row', [button('Přesunout', move), button('Upravit výchozí týden', function () { hideCard(); openPlanner(); })])
    ];
  } else if (mode === 'cancelled') {
    var days = {};
    if (r.group_kind === 'range' && r.group_id) {
      (store.data.routine.overrides || []).forEach(function (o) { if (o.group_id === r.group_id) days[o.date] = true; });
    }
    var count = Object.keys(days).length;
    parts = [el('div.row', [
      button('Vrátit', function () { alterRoutine({ op: 'remove', id: r.override_id }, 'Vráceno podle výchozího týdne.'); }, 'accent'),
      count > 1 ? button('Vrátit všechny dny (' + count + ')', function () {
        alterRoutine({ op: 'reset', group_id: r.group_id }, 'Rutina vrácena ve všech ' + count + ' dnech.');
      }) : null,
      close()
    ])];
  } else if (mode === 'added') {
    var wait = r.overlap === 'pending';
    var under = wait && day.blocks.filter(function (x) { return x.src === 'template' && isActive(x) && x.s < r.e && r.s < x.e; })[0];
    parts = [
      under ? el('p.warnbox', 'Padne přes ' + (under.note || CATS[under.cat].label) + ' ' + spanText(under.s, under.e) +
        '. Oba bloky zůstávají vedle sebe, dokud nerozhodneš, nebo se zeptej Kacey.') : null,
      el('div.row', [
        wait ? button('Nechat obojí', function () { alterRoutine({ op: 'keep_overlap', id: r.override_id }, 'Necháno obojí.'); }, 'accent') : null,
        wait ? ask(overlapQuestion(day, r)) : null,
        button('Odebrat', function () {
          alterRoutine({ op: 'remove', id: r.override_id }, label + ' odebráno' + (r.state === 'moved_in' ? ', původní blok je zpátky.' : '.'));
        }, 'danger'),
        close()
      ])
    ];
  } else {
    parts = [
      el('p.muted', day.kind === 'cemented' ? 'Minulý blok už může změnit jen Kacey v konverzaci.'
        : 'Tento den proběhl dřív, než se rutina začala zapisovat do historie.'),
      el('div.row', [day.kind === 'cemented' ? ask(historyQuestion(day, r)) : null, close()])
    ];
  }

  function cancel() {
    alterRoutine({ op: 'cancel', date: day.date, from: fmtMin(r.s), to: fmtMin(r.e), category: r.cat, reason: why.control.value.trim() || undefined },
      label + ' zrušeno jen pro ' + ds, true, function () { showRange(day.date, 1); });
  }
  function move() {
    var d = target.control.value, a = s.control, z = e.control;
    if (!(minutesIn(z) > minutesIn(a))) { say('Konec musí být po začátku.'); return; }
    alterRoutine({ op: 'move', date: day.date, from: fmtMin(r.s), to: fmtMin(r.e), category: r.cat, to_date: d, new_from: a.value, new_to: z.value },
      label + ' přesunuto na ' + dayWord(d) + ' ' + a.value, true, function () { showRange(d, 1); });
  }

  openWindow({ title: mode === 'past' ? 'Zapsáno v historii' : 'Blok rutiny', mount: function (body) {
    fill(body, [
      el('h3.sideh' + (gone ? '.is-gone' : ''), label),
      el('p.muted-3', sentence([due.dayWords(day.date), spanText(r.s, r.e)]) + ' ' + sentence([cat.label, kind].concat(extra))),
      parts,
      mode === 'past' ? null : el('p.muted-3', 'Platí jen pro ' + ds + ' Výchozí týden se nemění.')
    ]);
  } });
  markOpen(blockKey(day, r));
}

/** "Nový blok": something on this one date only — the default week stays. */
function openAdd(date) {
  var pick = 'free';
  var ds = dateShort(date);
  var now = new Date();
  var start = date === (payload && payload.today) ? Math.min(22 * 60, (now.getHours() + 1) * 60) : 15 * 60;
  var day = routineDay(date);
  var cats = ui.chips({ label: 'Kategorie', options: catOptions(), value: pick, onChange: function (v) {
    pick = v || pick; cats.update({ value: pick }); note.control.placeholder = CATS[pick].label;
  } });
  var note = ui.field({ label: 'Název', placeholder: CATS[pick].label, maxlength: 80, onEnter: add });
  var from = ui.field({ label: 'Od', control: timeInput(start) }), to = ui.field({ label: 'Do', control: timeInput(start + 60) });
  var hint = el('p.muted-3');
  function paint() {
    var s = minutesIn(from.control), e = minutesIn(to.control);
    var hit = day.blocks.filter(function (x) { return x.src === 'template' && isActive(x) && x.s < e && s < x.e; })[0];
    hint.textContent = hit
      ? 'Padne přes ' + (hit.note || CATS[hit.cat].label) + ' ' + spanText(hit.s, hit.e) + '. Oba bloky zůstanou vedle sebe a Kacey se zeptá, co s tím.'
      : 'Když padne přes jiný blok, zůstanou oba vedle sebe a Kacey se zeptá, co s tím.';
  }
  function add() {
    if (!(minutesIn(to.control) > minutesIn(from.control))) { say('Konec musí být po začátku.'); return; }
    var name = note.control.value.trim();
    alterRoutine({ op: 'add', date: date, from: from.control.value, to: to.control.value, category: pick, note: name || undefined },
      (name || CATS[pick].label) + ' přidáno jen na ' + ds, true);
  }
  from.control.addEventListener('input', paint);
  to.control.addEventListener('input', paint);
  paint();
  openWindow({ title: 'Nový blok, jen ' + ds, mount: function (body) {
    fill(body, [cats, el('div.fieldrow', [note, from, to]), hint, el('div.row', [button('Přidat jen na ' + ds, add, 'accent'), button('Zrušit', hideCard)])]);
  } });
}

function catOptions() { return CATEGORY_KEYS.map(function (k) { return { value: k, label: CATS[k].label, color: CATS[k].color }; }); }

function changeCount(n) { return n + (n === 1 ? ' změna' : n < 5 ? ' změny' : ' změn'); }

/** The line over the lane: what the shown days' routine is, and what can be done. */
function renderRoutineBar() {
  if (!$('routineState') || !payload || !selected) return;
  var days = rangeDays().map(routineDay);
  var stale = days.reduce(function (a, d) { return a + (d.stale || []).length; }, 0);
  var text, tone = 'def';
  if (span === 1) {
    var d = days[0];
    var changes = d.blocks.filter(function (x) { return x.state !== 'template'; }).length;
    if (d.kind === 'cemented') {
      text = 'Zapsáno v historii' + (changes ? ', ' + changeCount(changes) : '') + (d.amended_at ? ', opraveno přes Kacey' : '');
      tone = 'past';
    } else if (d.kind === 'unrecorded') { text = 'Výchozí rutina, den před začátkem historie'; tone = 'past'; }
    else if (d.altered) { text = 'Upraveno jen pro tento den, ' + changeCount(changes); tone = 'acc'; }
    else text = 'Výchozí rutina';
  } else {
    var n = days.filter(function (x) { return x.altered; }).length;
    text = n ? n + (n === 1 ? ' upravený den' : n < 5 ? ' upravené dny' : ' upravených dní') + ' v rozsahu' : 'Výchozí rutina';
    if (n) tone = 'acc';
  }
  if (stale) { text += ', ' + stale + ' neplatné: výchozí týden se mezitím změnil, Obnovit výchozí je smaže'; tone = 'stale'; }
  $('routineState').textContent = text;
  $('routineState').setAttribute('data-tone', tone);
  var live = span === 1 && days[0].kind === 'live';
  $('routineAdd').hidden = !live;
  $('routineReset').hidden = !(live && days[0].altered);
}

/* ---- sick days: the routine cancelled over a range of dates ---------------- */

function openSick() {
  var today = payload ? payload.today : selected;
  var start = selected && selected >= today ? selected : today;
  var cats = [];
  var from = ui.field({ label: 'Od', kind: 'date', min: today, value: start, onInput: paint });
  var to = ui.field({ label: 'Do (včetně)', kind: 'date', min: today, value: addDays(start, Math.max(0, span - 1)), onInput: paint });
  var pick = ui.chips({ label: 'Co zrušit', multi: true, options: catOptions(), value: cats, onChange: function (v) { cats = v; paint(); } });
  var why = ui.field({ label: 'Proč', value: 'nemoc', maxlength: 120 });
  var words = el('p.muted-3', { role: 'status' });
  var go1 = button('Zrušit rutinu', apply, 'accent');

  /** The chosen dates; 'order' when the end is before the start; null when empty. */
  function range() {
    var a = from.control.value, b = to.control.value || a;
    if (!a) return null;
    if (b < a) return 'order';
    var out = [];
    for (var d = a; d <= b && out.length < 62; d = addDays(d, 1)) out.push(d);
    return out;
  }

  function paint() {
    var dates = range(), text = '', ok = false;
    if (!dates) text = 'Vyber dny.';
    else if (dates === 'order') text = 'Konec je před začátkem.';
    else if (dates[0] < today) text = 'Minulé dny jsou zapsané v historii, změní je jen Kacey. Začni nejdřív ' + dateShort(today);
    else {
      var n = 0;
      dates.forEach(function (d) {
        // The default week's blocks; something added for one day stays until removed.
        n += activeBlocks(effectiveDay(store.data.routine, d)).filter(function (x) {
          return x.src === 'template' && (!cats.length || cats.indexOf(x.cat) !== -1);
        }).length;
      });
      var what = cats.length ? cats.map(function (k) { return CATS[k].label.toLowerCase(); }).join(', ') : 'celá rutina';
      text = 'Zruší se ' + what + ' na ' + plural(dates.length, 'den', 'dny', 'dní') + ', ' + plural(n, 'blok', 'bloky', 'bloků') + '. Události kalendáře zůstanou.';
      ok = n > 0;
    }
    words.textContent = text;
    go1.update({ disabled: !ok });
  }

  async function apply() {
    var dates = range();
    if (!dates || dates === 'order') return;
    var reason = why.control.value.trim() || 'volno';
    var n = dates.length;
    await alterRoutine({
      op: 'cancel_range', from_date: dates[0], to_date: dates[n - 1],
      categories: cats.length ? cats : undefined, reason: reason
    }, 'Rutina zrušena na ' + plural(n, 'den', 'dny', 'dní') + ', ' + reason, true,
      function () { showRange(dates[0], 1); });
  }

  openWindow({ title: 'Nemoc nebo volno', mount: function (body) {
    fill(body, [el('div.fieldrow', [from, to]), el('h3.sideh', ['Co zrušit', el('span.muted-3', 'nic vybrané znamená všechno')]), pick, why, words,
      el('div.row', [go1, button('Nechat být', hideCard)])]);
    paint();
  } });
}

function plural(n, one, few, many) { return n + ' ' + (n === 1 ? one : n > 1 && n < 5 ? few : many); }

/* ---- the "Dnes" block (the home rail's slot, or a layout cell) ----------
   Each mounted copy is { card, agenda, count } — elements, not ids, so the
   block can sit in the rail and in a layout page at once. The day as lines:
   events and the routine's blocks in the order they come, the one that is on
   (or comes next) lit. Tasks have their own block under it. */

var todayHosts = [];

export function mountTodayBlock(card) {
  var entry = {
    card: card,
    date: el('span.desk-only'), dateM: el('span.card__aside.phone-only'),
    count: el('span.card__aside.desk-only'),
    agenda: el('div.cal-today__agenda')
  };
  ui.card({
    host: card, class: 'cal-today',
    head: [el('h2.card__title', [entry.date, el('span.phone-only', 'V kalendáři')]), entry.count, entry.dateM],
    bare: true, body: [entry.agenda]
  });
  card.__calToday = entry;
  todayHosts.push(entry);
  paintToday(entry);
}

export function unmountTodayBlock(card) {
  var entry = card && card.__calToday;
  if (!entry) return;
  todayHosts = todayHosts.filter(function (e) { return e !== entry; });
  card.__calToday = null;
}

/* Which day the page believes it is ("Dnes, úterý 22. prosince"): a stale day
   shows as one, instead of as an oddly empty agenda. */
function paintToday(entry) {
  if (!entry.card.isConnected) return;
  entry.date.textContent = 'Dnes, ' + due.dayWords(clock.today());
  entry.dateM.textContent = due.dayWords(clock.today(), 'short');
  entry.count.textContent = payload ? plural(eventsOn(payload.today).length, 'událost', 'události', 'událostí') : '';
  renderAgendaInto(entry.agenda);
}

/* ---- the "Today" agenda ---------------------------------------------------- */

export function renderTodayAgenda() {
  todayHosts.forEach(function (entry) { if (entry.card.isConnected) paintToday(entry); });
}

/** "za 40 minut", "za 2 h 10 min", "teď". */
function inWords(mins) {
  if (mins <= 0) return 'teď';
  if (mins >= 180) return 'za ' + Math.round(mins / 60) + ' h';      // that far off, the hour is enough
  return 'za ' + (mins < 60 ? plural(mins, 'minutu', 'minuty', 'minut') : lasting(mins));
}

/** "9:00" — the lines and the panel write the hour without its zero. */
function clock9(m) { return fmtMin(m).replace(/^0/, ''); }

/** Minutes into the day on screen. Until 4 in the morning that is still yesterday,
    so 1:30 is minute 1530 of it: everything planned for the evening is over. */
function nowMinutes() {
  var d = new Date(), date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return d.getHours() * 60 + d.getMinutes() + (payload && date > payload.today ? 1440 : 0);
}

/* The day's lines: [{ s, e, title, color, off, tip }], whole-day events first. */
function dayLines(date) {
  var lines = eventsOn(date).map(function (e) {
    var s = e.all_day ? -1 : minutesOf(e.starts_at), en = e.all_day ? -1 : e.ends_at ? minutesOf(e.ends_at) : s + 30;
    return { event: e, s: s, e: !e.all_day && en <= s ? s + 30 : en, all: !!e.all_day, title: e.title || '(bez názvu)',
      mark: unsureMark(e), color: colourFor(sourceOf(e)), unsure: unsure(e), tip: unsureWord(e) + sourceOf(e) };
  });
  routineDay(date).blocks.forEach(function (r) {
    var cat = CATS[r.cat];
    if (!cat) return;
    var gone = !!GONE[r.state];
    lines.push({ s: r.s, e: r.e, title: (r.src === 'added' ? '+ ' : '') + (r.note || cat.label), color: cat.color, off: gone, commute: r.cat === 'commute',
      tip: ['rutina', KINDS[r.kind] ? KINDS[r.kind].label : '', whereOf(r), gone ? 'zrušeno jen pro tento den' : ''].filter(Boolean).join(' · ') });
  });
  // Trips only for today, the one day these lines are drawn for; the routine's own „Cesta“ gives way like in the lane.
  var routes = payload && date === payload.today ? tripsOn(date, coming) : [];
  lines = lines.filter(function (l) { return !(l.commute && covers(routes, l)); });
  routes.forEach(function (t) {
    if (t.kind === 'mark' || t.kind === 'missed') return;
    lines.push({ way: t.id, s: t.s, e: t.kind === 'go' || t.kind === 'due' ? Math.max(t.e, nowMinutes() + 1) : t.e, title: t.name, color: t.tone === 'mimo' ? MIMO : WAY, tip: 'přesun',
      till: t.kind === 'go' ? 'na cestě' : t.kind === 'due' ? t.meta : null });
  });
  return lines.sort(function (a, b) { return a.s - b.s || a.e - b.e; });
}

/* Today's tasks as lines: with a time among the events, the rest and the overdue under them. */
function taskLines(date, o) {
  function line(t, s, word) {
    var ruled = t.origin === 'rule';
    var from = ruled && o.ruleName ? 'pravidlo' + (o.ruleName(t) ? ' ' + o.ruleName(t) : '') : '';
    return { task: t, s: s, e: s, title: t.label, note: ruled ? t.note : null, tip: 'úkol, klepnutím ' + (t.done ? 'vrátíš' : 'odškrtneš'), till: [word, from].filter(Boolean).join(', ') || 'úkol' };
  }
  return timedTasksOn(date).map(function (x) { return line(x.t, x.p.minutes, bucketOf(x.t) === 'overdue' ? 'po termínu' : ''); })
    .concat(dayTasksOn(date).map(function (x) { return line(x.t, 2000, ''); }))
    .concat(tasks().filter(function (t) { return !t.done && bucketOf(t) === 'overdue' && !timedTasksOn(date).some(function (x) { return x.t === t; }); })
      .map(function (t) { return line(t, 2001, 'po termínu'); }));
}

/** The day as lines in a plugin's own place: { tasks: true, ruleName(task) }. */
export function renderAgenda(host, o) { renderAgendaInto(host, o || {}); }

function renderAgendaInto(host, o) {
  if (!host) return;
  if (!payload) { fill(host, el('p.empty', noPayloadText())); return; }

  var today = payload.today;
  var lines = dayLines(today);
  if (o && o.tasks) lines = lines.concat(taskLines(today, o)).sort(function (a, b) { return a.s - b.s || a.e - b.e; });
  if (!lines.length) {
    fill(host, el('p.empty', today.slice(0, 7) === month
      ? 'Dnes nic v kalendáři.'
      : 'Dnešek je v jiném měsíci, klepni na „Dnes“ v kalendáři.'));
    return;
  }

  // Lit is what the panel above names; with no event left, whatever is on now.
  var nowMin = nowMinutes(), next = nextUp();
  var hot = lines.filter(function (l) { return next && (next.event || next.way) ? l.event === next.event && l.way === next.way : !l.all && !l.off && l.s <= nowMin && l.e > nowMin; })[0];

  fill(host, lines.map(function (l) {
    if (l.task) {
      return el('div', [ui.row({
        leading: ui.check({ on: !!l.task.done, label: l.title, onChange: function () { tickTask(l.task); } }),
        class: 'is-task', done: !!l.task.done, tip: l.tip, time: l.s < 2000 ? clock9(l.s) : null, title: l.title, meta: l.till, color: 'var(--ink3)',
        onClick: function () { tickTask(l.task); }
      }), l.note ? el('p.muted-3.agenda__note', l.note) : null]);
    }
    var past = !l.all && l.e <= nowMin, on = !l.all && l.s <= nowMin && !past;
    var till = l.till ? l.till : l.off ? 'zrušeno' : l.all ? 'celý den' : on ? 'zbývá ' + lasting(l.e - nowMin)
      : l === hot ? inWords(l.s - nowMin) : 'do ' + clock9(l.e);
    return ui.row({
      now: l === hot, past: past || l.off, class: l.unsure ? 'is-tentative' : '', tip: l.tip, color: past || l.off ? 'var(--ink3)' : l.color,
      time: l.all ? null : clock9(l.s), title: [l.mark, l.title],
      meta: [el('span.desk-only', till), el('span.phone-only', l.off || l.all || l.till ? till : clock9(l.s) + ' až ' + clock9(l.e))],
      onClick: function () { selected = today; go('calendar'); }
    });
  }));
}

/* ---- the "Další v kalendáři" block ------------------------------------------ */

var nextHosts = [];

export function mountNextBlock(card) {
  var entry = { card: card, lines: el('div.lines') };
  ui.card({
    host: card, class: 'cal-next', title: 'Další v kalendáři', bare: true, body: entry.lines,
    action: { label: 'Zeptat se', onClick: function () { var n = nextUp(); if (n) askAbout(n.title); } }
  });
  entry.ask = card.querySelector('.card__head .link');
  card.__calNext = entry;
  nextHosts.push(entry);
  paintNext(entry);
}

export function unmountNextBlock(card) {
  var entry = card && card.__calNext;
  if (!entry) return;
  nextHosts = nextHosts.filter(function (e) { return e !== entry; });
  card.__calNext = null;
}

function paintNext(entry) {
  if (!entry.card.isConnected) return;
  var n = nextUp();
  entry.ask.hidden = !n;
  keepNext(entry.lines, n
    ? { title: n.title, meta: [inWords(n.at - nowMinutes()), n.event ? [unsureWord(n.event).replace(' · ', ''), sourceOf(n.event)].filter(Boolean).join(', ') : n.way ? 'přesun' : 'úkol'].join(', '),
      trailing: clock9(n.at), onClick: function () { go(n.event || n.way ? 'calendar' : 'tasks'); } }
    : { title: 'Dnes už nic', meta: payload ? 'kalendář je na dnešek prázdný' : noPayloadText(), onClick: function () { go('calendar'); } });
}

/* One line, drawn again only when it says something else (it is repainted every minute). */
function keepNext(host, row) {
  var key = [row.title, row.meta, row.trailing].join('|');
  if (host.getAttribute('data-says') === key) return;
  host.setAttribute('data-says', key);
  fill(host, ui.row(row));
}

function renderBlocks() {
  loadLocation([]);
  renderTodayAgenda();
  nextHosts.forEach(paintNext);
}

/* What is still to come today, soonest first. */
function upcoming() {
  if (!payload) return [];
  var nowMin = nowMinutes();
  return eventsOn(payload.today)
    .filter(function (e) { return !e.all_day && minutesOf(e.starts_at) >= nowMin; })
    .map(function (e) {
      return { at: minutesOf(e.starts_at), title: (unsure(e) ? '? ' : '') + (e.title || '(bez názvu)'), meta: clockOf(e.starts_at) + ' · ' + unsureWord(e) + sourceOf(e), event: e };
    })
    // A task with a time is as much "next" as a meeting is.
    .concat(timedTasksOn(payload.today)
      .filter(function (x) { return !x.t.done && x.p.minutes >= nowMin; })
      .map(function (x) { return { at: x.p.minutes, title: x.t.label, meta: x.p.time + ' · úkol', task: x.t }; }))
    // So is a planned trip: it is when to leave.
    .concat(tripsOn(payload.today, coming).filter(function (t) { return t.kind === 'plan' && !t.cutTop && t.s >= nowMin; })
      .map(function (t) { return { at: t.s, title: t.name, meta: hm(t.s) + ' · přesun', way: t.id }; }))
    .sort(function (a, b) { return a.at - b.at; });
}

/** The next thing in the day, for the main view's panel and the brief. */
export function nextUp() { return upcoming()[0] || null; }

/** The same as the main view's blue panel says it: { big: '15:00', title: 'Zubař',
    when: 'za 40 minut', sub: 'Potom Angličtina v 17:30' }. With nothing left today it counts
    down to sleep (the routine's), then it names tomorrow's first. */
export function nextCard() {
  var now = new Date(), nowMin = nowMinutes(), clockNow = clock9(nowMin % 1440);
  if (!payload) return { big: clockNow, title: due.dayWords(clock.today()), sub: noPayloadText() };
  var next = upcoming();
  if (next.length) {
    var why = next[0].event ? unsureWord(next[0].event).replace(' · ', '') : '';
    return { big: clock9(next[0].at), title: next[0].title, when: inWords(next[0].at - nowMin),
      sub: [why, next[1] ? 'Potom ' + next[1].title + ' ' + due.vTime(fmtMin(next[1].at)) : 'Potom už nic.'].filter(Boolean).join(' · ') };
  }
  var first = eventsOn(addDays(payload.today, 1)).filter(function (e) { return !e.all_day; })
    .sort(function (a, b) { return minutesOf(a.starts_at) - minutesOf(b.starts_at); })[0];
  var tomorrow = first ? 'Zítra první ' + due.vTime(clockOf(first.starts_at)) + ', ' + (first.title || '(bez názvu)') : 'Zítra nic v kalendáři.';
  var sleep = Number(store.data.routine && store.data.routine.sleep);
  if (sleep > nowMin && now.getHours() >= 12) return { big: clock9(sleep), title: 'Spánek', when: inWords(sleep - nowMin), sub: tomorrow };
  return { big: clockNow, title: 'Nic dalšího dnes', sub: tomorrow };
}

/** The calendar on one day, with that event's editor open when it is there
    (a task's "Otevřít událost"). */
export function openDay(date, eventId) {
  selected = date; span = 1;
  go('calendar');
  if (!eventId) return;
  var tries = 0;
  (function find() {
    var e = payload && eventsOn(date).filter(function (x) { return x.event_id === eventId; })[0];
    if (e) { openEvent(e); return; }
    if (++tries < 10) setTimeout(find, 200);       // the month may still be loading
  })();
}

/** Today's timed events, for the morning's "další: zubař v 10:30": [{ start (min), title }]. */
export function todayEvents() {
  if (!payload) return [];
  return eventsOn(payload.today).filter(function (e) { return !e.all_day; })
    .map(function (e) { return { start: minutesOf(e.starts_at), title: e.title || '(bez názvu)' }; });
}

/** Counts the brief needs. */
export function todaySummary() {
  if (!payload) return { count: 0, first: null };
  var events = eventsOn(payload.today).filter(function (e) { return !e.all_day; })
    .sort(function (a, b) { return minutesOf(a.starts_at) - minutesOf(b.starts_at); });
  return { count: eventsOn(payload.today).length, first: events[0] ? clockOf(events[0].starts_at) : null };
}

/** Move the range; follow it to another month when it starts in one. */
function moveTo(start, n) {
  hideCard();
  selected = start; span = n;
  if (start.slice(0, 7) !== month) showMonth(start.slice(0, 7));
  else render();
}

function render() {
  if ($('calSpans')) {
    renderSpans();
    renderMonth();
    renderWeek();
    renderSources();
    renderLane();
    renderWhere();
  }
  renderBlocks();
  // The shell's rail ("next up") and anyone else who summarises the calendar repaint now.
  if (K) K.events.emit('calendar:painted');
}

/* ---- wiring ------------------------------------------------------------- */

var disposers = [];
function listen(target, type, fn, capture) {
  target.addEventListener(type, fn, capture);
  disposers.push(function () { target.removeEventListener(type, fn, capture); });
}

/** Everything this module hung on window / document, the timers. */
export function disposeCalendar() {
  disposers.splice(0).forEach(function (fn) { try { fn(); } catch (e) { /* gone */ } });
  clearInterval(syncPoll); syncPoll = null;
  todayHosts = []; nextHosts = [];
  K = null;
  attachLocation();            // no plugin, no service: the subscription goes back
}

/** The plugin's k, once, before any block mounts: data and page-wide listeners. */
export function startCalendar(k) {
  K = k;
  k.on('calendar_sync', function (msg) {
    // This page's own press is answered by its POST; the frame only adds the end.
    if (sync && sync.running && sync.running.mine && msg.running) return;
    setSync({ last: msg.last, running: msg.running }, true);
  });
  // Kacey wrote the calendar (one of her calendar tools finished), or a
  // cemented routine day changed: net/protocol.js says so on the bus.
  k.events.on('calendar:refresh', function () { refreshCalendar(); });
  // Tasks and the routine in the day come from other plugins: repaint when one goes or comes.
  k.events.on('plugins:changed', function () { if (!k.alive()) return; attachLocation(); if (payload) render(); });
  attachLocation();
  listen(window, 'online', onConnectivity);
  listen(window, 'offline', onConnectivity);
  listen(window, 'mouseup', function () { dragAnchor = null; });
  store.onChange(function () { if (k.alive() && payload) render(); });
  listen(window, 'resize', function () { if (payload && $('dayLane')) renderLane(); });

  refreshCalendar();
  // The "now" line and the "x min left" labels go stale on their own.
  var tick = setInterval(function () { if (payload) { if ($('dayLane')) { renderLane(); renderWhere(); } renderBlocks(); } }, 60000);
  disposers.push(function () { clearInterval(tick); });

  /* `today` arrives with the month, so a page open across 04:00 would keep
     the old one (core/clock.js). Move it at once — offline too — then fetch:
     the new day may be in the next month, and the night run wrote to it. A
     range that sat on today follows it; one moved elsewhere by hand stays. */
  k.events.on('day', function (d) {
    Object.keys(payloads).forEach(function (m) { payloads[m].today = d.to; });
    if (selected === d.from) {
      selected = d.to;
      if (month === d.from.slice(0, 7)) month = d.to.slice(0, 7);
    }
    // Repaint with what is here first: offline the fetch fails, and the old
    // day must not stay marked as today. A new month waits for its fetch.
    if (payload && payload.month === month) render();
    refreshCalendar();
  });
  // Back from the background on the same day: the now line, and the data if it is old.
  k.events.on('clock', function (c) {
    if (c.day || !payload) return;
    if (Date.now() - fetchedAt > STALE_MS) refreshCalendar();
    else { if ($('dayLane')) { renderLane(); renderWhere(); } renderBlocks(); }
  });
}

/** The view's own controls, once its template is in the page. */
export function initCalendarView() {
  $('openRoutine').addEventListener('click', openPlanner);
  $('calPrev').addEventListener('click', function () { showMonth(shiftMonth(month, -1)); });
  $('calNext').addEventListener('click', function () { showMonth(shiftMonth(month, 1)); });
  function today() {
    selected = null;
    showMonth(payload && payload.today ? payload.today.slice(0, 7) : null);
  }
  $('calToday').addEventListener('click', today);
  $('calTodayM').addEventListener('click', today);

  /* Po až pá and Týden start on a Monday; Den and 3 dny start where you are.
     The arrows step by the range — Po až pá by a whole week, to the next one. */
  $('calSpans').addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-span]');
    if (!btn) return;
    var n = Number(btn.getAttribute('data-span'));
    moveTo(n >= 5 ? mondayOf(selected) : selected, n);
  });
  $('rangePrev').addEventListener('click', function () { moveTo(addDays(selected, -(span === 5 ? 7 : span)), span); });
  $('rangeNext').addEventListener('click', function () { moveTo(addDays(selected, span === 5 ? 7 : span), span); });

  /* On a phone the arrows turn the week strip (three days at 3 dny); the
     month's name opens the month. */
  function step(dir) { moveTo(addDays(selected, dir * (span === 3 ? 3 : 7)), span); }
  $('calStepPrev').addEventListener('click', function () { step(-1); });
  $('calStepNext').addEventListener('click', function () { step(1); });
  $('calMonthToggle').addEventListener('click', function () { openSheet($('calMonthSheet')); });
  $('calReloadM').addEventListener('click', reload);

  /* The routine on the shown date: add for the day, sick days, back to default. */
  $('routineAdd').addEventListener('click', function () { openAdd(selected); });
  $('routineReset').addEventListener('click', resetRoutine);
  $('calAddWay').addEventListener('click', function () { openTransfer({ date: selected }); });
  $('routineSick').addEventListener('click', openSick);

  fill($('routineLegend'), Object.keys(CATS).map(function (k) {
    return el('span', [el('i.swatch', { style: 'background:' + CATS[k].color }), CATS[k].label]);
  }).concat(Object.keys(KINDS).map(function (k) {
    return el('span', { title: 'Značka nahoře na kraji školního bloku' }, [el('i.swatch.swatch--bar', { style: 'background:' + KINDS[k].color }), KINDS[k].label]);
  })));
  renderSync();
  if (payload) render();
}

/** Entering the view: the month, or a fresh one. */
export function enterCalendar() {
  if (!payload) refreshCalendar(); else render();
}
