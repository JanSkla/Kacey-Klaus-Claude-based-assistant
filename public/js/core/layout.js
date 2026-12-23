/* =========================================================================
   The layout mesh (docs/redesign/SKELETON-API.md §5.4).

   A layout is an ordered list of pages; a page is an ordered list of blocks
   on 12 columns on a desktop or the kiosk, 8 between 761 and 1100 px, 4 on a
   phone. A block is as high as what it holds, at most its rows; blocks of the
   same width stand under each other (`columns`), a thin line between columns. Each device role (phone, desktop, kiosk,
   bubble) keeps its own layout on the server (GET/PUT /api/layouts/:role);
   a role without one gets a default built from the registered blocks.

   Two kinds of block:
   - core blocks (registerCoreBlock): existing DOM — the chat log, the
     composer, the Kacey 1 rail. They are MOVED into their cell, never cloned,
     so every listener on them survives. A core block the layout drops is
     parked in a hidden holder, still in the document.
   - plugin blocks (registry.blocks from plugins.js): mount(el, { size }) once,
     unmount() when they leave the page.

   Spans are stored in units of the role's own grid: twelfths for desktop and
   kiosk, quarters for phone and bubble. A desktop layout on a 761–1100 px
   window is scaled to 8 columns. Rows: 1 row = 96 px, 'fill' = the height of
   the page.

   Pages and blocks are changed in the window "Stránky a rozložení"
   (openLayoutWindow), or by Kacey through layout_edit.

   The pure half (layoutOps) has no DOM and is what the core agent tool
   layout_edit runs too; core/test/layout-ops.mjs covers it.
   ========================================================================= */

import { el, fill } from './el.js';
import * as ui from '../sdk/ui.js';

export var ROLES = ['phone', 'desktop', 'kiosk', 'bubble'];
var ROW_PX = 96;
var MAX_ROWS = 12;
var CORE_CHAT = 'core.chat';
var CORE_RAIL = 'core.rail';

/* ---------------------------------------------------------------------------
   Pure layout operations
   --------------------------------------------------------------------------- */

/** The column count a role's layout is written in. */
export function roleCols(role) {
  return role === 'phone' || role === 'bubble' ? 4 : 12;
}

function clampSpan(span, cols) {
  cols = Math.max(1, Math.floor(Number(cols) || 12));
  var n = Math.round(Number(span));
  if (!isFinite(n)) return cols;
  return Math.min(cols, Math.max(1, n));
}

function clampRows(rows) {
  if (rows === 'fill') return 'fill';
  var n = Math.round(Number(rows));
  if (!isFinite(n)) return 3;
  return Math.min(MAX_ROWS, Math.max(1, n));
}

function slug(text) {
  var s = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return s || 'stranka';
}

function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

/* A block descriptor is { id: '<plugin>.<blockId>', title?, minSpan?, prefSpan?, rows?, home? }.
   prefSpan/minSpan are in twelfths (the manifest's unit). home: [a, b] puts the
   block on the default page, a-th on a wide one and b-th on the phone. */
function prefSpanFor(b, role) {
  var cols = roleCols(role);
  if (cols < 12) return cols;
  return clampSpan(b && b.prefSpan != null ? b.prefSpan : 4, cols);
}

function defaultLayout(blocks, role) {
  role = ROLES.indexOf(role) === -1 ? 'desktop' : role;
  var list = Array.isArray(blocks) ? blocks : [];
  var cols = roleCols(role);
  var has = function (id) { return list.some(function (b) { return b && b.id === id; }); };
  var placed = [];
  var at = cols === 12 ? 0 : 1;
  var home = role === 'bubble' ? [] : list.filter(function (b) { return b && b.id && Array.isArray(b.home) && !b.candidate; });
  if (home.length) {
    placed = home.sort(function (a, b) { return a.home[at] - b.home[at]; })
      .map(function (b) { return { block: b.id, span: prefSpanFor(b, role), rows: clampRows(b.rows != null ? b.rows : 3) }; });
    return { pages: [{ id: 'home', title: 'Domů', icon: 'home', nav: true, blocks: placed }] };
  }
  if (cols === 12) {
    placed.push({ block: CORE_CHAT, span: has(CORE_RAIL) ? 8 : 12, rows: 'fill' });
    if (has(CORE_RAIL)) placed.push({ block: CORE_RAIL, span: 4, rows: 'fill' });
  } else {
    placed.push({ block: CORE_CHAT, span: cols, rows: 'fill' });
    // The bubble is a chat window and nothing else.
    if (role === 'phone' && has(CORE_RAIL)) placed.push({ block: CORE_RAIL, span: cols, rows: 6 });
  }
  if (role !== 'bubble') {
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!b || !b.id || b.id.indexOf('core.') === 0) continue;
      if (b.id.indexOf('.view:') !== -1) continue;      // views are placed by hand only
      if (b.candidate) continue;                        // candidates are placed when compared
      placed.push({ block: b.id, span: prefSpanFor(b, role), rows: clampRows(b.rows != null ? b.rows : 3) });
    }
  }
  return { pages: [{ id: 'home', title: 'Domů', icon: 'home', nav: true, blocks: placed }] };
}

