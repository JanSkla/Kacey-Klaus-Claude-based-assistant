/* =========================================================================
   The desktop sidebar's badges.

   The sidebar itself is markup (index.html, `nav.sidenav`) and router.js
   marks the current item; this keeps the small numbers beside two of them:
   the date on Kalendář, the open tasks for today on Úkoly.

   The header's lights chip is the lights plugin's (plugins/lights).

   The nav lists the plugin views whose manifest gives them a `nav` entry
   (registry in core/plugins.js), the layout pages (core/layout.js;
   `#page/<id>`), Pluginy and Nastavení. All of it is generated, into the
   sidebar and into the phone's page Víc, in the same groups (GROUPS), and
   regenerated whenever the plugins or the pages change: a plugin that is off
   is not there. nav = { order, icon, group, label?, badge?, primary? }.
   A view whose nav entry says `primary: true` (v2.0 addition) is a big item
   instead: in the sidebar's top group and on the phone's tab bar, placed by
   `order` among the static ones (their data-nav-order), with its `icon` and
   a badge the plugin sets with k.nav.badge(viewId, text) (Úkoly: the open
   tasks for today, plugins/tasks).
   ========================================================================= */

import { $ } from '../core/dom.js';
import * as store from '../core/store.js';
import { repaintNav } from './router.js';
import { el } from '../core/el.js';
import { icon } from '../core/icons.js';
import { registry, navBadges } from '../core/plugins.js';
import * as bus from '../core/bus.js';
import { today } from '../core/clock.js';


function paintBadges() {
  /* The calendar's day-of-month badge is the calendar plugin's (k.nav.badge). */
}

/* Plugin badges (k.nav.badge): every generated item of that view. */
function paintPluginBadges() {
  var nodes = document.querySelectorAll('[data-nav-badge]');
  for (var i = 0; i < nodes.length; i++) nodes[i].textContent = navBadges.get(nodes[i].getAttribute('data-nav-badge')) || '';
}

/* The menu's groups, in order. A plugin names one in its nav entry (group);
   one it does not name, or names wrong, goes under Další. An empty group is
   not drawn. */
var GROUPS = [
  { id: 'day', label: 'Ráno a noc' },
  { id: 'files', label: 'Soubory' },
  { id: 'home', label: 'Doma a venku' },
  { id: 'more', label: 'Další' },
  { id: 'kacey', label: 'Kacey' }
];

/** The menu heading a page is under (a registry.views entry), or null. */
export function navGroup(view) {
  var nav = view && view.meta && view.meta.nav;
  if (!nav || nav.primary) return null;
  return (GROUPS.filter(function (g) { return g.id === nav.group; })[0] || GROUPS.filter(function (g) { return g.id === 'more'; })[0]).label;
}

/* Insert `node` among the children of `host` that carry data-nav-order, by order. */
function placeByOrder(host, node, order, fallbackBefore) {
  var kids = host.querySelectorAll(':scope > [data-nav-order]');
  for (var i = 0; i < kids.length; i++) {
    if (kids[i] === node) continue;
    if (Number(kids[i].getAttribute('data-nav-order')) > order) { host.insertBefore(node, kids[i]); return; }
  }
  if (fallbackBefore && fallbackBefore.parentNode === host) host.insertBefore(node, fallbackBefore);
  else host.appendChild(node);
}

/* ---- generated entries ------------------------------------------------ */

var navPages = [];        // [{ id, title, icon, nav }] from the layout host

/** The layout host's pages, for the nav (core/layout.js, or the 'layout:pages' bus event). */
export function setNavPages(pages) {
  navPages = Array.isArray(pages) ? pages.filter(function (p) { return p && p.id && p.nav !== false; }) : [];
  renderNav();
}

/* [{ go, label, order, group, icon }]: layout pages first (their own order), then
   plugin views by nav.order, then the core's own two. */
