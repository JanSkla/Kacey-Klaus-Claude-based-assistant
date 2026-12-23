/* =========================================================================
   Tasks — the list, the full view, focus mode, and the checklist runner.

   All four read the same array in the store, so ticking something off in focus
   mode is immediately true in the main view's "today" panel.

   A task carries a due date, a due time, or neither (`due_at`, see
   core/due.js). The groups — po termínu, dnes, tento týden — are worked out
   from that and the clock every time the list is drawn, never stored, so a
   task due today is overdue tomorrow without anybody moving it. A task with a
   time is also drawn in the calendar's lane (ui/calendar.js).

   A task also carries a tag — what it belongs to (core/tasktags.js). The
   full view shows the list either way: by when (the groups above) or by tag.
   A task is one line. On the web its actions stand on that line and its grip
   drags it to another group; on the phone a tap opens them under it. What
   needs a form is a window (windows.js).

   Kacey 2 (plugin tasks): moved from public/js/views/tasks.js (KC 1.0.23).
   Imports only the kit, its own client files and shared/. What belongs to
   features not ported yet comes through client services (k.use): the rules
   editor and night state ('night.v1': editRule, night, ruleOrigin) and the
   calendar ('calendar.v1': openDay) — both provided by the shell until
   their plugins exist. The today panel is the block tasks.today (any number
   of hosts), not #todayTasks.
   ========================================================================= */

import { $, el, fill, ui, store, due, tasktags, go, onEnter, say, isPhone, isOnline, submit, orbState, bus } from '/js/sdk/kit.js';
import { initRunWins, openRunWin, isRunWinOpen, refreshRunWins } from './runwins.js';
import { openWhen, openTag, openTags, openTagNew, openTagEdit, openWhy, openList, openAllDone, mountList, refreshLists } from './windows.js';
export { openWhen, openNewTask, openMenu } from './windows.js';

var bucketOf = due.bucketOf, dueLabel = due.dueLabel, logicalToday = due.logicalToday, parseDue = due.parseDue, vTime = due.vTime;
var guessTag = tasktags.guessTag, tagById = tasktags.tagById, tagsFrom = tasktags.tagsFrom;

var K = null;              // the plugin's k (index.js), for its client services
var alive = true;          // false once the plugin is disabled on this page (store/bus listeners cannot be removed)

/** The plugin went away: listeners that cannot be unsubscribed go quiet, clocks stop. */
export function disposeTasks() {
  alive = false;
  stopFocusClock();
  todayHosts.clear();
}
function svc(name) { return K && K.use ? K.use(name) : null; }
function nightState() { var s = svc('night.v1'); return (s && s.night) || {}; }
function editRule(id) { var s = svc('night.v1'); if (s && s.editRule) s.editRule(id); else go('rules'); }
function ruleOrigin(rule, setName) { var s = svc('night.v1'); return s && s.ruleOrigin ? s.ruleOrigin(rule, setName) : 'Pravidlo ' + ((rule && rule.name) || ''); }
function openDay(day, eventId) { var s = svc('calendar.v1'); if (s && s.openDay) s.openDay(day, eventId); else go('calendar'); }

/* A group shows when something is in it, or always when `emptyText` says what an empty
   one means; `drop` ones can also be dragged into, so they show up during a drag. */
var GROUPS = [
  { key: 'overdue', name: 'Po termínu' },
  { key: 'today', name: 'Dnes', drop: true, emptyText: 'Na dnešek nic nezbývá.' },
  { key: 'week', name: 'Tento týden', drop: true, emptyText: 'Tento týden už nic dalšího.' },
  { key: 'later', name: 'Později', drop: true },
  { key: 'none', name: 'Bez termínu', drop: true },
  { key: 'past', name: 'Hotové dřív' }
];

var showDone = true;
var openId = null;         // the task whose actions are open (the phone)
var lastBuckets = '';      // so the minute tick only redraws when a task changed group
var focusId = null, focusSecs = 0, focusTimer = 0;
var runId = null;

/* By when ('time') or by tag ('tag'). This device's choice, like the hue:
   the plugin's device setting 'view' (localStorage kacey.p.tasks.view; the
   Kacey 1 key kacey.tasks.view is read once). */
