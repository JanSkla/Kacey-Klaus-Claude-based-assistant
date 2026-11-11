/* =========================================================================
   The desktop sidebar's badges and the header's lights chip.

   The sidebar itself is markup (index.html, `nav.sidenav`) and router.js
   marks the current item; this keeps the small numbers beside two of them:
   the date on Kalendář, the open tasks for today on Úkoly.

   The lights chip shows what the room light is doing, from GET
   /api/lights/state — Kacey reads lightsd there and never writes to it. The
   chip itself is a [data-go="lights"] button: changing the light happens in
   lightsd's own page, framed by the Lights view. When lightsd does not answer
   (or the source is switched off in the Controller), the chip hides.

   Kacey 2: the nav also lists what is not in the markup — plugin views whose
   manifest gives them a `nav` entry (registry in core/plugins.js), the layout
   pages (core/layout.js; `#page/<id>`), and Pluginy. They are generated into
   the sidebar's DALŠÍ group and the phone's Víc sheet, after the static
   items, and regenerated whenever the plugins or the pages change.
   A view whose nav entry says `primary: true` (v2.0 addition) is a big item
   instead: in the sidebar's top group and on the phone's tab bar, placed by
   `order` among the static ones (their data-nav-order), with its `icon` and
   a badge the plugin sets with k.nav.badge(viewId, text) (Úkoly: the open
   tasks for today, plugins/tasks).
   ========================================================================= */

import { $ } from '../core/dom.js';
import * as store from '../core/store.js';
import { onEnter, repaintNav } from './router.js';
import { el } from '../core/el.js';
import { registry, navBadges } from '../core/plugins.js';
import * as bus from '../core/bus.js';
import { today } from '../core/clock.js';

var LIGHTS_POLL_MS = 30000;

function paintBadges() {
  /* The calendar's day-of-month badge is the calendar plugin's (k.nav.badge). */
}

/* Plugin badges (k.nav.badge): every generated item of that view. */
function paintPluginBadges() {
  var nodes = document.querySelectorAll('[data-nav-badge]');
  for (var i = 0; i < nodes.length; i++) nodes[i].textContent = navBadges.get(nodes[i].getAttribute('data-nav-badge')) || '';
}

/* Icons for primary nav items, by the manifest's icon name (DESIGN.md: 20/22px, stroke 1.6). */
var ICONS = {
  check: 'M4 7h4v4H4zM4 14h4v4H4zM11 9h9M11 16h9',
  book: 'M6 4h11a1 1 0 0 1 1 1v15H6zM6 4a2 2 0 0 0-2 2v14h2'
};
function navIcon(name, size) {
  var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  if (size) { svg.setAttribute('width', size); svg.setAttribute('height', size); }
  svg.setAttribute('aria-hidden', 'true');
  var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] || 'M5 5h14v14H5z');
  svg.appendChild(path);
  return svg;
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

function lightsEnabled() {
  return ((store.data.settings || {}).sources || {}).lights !== false;
}

function paintLights(st) {
  var chip = $('lightChip');
  if (!chip) return;
  if (!st || !st.ok || !st.known || !lightsEnabled()) { chip.hidden = true; return; }
  chip.hidden = false;
  chip.classList.toggle('is-on', !!st.on);
  var mode = st.mode === 'white' ? 'bílá' : st.mode ? 'barva' : '';
  $('lightChipLabel').textContent = st.on ? st.brightness + ' %' + (mode ? ' · ' + mode : '') : 'vypnuto';
  // The phone's chip says only the brightness (Kacey Phone).
  if ($('lightChipShort')) $('lightChipShort').textContent = st.on ? st.brightness + ' %' : 'vyp.';
  chip.setAttribute('aria-label', 'Světla · ' + (st.on ? st.brightness + ' %' + (mode ? ', ' + mode : '') : 'vypnuto'));
  $('lightChipSw').style.background = st.on && st.css ? st.css : '';
  chip.title = 'Světla — ' + (st.name || 'lampa') + ' · ' + (st.on ? st.brightness + ' %' : 'vypnuto') + ' · otevřít ovládání';
}

