/* =========================================================================
   Tasks — the windows: a new task, its date, its tag, why it is here, its
   list (the phone's; on the web the list floats, runwins.js), the owner's
   tags, the phone's menu, and "Vše hotovo".

   One at a time: opening one closes the one before. Each is a k.ui.sheet, so
   it looks and behaves the same on the phone and on the web (Escape and ×
   close it, the focus goes back to where it was).
   ========================================================================= */

import { el, fill, ui, store, due, tasktags, go, say } from '/js/sdk/kit.js';
import { MAX_ITEMS, MAX_LABEL, newItemId } from '../shared/tasklist.js';
import {
  tasks, tagList, addTask, setDue, dueFrom, moveTask, toggleTaskDone, checklistFor, setChecklist, whyOf, noteOf,
  isShowingDone, toggleDone, clearDone, doneCount
} from './tasks.js';

var DURATIONS = [15, 30, 60, 90, 120];
var HINT_PLACEHOLDER = 'Vlastními slovy: úklid, nákupy do domácnosti, opravy, nájem a energie';

var open = null;                       // the window on screen
function show(opts) { closeWindow(); open = ui.sheet(Object.assign({}, opts, { onClose: function () { open = null; } })); return open; }
export function closeWindow() { if (open) { var w = open; open = null; w.close(); } }

function taskOf(id) { return tasks().filter(function (t) { return t.id === id; })[0] || null; }
function head(text, right) { return el('h3.sideh', [el('span', text), right ? el('span.muted-3', right) : null]); }
function btn(label, fn, kind) { return ui.button({ label: label, kind: kind, onClick: fn }); }
function row(kids) { return el('div.row', kids); }

/** '15 min', '1 h', '1 h 30'. */
function durWord(m) { return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) : ''); }

/** Date, time and length: { nodes, due(), duration() }. A length set elsewhere stays choosable. */
function whenFields(t, lengthLabel) {
  var p = due.parseDue(t && t.due_at) || {}, was = (t && t.duration) || 30;
  var lengths = DURATIONS.indexOf(was) === -1 ? DURATIONS.concat([was]).sort(function (a, b) { return a - b; }) : DURATIONS;
  var date = ui.field({ label: t ? 'Datum' : 'Termín', kind: 'date', value: p.date || '' });
  var time = ui.field({ label: 'Čas', kind: 'time', step: 300, value: p.time || '' });
  var len = ui.field({ label: lengthLabel, control: ui.select({ value: String(was), options: lengths.map(function (m) { return { value: String(m), label: durWord(m) }; }) }) });
  return {
    date: date, time: time, len: len,
    due: function () { return dueFrom(date.control.value, time.control.value); },
    duration: function () { return Number(len.control.value); }
  };
}

/* ---- a new task ---------------------------------------------------------- */

export function openNewTask() {
  var name = ui.field({ label: 'Název úkolu', placeholder: 'Co je potřeba udělat?', maxlength: 200, onEnter: save });
  var w = whenFields(null, 'Délka');
  var tag = ui.field({ label: 'Štítek', control: ui.select({ value: '', options: [{ value: '', label: 'Vybere Kacey' }].concat(tagList().map(function (g) { return { value: g.id, label: g.name }; })) }) });
  function save() {
    var at = w.due(), extra = { due_at: at, tag: tag.control.value || null };
    if ((due.parseDue(at) || {}).time) extra.duration = w.duration();
    if (!addTask(name.control.value, extra)) { say('Nejdřív to pojmenuj.'); name.control.focus(); return; }
    closeWindow();
  }
  show({ title: 'Nový úkol', mount: function (body) {
    fill(body, [name, el('div.fieldrow', [w.date, w.time]), el('div.fieldrow', [w.len, tag]),
      el('p.muted-3', 'S časem se úkol ukáže i v kalendáři.'), row([btn('Uložit úkol', save, 'accent'), btn('Zrušit', closeWindow)])]);
    name.control.focus();
  } });
}

