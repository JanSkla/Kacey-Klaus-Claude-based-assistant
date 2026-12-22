/* =========================================================================
   The layout mesh (docs/redesign/SKELETON-API.md §5.4).

   A layout is an ordered list of pages; a page is an ordered list of blocks
   placed on a CSS grid — 12 columns on a desktop or the kiosk, 8 between
   761 and 1100 px, 4 on a phone. Each device role (phone, desktop, kiosk,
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

   The pure half (layoutOps) has no DOM and is what the core agent tool
   layout_edit runs too; core/test/layout-ops.mjs covers it.
   ========================================================================= */

import { el, fill } from './el.js';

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

/* A block descriptor is { id: '<plugin>.<blockId>', title?, minSpan?, prefSpan?, rows? }.
   prefSpan/minSpan are in twelfths (the manifest's unit). */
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

export var layoutOps = {
  apply: apply,
  clampSpan: clampSpan,
  clampRows: clampRows,
  defaultLayout: defaultLayout,
  normalize: normalize,
  renderSpan: renderSpan,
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
var gridEl = null, barEl = null, pickerEl = null;
var role = null, cols = 12;
var layout = null, isDefault = true;
var pageId = 'home';
var editing = false;
var undoStack = [];
var mounted = new Map();        // key -> { block, cell, def, inner, size }
var pageListeners = [];
var renderQueued = false;
var fillObserver = null;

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
        minSpan: d.minSpan, prefSpan: d.prefSpan, rows: d.rows, plugin: pluginOf(id),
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

export function enterEditMode() { editing = true; render(); }
export function exitEditMode() { editing = false; closePicker(); render(); }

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
  barEl = el('div.mesh__bar');
  gridEl = el('div.mesh__grid');
  parkEl = el('div.mesh__park', { hidden: true, 'aria-hidden': 'true' });
  pickerEl = el('div.mesh__picker', { hidden: true });
  fill(host, [barEl, pickerEl, gridEl, parkEl]);

  try {
    var mod = await import('./plugins.js');
    registry = mod.registry || null;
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
  if (typeof ResizeObserver === 'function') {
    fillObserver = new ResizeObserver(sizeFill);
    fillObserver.observe(gridEl);
  }
  window.addEventListener('kacey:plugins-changed', scheduleRender);
  wireLayoutChanged();
  render();
  firePages();
}

/* Another device of this role saved or reset its layout (the server emits
   'layout.changed' { role }): follow it, unless we are mid-edit here. */
function wireLayoutChanged() {
  import('./bus.js').then(function (bus) {
    if (!bus || typeof bus.on !== 'function') return;
    bus.on('layout.changed', function (p) {
      if (!p || p.role !== role || editing) return;
      fetchLayout(role).then(function (got) {
        if (editing) return;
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

/* 'fill' blocks span as many 96 px rows as the page is tall. */
function sizeFill() {
  if (!gridEl || !host) return;
  var gap = parseFloat(getComputedStyle(gridEl).rowGap) || 8;
  var h = gridEl.clientHeight;
  var rows = Math.max(3, Math.floor((h + gap) / (ROW_PX + gap)));
  gridEl.style.setProperty('--mesh-fill', String(rows));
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
  host.classList.toggle('is-editing', editing);
  gridEl.style.setProperty('--mesh-cols', String(cols));
  renderBar(lay, page);

  var keep = new Map();
  var cells = [];
  var occurrences = {};
  for (var i = 0; i < page.blocks.length; i++) {
    var b = page.blocks[i];
    var n = occurrences[b.block] = (occurrences[b.block] || 0) + 1;
    var key = page.id + '|' + b.block + '|' + n;
    cells.push(renderCell(b, i, page.blocks.length, key, keep));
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
  gridEl.textContent = '';
  for (var c = 0; c < cells.length; c++) gridEl.appendChild(cells[c]);
  if (!page.blocks.length) {
    gridEl.appendChild(el('p.empty.mesh__empty', editing
      ? 'Stránka je prázdná. Přidej blok tlačítkem „Přidat blok“.'
      : 'Stránka je prázdná. Bloky přidáš v „Upravit rozložení“.'));
  }
  sizeFill();
}

function renderCell(b, index, count, key, keep) {
  var found = findBlockDef(b.block);
  var def = found && found.def;
  var span = found && found.kind === 'view' ? cols : renderSpan(b.span, role, cols, def && def.minSpan);
  var rows = found && found.kind === 'view' ? 'fill' : b.rows;
  var cell = el('div.mesh__cell', { 'data-block': b.block });
  cell.style.gridColumn = 'span ' + span;
  if (rows === 'fill') cell.classList.add('is-fill');
  else cell.style.gridRow = 'span ' + rows;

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
    cell.classList.add('is-missing');
    cell.appendChild(placeholder(core || pluginEnabled(b.block) ? 'Blok není k dispozici.' : 'Plugin je vypnutý'));
  }

  if (editing) cell.appendChild(controls(b, index, count, def));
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

function placeholder(text) {
  return el('div.mesh__ph', [el('p.mesh__phtext', text)]);
}

/* A routed view placed as a block: the view itself stays routed (the chat and
   editors keep one home), the cell is its doorway. */
function viewCard(found) {
  var title = found.def.title || found.view;
  return el('div.card.card--pad.mesh__view', [
    el('h2.card__title', title),
    el('button.btn.btn--outlineaccent', { type: 'button', onclick: function () { location.hash = '#' + found.view; } }, 'Otevřít')
  ]);
}

function titleOf(id, def) {
  if (def && def.title) return def.title;
  var hit = availableBlocks().filter(function (b) { return b.id === id; })[0];
  return hit ? hit.title : id;
}

function controls(b, index, count, def) {
  var run = function (op) { return function () { applyLayoutOps(Object.assign({ page: pageId }, op)); }; };
  var base = roleCols(role);
  var span = clampSpan(b.span, base);
  var rowsNum = b.rows === 'fill' ? null : b.rows;
  var btn = function (label, aria, fn, disabled) {
    return el('button.btn.btn--sm.mesh__ctl', { type: 'button', 'aria-label': aria, title: aria, onclick: fn, disabled: !!disabled }, label);
  };
  return el('div.mesh__edit', [
    el('p.mesh__edtitle', titleOf(b.block, def)),
    el('div.mesh__ctls', [
      btn('←', 'Posunout dopředu', run({ from: index, index: index - 1, op: 'move' }), index === 0),
      btn('→', 'Posunout dozadu', run({ from: index, index: index + 1, op: 'move' }), index >= count - 1),
      btn('−', 'Užší', run({ op: 'resize', index: index, span: span - 1 }), span <= 1),
      el('span.mesh__val.num', { title: 'Šířka ve sloupcích' }, 'š ' + span + '/' + base),
      btn('+', 'Širší', run({ op: 'resize', index: index, span: span + 1 }), span >= base),
      btn('−', 'Nižší', run({ op: 'resize', index: index, rows: rowsNum == null ? 6 : rowsNum - 1 }), rowsNum === 1),
      el('span.mesh__val.num', { title: 'Výška v řádcích' }, 'v ' + (rowsNum == null ? 'vše' : String(rowsNum))),
      btn('+', 'Vyšší', run({ op: 'resize', index: index, rows: rowsNum == null ? 'fill' : (rowsNum >= MAX_ROWS ? 'fill' : rowsNum + 1) }), rowsNum == null),
      btn('×', 'Odebrat blok', run({ op: 'remove', index: index }))
    ])
  ]);
}

/* ---- the page toolbar ------------------------------------------------------ */

var barMode = null;   // null | 'rename' | 'addPage'
var confirmTimer = 0;

function renderBar(lay, page) {
  var kids = [];
  if (lay.pages.length > 1 || editing) {
    var tabs = el('div.mesh__pages', { role: 'tablist', 'aria-label': 'Stránky' });
    lay.pages.forEach(function (p) {
      tabs.appendChild(el('button.seg__opt.mesh__page', {
        type: 'button', role: 'tab', 'aria-pressed': String(p.id === page.id), 'aria-selected': String(p.id === page.id),
        onclick: function () { goPage(p.id); }
      }, p.title));
    });
    kids.push(tabs);
  }

  if (!editing) {
    kids.push(el('button.btn.btn--sm.mesh__editbtn.push', { type: 'button', onclick: enterEditMode }, 'Upravit rozložení'));
    fill(barEl, kids);
    return;
  }

  if (barMode === 'rename' || barMode === 'addPage') {
    var rename = barMode === 'rename';
    var input = el('input.input.mesh__name', {
      type: 'text', maxlength: '40', 'aria-label': rename ? 'Název stránky' : 'Název nové stránky',
      placeholder: rename ? 'Název stránky' : 'Název nové stránky', value: rename ? page.title : ''
    });
    kids.push(el('form.row.mesh__form', {
      onsubmit: function (ev) {
        ev.preventDefault();
        var t = input.value.trim();
        if (!t) return;
        barMode = null;
        if (rename) applyLayoutOps({ op: 'renamePage', page: page.id, title: t });
        else {
          var before = current().pages.map(function (p) { return p.id; });
          applyLayoutOps({ op: 'addPage', title: t }).then(function (r) {
            if (!r.ok) return;
            var added = r.layout.pages.filter(function (p) { return before.indexOf(p.id) === -1; })[0];
            if (added) goPage(added.id);
          });
        }
      }
    }, [
      input,
      el('button.btn.btn--accent', { type: 'submit' }, rename ? 'Přejmenovat' : 'Přidat'),
      el('button.btn', { type: 'button', onclick: function () { barMode = null; render(); } }, 'Zrušit')
    ]));
    fill(barEl, kids);
    setTimeout(function () { try { input.focus(); input.select(); } catch (e) { /* gone */ } }, 0);
    return;
  }

  var del = el('button.btn.btn--dangerghost', {
    type: 'button', disabled: page.id === 'home' || lay.pages.length < 2,
    onclick: function () {
      if (del.getAttribute('data-armed') === '1') {
        clearTimeout(confirmTimer);
        // The address must not keep pointing at the page that is gone.
        applyLayoutOps({ op: 'removePage', page: page.id }).then(function (r) { if (r.ok) goPage('home'); });
        return;
      }
      del.setAttribute('data-armed', '1');
      del.textContent = 'Opravdu smazat?';
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(function () { del.removeAttribute('data-armed'); del.textContent = 'Smazat stránku'; }, 4000);
    }
  }, 'Smazat stránku');

  var reset = el('button.btn.btn--dangerghost', {
    type: 'button',
    onclick: function () {
      if (reset.getAttribute('data-armed') === '1') { applyLayoutOps({ op: 'reset' }); return; }
      reset.setAttribute('data-armed', '1');
      reset.textContent = 'Opravdu obnovit?';
      setTimeout(function () { reset.removeAttribute('data-armed'); reset.textContent = 'Obnovit výchozí'; }, 4000);
    }
  }, 'Obnovit výchozí');

  kids.push(el('div.row.mesh__tools', [
    el('button.btn.btn--outlineaccent', { type: 'button', 'aria-expanded': String(!pickerEl.hidden), onclick: togglePicker }, 'Přidat blok'),
    el('button.btn', { type: 'button', onclick: function () { barMode = 'addPage'; render(); } }, 'Nová stránka'),
    el('button.btn', { type: 'button', onclick: function () { barMode = 'rename'; render(); } }, 'Přejmenovat'),
    del,
    undoStack.length ? el('button.btn', { type: 'button', onclick: function () { undoLayout(); } }, '↶ Vrátit') : null,
    reset,
    el('button.btn.btn--accent.push', { type: 'button', onclick: exitEditMode }, 'Hotovo')
  ].filter(Boolean)));
  fill(barEl, kids);
}

/* ---- the block picker ------------------------------------------------------ */

function togglePicker() {
  if (!pickerEl.hidden) { closePicker(); render(); return; }
  var lay = current();
  var page = lay.pages.filter(function (p) { return p.id === pageId; })[0];
  var placed = page ? page.blocks.map(function (b) { return b.block; }) : [];
  var list = availableBlocks();
  var rows = list.map(function (b) {
    var here = placed.indexOf(b.id) !== -1;
    return el('button.mesh__pick', {
      type: 'button',
      onclick: function () {
        closePicker();
        applyLayoutOps({ op: 'add', page: pageId, block: b.id });
      }
    }, [
      el('span.mesh__picktitle', b.title),
      el('span.mesh__pickmeta', (b.core ? 'jádro' : (b.plugin || '')) + (b.candidate ? ' · kandidát' : '') + (here ? ' · už na stránce' : ''))
    ]);
  });
  fill(pickerEl, [
    el('div.card__head', [
      el('h2.card__title', 'Přidat blok'),
      el('button.btn.btn--sm.push', { type: 'button', 'aria-label': 'Zavřít', onclick: function () { closePicker(); render(); } }, '×')
    ]),
    rows.length ? el('div.mesh__picklist', rows) : el('p.empty', 'Žádné bloky nejsou k dispozici.')
  ]);
  pickerEl.hidden = false;
  render();
}

function closePicker() { if (pickerEl) { pickerEl.hidden = true; pickerEl.textContent = ''; } }