/** Make anything that came from the server or the agent a well-formed layout. */
function normalize(layout, role) {
  var cols = roleCols(role);
  var pages = layout && Array.isArray(layout.pages) ? layout.pages : [];
  var seen = {};
  var out = [];
  for (var i = 0; i < pages.length; i++) {
    var p = pages[i];
    if (!p || typeof p !== 'object') continue;
    var id = slug(p.id || p.title);
    while (seen[id]) id = id + '-2';
    seen[id] = true;
    var blocks = [];
    var src = Array.isArray(p.blocks) ? p.blocks : [];
    for (var j = 0; j < src.length; j++) {
      var b = src[j];
      if (!b || typeof b.block !== 'string' || !b.block) continue;
      blocks.push({ block: b.block, span: clampSpan(b.span, cols), rows: clampRows(b.rows) });
    }
    out.push({
      id: id,
      title: String(p.title || id).slice(0, 40),
      icon: typeof p.icon === 'string' ? p.icon : 'grid',
      nav: p.nav !== false,
      blocks: blocks
    });
  }
  if (!out.length) return null;
  return { pages: out };
}

function findPage(layout, pageId) {
  var id = pageId || 'home';
  for (var i = 0; i < layout.pages.length; i++) if (layout.pages[i].id === id) return layout.pages[i];
  throw new Error('Stránka „' + id + '“ neexistuje.');
}

/* Which block an op means: `from` (a position), else `index` when the op is not
   a move, else the first occurrence of `block`. */
function blockIndex(page, op, indexIsTarget) {
  var i;
  if (op.from != null) i = Number(op.from);
  else if (!indexIsTarget && op.index != null && op.block == null) i = Number(op.index);
  else if (op.block != null) {
    i = -1;
    for (var k = 0; k < page.blocks.length; k++) if (page.blocks[k].block === op.block) { i = k; break; }
    if (i === -1 && !indexIsTarget && op.index != null) i = Number(op.index);
  } else if (!indexIsTarget && op.index != null) i = Number(op.index);
  if (!(i >= 0 && i < page.blocks.length) || Math.floor(i) !== i) {
    throw new Error('Blok ' + (op.block || ('#' + i)) + ' na stránce „' + page.id + '“ není.');
  }
  return i;
}

/**
 * Apply one op to a layout; returns a NEW layout (the input is untouched).
 * env = { blocks, role } is needed for 'reset' and the column count.
 * Throws an Error with a Czech message when the op cannot apply.
 *
 *   add        { page?, block, index?, span?, rows? }
 *   remove     { page?, index } | { page?, block }
 *   move       { page?, from | block, index }        index = the new position
 *   resize     { page?, index | block, span?, rows? } span/rows may be '+1'/'-1' deltas
 *   addPage    { page?, title, index? }
 *   removePage { page }                              'home' and the last page stay
 *   renamePage { page, title }
 *   reset      {}                                    the role's default
 */
function apply(layout, op, env) {
  env = env || {};
  var role = env.role || 'desktop';
  var cols = roleCols(role);
  if (!op || typeof op.op !== 'string') throw new Error('Chybí operace.');
  if (op.op === 'reset') return defaultLayout(env.blocks || [], role);

  var next = normalize(clone(layout), role) || defaultLayout(env.blocks || [], role);
  var page, i, b;

  switch (op.op) {
    case 'add': {
      if (typeof op.block !== 'string' || !op.block) throw new Error('Chybí blok.');
      page = findPage(next, op.page);
      var info = (env.blocks || []).filter(function (x) { return x && x.id === op.block; })[0];
      b = {
        block: op.block,
        span: clampSpan(op.span != null ? op.span : (info ? prefSpanFor(info, role) : Math.min(4, cols)), cols),
        rows: clampRows(op.rows != null ? op.rows : (info && info.rows != null ? info.rows : 3))
      };
      i = op.index == null ? page.blocks.length : Math.max(0, Math.min(page.blocks.length, Math.floor(Number(op.index)) || 0));
      page.blocks.splice(i, 0, b);
      return next;
    }
    case 'remove': {
      page = findPage(next, op.page);
      i = blockIndex(page, op, false);
      page.blocks.splice(i, 1);
      return next;
    }
    case 'move': {
      page = findPage(next, op.page);
      i = blockIndex(page, op, true);
      if (op.index == null) throw new Error('Chybí nové místo (index).');
      var to = Math.max(0, Math.min(page.blocks.length - 1, Math.floor(Number(op.index)) || 0));
      b = page.blocks.splice(i, 1)[0];
      page.blocks.splice(to, 0, b);
      return next;
    }
    case 'resize': {
      page = findPage(next, op.page);
      i = blockIndex(page, op, false);
      b = page.blocks[i];
      if (op.span != null) b.span = clampSpan(delta(b.span, op.span), cols);
      if (op.rows != null) {
        if (op.rows === 'fill') b.rows = 'fill';
        else b.rows = clampRows(delta(b.rows === 'fill' ? 6 : b.rows, op.rows));
      }
      return next;
    }
    case 'addPage': {
      var title = String(op.title || '').trim();
      if (!title) throw new Error('Stránka potřebuje název.');
      var id = slug(op.page || title);
      var taken = next.pages.map(function (p) { return p.id; });
      var base = id, n = 2;
      while (taken.indexOf(id) !== -1) id = base + '-' + (n++);
      var pg = { id: id, title: title.slice(0, 40), icon: 'grid', nav: true, blocks: [] };
      i = op.index == null ? next.pages.length : Math.max(0, Math.min(next.pages.length, Math.floor(Number(op.index)) || 0));
      next.pages.splice(i, 0, pg);
      return next;
    }
    case 'removePage': {
      page = findPage(next, op.page);
      if (page.id === 'home') throw new Error('Domovskou stránku smazat nejde.');
      if (next.pages.length < 2) throw new Error('Poslední stránku smazat nejde.');
      next.pages.splice(next.pages.indexOf(page), 1);
      return next;
    }
    case 'renamePage': {
      page = findPage(next, op.page);
      var t = String(op.title || '').trim();
      if (!t) throw new Error('Stránka potřebuje název.');
      page.title = t.slice(0, 40);
      return next;
    }
    default:
      throw new Error('Neznámá operace „' + op.op + '“.');
  }
}