/* ---- when ---------------------------------------------------------------- */

/** A task's date, time and length. Also for the calendar and the morning (tasks.v1). */
export function openWhen(id) {
  var t = taskOf(id);
  if (!t) return;
  var w = whenFields(t, 'Délka, jen s časem');
  var today = due.logicalToday();
  var days = [['Dnes', 0], ['Zítra', 1], ['V neděli', (7 - new Date(today + 'T12:00').getDay()) % 7]].filter(function (d, i) { return i < 2 || d[1] > 1; });
  var quick = ui.chips({ label: 'Rychlá volba dne', value: w.date.control.value, onChange: function (v) { if (v) w.date.control.value = v; paint(); },
    options: days.map(function (d) { return { value: due.addDays(today, d[1]), label: d[0] }; }) });
  function paint() { quick.update({ value: w.date.control.value }); }
  w.date.control.addEventListener('input', paint);
  function save(ev) { if (ev && ev.preventDefault) ev.preventDefault(); setDue(id, w.due(), w.duration()); closeWindow(); }
  show({ title: 'Termín', mount: function (body) {
    fill(body, el('form', { onsubmit: save }, [
      head(t.label), el('div.fieldrow', [w.date, w.time]), w.len, quick,
      el('p.muted-3', 'S časem se úkol ukáže i v kalendáři.'),
      row([
        el('button.btn.btn--accent', { type: 'submit' }, 'Uložit'),
        t.due_at ? btn('Bez termínu', function () { setDue(id, null); closeWindow(); }) : null,
        btn('Zrušit', closeWindow, 'link')
      ])
    ]));
  } });
}

/* ---- the tag, the tags --------------------------------------------------- */

export function openTag(id) {
  var t = taskOf(id);
  if (!t) return;
  show({ title: 'Štítek', mount: function (body) {
    fill(body, [
      head(t.label),
      ui.chips({ label: 'Štítek', value: t.tag || '', options: tagList().map(function (g) { return { value: g.id, label: g.name }; }),
        onChange: function (v) { closeWindow(); if (v) moveTask(t, v); } }),
      row([btn('Nový štítek', function () { openTagNew(function (tag) { moveTask(t, tag); }); })])
    ]);
  } });
}

export function openTags() {
  show({ title: 'Štítky', mount: function (body) {
    var tags = tagList();
    fill(body, [
      tags.length ? el('div.lines', tags.map(function (g) {
        return ui.row({ title: g.name, meta: g.hint || 'Bez popisku, Kacey řadí jen podle názvu', onClick: function () { openTagEdit(g.id); } });
      })) : el('p.muted', 'Zatím žádné štítky. Přidej první a Kacey do nich bude úkoly řadit sama.'),
      row([btn('Nový štítek', function () { openTagNew(); }, 'accent'), btn('Zavřít', closeWindow)])
    ]);
  } });
}

/* The tags are the plugin's app section taskTags. */
function saveTags(next) { store.patch('taskTags', next); }

function tagFields(g, hintLabel) {
  var name = ui.field({ label: 'Název', value: g ? g.name : '', placeholder: 'Třeba Zdraví', maxlength: tasktags.TAG_NAME_MAX });
  var hint = ui.field({ label: hintLabel, kind: 'area', value: g ? g.hint || '' : '', maxlength: tasktags.TAG_HINT_MAX, placeholder: HINT_PLACEHOLDER });
  return {
    nodes: [name, hint], name: name.control,
    /** The tag as filled in, or null after saying what is wrong with its name. */
    read: function (id) {
      var text = name.control.value.trim(), about = hint.control.value.replace(/\s+/g, ' ').trim();
      var problem = tasktags.tagNameProblem(text, tagList(), id);
      name.update({ error: problem || null });
      if (problem) { name.control.focus(); return null; }
      return about ? { id: id, name: text, hint: about } : { id: id, name: text };
    }
  };
}