function loadLights() {
  if (!$('lightChip')) return;
  if (!lightsEnabled()) { paintLights(null); return; }
  fetch('/api/lights/state', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(paintLights)
    .catch(function () { paintLights(null); });
}

/* ---- generated entries ------------------------------------------------ */

var navPages = [];        // [{ id, title, icon, nav }] from the layout host

/** The layout host's pages, for the nav (core/layout.js, or the 'layout:pages' bus event). */
export function setNavPages(pages) {
  navPages = Array.isArray(pages) ? pages.filter(function (p) { return p && p.id && p.nav !== false; }) : [];
  renderNav();
}

/* [{ go, label, order }]: layout pages first (their own order), then plugin views by nav.order. */
function generated() {
  var out = [];
  navPages.forEach(function (p, i) {
    out.push({ go: 'page/' + p.id, label: p.title || p.id, order: -1000 + i, kind: 'page' });
  });
  registry.views.forEach(function (v) {
    var nav = v.meta && v.meta.nav;
    if (!nav) return;                                     // views without a nav entry stay off the nav
    if (v.id.indexOf('@candidate') !== -1) return;        // candidates are reached from Pluginy
    out.push({ go: v.id, label: v.title || v.id, order: Number(nav.order) || 0, kind: 'view', primary: !!nav.primary, icon: nav.icon || null });
  });
  out.sort(function (a, b) { return a.order - b.order; });
  return out;
}

function clearGenerated(host) {
  var old = host.querySelectorAll('[data-nav-gen]');
  for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
}

/* The generic Pluginy entry, made once, after the static items. */
function ensurePluginsEntry(host, make) {
  var existing = host.querySelector('[data-go="plugins"]');
  if (existing) return existing;
  var node = make();
  host.appendChild(node);
  return node;
}

export function renderNav() {
  var items = generated();

  var primary = items.filter(function (it) { return it.primary; });
  items = items.filter(function (it) { return !it.primary; });

  var top = document.querySelector('.sidenav .sidenav__group:not(.sidenav__group--more)');
  if (top) {
    clearGenerated(top);
    primary.forEach(function (it) {
      var node = el('button.sidenav__item.sidenav__item--big', { type: 'button', 'data-go': it.go, 'data-nav-gen': 'view', 'data-nav-order': String(it.order) }, [
        el('span.sidenav__label', it.label),
        el('span.sidenav__badge', { 'data-nav-badge': it.go })
      ]);
      node.insertBefore(navIcon(it.icon, 20), node.firstChild);
      placeByOrder(top, node, it.order);
    });
  }
  var tabbar = document.querySelector('.tabbar');
  if (tabbar) {
    clearGenerated(tabbar);
    primary.forEach(function (it) {
      var tab = el('button.tab', { type: 'button', 'data-go': it.go, 'data-tab': it.go, 'data-nav-gen': 'view', 'data-nav-order': String(it.order) }, [
        el('span', it.label)
      ]);
      tab.insertBefore(navIcon(it.icon), tab.firstChild);
      placeByOrder(tabbar, tab, it.order, $('tabMore'));
    });
  }

  var side = document.querySelector('.sidenav .sidenav__group--more');
  if (side) {
    clearGenerated(side);
    var sideEnd = ensurePluginsEntry(side, function () {
      return el('button.sidenav__item', { type: 'button', 'data-go': 'plugins' }, 'Pluginy');
    });
    items.forEach(function (it) {
      /* v2.0 addition (plugin gallery): a smaller item carries k.nav.badge too (Kacey 1: navBadgeGallery). */
      side.insertBefore(el('button.sidenav__item', { type: 'button', 'data-go': it.go, 'data-nav-gen': it.kind }, [
        it.label, el('span.sidenav__badge', { 'data-nav-badge': it.go })
      ]), sideEnd);
    });
  }

  var more = document.querySelector('#moreSheet .morelist');
  if (more) {
    clearGenerated(more);
    var moreEnd = ensurePluginsEntry(more, function () {
      return el('button.morelist__row', { type: 'button', 'data-go': 'plugins', 'data-tab': 'plugins' }, 'Pluginy');
    });
    items.forEach(function (it) {
      more.insertBefore(el('button.morelist__row', { type: 'button', 'data-go': it.go, 'data-tab': it.go, 'data-nav-gen': it.kind }, [
        it.label + ' ', el('span.morelist__meta', { 'data-nav-badge': it.go })
      ]), moreEnd);
    });
  }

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
  // The lights source switched off hides the chip.
  store.onChange(function () { paintBadges(); if (!lightsEnabled()) paintLights(null); });
  setInterval(paintBadges, 60000);
  bus.on('clock', paintBadges);      // back from the background: the timer above slept

  loadLights();
  setInterval(function () { if (!document.hidden) loadLights(); }, LIGHTS_POLL_MS);
  onEnter('lights', loadLights);
  // Back from lightsd's page, the light has probably just changed.
  onEnter('main', loadLights);
}
