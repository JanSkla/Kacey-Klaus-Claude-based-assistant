/* =========================================================================
   THE ROUTINE PLANNER — the window Plánovač rutiny.

   The shape of a normal week, painted rather than typed: days run down, hours
   run across, a brush is a kind of time. The week is painted by hours, the
   chosen day under it by quarters. A calendar tells you what is booked; this
   tells Kacey what your week normally looks like, so she can book around it
   and warn when something lands on a protected block.

   The grid is a flat map, '<day>-<slot>' -> category, where slot is the index
   of a 15-minute step from midnight (0..95). Flat because that is what makes
   painting cheap: a drag writes single keys, and the contiguous blocks are
   derived on read by blocksFor(). A block's note, room, teacher and kind are
   kept under the key of its first slot.

   Sleep hours cannot be painted: the calendar lane greys them out and would
   otherwise show a work block inside a night.

   The data is the app section `routine` in the kit's store. The "Upravit
   rutinu" buttons open the window through the client service routine.v1.
   ========================================================================= */

import { el, fill, hhmm, store, say, ui, openModal, confirm, routineCats, bus, clock, due } from '/js/sdk/kit.js';

var CATS = routineCats.CATS, KINDS = routineCats.KINDS, KIND_KEYS = routineCats.KIND_KEYS;
var today = clock.today, dowOf = due.dowOf;

var DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
var DAY_NAMES = ['Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota', 'Neděle'];

var alive = false;         // the plugin is on this page (store/bus listeners cannot be removed)
var hooked = false;
var win = null;            // the open window and its parts
var brush = 'work';
var day = 0;               // the day painted by quarters
var sel = null;            // the block being named, by its key
var draft = null;          // what is being typed about it: { note, room, who, kind }
var stroke = null;         // the drag under way
/* The routine as it was when the planner opened. Every stroke is saved as it
   is painted, so "undo" cannot mean "don't save": it means "put back what was
   there when I opened this", for as long as the planner stays open. */
var snapshot = null;

/** Monday-first weekday index of a 'YYYY-MM-DD'. Exported for the calendar. */
export function dayIndexOfDate(date) {
  var p = String(date).split('-').map(Number);
  return (new Date(p[0], p[1] - 1, p[2]).getDay() + 6) % 7;
}

/** The contiguous painted blocks of one day, in minutes. */
export function blocksFor(day) {
  var grid = store.data.routine.grid || {};
  var notes = store.data.routine.notes || {};
  var info = store.data.routine.info || {};
  var out = [], cur = null;

  for (var i = 0; i < 96; i++) {
    var cat = grid[day + '-' + i];
    if (cat && cur && cur.cat === cat) cur.n++;
    else {
      if (cur) out.push(cur);
      cur = cat ? { cat: cat, i: i, n: 1 } : null;
    }
  }
  if (cur) out.push(cur);

  return out.map(function (b) {
    var key = day + '-' + b.i;
    var i = info[key] || {};
    return { cat: b.cat, key: key, s: b.i * 15, e: (b.i + b.n) * 15, note: notes[key] || '',
             room: i.room || '', who: i.who || '', kind: i.kind || '' };
  });
}

/* A block painted under a category that is no longer here still shows. */
function catOf(key) { return CATS[key] || { label: key, color: 'var(--line2)' }; }
function asleep(slot) {
  var r = store.data.routine;
  return slot * 15 < r.wake || slot * 15 >= r.sleep;
}
function hours(mins) { return (mins / 60).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' h'; }
function minutesOf(d, cat) {
  return blocksFor(d).reduce(function (a, b) { return a + (!cat || b.cat === cat ? b.e - b.s : 0); }, 0);
}
function blockAt(d, slot) {
  return blocksFor(d).filter(function (b) { return slot * 15 >= b.s && slot * 15 < b.e; })[0] || null;
}

/* ---- painting ------------------------------------------------------------- */