var VIEW_KEY = 'kacey.tasks.view';
var viewMode = 'time';
function loadViewMode() {
  var v = K ? K.settings.get('view', null) : null;
  if (v !== 'tag' && v !== 'time') { try { v = localStorage.getItem(VIEW_KEY); } catch (e) { v = null; } }
  viewMode = v === 'tag' ? 'tag' : 'time';
}
var dropping = false;      // a drag ended a moment ago: swallow the click it makes

export function tasks() { return store.data.tasks || []; }

/** The owner's tags (the app section taskTags), the starting five until they change them. */
export function tagList() { return tagsFrom(store.data); }

/** A task's tag, or null for "Bez štítku" (none, or one since deleted). */
function tagOf(t) { return tagById(tagList(), t.tag); }

function setTag(id, tag) {
  store.patch('tasks', function (list) {
    return list.map(function (t) { return t.id === id ? Object.assign({}, t, { tag: tag }) : t; });
  });
}

/** Move a task under another tag, and say so with a way back. */
export function moveTask(t, tag) {
  var from = t.tag || null;
  if (from === tag) return;
  setTag(t.id, tag);
  var to = tagById(tagList(), tag);
  say(t.label + ' přesunut pod ' + (to ? to.name : 'Bez štítku'), { label: 'Vrátit', run: function () { setTag(t.id, from); } });
}

/** Give a task a date in another group of the list by when, keeping its time. */
function moveToGroup(t, key) {
  var p = parseDue(t.due_at) || {}, today = logicalToday(), to = null;
  // The nearest day that belongs there: tomorrow for this week, next Monday for later.
  for (var i = 0; key !== 'none' && to === null && i < 15; i++) {
    var at = due.addDays(today, i) + (p.time ? 'T' + p.time : '');
    if (bucketOf({ due_at: at, done: false }) === key) to = at;
  }
  if (key !== 'none' && to === null) { openWhen(t.id); return; }     // e.g. today, but its time has passed; a Sunday has no "this week"
  reschedule(t, to, t.label + (to ? ', termín ' + dueLabel(to) : ' je bez termínu'));
}

function reschedule(t, to, words) {
  var was = t.due_at || null, len = t.duration;
  setDue(t.id, to, len);
  say(words, { label: 'Vrátit', run: function () { setDue(t.id, was, len); } });
}

/** The phone's Odložit: tomorrow, at the same time. */
function putOff(t) {
  var p = parseDue(t.due_at) || {};
  reschedule(t, due.addDays(logicalToday(), 1) + (p.time ? 'T' + p.time : ''), t.label + ' odloženo na zítra');
}

export function toggleTask(id) {
  var t = tasks().filter(function (x) { return x.id === id; })[0];
  if (!t) return;
  if (!t.done) { toggleTaskDone(id); return; }
  store.patch('tasks', function (list) {
    return list.map(function (x) { return x.id === id ? Object.assign({}, x, { done: false }) : x; });
  });
}

export function addTask(label, extra) {
  var text = String(label || '').trim();
  if (!text) return null;
  var task = Object.assign({
    id: 't' + Date.now(), label: text, meta: 'přidáno teď',
    done: false, due_at: null
  }, extra || {});
  // Every new task gets a tag: the one picked, or the one its words point at.
  if (!task.tag) task.tag = guessTag(text, tagList());
  store.patch('tasks', function (list) { return list.concat([task]); });
  var tag = tagOf(task);
  // The line opens the new task's due date (Claude Design: toast "open").
  say('Úkol přidán: ' + text + (task.due_at ? ', ' + dueLabel(task.due_at) : '') + ', ' + (tag ? tag.name : 'bez štítku'), null,
    function () { openWhen(task.id); });
  return task;
}

export function setDue(id, due, duration) {
  store.patch('tasks', function (list) {
    return list.map(function (t) {
      if (t.id !== id) return t;
      var next = Object.assign({}, t, { due_at: due });
      if (duration && (parseDue(due) || {}).time) next.duration = duration; else delete next.duration;
      return next;
    });
  });
}

/** A date input and a time input as a due_at. A time alone means today. */
export function dueFrom(date, time) {
  if (!date && !time) return null;
  return (date || logicalToday()) + (time ? 'T' + time : '');
}

/** "dnes 15:00, 30 min": when a task is due, in words. */
export function whenText(t) {
  if (!t.due_at) return '';
  return dueLabel(t.due_at) + (t.duration && parseDue(t.due_at).time ? ', ' + t.duration + ' min' : '');
}