/** `then(id)` gets the new tag, for a task that waits for it. */
export function openTagNew(then) {
  var f = tagFields(null, 'Co sem patří, pro Kacey (nepovinné)');
  function add(ev) {
    ev.preventDefault();
    var made = f.read(null);
    if (!made) return;
    var tags = tagList();
    made.id = tasktags.newTagId(made.name, tags);
    saveTags(tags.concat([made]));
    closeWindow();
    say('Štítek ' + made.name + ' přidán.');
    if (then) then(made.id);
  }
  show({ title: 'Nový štítek', mount: function (body) {
    fill(body, el('form', { onsubmit: add }, [f.nodes, row([el('button.btn.btn--accent', { type: 'submit' }, 'Přidat'), btn('Zrušit', closeWindow)])]));
    f.name.focus();
  } });
}

function countWord(n) { return n + (n === 1 ? ' úkol' : n >= 2 && n <= 4 ? ' úkoly' : ' úkolů'); }

export function openTagEdit(id) {
  var g = tasktags.tagById(tagList(), id);
  if (!g) return;
  var f = tagFields(g, 'Co sem patří, pro Kacey');
  var n = tasks().filter(function (t) { return t.tag === id; }).length;
  function save(ev) {
    ev.preventDefault();
    var next = f.read(id);
    if (!next) return;
    saveTags(tagList().map(function (x) { return x.id === id ? next : x; }));
    closeWindow();
    say('Štítek ' + next.name + ' uložen.');
  }
  show({ title: 'Upravit štítek', mount: function (body) {
    fill(body, el('form', { onsubmit: save }, [
      f.nodes,
      el('p.muted-3', (n ? 'Je pod ním ' + countWord(n) + '. ' : '') + 'Smazáním se úkoly nesmažou, přejdou do Bez štítku.'),
      row([el('button.btn.btn--accent', { type: 'submit' }, 'Uložit'), btn('Zrušit', closeWindow), btn('Smazat', function () { closeWindow(); deleteTag(g); }, 'danger')])
    ]));
  } });
}

/* Its tasks stay, without a tag; the toast takes it all back. */
function deleteTag(g) {
  var before = tagList();
  var moved = tasks().filter(function (t) { return t.tag === g.id; }).map(function (t) { return t.id; });
  function retag(which, tag) {
    store.patch('tasks', function (list) { return list.map(function (t) { return which(t) ? Object.assign({}, t, { tag: tag }) : t; }); });
  }
  saveTags(before.filter(function (x) { return x.id !== g.id; }));
  retag(function (t) { return t.tag === g.id; }, null);
  say('Štítek ' + g.name + ' smazán' + (moved.length ? ', ' + countWord(moved.length) + ' bez štítku' : ''), {
    label: 'Vrátit', run: function () { saveTags(before); retag(function (t) { return moved.indexOf(t.id) !== -1; }, g.id); }
  });
}

/* ---- why ----------------------------------------------------------------- */

/** Why Kacey put a task here: its rule, or the proposal the owner accepted. */
export function openWhy(id) {
  var t = taskOf(id);
  if (!t) return;
  var why = whyOf(t);
  show({ title: 'Proč tento úkol', mount: function (body) {
    fill(body, [
      head(t.label), why.reason ? el('p', why.reason) : null, el('p.muted-3', why.source),
      row([btn(why.action, function () { closeWindow(); why.run(); }), btn('Zavřít', closeWindow, 'link')])
    ]);
  } });
}

/* ---- the list of a task -------------------------------------------------- */

var lists = [];                        // { node, paint } on screen: the store redraws them