/** Paint a span of one day in one go: a quick drag skips cells, the span does not. */
function paintSpan(d, from, to) {
  var routine = store.data.routine;
  var grid = Object.assign({}, routine.grid), changed = false;
  for (var i = from; i <= to; i++) {
    var key = d + '-' + i;
    if (asleep(i) || (brush === 'erase' ? !(key in grid) : grid[key] === brush)) continue;
    if (brush === 'erase') delete grid[key]; else grid[key] = brush;
    changed = true;
  }
  if (changed) store.patch('routine', Object.assign({}, routine, { grid: grid }));
}

function cellAt(node) {
  node = node && node.closest ? node.closest('.rcell') : null;
  return node && win && win.grids.contains(node)
    ? { node: node, week: node.dataset.day !== '', day: node.dataset.day === '' ? day : Number(node.dataset.day), slot: Number(node.dataset.slot), n: Number(node.dataset.n) } : null;
}

function begin() {
  var c = stroke.cell;
  saveNote();
  stroke.live = true;
  stroke.last = c.slot;
  day = c.day;                               // the row painted is the day shown by quarters
  paintSpan(c.day, c.slot, c.slot + c.n - 1);
  refresh();
}

function finish() {
  var c = stroke.cell;
  stroke = null;
  var hit = blockAt(c.day, Math.min(Math.max(c.slot, Math.ceil(store.data.routine.wake / 15)), c.slot + c.n - 1));
  sel = hit ? hit.key : null;                // what was just painted can be named at once
  refresh();
}

/* A mouse paints from the press. A finger paints once it moves sideways, or on
   a tap: up and down stays the window's own scrolling (touch-action: pan-y
   ends such a gesture with pointercancel). */
function onDown(ev) {
  var cell = ev.button === 0 && cellAt(ev.target);
  if (!cell) return;
  stroke = { cell: cell, id: ev.pointerId, x: ev.clientX, live: false };
  if (ev.pointerType === 'mouse') { ev.preventDefault(); begin(); }
}
function onMove(ev) {
  if (!stroke || ev.pointerId !== stroke.id) return;
  if (!stroke.live) {
    if (Math.abs(ev.clientX - stroke.x) < 8) return;
    begin();
  }
  var cell = cellAt(document.elementFromPoint(ev.clientX, ev.clientY));
  // A stroke belongs to the day it started in: straying into the next row repaints nothing.
  if (!cell || cell.week !== stroke.cell.week || cell.day !== stroke.cell.day || cell.slot === stroke.last) return;
  paintSpan(cell.day, Math.min(stroke.last, cell.slot), Math.max(stroke.last, cell.slot) + cell.n - 1);
  stroke.last = cell.slot;
}
function onUp(ev) {
  if (!stroke || ev.pointerId !== stroke.id) return;
  if (!stroke.live) { if (ev.type === 'pointercancel') { stroke = null; return; } begin(); }
  finish();
}

/* The keyboard: one cell of each grid is in the tab order, arrows move, Enter and space paint. */
function onKey(ev) {
  var cell = cellAt(ev.target);
  if (!cell) return;
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    stroke = { cell: cell };
    begin(); finish();
    return;
  }
  var list = cell.week ? win.weekCells : win.quarterCells, row = cell.week ? list.length / 7 : 4;
  var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[ev.key];
  var next = step && list[list.indexOf(cell.node) + step];
  if (!step) return;
  ev.preventDefault();
  if (!next) return;
  list.forEach(function (n) { n.tabIndex = n === next ? 0 : -1; });
  next.focus();
}

/* ---- the note, room, teacher and kind of a block ----------------------------
   Kept while it is typed and saved when a field is left, another block is
   picked or the window closes. */