/* '+1' / '-1' (strings with a sign) are relative; anything else is absolute. */
function delta(current, value) {
  if (typeof value === 'string' && /^[+-]\d+$/.test(value.trim())) return Number(current) + Number(value);
  return value;
}

/** Columns the window shows for a role: 12, 8 (761–1100 px) or 4. */
export function gridCols(role, width) {
  if (roleCols(role) === 4) return 4;
  if (role === 'desktop' && width != null && width <= 1100) return 8;
  return 12;
}

/** A stored span (in the role's units) as rendered on `cols` columns. */
function renderSpan(span, role, cols, minSpan) {
  var base = roleCols(role);
  var s = clampSpan(span, base);
  if (cols !== base) s = Math.round(s * cols / base);
  if (minSpan != null && base === 12) {
    var m = Math.round(Number(minSpan) * cols / 12);
    if (isFinite(m)) s = Math.max(s, m);
  }
  return clampSpan(s, cols);
}

/**
 * A 12-column page on 8 columns: two columns under each other's edges, 5 + 3
 * when the page has a wide block (half a page and more), otherwise 4 + 4. What
 * takes three quarters and more goes over the whole width. → [{ x, span }]
 */
function narrow(items, lead) {
  var full = function (it) { return it.span >= 9; };
  var main = items.some(function (it) { return !full(it) && it.span >= 6; }) ? 5 : 4;
  var left = 0, right = lead || 0;
  return items.map(function (it) {
    if (full(it)) { left = right = Math.max(left, right) + it.h; return { x: 0, span: 8 }; }
    if (main === 5 ? it.span >= 6 : left <= right) { left += it.h; return { x: 0, span: main }; }
    right += it.h;
    return { x: main, span: 8 - main };
  });
}

/**
 * The first column of every item, in order. items: [{ span, h }] with the
 * height the layout gives them (not what they hold: a block whose content
 * arrives later must not jump to another column). lead: { x, span, h },
 * something that already stands at the top. A place under a block of the same
 * width is worth going 160 px lower.
 */
function columns(items, cols, lead) {
  var sky = [], used = [];
  for (var i = 0; i < cols; i++) sky.push(0);
  function topOf(x, span) { return Math.max.apply(null, sky.slice(x, x + span)); }
  function put(x, span, h) {
    var y = topOf(x, span) + h;
    for (var k = x; k < x + span; k++) sky[k] = y;
    used.push(x + ':' + span);
  }
  if (lead) put(lead.x, lead.span, lead.h);
  return items.map(function (it) {
    var best = 0, cost = Infinity;
    for (var x = 0; x + it.span <= cols; x++) {
      var y = topOf(x, it.span), c = y + (y && used.indexOf(x + ':' + it.span) === -1 ? 160 : 0);
      if (c < cost) { cost = c; best = x; }
    }
    put(best, it.span, it.h);
    return best;
  });
}

export var layoutOps = {
  apply: apply,
  clampSpan: clampSpan,
  clampRows: clampRows,
  defaultLayout: defaultLayout,
  normalize: normalize,
  renderSpan: renderSpan,
  columns: columns,
  narrow: narrow,
  roleCols: roleCols,
  gridCols: gridCols
};

/* ---------------------------------------------------------------------------
   Device role
   --------------------------------------------------------------------------- */

function query(name) {
  try { return new URLSearchParams(location.search).get(name); } catch (e) { return null; }
}

/** 'phone' | 'desktop' | 'kiosk' | 'bubble' — ?role= wins, then the run modes, then the width. */
export function deviceRole() {
  var forced = query('role');
  if (forced && ROLES.indexOf(forced) !== -1) return forced;
  if (query('kiosk') === '1') return 'kiosk';
  if (query('bubble') === '1') return 'bubble';
  try {
    // The Android shell (WebHostActivity.kt) answers isBubble() inside a bubble.
    var bridge = window.KaceyNative;
    if (bridge && typeof bridge.isBubble === 'function' && bridge.isBubble()) return 'bubble';
  } catch (e) { /* not on Android */ }
  return window.innerWidth <= 760 ? 'phone' : 'desktop';
}

/* ---------------------------------------------------------------------------
   The host
   --------------------------------------------------------------------------- */

var coreBlocks = new Map();     // id -> { title, node | mount, minSpan, prefSpan, rows }
var registry = null;            // plugins.js registry, when it loaded
var host = null;                // the container given to initLayout
var parkEl = null;              // hidden holder for core nodes the page does not show
var gridEl = null, dockEl = null;
var plug = null;                // core/plugins.js (windows, the note in the header)
var win = null;                 // the window Stránky a rozložení, while it is open
var role = null, cols = 12;
var layout = null, isDefault = true;
var pageId = 'home';
var undoStack = [];
var mounted = new Map();        // key -> { block, cell, def, inner, size }
var pageListeners = [];
var renderQueued = false;
var sizeObserver = null;
var tiles = [];                 // [{ cell, x, span, fill }] of the page on screen

/**
 * A core block: existing DOM the integrator hands over.
 * def = { title, node: Element | () => Element, minSpan?, prefSpan?, rows? }
 *    or { title, mount(el, { size }), unmount?() } for a block built on demand.
 */
export function registerCoreBlock(id, def) {
  if (!id || !def) return;
  coreBlocks.set(id, Object.assign({ id: id }, def));
  scheduleRender();
}

