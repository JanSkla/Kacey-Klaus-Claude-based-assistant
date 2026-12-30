/* =========================================================================
   The router: which view is showing.

   Every view is a `<section class="view" data-view="…">` in #views, one at a
   time. Switching is a `hidden` flip rather than a render, because the chat
   log, the composer and the microphone have to survive a trip to the calendar
   and back.

   Kacey 2 (docs/redesign/SKELETON-API.md §5): the Kacey 1 views not ported yet are
   still listed here, and plugins add theirs with registerView() (the client
   registry in core/plugins.js does it for every `k.view`). Layout pages are
   routed as `#page/<id>`: the router hands those to the page handler that
   core/layout.js registers with setPageHandler().

   Views announce themselves on a hash so a reload lands where you were, and so
   the back button does the obvious thing. A hash naming a plugin view that has
   not registered yet (the plugins load after the router starts) is remembered
   and opened as soon as it registers — unless you went somewhere else first.
   ========================================================================= */

import { $ } from '../core/dom.js';
import { clear as clearToast } from './toast.js';
import { closeSheet } from './psheet.js';

/* tasks, task and focus are the tasks plugin's (plugins/tasks), gallery the gallery
   plugin's (plugins/gallery), boards and board the whiteboards plugin's
   (plugins/whiteboards), storage the storage plugin's (plugins/storage), timer the timers plugin's (plugins/timers), lights the lights plugin's (plugins/lights), brief, morning,
   proposals and rules the night-and-morning plugin's (plugins/night-and-morning), upgrade
   (the comparison) the self-build plugin's (plugins/self-build): registered at load. */
var VIEWS = ['main', 'history', 'controller', 'more'];

var LABELS = {
  main: 'main',
  history: 'historie',
  controller: 'nastavení',
  more: 'víc'
};

/* What the header says: the page's name (on the phone's Chat the logo instead). */
var TITLES = {
  main: 'Chat',
  history: 'Historie',          // the earlier conversations (ui/history.js)
  controller: 'Nastavení',     // Kacey 1's Controller; the route keeps its id
  more: 'Víc'                  // the phone's menu (ui/sidenav.js); the web has it on the left
};

var PAGE = 'page/';

var current = 'main';
var currentParams = {};
var enterHooks = {};
var leaveHooks = {};
var routeHooks = [];
var pageHandler = null;
var started = false;

/* A route asked for before its view existed: { view, params, seq }. It is
   honoured only while nothing else has been routed since (seq unchanged). */
var pending = null;
var seq = 0;

export function onEnter(view, fn) {
  (enterHooks[view] || (enterHooks[view] = [])).push(fn);
}

/* Leaving a view: the whiteboard saves and stops telling Kacey it is on screen. */
export function onLeave(view, fn) {
  (leaveHooks[view] || (leaveHooks[view] = [])).push(fn);
}

/** Every route change: fn(view, params, previous, previousParams). Returns off(). */
export function onRoute(fn) {
  routeHooks.push(fn);
  return function () { var i = routeHooks.indexOf(fn); if (i !== -1) routeHooks.splice(i, 1); };
}

export function currentView() { return current; }
export function currentRouteParams() { return currentParams; }

export function hasView(id) {
  return VIEWS.indexOf(id) !== -1 || (typeof id === 'string' && id.indexOf(PAGE) === 0 && !!pageHandler);
}

/** The routed views, in order: [{ id, label, title }]. */
export function listViews() {
  return VIEWS.map(function (id) { return { id: id, label: LABELS[id] || id, title: TITLES[id] || id }; });
}

export function viewTitle(id) { return TITLES[id] || null; }

/**
 * A view from a plugin (or a core page such as Pluginy). Its section must be
 * in #views by the time it is routed to. Registering it again updates the
 * names. If the page was opened on this view's hash, it opens now.
 */
export function registerView(id, opts) {
  if (!id || typeof id !== 'string') return;
  opts = opts || {};
  if (VIEWS.indexOf(id) === -1) VIEWS.push(id);
  if (opts.title) TITLES[id] = String(opts.title);
  else if (!TITLES[id]) TITLES[id] = opts.label ? String(opts.label) : id;
  if (opts.label) LABELS[id] = String(opts.label);
  else if (!LABELS[id]) LABELS[id] = TITLES[id].toLowerCase();
  if (started && pending && pending.view === id && pending.seq === seq) {
    var p = pending; pending = null;
    go(p.view, p.params);
  }
}