function saveNote() {
  if (!sel || !draft) return;
  var r = store.data.routine, d = draft, key = sel;
  draft = null;
  var notes = Object.assign({}, r.notes), info = Object.assign({}, r.info);
  var note = d.note != null ? d.note.trim() : notes[key] || '';
  var was = info[key] || {}, next = {};
  ['room', 'who', 'kind'].forEach(function (f) {
    var v = d[f] != null ? d[f].trim() : was[f] || '';
    if (v) next[f] = v;
  });
  if (note) notes[key] = note; else delete notes[key];
  if (Object.keys(next).length) info[key] = next; else delete info[key];
  store.patch('routine', Object.assign({}, r, { notes: notes, info: info }));
}
function type(field, value) { draft = Object.assign({}, draft); draft[field] = value; }

function buildFields() {
  var make = function (field, label, placeholder) {
    var control = ui.input({ maxlength: field === 'note' ? null : 80, placeholder: placeholder,
      onInput: function (v) { type(field, v); }, onChange: saveNote, onEnter: saveNote });
    win.inputs[field] = control;
    return ui.field({ label: label, control: control });
  };
  win.kinds = ui.chips({ label: 'Typ výuky', value: null,
    options: KIND_KEYS.map(function (key) { return { value: key, label: KINDS[key].label.replace(/^./, function (c) { return c.toUpperCase(); }) }; }),
    onChange: function (v) { type('kind', v || ''); saveNote(); } });
  win.pick = ui.chips({ kind: 'filter', label: 'Který blok', onChange: function (key) { saveNote(); sel = key || sel; refresh(); } });
  return [win.pick, el('div.fieldrow', [make('note', 'Poznámka k bloku', 'Třeba Laborka'), make('room', 'Místnost'), make('who', 'Vyučující')]), win.kinds];
}

/* ---- drawing ---------------------------------------------------------------- */

/* The cells stand while the hours do, only their colours change: a drag travels
   over them, and replacing them under it would end it. */
function buildGrids() {
  var r = store.data.routine;
  var from = Math.max(0, Math.floor((r.wake - 60) / 60)), to = Math.min(24, Math.ceil(r.sleep / 60));
  if (win.from === from && win.to === to) return;
  win.from = from; win.to = to;
  var n = to - from, cell = function (d, slot, len) {
    return el('button.rcell', { type: 'button', tabindex: '-1', 'data-day': d, 'data-slot': slot, 'data-n': len });
  };
  var span = Array.from({ length: n }, function (_, i) { return from + i; });
  win.days = DAYS.map(function (name, d) {
    return el('button.rweek__day', { type: 'button', 'aria-label': DAY_NAMES[d], onclick: function () { saveNote(); day = d; sel = null; refresh(); } }, name);
  });
  var rows = DAYS.map(function (_, d) { return span.map(function (h) { return cell(String(d), h * 4, 4); }); });
  var quarters = span.map(function (h) { return [0, 1, 2, 3].map(function (q) { return cell('', h * 4 + q, 1); }); });
  win.weekCells = [].concat.apply([], rows);
  win.quarterCells = [].concat.apply([], quarters);
  win.weekCells[0].tabIndex = win.quarterCells[0].tabIndex = 0;

  win.week.style.setProperty('--n', n);
  fill(win.week, [el('span'), el('div.rweek__row.rweek__heads', { 'aria-hidden': 'true' }, span.map(function (h, i) { return el('span', i % 3 ? '' : String(h)); }))]
    .concat([].concat.apply([], rows.map(function (cells, d) { return [win.days[d], el('div.rweek__row', cells)]; }))));
  win.quarters.style.setProperty('--rows', Math.ceil(n / 3));
  fill(win.quarters, quarters.map(function (cells, i) { return el('div.rquart__hour', [el('span', String(span[i]))].concat(cells)); }));
}

function colourOf(d, slot) {
  if (asleep(slot)) return 'var(--line)';
  var cat = (store.data.routine.grid || {})[d + '-' + slot];
  return cat ? catOf(cat).color : 'transparent';
}