/** Every block that can be placed, core first. */
export function availableBlocks() {
  var out = [];
  coreBlocks.forEach(function (d, id) {
    out.push({ id: id, title: d.title || id, minSpan: d.minSpan, prefSpan: d.prefSpan, rows: d.rows, core: true });
  });
  if (registry && registry.blocks && typeof registry.blocks.forEach === 'function') {
    registry.blocks.forEach(function (d, key) {
      var id = blockKey(d, key);
      out.push({
        id: id, title: d.title || (d.manifest && d.manifest.title) || id,
        minSpan: d.minSpan, prefSpan: d.prefSpan, rows: d.rows, home: d.meta && d.meta.home, plugin: pluginOf(id),
        candidate: !!d.candidate || /@candidate\./.test(id)
      });
    });
  }
  if (registry && registry.views && typeof registry.views.forEach === 'function') {
    registry.views.forEach(function (d, key) {
      var vid = d.id || key;
      var plugin = d.plugin || d.pluginId || (d.k && d.k.id) || pluginOf(String(key));
      if (!plugin) return;                 // a view without an owner cannot be addressed
      out.push({ id: plugin + '.view:' + vid, title: (d.title || vid) + ' (celá obrazovka)', prefSpan: 12, rows: 'fill', view: vid, plugin: plugin });
    });
  }
  return out;
}

function blockKey(def, key) {
  key = String(key);
  if (key.indexOf('.') !== -1) return key;
  var plugin = def.plugin || def.pluginId || (def.k && def.k.id);
  return plugin ? plugin + '.' + (def.id || key) : key;
}

function pluginOf(id) {
  var dot = String(id).indexOf('.');
  return dot === -1 ? '' : String(id).slice(0, dot);
}

function findBlockDef(id) {
  if (coreBlocks.has(id)) return { kind: 'core', def: coreBlocks.get(id) };
  if (registry && registry.blocks) {
    if (registry.blocks.has && registry.blocks.has(id)) return { kind: 'plugin', def: registry.blocks.get(id) };
    var hit = null;
    registry.blocks.forEach(function (d, key) { if (!hit && blockKey(d, key) === id) hit = d; });
    if (hit) return { kind: 'plugin', def: hit };
  }
  var v = String(id).indexOf('.view:');
  if (v !== -1 && registry && registry.views) {
    var vid = id.slice(v + 6);
    var view = registry.views.get ? registry.views.get(vid) : null;
    if (view) return { kind: 'view', def: view, view: vid };
  }
  return null;
}

function pluginEnabled(id) {
  var p = pluginOf(id).replace(/@candidate$/, '');
  if (!p || p === 'core') return false;
  if (registry && registry.plugins && registry.plugins.has) return registry.plugins.has(p) || registry.plugins.has(p + '@candidate');
  return false;
}

/* ---------------------------------------------------------------------------
   Server I/O
   --------------------------------------------------------------------------- */