function generated() {
  var out = [
    { go: 'plugins', label: 'Pluginy', order: 9000, kind: 'core', group: 'kacey', icon: 'plug' },
    { go: 'controller', label: 'Nastavení', order: 9001, kind: 'core', group: 'kacey', icon: 'set' }
  ];
  navPages.forEach(function (p, i) {
    out.push({ go: 'page/' + p.id, label: p.title || p.id, order: -1000 + i, kind: 'page', group: 'kacey', icon: 'rect' });
  });
  registry.views.forEach(function (v) {
    var nav = v.meta && v.meta.nav;
    if (!nav) return;                                     // views without a nav entry stay off the nav
    if (v.id.indexOf('@candidate') !== -1) return;        // candidates are reached from Pluginy
    out.push({
      go: v.id, label: nav.label || v.title || v.id, order: Number(nav.order) || 0, kind: 'view', primary: !!nav.primary, icon: nav.icon || null,
      group: GROUPS.some(function (g) { return g.id === nav.group; }) ? nav.group : 'more'
    });
  });
  out.sort(function (a, b) { return a.order - b.order; });
  return out;
}

function clearGenerated(host) {
  var old = host.querySelectorAll('[data-nav-gen]');
  for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
}

/* One host's groups: a small heading, then its items. */
function drawGroups(host, items, head, make) {
  clearGenerated(host);
  GROUPS.forEach(function (g) {
    var mine = items.filter(function (it) { return it.group === g.id; });
    if (!mine.length) return;
    host.appendChild(el(head, { 'data-nav-gen': 'head' }, g.label));
    mine.forEach(function (it) { host.appendChild(make(it)); });
  });
}

function sideItem(it) {
  return el('button.sidenav__item', { type: 'button', 'data-go': it.go, 'data-nav-gen': it.kind }, [
    icon(it.icon), el('span.sidenav__label', it.label), el('span.sidenav__badge', { 'data-nav-badge': it.go })
  ]);
}

function moreRow(it) {
  return el('button.morelist__row', { type: 'button', 'data-go': it.go, 'data-tab': it.go, 'data-nav-gen': it.kind }, [
    icon(it.icon), el('span.morelist__label', it.label), el('span.morelist__meta', { 'data-nav-badge': it.go })
  ]);
}

export function renderNav() {
  var items = generated();

  var primary = items.filter(function (it) { return it.primary; });
  items = items.filter(function (it) { return !it.primary; });

  var top = document.querySelector('.sidenav .sidenav__group:not(.sidenav__group--more)');
  if (top) {
    clearGenerated(top);
    primary.forEach(function (it) {
      var node = sideItem(it);
      node.classList.add('sidenav__item--big');
      node.setAttribute('data-nav-order', String(it.order));
      placeByOrder(top, node, it.order);
    });
  }
  var tabbar = document.querySelector('.tabbar');
  if (tabbar) {
    clearGenerated(tabbar);
    primary.forEach(function (it) {
      var tab = el('button.tab', { type: 'button', 'data-go': it.go, 'data-tab': it.go, 'data-nav-gen': 'view', 'data-nav-order': String(it.order) }, [
        icon(it.icon), el('span', it.label)
      ]);
      placeByOrder(tabbar, tab, it.order, $('tabMore'));
    });
  }

  var side = document.querySelector('.sidenav .sidenav__group--more');
  if (side) drawGroups(side, items, 'h2.sidenav__head', sideItem);

  var more = document.querySelector('.view[data-view="more"] .morelist');
  if (more) drawGroups(more, items, 'h2.morelist__head', moreRow);

  paintPluginBadges();
  repaintNav();
}

/* The pages this device's layout has, until the layout host says otherwise. */
function loadPages() {
  import('../core/layout.js')
    .then(function (m) { return typeof m.deviceRole === 'function' ? m.deviceRole() : null; })
    .catch(function () { return null; })
    .then(function (role) {
      if (!role) role = window.matchMedia('(max-width: 760px)').matches ? 'phone' : 'desktop';
      return fetch('/api/layouts/' + encodeURIComponent(role), { cache: 'no-store' });
    })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (d && d.ok && d.layout && Array.isArray(d.layout.pages) && !navPages.length) setNavPages(d.layout.pages);
    })
    .catch(function () { /* no skeleton on this server: the static nav is the nav */ });
}

export function initSidenav() {
  renderNav();
  bus.on('plugins:changed', renderNav);
  bus.on('nav:badge', paintPluginBadges);
  bus.on('layout:pages', setNavPages);
  // core/layout.js announces its pages as a DOM event (and onPagesChange).
  window.addEventListener('kacey:layout-pages', function (ev) { setNavPages(ev.detail); });
  loadPages();

  paintBadges();
  store.onChange(paintBadges);
  setInterval(paintBadges, 60000);
  bus.on('clock', paintBadges);      // back from the background: the timer above slept

}
