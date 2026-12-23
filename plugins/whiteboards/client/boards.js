/* =========================================================================
   THE WHITEBOARDS — the gallery of named boards.

   A tile per board, newest change first: a small drawing of what is on it,
   the name, when it changed and how much it holds. A tile opens its board
   (views/whiteboard.js); under it Přejmenovat (in place), Duplikovat and
   Smazat (twice, then a toast with Vrátit — the server keeps a deleted board
   for a week).

   The same drawing marks Kacey's work in the chat: when she changes a board
   from a conversation, a card under her words says which, and opens it.
   ========================================================================= */

import { $, el, fill, ui, bus, go, say, isOnline } from '/js/sdk/kit.js';
import { colorOf, bbox, fold, linkEnds } from '../shared/board.js';
import { openBoard, duplicateBoard, newBoard, currentBoardId } from './whiteboard.js';

/* Kacey 2 (plugin whiteboards): the plugin's own routes, the nav badge through
   k.nav.badge, and listeners for the layout block (onListChange). */
var API = '/p/whiteboards/boards';
var kctx = null;
var listeners = [];
/** fn() after every change of the list (the block redraws). */
export function onListChange(fn) { listeners.push(fn); }
/** { boards, loaded, failed } — what the gallery knows now. */
export function snapshot() { return { boards: boards.slice(), loaded: loaded, failed: failed }; }
export { objektu, whiteboardu, when };

var NS = 'http://www.w3.org/2000/svg';
var boards = [];
var loaded = false, failed = false;
var find = '';

/* ---- words ----------------------------------------------------------------- */

function plural(n, one, few, many) { return n === 1 ? one : n >= 2 && n <= 4 ? few : many; }
function whiteboardu(n) { return n + ' ' + plural(n, 'whiteboard', 'whiteboardy', 'whiteboardů'); }
function objektu(n) { return n + ' ' + plural(n, 'objekt', 'objekty', 'objektů'); }

function when(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var now = new Date();
  var clock = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  var y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'dnes ' + clock;
  if (d.toDateString() === y.toDateString()) return 'včera ' + clock;
  return d.getDate() + '. ' + (d.getMonth() + 1) + '.' + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '');
}

/* ---- the drawing ------------------------------------------------------------- */

function svgEl(tag, attrs) {
  var n = document.createElementNS(NS, tag);
  for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  return n;
}

/** A board in miniature: rectangles as tinted areas, cards as bars with their colour edge, arrows as lines. */
export function boardDrawing(preview) {
  var items = (preview && preview.items) || [];
  var svg = svgEl('svg', { 'class': 'wbdraw', 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid meet' });
  var b = bbox(items);
  if (!b) { svg.setAttribute('viewBox', '0 0 160 100'); return svg; }
  var pad = Math.max(b.w, b.h) * 0.06 + 24;
  svg.setAttribute('viewBox', [b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2].join(' '));
  var stroke = Math.max(b.w, b.h) / 160;
  items.slice().sort(function (a, c) { return (a.kind === 'rect' ? 0 : 1) - (c.kind === 'rect' ? 0 : 1) || c.w * c.h - a.w * a.h; }).forEach(function (it) {
    var hex = colorOf(it.color).hex;
    if (it.kind === 'rect') {
      svg.appendChild(svgEl('rect', { x: it.x, y: it.y, width: it.w, height: it.h, fill: hex, 'fill-opacity': '.16', stroke: hex, 'stroke-opacity': '.7', 'stroke-width': stroke }));
    } else {
      svg.appendChild(svgEl('rect', { 'class': it.kind === 'image' ? 'wbdraw__img' : 'wbdraw__card', x: it.x, y: it.y, width: it.w, height: it.h }));
      if (it.kind !== 'image') svg.appendChild(svgEl('rect', { x: it.x, y: it.y, width: Math.min(it.w, stroke * 4), height: it.h, fill: hex }));
    }
  });
  var ids = (preview && preview.ids) || [];
  (preview.links || []).forEach(function (pair) {
    var a = items[ids.indexOf(pair[0])], c = items[ids.indexOf(pair[1])];
    if (!a || !c) return;
    var e = linkEnds(a, c);
    svg.appendChild(svgEl('line', { 'class': 'wbdraw__link', x1: e.a.x, y1: e.a.y, x2: e.b.x, y2: e.b.y, 'stroke-width': stroke * 1.4 }));
  });
  return svg;
}

/* ---- loading -------------------------------------------------------------------- */

function load() {
  return fetch(API, { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j.ok) throw new Error(j.error);
      boards = j.boards || [];
      loaded = true; failed = false;
      render();
    })
    .catch(function () { failed = true; render(); });
}

function upsert(s) {
  var i = boards.findIndex(function (b) { return b.id === s.id; });
  if (i === -1) boards.unshift(s); else boards[i] = s;
  boards.sort(function (a, c) { return a.updated_at < c.updated_at ? 1 : a.updated_at > c.updated_at ? -1 : 0; });
}

/* ---- the grid -------------------------------------------------------------------- */

function paintCounts() {
  var n = boards.length;
  if (kctx && kctx.alive()) {
    kctx.nav.badge('boards', loaded && n ? String(n) : '');
    if (kctx.viewNote) kctx.viewNote('boards', loaded && n ? String(n) : '');
  }
  listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error('[plugin whiteboards] list listener', e); } });
}