/** Tasks in the order they come due; undated ones keep the list's order. */
function byDue(a, b) {
  if (a.due_at === b.due_at) return 0;
  if (!a.due_at) return 1;
  if (!b.due_at) return -1;
  // A whole-day task sorts before the timed ones that day.
  return a.due_at < b.due_at ? -1 : 1;
}

/* ---- one row ----------------------------------------------------------- */

/** What the row says on the right: when, as short as it can be. */
function shortWhen(t) {
  var p = parseDue(t.due_at);
  if (t.done) return 'hotovo';
  if (!p) return '';
  var b = bucketOf(t), word = shortDate(p.date);
  if (b === 'today' || p.date === logicalToday()) return p.time || 'dnes';
  if (b !== 'overdue' && p.date < due.addDays(logicalToday(), 14)) word = DOW[due.dowOf(p.date)] + ' ' + word;
  return word + (p.time ? ' ' + p.time : '');
}
var DOW = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'];

/** What else is known about a task. "přidáno teď" says nothing a week later. */
export function noteOf(t) { return t.meta && !/^přidáno/.test(t.meta) ? t.meta : ''; }

function isKaceys(t) { return t.origin === 'rule' || t.origin === 'dream'; }
function starButton(t) {
  return el('button.starbtn', { type: 'button', 'data-f': t.id + ':why', 'aria-label': 'Proč tento úkol: ' + t.label,
    title: t.origin === 'dream' ? 'Navrhla Kacey. Proč tento úkol?' : 'Z pravidla. Proč tento úkol?', onclick: function () { openWhy(t.id); } }, el('span.star'));
}
function listWord(t) {
  var items = checklistFor(t.id);
  return items.length ? 'Seznam ' + items.filter(function (i) { return i.done; }).length + '/' + items.length : 'Seznam';
}

function taskRow(t) {
  var late = bucketOf(t) === 'overdue' && !t.done, tag = tagOf(t), note = noteOf(t), when = shortWhen(t);
  var opened = openId === t.id;
  var cls = 'div.task' + (t.done ? '.is-done' : '') + (late ? '.is-late' : '');
  function act(key, label, fn, extra) {
    return el('button.task__act' + (extra ? '.' + extra : ''), { type: 'button', 'data-f': t.id + ':' + key, onclick: function () { fn(t.id); } }, label);
  }

  if (isPhone()) {
    return el(cls + (opened ? '.is-open' : ''), { 'data-key': t.id }, [
      checkBox(t),
      el('div.task__main', [
        el('button.task__line', { type: 'button', 'data-f': t.id + ':open', 'aria-expanded': String(opened),
          onclick: function () { openId = opened ? null : t.id; renderTasks(); } }, [
          el('span.task__name', t.label), isKaceys(t) ? el('span.star') : null, el('span.task__when', when)
        ]),
        opened ? el('div.task__more', [
          note ? el('p', note) : null,
          el('div.task__links', [
            act('when', whenText(t) || 'Bez termínu', openWhen), act('tag', tag ? tag.name : 'Bez štítku', openTag),
            isKaceys(t) ? act('why', 'Proč tento úkol', openWhy) : null
          ]),
          t.done ? null : el('div.row', [
            ui.button({ label: 'Focus', kind: 'accent', size: 'sm', onClick: function () { openFocus(t.id); } }),
            ui.button({ label: listWord(t), size: 'sm', onClick: function () { openRunner(t.id); } }),
            ui.button({ label: 'Odložit', size: 'sm', tip: 'Na zítra, ve stejný čas', onClick: function () { openId = null; putOff(t); } })
          ])
        ]) : null
      ])
    ]);
  }

  var grip = el('button.task__grip', { type: 'button', 'data-f': t.id + ':grip', 'aria-label': 'Přesunout: ' + t.label,
    title: 'Přetáhni do jiné skupiny, nebo klepni a vyber štítek', onclick: function () { if (!dropping) openTag(t.id); } }, ui.icon('grip', 18));
  var row = el(cls, { 'data-key': t.id }, [
    grip, checkBox(t),
    el('span.task__main', [el('span.task__name', { title: t.label }, t.label), isKaceys(t) ? starButton(t) : null, note ? el('span.task__note', { title: note }, note) : null]),
    t.done ? el('span') : act('focus', 'Focus', openFocus),
    t.done ? el('span') : act('list', listWord(t), openRunner, isRunWinOpen(t.id) ? 'is-on' : ''),
    act('tag', tag ? tag.name : 'Bez štítku', openTag, 'task__tag'),
    el('button.task__act.task__when', { type: 'button', 'data-f': t.id + ':when', title: whenText(t) || 'Přidat termín', onclick: function () { openWhen(t.id); } }, when || 'Termín')
  ]);
  dragToGroup(grip, row, t);
  return row;
}