function paintCells() {
  var chosen = sel ? blocksFor(day).filter(function (b) { return b.key === sel; })[0] : null;
  win.weekCells.concat(win.quarterCells).forEach(function (node) {
    var week = node.dataset.day !== '', d = week ? Number(node.dataset.day) : day, slot = Number(node.dataset.slot), n = Number(node.dataset.n);
    var c = [];
    for (var i = 0; i < n; i++) c.push(colourOf(d, slot + i));
    // An hour painted only in part says which part.
    node.style.background = c.every(function (x) { return x === c[0]; }) ? c[0]
      : 'linear-gradient(90deg,' + c.map(function (x, i) { return x + ' ' + i * 25 + '% ' + (i + 1) * 25 + '%'; }).join(',') + ')';
    var hit = c.map(function (_, i) { return blockAt(d, slot + i); }).filter(Boolean)[0];
    var night = c.every(function (x) { return x === 'var(--line)'; });
    var words = DAY_NAMES[d] + ' ' + hhmm(slot * 15) + ', ' + (night ? 'spánek' : hit ? [hit.note, catOf(hit.cat).label].filter(Boolean).join(', ') : 'volné');
    node.setAttribute('aria-label', words);
    node.title = hit && !night ? words : '';
    node.classList.toggle('is-asleep', night);
    node.classList.toggle('is-sel', !!chosen && !week && slot * 15 >= chosen.s && slot * 15 < chosen.e);
  });
  win.days.forEach(function (b, d) { b.setAttribute('aria-pressed', String(d === day)); });
}

function shape(r) {
  return JSON.stringify({ grid: r.grid || {}, notes: r.notes || {}, info: r.info || {}, wake: r.wake, sleep: r.sleep });
}
function isDirty() { return !!snapshot && shape(store.data.routine) !== shape(snapshot); }

function refresh() {
  if (!win) return;
  buildGrids();
  if (!stroke) {
    var blocks = blocksFor(day);
    if (!blocks.some(function (b) { return b.key === sel; })) { sel = blocks.length ? blocks[0].key : null; draft = null; }
  }
  paintCells();
  fill(win.dayHead, [DAY_NAMES[day] + ' po čtvrthodinách', el('span.muted-3', hours(minutesOf(day)))]);
  if (!stroke) paintFields();
  var r = store.data.routine;
  win.wake.update({ text: hhmm(r.wake) });
  win.sleep.update({ text: hhmm(r.sleep) });
  win.totals.update({ rows: Object.keys(CATS).map(function (key) {
    var mins = 0;
    for (var d = 0; d < 7; d++) mins += minutesOf(d, key);
    return mins ? [CATS[key].label, hours(mins)] : null;
  }) });
  var dirty = isDirty();
  win.revert.disabled = !dirty;
  win.revert.textContent = dirty ? 'Vrátit změny' : 'Beze změn';
}

function paintFields() {
  var blocks = blocksFor(day), b = blocks.filter(function (x) { return x.key === sel; })[0];
  win.fields.hidden = !b;
  if (!b) return;
  win.pick.update({ value: sel, options: blocks.map(function (x) {
    return { value: x.key, label: hhmm(x.s) + ' ' + (x.note || catOf(x.cat).label), color: catOf(x.cat).color };
  }) });
  // The field being typed in is left alone.
  ['note', 'room', 'who'].forEach(function (f) {
    if (document.activeElement !== win.inputs[f] || !draft) win.inputs[f].update({ value: draft && draft[f] != null ? draft[f] : b[f] });
  });
  win.kinds.update({ value: b.kind || null });
}

/* ---- the window --------------------------------------------------------------- */

function shiftTime(key, dir) {
  var r = store.data.routine, next = Object.assign({}, r);
  if (key === 'wake') next.wake = Math.max(180, Math.min(r.sleep - 240, r.wake + dir * 15));
  else next.sleep = Math.max(r.wake + 240, Math.min(1395, r.sleep + dir * 15));
  store.patch('routine', next);
}