/** A plugin went away: its view is no longer routable. Showing it? Back to main. */
export function unregisterView(id) {
  var i = VIEWS.indexOf(id);
  if (i === -1) return;
  VIEWS.splice(i, 1);
  if (current === id) go('main');
}

/**
 * The layout host (core/layout.js) routes `#page/<id>`.
 * fn(pageId, params) runs on every entry to a page and says what to show:
 *   a string        — the data-view of the section that hosts the page,
 *   { view, title, label } — the same, plus the header's names for it,
 *   false           — no such page (the router falls back to main),
 *   anything else   — `section[data-view="page"]`.
 * Leaving a page fires onLeave('page/<id>') and the onRoute hooks.
 */
export function setPageHandler(fn) {
  pageHandler = typeof fn === 'function' ? fn : null;
  if (started && pageHandler && pending && pending.view.indexOf(PAGE) === 0 && pending.seq === seq) {
    var p = pending; pending = null;
    go(p.view, p.params);
  }
}

function parseHash(hash) {
  var h = String(hash || '').replace(/^#/, '');
  if (!h) return { view: '', params: {} };
  try { h = decodeURIComponent(h); } catch (e) { /* keep it raw */ }
  if (h.indexOf(PAGE) === 0) return { view: h, params: {} };
  var slash = h.indexOf('/');
  if (slash === -1) return { view: h, params: {} };
  return { view: h.slice(0, slash), params: { path: h.slice(slash + 1) } };
}

function hashOf(view, params) {
  return view + (params && params.path ? '/' + params.path : '');
}

function runHooks(list, arg, what) {
  for (var i = 0; i < list.length; i++) {
    try { list[i](arg); } catch (e) { console.error('[kacey] ' + what + ' failed', e); }
  }
}

/**
 * Show a view. `params` reach its onEnter hooks; `params.path` is kept in the
 * hash (`#view/<path>`). `params.sub`: the path is a page of its own (a plugin
 * in Pluginy), so the phone's arrow leads back from it to where you were in the
 * same view. 'page/<id>' routes to a layout page.
 */
export function go(view, params) {
  view = typeof view === 'string' && view ? view : 'main';
  params = params && typeof params === 'object' ? params : {};

  /* What is actually shown, and what the header says. */
  var show = view, label = null, title = null;
  if (view.indexOf(PAGE) === 0) {
    var r = null;
    if (pageHandler) {
      try { r = pageHandler(view.slice(PAGE.length), params); }
      catch (e) { console.error('[kacey] page handler failed', e); r = false; }
    }
    if (!pageHandler || r === false) {
      // No layout host yet: open the page when it registers (setPageHandler).
      if (!pageHandler) pending = { view: view, params: params, seq: seq + 1 };
      view = 'main'; show = 'main'; params = {};
    } else if (typeof r === 'string') show = r;
    else if (r && typeof r === 'object') { show = r.view || 'page'; label = r.label || null; title = r.title || null; }
    else show = 'page';
  } else if (VIEWS.indexOf(view) === -1) {
    // Maybe a plugin view that has not registered yet: remember it.
    pending = { view: view, params: params, seq: seq + 1 };
    view = 'main'; show = 'main'; params = {};
  }

  seq++;
  if (pending && pending.seq !== seq) pending = null;

  /* The phone's back arrow: pages off the tab bar remember where you came from. */
  if (isTab(view)) trail = [];
  else if (!goingBack && started && (current !== view || (params.sub && params.path !== currentParams.path)) && trail[trail.length - 1] !== hashOf(current, currentParams)) trail.push(hashOf(current, currentParams));

  var left = current;
  var leftParams = currentParams;
  current = view;
  currentParams = params;
  if (left !== view) runHooks(leaveHooks[left] || [], undefined, 'view leave hook');
  clearToast();
  closeSheet();
  // The phone stylesheet keys a few things off the view (the toast's height
  // above the composer, the tab bar in the full-screen views).
  document.body.setAttribute('data-view', show);
  if (view.indexOf(PAGE) === 0) document.body.setAttribute('data-page', view.slice(PAGE.length));
  else document.body.removeAttribute('data-page');

  var nodes = document.querySelectorAll('.view[data-view]');
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].hidden = nodes[i].getAttribute('data-view') !== show;
  }
  var labelEl = $('viewLabel');
  if (labelEl) labelEl.textContent = label || LABELS[view] || (title ? title.toLowerCase() : view);
  var titleEl = $('viewTitle');
  if (titleEl) titleEl.textContent = title || TITLES[view] || 'Kacey';

  var want = hashOf(view, params);
  if (location.hash.slice(1) !== want) {
    try { history.replaceState(null, '', '#' + want); } catch (e) { /* file:// */ }
  }

  paintTabs(view);

  runHooks(enterHooks[view] || [], params, 'view hook');
  for (var h = 0; h < routeHooks.length; h++) {
    try { routeHooks[h](view, params, left, leftParams); } catch (e) { console.error('[kacey] route hook failed', e); }
  }
}