/* A line of the today panel: the box, the words, and on the right when it is due
   (red once it is late). Moving and dating it is the Úkoly page's. */
function taskLine(t) {
  var bucket = bucketOf(t), p = parseDue(t.due_at) || {};
  var late = bucket === 'overdue' && !t.done;
  var when = t.done ? 'hotovo' : late ? shortDate(p.date) : p.time || '';
  return el('div.taskline' + (t.done ? '.is-done' : '') + (late ? '.is-late' : ''), [
    checkBox(t),
    el('span.taskline__label', t.label),
    isKaceys(t) ? starButton(t) : null,
    when ? el('span.taskline__when', when) : null
  ]);
}

/** "10. 12." */
function shortDate(date) {
  var d = String(date || '').split('-').map(Number);
  return d.length === 3 ? d[2] + '. ' + d[1] + '.' : '';
}

function checkBox(t) {
  return el('button.check', {
    type: 'button', 'data-f': t.id + ':check', 'aria-pressed': String(!!t.done), 'aria-label': 'Hotovo: ' + t.label,
    onclick: function () { toggleTask(t.id); }
  });
}

/* ---- dragging a task to another group ----------------------------------
   Pointer events on the grip (touch-action: none, so a drag on it does not
   scroll the page). The row follows the pointer; the group under it lights
   up; the move is made once, on release. Near the top or bottom edge the
   list scrolls. A tap or Enter on the grip opens the tags, and the date has
   its own window, so nothing needs a drag. */