function remove(b) {
  return fetch(API + '/' + encodeURIComponent(b.id), { method: 'DELETE' })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j.ok) throw new Error(j.error);
      boards = boards.filter(function (x) { return x.id !== b.id; });
      render();
      say('Whiteboard „' + b.name + '“ smazán.', {
        label: 'Vrátit',
        run: function () {
          fetch(API + '/' + encodeURIComponent(b.id) + '/restore', { method: 'POST' })
            .then(function (r) { return r.json(); })
            .then(function (k) { if (!k.ok) throw new Error(k.error); load(); say('Whiteboard „' + k.board.name + '“ je zpátky.'); })
            .catch(function () { say('Vrátit se nepovedlo.'); });
        }
      });
    })
    .catch(function (err) { render(); say(isOnline() ? 'Smazat se nepovedlo, ' + (err.message || 'zkus to znovu') + '.' : 'Jsi offline, smazat půjde, až se připojím.'); });
}

function saveName(b, value) {
  var name = String(value).replace(/\s+/g, ' ').trim();
  if (!name || name === b.name) return;
  fetch(API + '/' + encodeURIComponent(b.id), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name })
  }).then(function (r) { return r.json(); }).then(function (j) {
    if (!j.ok) throw new Error(j.error);
    upsert(j.board);
    render();
  }).catch(function (err) { render(); say(isOnline() ? 'Přejmenovat se nepovedlo, ' + (err.message || 'zkus to znovu') + '.' : 'Jsi offline, přejmenovat půjde, až se připojím.'); });
}

/* What can be done with one board, behind its dots. */
function boardWindow(b) {
  var name = ui.field({ label: 'Název', value: b.name, maxlength: 60, onEnter: function () { saveName(b, name.control.value); w.close(); } });
  var w = ui.sheet({
    title: 'Whiteboard',
    mount: function (body) { fill(body, name); },
    actions: [
      { label: 'Uložit název', kind: 'accent', run: function (close) { close(); saveName(b, name.control.value); } },
      { label: 'Duplikovat', run: function (close) { close(); duplicateBoard(b.id, false).then(load); } },
      { label: 'Smazat', kind: 'dangerghost', run: function (close) { close(); remove(b); } }
    ]
  });
  setTimeout(function () { name.control.focus(); name.control.select(); }, 0);
}

/* A new board wants a name first; the plane opens with it. */
export function newWindow() {
  function make() { w.close(); newBoard(name.control.value); }
  var name = ui.field({ label: 'Název', value: '', placeholder: 'Nový whiteboard', maxlength: 60, onEnter: make });
  var w = ui.sheet({
    title: 'Nový whiteboard',
    mount: function (body) { fill(body, name); },
    actions: [{ label: 'Vytvořit', kind: 'accent', run: make }, { label: 'Zrušit' }]
  });
  setTimeout(function () { name.control.focus(); }, 0);
}

function tile(b) {
  var what = objektu(b.counts.items) + (b.counts.links ? ', ' + b.counts.links + ' ' + plural(b.counts.links, 'šipka', 'šipky', 'šipek') : '');
  return el('div.wbtile', [
    el('button.pic', { type: 'button', title: what, onclick: function () { openBoard(b.id); }, 'aria-label': 'Otevřít ' + b.name }, [
      el('span.pic__img.wbtile__frame', [boardDrawing(b.preview), !b.counts.items ? el('span.wbtile__blank', 'prázdný') : null]),
      el('span.pic__name', b.name)
    ]),
    el('div.wbtile__foot', [
      el('span.pic__meta', when(b.updated_at) + (b.id === currentBoardId() ? ', naposledy otevřený' : '')),
      el('button.wbtile__more', { type: 'button', 'aria-label': 'Whiteboard ' + b.name + ', přejmenovat, duplikovat, smazat', onclick: function () { boardWindow(b); } }, ui.icon('more'))
    ])
  ]);
}

