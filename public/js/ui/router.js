/* =========================================================================
   The router: which view is showing.

   Eleven views, one at a time, all of them already in the document. Switching is
   a `hidden` flip rather than a render, because the chat log, the composer and
   the microphone have to survive a trip to the calendar and back.

   Views announce themselves on a hash so a reload lands where you were, and so
   the back button does the obvious thing.
   ========================================================================= */

import { $ } from '../core/dom.js';
import { clear as clearToast } from './toast.js';
import { closeSheet } from './psheet.js';

var VIEWS = ['main', 'tasks', 'journal', 'library', 'gallery', 'boards', 'board', 'storage', 'calendar', 'brief', 'timer', 'lights', 'controller', 'task', 'focus',
  'watch', 'morning', 'proposals', 'rules', 'upgrade'];

var LABELS = {
  main: 'main', tasks: 'úkoly', journal: 'deník', library: 'knihovna deníku', gallery: 'galerie',
  boards: 'whiteboardy', board: 'whiteboard', storage: 'úložiště',
  calendar: 'kalendář', brief: 'ranní brief', timer: 'časovače', lights: 'světla',
  controller: 'controller', task: 'úkol probíhá', focus: 'focus', watch: 'hlídač zpráv',
  morning: 'ráno', proposals: 'návrhy', rules: 'pravidla', upgrade: 'porovnání verzí'
};

/* What the phone header says. The desktop header keeps the small label on the
   right; a phone has room for one word, so it is the view's name. */
var TITLES = {
  main: 'Kacey', tasks: 'Úkoly', journal: 'Deník', library: 'Knihovna deníku', gallery: 'Galerie',
  boards: 'Whiteboardy', board: 'Whiteboard', storage: 'Úložiště',
  calendar: 'Kalendář', brief: 'Ranní brief', timer: 'Časovače', lights: 'Světla',
  controller: 'Controller', task: 'Úkol', focus: 'Focus', watch: 'Hlídač zpráv',
  morning: 'Ráno', proposals: 'Návrhy', rules: 'Pravidla', upgrade: 'Porovnání'
};

var current = 'main';
var enterHooks = {};
var leaveHooks = {};

export function onEnter(view, fn) {
  (enterHooks[view] || (enterHooks[view] = [])).push(fn);
}

/* Leaving a view: the whiteboard saves and stops telling Kacey it is on screen. */
export function onLeave(view, fn) {
  (leaveHooks[view] || (leaveHooks[view] = [])).push(fn);
}

export function currentView() { return current; }

export function go(view) {
  if (VIEWS.indexOf(view) === -1) view = 'main';
  var left = current;
  current = view;
  if (left !== view) {
    var bye = leaveHooks[left] || [];
    for (var b = 0; b < bye.length; b++) {
      try { bye[b](); } catch (e) { console.error('[kacey] view leave hook failed', e); }
    }
  }
  clearToast();
  closeSheet();
  // The phone stylesheet keys a few things off the view (the toast's height
  // above the composer, the tab bar in the full-screen views).
  document.body.setAttribute('data-view', view);

  var nodes = document.querySelectorAll('.view');
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].hidden = nodes[i].getAttribute('data-view') !== view;
  }
  var label = $('viewLabel');
  if (label) label.textContent = LABELS[view] || view;
  var title = $('viewTitle');
  if (title) title.textContent = TITLES[view] || 'Kacey';

  if (location.hash.slice(1) !== view) {
    try { history.replaceState(null, '', '#' + view); } catch (e) { /* file:// */ }
  }

  paintTabs(view);

  var hooks = enterHooks[view] || [];
  for (var h = 0; h < hooks.length; h++) {
    try { hooks[h](); } catch (e) { console.error('[kacey] view hook failed', e); }
  }
}

/* The tab bar mirrors the router rather than holding its own state. Views
   reachable only from "Víc" light no tab, which is honest — none of the five
   is where you are. */
function paintTabs(view) {
  var tabs = document.querySelectorAll('.tab[data-tab]');
  var onTab = false;
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].getAttribute('data-tab') === view) { tabs[i].setAttribute('aria-current', 'true'); onTab = true; }
    else tabs[i].removeAttribute('aria-current');
  }
  // A view reached from "Víc" lights the Víc tab: that is where you are.
  var more = $('tabMore');
  if (more) { if (onTab) more.removeAttribute('aria-current'); else more.setAttribute('aria-current', 'true'); }
  var rows = document.querySelectorAll('.morelist__row[data-tab]');
  for (var r = 0; r < rows.length; r++) {
    if (rows[r].getAttribute('data-tab') === view) rows[r].setAttribute('aria-current', 'true');
    else rows[r].removeAttribute('aria-current');
  }
  // The desktop sidebar and the header's Controller gear, the same way.
  var items = document.querySelectorAll('.sidenav [data-go], #controllerBtn, #lightChip');
  for (var j = 0; j < items.length; j++) {
    var target = items[j].id === 'controllerBtn' ? 'controller' : items[j].getAttribute('data-go');
    if (target === view) items[j].setAttribute('aria-current', 'page');
    else items[j].removeAttribute('aria-current');
  }
}

function openMore(open) {
  var sheet = $('moreSheet'), button = $('tabMore');
  if (!sheet) return;
  sheet.hidden = !open;
  if (button) button.setAttribute('aria-expanded', String(open));
  // The open sheet lights its tab; closing it gives the light back to the view's own.
  if (open && button) button.setAttribute('aria-current', 'true');
  else paintTabs(current);
}

export function initRouter() {
  /* One delegated listener for every [data-go] in the document, so a view can
     add navigation buttons without wiring anything. */
  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('[data-go]');
    if (!btn) return;
    ev.preventDefault();
    go(btn.getAttribute('data-go'));
  });

  var more = $('tabMore');
  if (more) more.addEventListener('click', function () { openMore($('moreSheet').hidden); });
  var moreClose = $('moreClose');
  if (moreClose) moreClose.addEventListener('click', function () { openMore(false); });
  var moreSheet = $('moreSheet');
  if (moreSheet) {
    moreSheet.addEventListener('click', function (ev) { if (ev.target === moreSheet) openMore(false); });
    // Any destination inside it closes it on the way out.
    moreSheet.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('[data-go]')) openMore(false);
    });
  }

  var ctrl = $('controllerBtn');
  if (ctrl) ctrl.addEventListener('click', function () {
    go(current === 'controller' ? 'main' : 'controller');
  });

  window.addEventListener('hashchange', function () {
    var want = location.hash.slice(1);
    if (want && want !== current) go(want);
  });

  var initial = location.hash.slice(1);
  go(VIEWS.indexOf(initial) === -1 ? 'main' : initial);
}