function scrollerOf(node) {
  for (var n = node; n && n !== document.body; n = n.parentElement) {
    var oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}

function dragToGroup(grip, row, t) {
  var home = viewMode === 'tag' ? t.tag || '' : bucketOf(t);
  grip.addEventListener('pointerdown', function (ev) {
    if (ev.button !== 0) return;
    var host = $('taskGroups');
    var scroller = scrollerOf(host);
    var x0 = ev.clientX, y0 = ev.clientY, top0 = scroller ? scroller.scrollTop : 0;
    var x = x0, y = y0, on = false, target = null, raf = 0;
    grip.setPointerCapture(ev.pointerId);

    function groupAt() {
      var groups = host.querySelectorAll('[data-drop]');
      for (var i = 0; i < groups.length; i++) {
        var b = groups[i].getBoundingClientRect();
        if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return groups[i];
      }
      return null;
    }
    function paint() {
      var dy = y - y0 + (scroller ? scroller.scrollTop - top0 : 0);
      row.style.transform = 'translate(' + (x - x0) + 'px,' + dy + 'px)';
      var g = groupAt();
      var next = g && g.getAttribute('data-drop') !== home ? g : null;
      if (next !== target) {
        if (target) target.classList.remove('is-droptarget');
        target = next;
        if (target) target.classList.add('is-droptarget');
      }
    }
    function tick() {
      if (scroller) {
        var b = scroller.getBoundingClientRect();
        var step = y < b.top + 60 ? -12 : y > b.bottom - 60 ? 12 : 0;
        if (step) { scroller.scrollTop += step; paint(); }
      }
      raf = requestAnimationFrame(tick);
    }
    function move(e) {
      x = e.clientX; y = e.clientY;
      if (!on && Math.abs(x - x0) + Math.abs(y - y0) < 6) return;
      if (!on) {
        on = true;
        row.classList.add('is-dragging');
        document.body.classList.add('is-taskdrag');
        raf = requestAnimationFrame(tick);
      }
      paint();
    }
    function up(e) {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf);
      if (!on) return;             // a tap: the click opens the tags
      dropping = true;
      setTimeout(function () { dropping = false; }, 0);
      row.classList.remove('is-dragging');
      row.style.transform = '';
      document.body.classList.remove('is-taskdrag');
      var to = e.type === 'pointerup' && target ? target.getAttribute('data-drop') : undefined;
      if (target) target.classList.remove('is-droptarget');
      if (to === undefined) return;
      if (viewMode === 'tag') moveTask(t, to || null); else moveToGroup(t, to);
    }
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
}

/** The rule and its set, from what the night state knows: { rule, set }. */
function ruleOf(id) {
  var sets = nightState().rulesets || [];
  for (var i = 0; i < sets.length; i++) {
    var r = sets[i].rules.filter(function (x) { return x.id === id; })[0];
    if (r) return { rule: r, set: sets[i] };
  }
  return null;
}

/* "ráno 07:12" (before noon), "v 14:05" after. */
function acceptedWord(iso) {
  var d = new Date(iso);
  var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  return d.getHours() < 12 ? 'ráno ' + hm : vTime(hm);
}

/** Why Kacey put a task here, for the window: { reason, source, action, run() }. */
export function whyOf(t) {
  if (t.origin === 'rule') {
    var found = t.rule_id ? ruleOf(t.rule_id) : null;
    return {
      reason: [t.reason, t.note].filter(Boolean).join(' '),
      source: found ? ruleOrigin(found.rule, found.set.name) + '.' : 'Z pravidla.',
      action: 'Upravit pravidlo', run: function () { if (t.rule_id) editRule(t.rule_id); else go('rules'); }
    };
  }
  var pr = t.proposal || {};
  var start = pr.about_start ? new Date(pr.about_start) : null;
  var day = start ? start.getFullYear() + '-' + ('0' + (start.getMonth() + 1)).slice(-2) + '-' + ('0' + start.getDate()).slice(-2) : null;
  return {
    reason: t.reason || '',
    source: pr.decided_at ? 'Navrhla Kacey, přijato ' + acceptedWord(pr.decided_at) + '.' : 'Navrhla Kacey.',
    action: day ? 'Otevřít událost' : 'Otevřít kalendář', run: function () { if (day) openDay(day, pr.about_event); else go('calendar'); }
  };
}

/* ---- the compact list on the main view --------------------------------- */

/** What the main view's panel and the "done today" ratio count as today's. */
function isToday(t) {
  var b = bucketOf(t);
  return b === 'today' || b === 'overdue';
}

/* The block tasks.today: every host it is mounted in (the home rail's slot,
   layout cells). Each holds { card } — its k.ui card. */
var todayHosts = new Set();

/** The today panel's card into `card`: head, list, the add form (adds for today). */
export function mountToday(card) {
  var count = el('b.tasks-today__n'), word = el('span.tasks-today__word', 'hotovo dnes');
  ui.card({
    host: card, class: 'tasks-today',
    head: [count, word, ui.button({ label: 'Všechny úkoly', kind: 'link', class: 'push', data: { go: 'tasks' } })],
    bodyClass: 'tasks-today__list', body: [],
    // The today panel adds to today.
    foot: ui.quickAdd({
      class: 'tasks-today__form', inputClass: 'tasks-today__input',
      placeholder: 'Přidat úkol na dnešek', label: 'Přidat úkol na dnešek',
      onAdd: function (text) { return !!addTask(text, { due_at: logicalToday() }); }
    })
  });
  var entry = { card: card, count: count };
  card.__tasksToday = entry;
  todayHosts.add(entry);
  paintToday(entry);
}

export function unmountToday(card) {
  if (card && card.__tasksToday) { todayHosts.delete(card.__tasksToday); card.__tasksToday = null; }
}

function paintToday(entry) {
  var all = tasks().filter(isToday);
  var list = all.filter(function (t) { return showDone || !t.done; })
    .sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || byDue(a, b); });
  entry.count.textContent = all.filter(function (t) { return t.done; }).length + '/' + all.length;
  entry.card.update({
    body: list.length ? list.map(taskLine)
      : ui.empty('Na dnešek nic. Přidej úkol níž, nebo řekni „KC, přidej …“.')
  });
}

export function renderToday() {
  todayHosts.forEach(function (entry) {
    if (!entry.card.isConnected) return;
    paintToday(entry);
  });
}

/* ---- the full view ------------------------------------------------------ */

export function renderTasks() {
  var host = $('taskGroups');
  if (!host) return;
  var visible = tasks().filter(function (t) { return showDone || !t.done; });
  var a = document.activeElement, spot = a && host.contains(a) ? a.getAttribute('data-f') : null;
  fill(host, viewMode === 'tag' ? tagGroups(visible) : GROUPS.map(function (g) {
    var items = visible.filter(function (t) { return bucketOf(t) === g.key; }).sort(byTagOrder);
    if (!items.length && !g.drop && !g.emptyText) return null;
    return group(g.name, items, { drop: g.drop ? g.key : null, spare: !items.length && !g.emptyText, empty: g.emptyText });
  }));
  if (spot) [].some.call(host.querySelectorAll('[data-f]'), function (n) { if (n.getAttribute('data-f') !== spot) return false; n.focus({ preventScroll: true }); return true; });
  paintViewSwitch();
  paintTagSelect();
  paintDoneToday();
  $('toggleDone').textContent = showDone ? 'Skrýt hotové' : 'Zobrazit hotové';
}