function render() {
  paintCounts();
  var grid = $('boardsGrid');
  if (!loaded) {
    fill(grid, failed
      ? el('div.galempty', [el('span.galempty__mark.galempty__mark--err', { 'aria-hidden': 'true' }),
        el('h3', isOnline() ? 'Whiteboardy se nepodařilo načíst.' : 'Jsi offline.'),
        el('p', 'Jsou uložené na kaceybody. Ukážu je, až se spojení vrátí.'),
        el('button.btn', { type: 'button', onclick: load }, 'Zkusit znovu')])
      : el('p.muted-3', 'Načítám whiteboardy…'));
    return;
  }
  var want = fold(find);
  var list = want ? boards.filter(function (b) { return fold(b.name).indexOf(want) !== -1; }) : boards;
  var kids = list.map(tile);
  if (!boards.length) {
    kids.push(el('div.galempty', [
      el('h3', 'Zatím žádný whiteboard.'),
      el('p', 'Plocha na myšlenky: karty s textem, barevné oblasti, obrázky, dokumenty a šipky mezi nimi. Založ první, nebo řekni Kacey „pomoz mi ujasnit si povinnosti“ a rozloží je na plochu sama.')
    ]));
  } else if (want && !list.length) {
    kids.push(el('div.galempty', [
      el('h3', 'Žádný whiteboard se tak nejmenuje.'),
      el('button.btn', { type: 'button', onclick: function () { find = ''; $('boardsFind').value = ''; render(); } }, 'Zrušit hledání')
    ]));
  }
  fill(grid, kids);
}

/* ---- in the chat ---------------------------------------------------------------- */

function chatEdited(msg) {
  var b = msg.board;
  if (!b) return null;
  var c = msg.counts || {};
  var parts = [];
  if (c.added) parts.push('přidala ' + objektu(c.added));
  if (c.changed) parts.push('upravila ' + c.changed);
  if (c.removed) parts.push('smazala ' + c.removed);
  var open = function () { openBoard(b.id); };
  return el('div.wbchat', [
    el('p.msg__who', 'Kacey'),
    ui.chatCard({
      class: 'gchat--board', kicker: 'Whiteboard, upraveno', title: b.name,
      text: (parts.length ? 'Na ploše jsem ' + parts.join(', ') + '. ' : '') + 'Teď na ní je ' + objektu(b.counts.items) + '.',
      thumb: boardDrawing(b.preview), thumbClass: 'wbtile__frame', thumbLabel: 'Otevřít whiteboard', onOpen: open,
      actions: [{ label: 'Otevřít whiteboard', onClick: open }]
    })
  ]);
}

/** The chat card of a `whiteboard` frame: Kacey's edit of a board (edited_chat), else nothing. */
export function renderChatCard(msg) {
  return msg && msg.event === 'edited_chat' ? chatEdited(msg) : null;
}

export function onFrame(msg) {
  if (!msg || msg.event === 'edited_chat' || msg.event === 'open') return;
  var s = msg.summary || (msg.event !== 'changed' ? msg.board : null);
  if (!s || !loaded) return;
  if (msg.event === 'removed') boards = boards.filter(function (b) { return b.id !== s.id; });
  else upsert(s);
  render();
}

/* ---- wiring ---------------------------------------------------------------------- */

/** Fetch the list again (entering the gallery). */
export { load };

export function initBoards(k) {
  kctx = k || null;
  if (!$('boardsGrid')) return;
  $('boardsNew').addEventListener('click', newWindow);
  $('boardsFind').addEventListener('input', function () { find = $('boardsFind').value; render(); });
  // Changes made while the page was away arrive with nobody to frame them: read the list again.
  var away = false;
  bus.on('conn', function (st) {
    if (kctx && !kctx.alive()) return;
    if (st === 'offline') away = true;
    else if (st === 'online' && (away || failed)) { away = false; load(); }
  });
  load();
}

/** From the board itself: gone, and back to the gallery (the toast can bring it back). */
export function removeOpen(id) {
  var b = boards.filter(function (x) { return x.id === id; })[0];
  if (b) { go('boards'); remove(b); }
}

export function disposeBoards() { listeners = []; kctx = null; }