function revert() {
  if (!isDirty()) return;
  sel = null; draft = null;
  store.patch('routine', Object.assign({}, store.data.routine, JSON.parse(shape(snapshot))));
  say('Rutina je zpátky, jak byla při otevření.');
}

function clearAll() {
  confirm('Každý natřený blok i jeho poznámka zmizí. Kalendářních událostí se to netýká. Do zavření plánovače to jde vrátit.',
    { title: 'Vymazat rutinu', ok: 'Vymazat vše', cancel: 'Nechat být', danger: true }).then(function (yes) {
    if (!yes) return;
    sel = null; draft = null;
    store.patch('routine', Object.assign({}, store.data.routine, { grid: {}, notes: {}, info: {} }));
    say('Rutina je vymazaná. Do zavření plánovače ji jde vrátit.');
  });
}

export function openRoutine(open) {
  if (!open) { if (win) win.close(); return; }
  if (win || !alive) return;
  snapshot = JSON.parse(shape(store.data.routine));
  sel = null; draft = null; stroke = null;
  day = dowOf(today());
  var w = win = { inputs: {}, week: el('div.rweek'), quarters: el('div.rquart'), dayHead: el('h3.sideh'), fields: el('div.rfields') };
  w.grids = el('div', [w.week, w.dayHead, w.quarters]);
  w.wake = ui.stepper({ label: 'Vstávání', onStep: function (dir) { shiftTime('wake', dir); } });
  w.sleep = ui.stepper({ label: 'Spánek', onStep: function (dir) { shiftTime('sleep', dir); } });
  w.totals = ui.readout({ rows: [] });
  fill(w.fields, buildFields());
  w.grids.addEventListener('pointerdown', onDown);
  w.grids.addEventListener('keydown', onKey);
  ['pointermove', 'pointerup', 'pointercancel'].forEach(function (t) { window.addEventListener(t, t === 'pointermove' ? onMove : onUp); });

  var modal = openModal({
    title: 'Plánovač rutiny', wide: true,
    mount: function (body) {
      fill(body, [
        el('p.muted-3', 'Vyber štětec a natři hodiny, tažením do strany víc najednou. Šedé hodiny jsou spánek.'),
        ui.chips({ label: 'Štětec', value: brush,
          options: Object.keys(CATS).map(function (key) { return { value: key, label: CATS[key].label, color: CATS[key].color }; }).concat([{ value: 'erase', label: 'Guma' }]),
          onChange: function (v, node) { if (v) brush = v; else node.update({ value: brush }); } }),
        w.grids, w.fields,
        el('div.lines', [ui.setting({ title: 'Vstávání', control: w.wake }), ui.setting({ title: 'Spánek', control: w.sleep })]),
        el('h3.sideh', 'Týden v kostce'),
        w.totals
      ]);
    },
    actions: [
      { label: 'Hotovo', kind: 'accent' },
      { label: 'Beze změn', run: revert },
      { label: 'Vymazat vše', kind: 'dangerghost', run: clearAll }
    ],
    onClose: function () {
      saveNote();
      ['pointermove', 'pointerup', 'pointercancel'].forEach(function (t) { window.removeEventListener(t, t === 'pointermove' ? onMove : onUp); });
      win = null; snapshot = null; stroke = null; sel = null;
    }
  });
  w.close = modal.close;
  w.revert = modal.el.querySelectorAll('.sheet__foot .btn')[1];
  refresh();
}

/* ---- the page's side ------------------------------------------------------------ */

export function initRoutine() {
  alive = true;
  if (hooked) return;
  hooked = true;
  store.onChange(function () { if (alive) refresh(); });
  // A new day (core/clock.js): a planner left on today's row follows it into the next one.
  bus.on('day', function (d) {
    if (!alive || !win) return;
    if (day === dowOf(d.from)) { saveNote(); day = dowOf(d.to); sel = null; }
    refresh();
  });
}

/** The plugin went away on this page: its window closes, its listeners go quiet. */
export function disposeRoutine() {
  openRoutine(false);
  alive = false;
}