/** A heading with its count and the rows. opts: { drop (what dropping here means), spare, empty, edit(), note }. */
function group(name, items, opts) {
  return el('section.taskgroup' + (opts.spare ? '.taskgroup--spare' : ''), { 'data-drop': opts.drop, 'aria-label': name }, [
    el('h2.taskgroup__head', [
      el('span', name), el('span.taskgroup__n', String(items.length)),
      opts.edit ? el('button.link', { type: 'button', 'aria-label': 'Upravit štítek ' + name, onclick: opts.edit }, ['Upravit', el('span.desk-only', '\u00a0štítek')]) : null
    ]),
    opts.note ? el('p.muted-3', opts.note) : null,
    items.length ? items.map(taskRow) : opts.empty ? el('p.muted-3.taskgroup__empty', opts.empty) : null
  ]);
}

/* "2/5 hotovo dnes": the band on the phone, the panel beside the list on the web. */
function paintDoneToday() {
  var today = tasks().filter(isToday), done = today.filter(function (t) { return t.done; }).length, s = taskSummary();
  var what = {
    number: done + '/' + today.length, title: 'hotovo dnes', value: done, max: today.length,
    text: s.open + (s.open === 1 ? ' otevřený' : s.open > 1 && s.open < 5 ? ' otevřené' : ' otevřených') + ', ' + s.overdue + ' po termínu'
  };
  document.querySelectorAll('[data-done-today]').forEach(function (host) {
    var band = host.getAttribute('data-done-today') === 'band';
    if (!host.firstChild) host.appendChild(ui.panel(Object.assign({ class: band ? 'panel--band' : 'panel--big', sky: band ? 96 : null }, what)));
    else host.firstChild.update(what);
  });
}

/* ---- the full view by tag ----------------------------------------------- */

/* Open ones first, in the order they come due; done ones after. */
function byTagOrder(a, b) {
  if (!!a.done !== !!b.done) return a.done ? 1 : -1;
  return byDue(a, b);
}

/* One group per tag, in the owner's order; "Bez štítku" when something is in it. */
function tagGroups(visible) {
  var tags = tagList();
  if (!visible.length) return el('p.empty', tasks().length
    ? 'Všechno je hotové a hotové jsou skryté.'
    : 'Žádné úkoly. Přidej úkol, nebo řekni „KC, přidej“ a Kacey mu štítek vybere sama.');
  var loose = visible.filter(function (t) { return !tagById(tags, t.tag); });
  return tags.map(function (g) {
    return group(g.name, visible.filter(function (t) { return t.tag === g.id; }).sort(byTagOrder), {
      drop: g.id, empty: 'Nic tu není.', edit: function () { openTagEdit(g.id); }
    });
  }).concat(loose.length ? group('Bez štítku', loose.sort(byTagOrder), { drop: '', note: 'Kacey nevěděla, kam patří. Vyber jim štítek.' }) : null);
}

/* ---- the switch and the add form's tag ---------------------------------- */

function setView(mode) {
  viewMode = mode === 'tag' ? 'tag' : 'time';
  if (K) K.settings.set('view', viewMode);
  openId = null;
  renderTasks();
}

export function isShowingDone() { return showDone; }
export function doneCount() { return tasks().filter(function (t) { return t.done; }).length; }
export function toggleDone() { showDone = !showDone; renderTasks(); renderToday(); }
export function clearDone() {
  var gone = tasks().filter(function (t) { return t.done; });
  if (!gone.length) { say('Žádné hotové úkoly.'); return; }
  store.patch('tasks', function (list) { return list.filter(function (t) { return !t.done; }); });
  say('Hotové úkoly smazány', { label: 'Vrátit', run: function () { store.patch('tasks', function (list) {
    return list.concat(gone.filter(function (t) { return !list.some(function (x) { return x.id === t.id; }); }));
  }); } });
}