var trail = [], goingBack = false;

function isTab(view) { return !!document.querySelector('.tab[data-tab="' + String(view).replace(/["\\]/g, '') + '"]'); }

/** Back from a page that is not on the tab bar: where you came from, or Víc. */
export function back() {
  var to = parseHash(trail.pop() || 'more');
  goingBack = true;
  try { go(to.view, to.params); } finally { goingBack = false; }
}

/* The tab bar mirrors the router rather than holding its own state. Views
   reachable only from "Víc" light no tab, which is honest — none of the five
   is where you are. */
/* A page that belongs to a tab without being one: its tab stays lit, the arrow leads back. */
var UNDER = { history: 'main', library: 'journal', task: 'tasks' };

function paintTabs(view) {
  var tabs = document.querySelectorAll('.tab[data-tab]');
  var onTab = false;
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].getAttribute('data-tab') === view) { tabs[i].setAttribute('aria-current', 'true'); onTab = true; }
    else tabs[i].removeAttribute('aria-current');
  }
  document.body.toggleAttribute('data-sub', !onTab);     // a page with a way back (phone)
  if (UNDER[view]) {
    var over = document.querySelector('.tab[data-tab="' + UNDER[view] + '"]');
    if (over) { over.setAttribute('aria-current', 'true'); onTab = true; }
    if (!document.querySelector('.sidenav [data-go="' + view + '"]')) view = UNDER[view];
  }
  // A view reached from "Víc" lights the Víc tab: that is where you are.
  var more = $('tabMore');
  if (more && !onTab) more.setAttribute('aria-current', 'true');
  var rows = document.querySelectorAll('.morelist__row[data-tab]');
  for (var r = 0; r < rows.length; r++) {
    if (rows[r].getAttribute('data-tab') === view) rows[r].setAttribute('aria-current', 'true');
    else rows[r].removeAttribute('aria-current');
  }
  // The desktop sidebar and the header's Nastavení gear, the same way.
  var items = document.querySelectorAll('.sidenav [data-go], #controllerBtn, #lightChip');
  for (var j = 0; j < items.length; j++) {
    var target = items[j].id === 'controllerBtn' ? 'controller' : items[j].getAttribute('data-go');
    if (target === view) items[j].setAttribute('aria-current', 'page');
    else items[j].removeAttribute('aria-current');
  }
}

/** Repaint the current item after the nav was regenerated (ui/sidenav.js). */
export function repaintNav() { paintTabs(current); }

export function initRouter() {
  /* One delegated listener for every [data-go] in the document, so a view can
     add navigation buttons without wiring anything. */
  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('[data-go]');
    if (!btn) return;
    ev.preventDefault();
    var p = parseHash(btn.getAttribute('data-go'));
    go(p.view, p.params);
  });

  var backBtn = $('backBtn');
  if (backBtn) backBtn.addEventListener('click', back);

  var ctrl = $('controllerBtn');
  if (ctrl) ctrl.addEventListener('click', function () {
    go(current === 'controller' ? 'main' : 'controller');
  });

  window.addEventListener('hashchange', function () {
    var want = location.hash.slice(1);
    if (want && want !== hashOf(current, currentParams)) {
      var p = parseHash(want);
      go(p.view, p.params);
    }
  });

  started = true;
  var initial = parseHash(location.hash);
  go(initial.view || 'main', initial.params);
}