async function fetchLayout(r) {
  try {
    var res = await fetch('/api/layouts/' + encodeURIComponent(r), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var body = await res.json();
    var norm = body && body.layout ? normalize(body.layout, r) : null;
    // A phone with no layout of its own takes the desktop order as one column.
    if (!norm && r === 'phone') {
      var d = await fetch('/api/layouts/desktop', { cache: 'no-store' }).then(function (x) { return x.ok ? x.json() : null; }).catch(function () { return null; });
      if (d && d.layout) {
        var desk = normalize(d.layout, 'desktop');
        if (desk) {
          desk.pages.forEach(function (p) { p.blocks.forEach(function (b) { b.span = 4; if (b.rows !== 'fill' && b.block === CORE_RAIL) b.rows = 6; }); });
          return { layout: desk, isDefault: true };
        }
      }
    }
    return { layout: norm, isDefault: !norm };
  } catch (e) {
    console.warn('[kacey] layout: GET failed, using the default', e);
    return { layout: null, isDefault: true };
  }
}

async function saveLayout() {
  try {
    var res = await fetch('/api/layouts/' + encodeURIComponent(role), {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ layout: layout })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    isDefault = false;
    return true;
  } catch (e) {
    console.warn('[kacey] layout: PUT failed', e);
    toast('Rozložení se nepodařilo uložit.');
    return false;
  }
}

async function resetOnServer() {
  try {
    var res = await fetch('/api/layouts/' + encodeURIComponent(role) + '/reset', { method: 'POST' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
  } catch (e) { console.warn('[kacey] layout: reset failed', e); }
}

function toast(text) {
  import('../ui/toast.js').then(function (m) { m.say(text); }).catch(function () {});
}

/* ---------------------------------------------------------------------------
   Public API
   --------------------------------------------------------------------------- */

/** The layout the mesh shows (the default one when the role has none stored). */
export function getLayout() { return clone(current()); }
export function currentPage() { return pageId; }
export function pages() {
  return current().pages.map(function (p) { return { id: p.id, title: p.title, icon: p.icon, nav: p.nav }; });
}
/** fn(pages) whenever the page list changes — the nav builder listens. */
export function onPagesChange(fn) { pageListeners.push(fn); return function () { pageListeners = pageListeners.filter(function (f) { return f !== fn; }); }; }

function current() {
  return layout || defaultLayout(availableBlocks(), role || 'desktop');
}

function firePages() {
  var list = pages();
  for (var i = 0; i < pageListeners.length; i++) {
    try { pageListeners[i](list); } catch (e) { console.error('[kacey] layout page listener failed', e); }
  }
  try { window.dispatchEvent(new CustomEvent('kacey:layout-pages', { detail: list })); } catch (e) { /* old browser */ }
}

/** Show a page (the router calls this for #page/<id>). */
export function showPage(id) {
  var lay = current();
  var hit = lay.pages.filter(function (p) { return p.id === id; })[0];
  pageId = hit ? hit.id : lay.pages[0].id;
  render();
  // The router shows section[data-view="page"] and names it in the header.
  var shown = hit || lay.pages[0];
  var name = (shown && shown.title) || pageId;
  return { view: 'page', title: name, label: String(name).toLowerCase() };
}

/* Switch page through the router, so the header, body[data-page], the nav
   and the route/leave hooks follow (the router calls showPage for us). */
function goPage(id) {
  var viaHash = function () { location.hash = '#page/' + encodeURIComponent(id); };
  import('../ui/router.js').then(function (router) {
    if (typeof router.go === 'function') router.go('page/' + id);
    else viaHash();
  }).catch(viaHash);
}

/**
 * Run layout_edit ops against the current role's layout, save it, re-render.
 * Accepts one op or an array; { op: 'undo' } undoes the last applied batch.
 * Returns { ok, error?, layout }.
 */
export async function applyLayoutOps(ops) {
  var list = Array.isArray(ops) ? ops : [ops];
  if (list.length === 1 && list[0] && list[0].op === 'undo') return undoLayout();
  var env = { blocks: availableBlocks(), role: role || deviceRole() };
  var before = current();
  var next = before;
  try {
    for (var i = 0; i < list.length; i++) next = apply(next, list[i], env);
  } catch (e) {
    return { ok: false, error: e.message, layout: clone(before) };
  }
  undoStack.push(clone(before));
  if (undoStack.length > 30) undoStack.shift();
  return commit(next, list.some(function (o) { return o && o.op === 'reset'; }));
}

/** Undo the last applied change. */
export async function undoLayout() {
  if (!undoStack.length) return { ok: false, error: 'Není co vrátit.', layout: clone(current()) };
  return commit(undoStack.pop(), false);
}

async function commit(next, wasReset) {
  layout = next;
  if (!current().pages.some(function (p) { return p.id === pageId; })) pageId = current().pages[0].id;
  render();
  firePages();
  var ok;
  if (wasReset) { await resetOnServer(); isDefault = true; layout = null; ok = true; }
  else ok = await saveLayout();
  return ok ? { ok: true, layout: clone(current()) } : { ok: false, error: 'Rozložení se nepodařilo uložit.', layout: clone(current()) };
}

/** Re-render now (also wired to registry and resize changes). */
export function refreshLayout() { scheduleRender(); }

/**
 * Mount the mesh into `container`, load the role's layout and render the
 * current page. Re-renders when blocks register, when the window crosses a
 * breakpoint and when the device role changes.
 */
export async function initLayout(opts) {
  host = opts && opts.container;
  if (!host) throw new Error('initLayout: chybí container');
  host.classList.add('mesh');
  gridEl = el('div.mesh__grid');
  dockEl = el('div.pagedock.mesh__dock', { hidden: true });
  parkEl = el('div.mesh__park', { hidden: true, 'aria-hidden': 'true' });
  fill(host, [gridEl, dockEl, parkEl]);
  if (typeof ResizeObserver === 'function') sizeObserver = new ResizeObserver(function () { arrange(); });

  try {
    var mod = await import('./plugins.js');
    plug = mod;
    registry = mod.registry || null;
    mod.setViewNote('page', 'bloky si skládáš po svém');
    watchRegistry();
  } catch (e) { console.warn('[kacey] layout: plugins.js not available yet', e); }

  role = deviceRole();
  cols = gridCols(role, window.innerWidth);
  var got = await fetchLayout(role);
  layout = got.layout; isDefault = got.isDefault;

  var start = /^#page\/(.+)$/.exec(location.hash || '');
  if (start) pageId = decodeURIComponent(start[1]);

  wireRouter();
  wireResize();
  window.addEventListener('kacey:plugins-changed', scheduleRender);
  wireLayoutChanged();
  render();
  firePages();
}

/* Another device of this role saved or reset its layout (the server emits
   'layout.changed' { role }): follow it, unless its window is open here. */
function wireLayoutChanged() {
  import('./bus.js').then(function (bus) {
    if (!bus || typeof bus.on !== 'function') return;
    bus.on('layout.changed', function (p) {
      if (!p || p.role !== role || win) return;
      fetchLayout(role).then(function (got) {
        if (win) return;
        layout = got.layout; isDefault = got.isDefault;
        if (!current().pages.some(function (pg) { return pg.id === pageId; })) pageId = current().pages[0].id;
        render();
        firePages();
      });
    });
  }).catch(function () { /* no bus: reload picks it up */ });
}

/* ---------------------------------------------------------------------------
   Wiring
   --------------------------------------------------------------------------- */

function scheduleRender() {
  if (!host || renderQueued) return;
  renderQueued = true;
  Promise.resolve().then(function () { renderQueued = false; render(); });
}

/* plugins.js has no change event in the contract; a block registering is a
   Map.set, so the mesh hears it there. */
function watchRegistry() {
  ['blocks', 'views', 'plugins'].forEach(function (name) {
    var m = registry && registry[name];
    if (!m || typeof m.set !== 'function' || m.__meshWatched) return;
    var set = m.set, del = m.delete, clr = m.clear;
    m.set = function () { var r = set.apply(m, arguments); scheduleRender(); return r; };
    m.delete = function () { var r = del.apply(m, arguments); scheduleRender(); return r; };
    m.clear = function () { var r = clr.apply(m, arguments); scheduleRender(); return r; };
    try { Object.defineProperty(m, '__meshWatched', { value: true }); } catch (e) { /* frozen */ }
  });
}

function wireRouter() {
  import('../ui/router.js').then(function (router) {
    if (typeof router.setPageHandler === 'function') router.setPageHandler(showPage);
    else listenHash();
  }).catch(listenHash);
}

function listenHash() {
  window.addEventListener('hashchange', function () {
    var m = /^#page\/(.+)$/.exec(location.hash || '');
    if (m) showPage(decodeURIComponent(m[1]));
  });
}

function wireResize() {
  var timer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(timer);
    timer = setTimeout(onResize, 120);
  });
}

async function onResize() {
  var r = deviceRole();
  var c = gridCols(r, window.innerWidth);
  if (r !== role) {
    role = r; cols = c; undoStack = [];
    var got = await fetchLayout(role);
    layout = got.layout; isDefault = got.isDefault;
    if (!current().pages.some(function (p) { return p.id === pageId; })) pageId = current().pages[0].id;
    render();
    firePages();
  } else if (c !== cols) {
    cols = c;
    render();
  }
}

/* ---------------------------------------------------------------------------
   Rendering
   --------------------------------------------------------------------------- */

function render() {
  if (!host) return;
  var lay = current();
  var page = lay.pages.filter(function (p) { return p.id === pageId; })[0] || lay.pages[0];
  pageId = page.id;
  host.setAttribute('data-role', role);

  var keep = new Map();
  var cells = [];
  tiles = [];
  var occurrences = {};
  for (var i = 0; i < page.blocks.length; i++) {
    var b = page.blocks[i];
    var n = occurrences[b.block] = (occurrences[b.block] || 0) + 1;
    var key = page.id + '|' + b.block + '|' + n;
    cells.push(renderCell(b, key, keep));
  }

  // Whatever this page no longer shows: core nodes go to the park, plugin
  // blocks are unmounted.
  mounted.forEach(function (m, key) {
    if (keep.has(key)) return;
    if (m.kind === 'core' && m.node) parkEl.appendChild(m.node);
    else if (m.kind === 'plugin' && m.def && typeof m.def.unmount === 'function') {
      try { m.def.unmount(m.inner); } catch (e) { console.error('[kacey] block unmount failed', e); }
    } else if (m.kind === 'coremount' && m.def && typeof m.def.unmount === 'function') {
      try { m.def.unmount(m.inner); } catch (e) { console.error('[kacey] block unmount failed', e); }
    }
  });
  mounted = keep;

  // Core nodes about to be re-homed are moved, not re-created: append to the
  // new cells first, then drop the old cells.
  if (sizeObserver) sizeObserver.disconnect();
  gridEl.textContent = '';
  var phone = roleCols(role) === 4;
  var edit = role === 'bubble' ? null : el('button.btn', { type: 'button', onclick: openLayoutWindow }, 'Upravit rozložení');
  fill(dockEl, phone && edit ? [edit] : []);
  dockEl.hidden = !(phone && edit);
  // On a wide page the button stands on top of the outer column.
  var lead = !phone && edit ? { x: 9, span: 3, h: 50 } : null;
  if (lead) gridEl.appendChild(el('div.mesh__cell', [el('div.pagedock', [edit])]));
  for (var c = 0; c < cells.length; c++) gridEl.appendChild(cells[c]);
  var items = tiles.map(function (t) { return { span: t.span, h: t.fill ? 800 : t.max }; });
  if (cols === 8) {
    narrow(items, lead && lead.h).forEach(function (p, k) { tiles[k].x = p.x; tiles[k].span = p.span; });
    if (lead) { lead.span = tiles.some(function (t) { return t.span === 5; }) ? 3 : 4; lead.x = 8 - lead.span; }
  } else columns(items, cols, lead).forEach(function (x, k) { tiles[k].x = x; });
  if (lead) tiles.unshift({ cell: gridEl.firstChild, x: lead.x, span: lead.span });
  if (!page.blocks.length) gridEl.appendChild(el('p.muted-3.mesh__empty', 'Stránka je prázdná. Bloky přidáš v „Upravit rozložení“.'));
  tiles.forEach(function (t) {
    t.cell.style.left = (t.x / cols * 100) + '%';
    t.cell.style.width = (t.span / cols * 100) + '%';
  });
  // A line between two columns, where no block crosses it.
  for (var b2 = 1; b2 < cols; b2++) {
    if (tiles.some(function (t) { return t.x < b2 && b2 < t.x + t.span; })) continue;
    if (!tiles.some(function (t, k) { return !(lead && k === 0) && (t.x === b2 || t.x + t.span === b2); })) continue;
    gridEl.appendChild(el('i.mesh__rule', { 'aria-hidden': 'true', style: 'left:' + (b2 / cols * 100) + '%' }));
  }
  arrange();
  if (sizeObserver) { sizeObserver.observe(gridEl); tiles.forEach(function (t) { sizeObserver.observe(t.cell); }); }
  if (win) paintWindow();
}

/* The tops, from how high the blocks really are. Runs again whenever one grows. */
function arrange() {
  if (!gridEl || !gridEl.clientWidth) return;
  var H = gridEl.clientHeight, sky = [], bottom = H;
  for (var i = 0; i < cols; i++) sky.push(0);
  var tops = tiles.map(function (t) {
    var y = Math.max.apply(null, sky.slice(t.x, t.x + t.span));
    var h;
    if (t.fill) { h = Math.max(3 * ROW_PX, y < H / 2 ? H - y : H); t.cell.style.height = h + 'px'; } else h = t.cell.offsetHeight;
    for (var k = t.x; k < t.x + t.span; k++) sky[k] = y + h;
    bottom = Math.max(bottom, y + h);
    return y;
  });
  tiles.forEach(function (t, k) { t.cell.style.top = tops[k] + 'px'; });
  [].forEach.call(gridEl.querySelectorAll('.mesh__rule'), function (r) { r.style.height = bottom + 'px'; });
}

function renderCell(b, key, keep) {
  var found = findBlockDef(b.block);
  var def = found && found.def;
  var span = cols === 8 ? b.span : renderSpan(b.span, role, cols, def && def.minSpan);
  var rows = found && found.kind === 'view' ? 'fill' : b.rows;
  var cell = el('div.mesh__cell', { 'data-block': b.block });
  var max = rows === 'fill' ? 0 : rows * (ROW_PX + 8) + 12;
  if (max) cell.style.maxHeight = max + 'px';
  tiles.push({ cell: cell, x: 0, span: span, fill: rows === 'fill', max: max });

  var size = { span: span, cols: cols, rows: rows, rowPx: ROW_PX };
  var prev = mounted.get(key);

  if (found && found.kind === 'core') {
    var node = def.node ? (typeof def.node === 'function' ? def.node() : def.node) : null;
    if (node) {
      cell.classList.add('mesh__cell--core');
      cell.appendChild(node);                     // moved, never cloned
      keep.set(key, { kind: 'core', node: node, def: def });
    } else if (typeof def.mount === 'function') {
      var innerC = prev && prev.kind === 'coremount' ? prev.inner : el('div.mesh__inner');
      if (!prev || prev.kind !== 'coremount') safeMount(def, innerC, size);
      cell.appendChild(innerC);
      keep.set(key, { kind: 'coremount', inner: innerC, def: def });
    } else cell.appendChild(placeholder('Blok není k dispozici.'));
  } else if (found && found.kind === 'plugin') {
    var inner = prev && prev.kind === 'plugin' && prev.def === def ? prev.inner : null;
    if (!inner) {
      inner = el('div.mesh__inner');
      safeMount(def, inner, size);
    } else if (typeof def.resize === 'function' && (prev.size.span !== span || prev.size.cols !== cols || prev.size.rows !== rows)) {
      try { def.resize(inner, size); } catch (e) { console.error('[kacey] block resize failed', e); }
    }
    if (/@candidate\./.test(b.block)) cell.classList.add('mesh__cell--candidate');
    cell.appendChild(inner);
    keep.set(key, { kind: 'plugin', inner: inner, def: def, size: size });
  } else if (found && found.kind === 'view') {
    cell.appendChild(viewCard(found));
  } else {
    var core = b.block.indexOf('core.') === 0;
    cell.appendChild(placeholder(core || pluginEnabled(b.block) ? 'Blok není k dispozici.' : 'Plugin je vypnutý'));
  }

  return cell;
}

function safeMount(def, inner, size) {
  try {
    if (typeof def.mount === 'function') def.mount(inner, { size: size });
  } catch (e) {
    console.error('[kacey] block mount failed', e);
    fill(inner, placeholder('Blok se nepodařilo zobrazit.'));
  }
}

function placeholder(text) { return el('p.muted-3.mesh__inner', text); }

/* A routed view placed as a block: the view itself stays routed (the chat and
   editors keep one home), the cell is its doorway. */
function viewCard(found) {
  var title = found.def.title || found.view;
  return el('div.mesh__inner', [
    el('h2.sideh', title),
    el('div.lines', ui.row({ title: 'Otevřít stránku', onClick: function () { location.hash = '#' + found.view; } }))
  ]);
}

function titleOf(id, def) {
  if (def && def.title) return def.title;
  var hit = availableBlocks().filter(function (b) { return b.id === id; })[0];
  return hit ? hit.title : id;
}

/* ---------------------------------------------------------------------------
   The window Stránky a rozložení
   --------------------------------------------------------------------------- */

var ROLE_WORDS = { phone: 'telefon', desktop: 'počítač', kiosk: 'obrazovku u postele', bubble: 'bublinu' };
var focusNext = null;           // what gets the focus after the next repaint

export function openLayoutWindow() {
  if (win || !plug || !host) return;
  win = plug.openModal({
    title: 'Stránky a rozložení', wide: true,
    onClose: function () { win = null; },
    actions: [
      { label: 'Hotovo', kind: 'accent' },
      { label: 'Nová stránka', run: addPage },
      { label: 'Obnovit výchozí', run: function () {
        plug.confirmSheet('Stránky pro ' + ROLE_WORDS[role] + ' budou zase takové, jak přišly s Kacey. Data v blocích zůstanou.',
          { title: 'Obnovit výchozí rozložení', ok: 'Obnovit', cancel: 'Nechat', danger: true })
          .then(function (yes) { if (yes) applyLayoutOps({ op: 'reset' }).then(told); });
      } },
      { label: 'Smazat stránku', kind: 'dangerghost', run: function () {
        var page = pageNow();
        plug.confirmSheet('Bloky z ní zmizí, jejich data zůstanou.',
          { title: 'Smazat stránku ' + page.title, ok: 'Smazat', cancel: 'Nechat', danger: true })
          // The address must not keep pointing at the page that is gone.
          .then(function (yes) { if (yes) applyLayoutOps({ op: 'removePage', page: page.id }).then(function (r) { told(r); if (r.ok) goPage('home'); }); });
      } }
    ]
  });
  paintWindow();
}

function told(r) { if (r && !r.ok && r.error) toast(r.error); }
function pageNow() {
  var lay = current();
  return lay.pages.filter(function (p) { return p.id === pageId; })[0] || lay.pages[0];
}

function addPage() {
  var before = current().pages.map(function (p) { return p.id; });
  applyLayoutOps({ op: 'addPage', title: 'Nová stránka' }).then(function (r) {
    if (!r.ok) { told(r); return; }
    var added = r.layout.pages.filter(function (p) { return before.indexOf(p.id) === -1; })[0];
    focusNext = 'name';
    if (added) goPage(added.id);
  });
}

function paintWindow() {
  var body = win.body, page = pageNow(), lay = current();
  var base = roleCols(role), all = availableBlocks();
  // The control that was used keeps the focus over the repaint.
  var at = document.activeElement, held = at && body.contains(at) && at.closest('[data-f]');
  var want = focusNext || (held && held.getAttribute('data-f'));
  var nth = held && !focusNext ? [].indexOf.call(held.querySelectorAll('button'), at) : -1;
  var run = function (op) { applyLayoutOps(Object.assign({ page: page.id }, op)).then(told); };
  var link = function (f, label, name, fn, off, danger) {
    return el('button.linkbtn' + (danger ? '.linkbtn--danger' : ''), { type: 'button', 'data-f': f, 'aria-label': label + ': ' + name, disabled: !!off, onclick: fn }, label);
  };

  var name = el('input.input', { type: 'text', maxlength: '40', value: page.title, 'data-f': 'name', onchange: function () {
    var t = name.value.trim();
    if (t && t !== page.title) run({ op: 'renamePage', title: t }); else name.value = page.title;
  } });

  var rows = page.blocks.map(function (b, i) {
    var found = findBlockDef(b.block), title = titleOf(b.block, found && found.def);
    var span = clampSpan(b.span, base), high = b.rows === 'fill' ? MAX_ROWS + 1 : b.rows;
    return ui.setting({
      title: title, meta: found ? null : 'plugin je vypnutý',
      control: [
        ui.stepper({ label: 'Šířka: ' + title, data: { f: 'w' + i }, value: span, min: base === 12 && found && found.def.minSpan || 1, max: base, text: span + ' sl.',
          onStep: function (d) { run({ op: 'resize', index: i, span: span + d }); } }),
        ui.stepper({ label: 'Výška: ' + title, data: { f: 'h' + i }, value: high, min: 1, max: MAX_ROWS + 1, text: high > MAX_ROWS ? 'celá' : high + ' ř.',
          onStep: function (d) { run({ op: 'resize', index: i, rows: high > MAX_ROWS ? 6 : high + d > MAX_ROWS ? 'fill' : high + d }); } }),
        link('up' + i, 'Výš', title, function () { focusNext = i > 1 ? 'up' + (i - 1) : 'down0'; run({ op: 'move', from: i, index: i - 1 }); }, i === 0),
        link('down' + i, 'Níž', title, function () { focusNext = i < page.blocks.length - 2 ? 'down' + (i + 1) : 'up' + (i + 1); run({ op: 'move', from: i, index: i + 1 }); }, i >= page.blocks.length - 1),
        link('del' + i, 'Odebrat', title, function () { focusNext = page.blocks.length > 1 ? 'del' + Math.min(i, page.blocks.length - 2) : 'name'; run({ op: 'remove', index: i }); }, false, true)
      ]
    });
  });

  var free = all.filter(function (b) { return !page.blocks.some(function (x) { return x.block === b.id; }); });
  var chips = function (list) {
    return el('div.chips', list.map(function (b) {
      return el('button.chip', { type: 'button', 'data-f': 'add:' + b.id, onclick: function () { focusNext = 'del' + page.blocks.length; run({ op: 'add', block: b.id }); } }, b.title.replace(' (celá obrazovka)', ''));
    }));
  };
  var blocks = free.filter(function (b) { return !b.view; }), views = free.filter(function (b) { return b.view; });
  var wasOpen = body.querySelector('details[open]');

  fill(body, [
    el('div.lines', lay.pages.map(function (p) {
      var r = ui.row({ title: p.title, meta: p.id === 'home' ? 'domovská stránka' : p.blocks.length ? p.blocks.length + (p.blocks.length === 1 ? ' blok' : p.blocks.length < 5 ? ' bloky' : ' bloků') : 'zatím prázdná', data: { f: 'page:' + p.id }, onClick: function () { goPage(p.id); } });
      if (p.id === page.id) { r.classList.add('is-current'); r.setAttribute('aria-current', 'true'); }
      return r;
    })),
    ui.field({ label: 'Název stránky', control: name }),
    el('h3.sideh', ['Bloky', el('span.muted-3', 'pro ' + ROLE_WORDS[role] + ', šířka ve sloupcích z ' + base + ', výška nejvýš tolik řádků'),
      undoStack.length ? el('button.link', { type: 'button', 'data-f': 'undo', onclick: function () { undoLayout().then(told); } }, 'Vrátit') : null]),
    rows.length ? el('div.lines.meshwin', rows) : el('p.muted-3', 'Na stránce nic není. Přidej první blok.'),
    el('h3.sideh', 'Přidat blok'),
    blocks.length ? chips(blocks) : el('p.muted-3', 'Všechny bloky už na stránce jsou.'),
    views.length ? el('details.plugwin__all', { open: wasOpen ? true : null }, [el('summary', 'Odkaz na celou stránku'), chips(views)]) : null
  ]);
  var foot = win.el.querySelector('.btn--dangerghost');
  if (foot) foot.disabled = page.id === 'home' || lay.pages.length < 2;

  if (want) {
    var target = body.querySelector('[data-f="' + CSS.escape(want) + '"]');
    if (target && nth >= 0) target = target.querySelectorAll('button')[nth] || target;
    if (target && (target.disabled || !target.focus)) target = null;
    if (target) { target.focus({ preventScroll: true }); if (want === 'name' && focusNext && page.title === 'Nová stránka') target.select(); }
    focusNext = null;
  }
}