function paintViewSwitch() {
  var opts = document.querySelectorAll('[data-task-view]');
  for (var i = 0; i < opts.length; i++) {
    opts[i].setAttribute('aria-pressed', String(opts[i].getAttribute('data-task-view') === viewMode));
  }
}

var tagTouched = false;    // the owner picked the add form's tag: stop guessing

/* The add form's tag: the owner's tags, and until something is typed, "Vybere
   Kacey". As the text grows, the guess follows it — until the owner
   picks one themselves. */
function paintTagSelect() {
  var sel = $('taskTag');
  if (!sel) return;
  var keep = sel.value;
  fill(sel, [el('option', { value: '' }, 'Vybere Kacey')].concat(tagList().map(function (g) {
    return el('option', { value: g.id }, g.name);
  })));
  sel.value = tagById(tagList(), keep) ? keep : '';
}

function guessIntoSelect() {
  var sel = $('taskTag');
  if (!sel || tagTouched) return;
  var guess = guessTag($('taskInput').value, tagList());
  sel.value = guess || '';
  sel.classList.toggle('is-guess', !!guess);
  sel.title = guess ? 'Odhad podle textu, změň, když nesedí' : '';
}

/** Counts the brief and the main rail both need. */
export function taskSummary() {
  var all = tasks();
  return {
    due: all.filter(function (t) { return isToday(t) && !t.done; }).length,
    overdue: all.filter(function (t) { return bucketOf(t) === 'overdue'; }).length,
    open: all.filter(function (t) { return !t.done; }).length
  };
}

/** Undone tasks with a time on `date` ('YYYY-MM-DD'), for "next up". */
export function timedTasksOn(date) {
  return tasks().filter(function (t) {
    var p = parseDue(t.due_at);
    return !t.done && p && p.time && p.date === date;
  });
}

/* ---- focus mode --------------------------------------------------------
   One task, one clock, nothing else on screen. The clock is elapsed rather
   than counting down: the point is to notice how long this is taking, not to
   race a deadline. */

function focusTask() {
  return tasks().filter(function (t) { return t.id === focusId; })[0] || null;
}

function paintFocus() {
  if (!$('focusTitle')) return;
  var t = focusTask();
  $('focusTitle').textContent = t ? t.label : '—';
  // "dnes 17:45, seznam 7 položek": when it is due, then the rest.
  $('focusMeta').textContent = t ? [whenText(t), noteOf(t)].filter(Boolean).join(', ') : '';
  $('focusPause').textContent = focusTimer ? 'Pauza' : 'Pokračovat';
  $('focusClock').textContent =
    ('0' + Math.floor(focusSecs / 60)).slice(-2) + ':' + ('0' + (focusSecs % 60)).slice(-2);
}

export function openFocus(id) {
  focusId = id; focusSecs = 0;
  go('focus');
}

function startFocusClock() {
  clearInterval(focusTimer);
  focusTimer = setInterval(function () { focusSecs++; paintFocus(); }, 1000);
  paintFocus();
}
function pauseFocus() { if (!focusTimer) { startFocusClock(); return; } stopFocusClock(); paintFocus(); }

function stopFocusClock() { clearInterval(focusTimer); focusTimer = 0; }

/* ---- the checklist of a task -------------------------------------------
   On the web it opens as a floating window, several at once (runwins.js); on
   the phone as a window over the page (windows.js openList). #task shows the
   same list as a page. */

export function checklistFor(id) {
  var list = store.data.checklists[id];
  return Array.isArray(list) ? list : [];
}

export function openRunner(id) {
  runId = id;
  if (!openRunWin(id)) openList(id);
}

export function setChecklist(id, items) {
  store.patch('checklists', function (all) {
    var next = Object.assign({}, all);
    next[id] = items;
    return next;
  });
}

function renderRunner() {
  if (!tasks().some(function (t) { return t.id === runId; })) { go('tasks'); return; }
  mountList($('runPage'), runId, function () { go('tasks'); });
}

/* ---- wiring ------------------------------------------------------------- */

/* ---- the phone's task dock (Kacey Phone 3c) ----------------------------- */

var awaitingReply = false;

function lastReply() {
  var rows = document.querySelectorAll('#log .msg--assistant .msg__bubble');
  for (var i = rows.length - 1; i >= 0; i--) { var s = rows[i].textContent.trim(); if (s) return s; }
  return '';
}