/** The lines of a list, for the window, the page and the floating window. */
export function listRows(id) {
  return checklistFor(id).map(function (item, i) {
    return el('button.runitem' + (item.done ? '.is-done' : ''), {
      type: 'button', 'aria-pressed': String(!!item.done),
      onclick: function () {
        // The list as it is now (Kacey may have changed it since this was drawn), by the item's id.
        setChecklist(id, checklistFor(id).map(function (x, n) {
          return (item.id ? x.id === item.id : n === i) ? Object.assign({}, x, { done: !x.done }) : x;
        }));
      }
    }, [el('span.runitem__box', { 'aria-hidden': 'true' }), el('span.runitem__label', item.label), item.note ? el('span.runitem__note', item.note) : null]);
  });
}

export var EMPTY_LIST = 'Tenhle úkol zatím nemá seznam. Přidej položky níž, nebo řekni Kacey, co na něj patří.';

/** Adds an item; false when there is nothing to add or no room. */
export function addItem(id, label) {
  var text = String(label || '').trim(), items = checklistFor(id);
  if (!text) return false;
  if (items.length >= MAX_ITEMS) { say('Víc než ' + MAX_ITEMS + ' položek se do jednoho seznamu nevejde.'); return false; }
  setChecklist(id, items.concat([{ id: newItemId(), label: text, note: '', done: false }]));
  return true;
}

export function resetList(id) { setChecklist(id, checklistFor(id).map(function (i) { return Object.assign({}, i, { done: false }); })); }

/** Draws a task's list into `host`; `close` is what "Hotovo, zavřít" does after ticking the task. */
export function mountList(host, id, close) {
  var title = el('span'), count = el('span.muted-3'), meta = el('p.muted-3'), list = el('div.runlist');
  var input = ui.field({ label: 'Přidat položku', placeholder: 'boty, ručník', maxlength: MAX_LABEL, onEnter: add });
  function add() { if (addItem(id, input.control.value)) input.control.value = ''; input.control.focus(); }
  function paint() {
    var t = taskOf(id), items = checklistFor(id), note = t ? noteOf(t) : '';
    title.textContent = t ? t.label : 'Úkol';
    count.textContent = items.length ? items.filter(function (i) { return i.done; }).length + '/' + items.length : '';
    meta.textContent = note; meta.hidden = !note;
    var at = [].indexOf.call(list.children, document.activeElement);
    fill(list, items.length ? listRows(id) : el('p.muted-3', EMPTY_LIST));
    if (at !== -1 && list.children[at]) list.children[at].focus({ preventScroll: true });
  }
  fill(host, [
    el('h3.sideh', [title, count]), meta, list, input,
    row([btn('Přidat', add), btn('Reset', function () { resetList(id); }), btn('Hotovo, zavřít', function () { close(); toggleTaskDone(id, true); }, 'accent')])
  ]);
  lists = lists.filter(function (l) { return l.node.isConnected; });
  lists.push({ node: list, paint: paint });
  paint();
}

export function refreshLists() { lists.forEach(function (l) { if (l.node.isConnected) l.paint(); }); }

export function openList(id) {
  show({ title: 'Seznam', mount: function (body) { mountList(body, id, closeWindow); } });
}

/* ---- the phone's menu, all done ------------------------------------------ */

export function openMenu() {
  function line(title, meta, fn) { return ui.row({ title: title, trailing: meta || null, onClick: function () { closeWindow(); fn(); } }); }
  show({ title: 'Úkoly', mount: function (body) {
    fill(body, el('div.lines', [
      line(isShowingDone() ? 'Skrýt hotové' : 'Zobrazit hotové', null, toggleDone),
      line('Smazat hotové', String(doneCount()), clearDone),
      line('Nový štítek', null, function () { openTagNew(); }),
      line('Upravit štítky', String(tagList().length), openTags)
    ]));
  } });
}

/** The last of today's tasks was ticked off. */
export function openAllDone() {
  show({ title: 'Vše hotovo', loud: true, mount: function (body) {
    fill(body, [head('Dnešní úkoly jsou splněné.'), el('p', 'Zbytek dne je tvůj.'), row([btn('Zavřít', closeWindow, 'accent')])]);
  } });
}