function initDock() {
  if (!$('taskAsk')) return;
  $('taskAsk').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = $('taskAskInput').value.trim();
    if (!text) return;
    $('taskAskInput').value = '';
    // Offline, the task is still written down — for today, as typed.
    if (!isOnline()) { addTask(text, { due_at: logicalToday() }); return; }
    submit(text);
    awaitingReply = true;
    $('taskReplyText').textContent = 'Rozumím, přidávám…';
    $('taskReply').hidden = false;
  });
  // The shell's push-to-talk button (the chat's mic); none on this page, nothing to do.
  $('taskMic').addEventListener('click', function () { var mic = $('mic'); if (mic) mic.click(); });
  bus.on('orb', function () {
    if (!awaitingReply || orbState() !== 'idle') return;
    awaitingReply = false;
    var reply = lastReply();
    if (reply) $('taskReplyText').textContent = reply;
  });
}

/** Called once from client/index.js after the views' templates are in place. */
export function initTasks(k) {
  K = k;
  loadViewMode();
  store.setTaskOpener(openWhen);
  initDock();
  $('taskForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var due = dueFrom($('taskDate').value, $('taskTime').value);
    if (addTask($('taskInput').value, { due_at: due, tag: $('taskTag').value || null })) {
      $('taskInput').value = ''; $('taskDate').value = ''; $('taskTime').value = '';
      tagTouched = false; guessIntoSelect();
    }
  });
  $('taskInput').addEventListener('input', guessIntoSelect);
  $('taskTag').addEventListener('change', function () {
    tagTouched = !!$('taskTag').value;
    $('taskTag').classList.remove('is-guess');
    $('taskTag').title = '';
  });

  document.querySelectorAll('[data-task-view]').forEach(function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-task-view')); });
  });
  $('newTag').addEventListener('click', function () { openTagNew(); });
  $('editTags').addEventListener('click', openTags);
  $('toggleDone').addEventListener('click', toggleDone);
  $('clearDone').addEventListener('click', clearDone);

  $('focusSky').replaceWith(ui.sky({ class: 'focus__sky' }));
  $('focusDone').addEventListener('click', function () {
    go('tasks');
    if (focusId) toggleTaskDone(focusId, true);
  });
  $('focusPause').addEventListener('click', pauseFocus);
  $('focusLeave').addEventListener('click', function () { go('tasks'); });

  onEnter('focus', startFocusClock);
  onEnter('task', renderRunner);
  onEnter('tasks', function () { stopFocusClock(); renderTasks(); });
  onEnter('main', stopFocusClock);

  initRunWins({
    task: function (id) { return tasks().filter(function (x) { return x.id === id; })[0] || null; },
    items: checklistFor,
    finish: function (id) { toggleTaskDone(id, true); },
    when: whenText,
    note: noteOf,
    ready: store.isLoaded,
    onPaint: renderTasks
  });

  store.onChange(function () {
    if (!alive) return;
    refreshRunWins();
    renderToday();
    renderTasks();
    refreshLists();
    paintFocus();
  });

  /* Groups move with the clock: at 15:01 the 15:00 task is late, and at 04:00
     today's list becomes yesterday's. Redraw only when a task actually changed
     group, so an open date editor is not wiped every minute. A page coming
     back from the background checks at once (core/clock.js): its timers
     were asleep. */
  function regroup() {
    if (!alive) return;
    var now = tasks().map(function (t) { return bucketOf(t) + dueLabel(t.due_at); }).join('|');
    if (now === lastBuckets) return;
    lastBuckets = now;
    renderToday(); renderTasks();
  }
  setInterval(regroup, 60000);
  // A row is built for the phone or for the web.
  window.matchMedia('(max-width: 760px)').addEventListener('change', function () { if (alive) renderTasks(); });
  bus.on('clock', regroup);
}

/** Ticked off. The last one of today opens "Vše hotovo"; `tell` says it when a flow did it. */
export function toggleTaskDone(id, tell) {
  var t = tasks().filter(function (x) { return x.id === id; })[0];
  if (!t || t.done) return;
  var last = isToday(t) && !tasks().some(function (x) { return x.id !== id && !x.done && isToday(x); });
  store.patch('tasks', function (list) {
    return list.map(function (x) { return x.id === id ? Object.assign({}, x, { done: true }) : x; });
  });
  if (last) openAllDone();
  else if (tell) say('Hotovo a odškrtnuto', { label: 'Vrátit', run: function () { toggleTask(id); } });
}
