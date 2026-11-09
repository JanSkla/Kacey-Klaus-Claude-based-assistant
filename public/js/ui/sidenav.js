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
   ========================================================================= */

import { $ } from '../core/dom.js';
import * as store from '../core/store.js';
import { bucketOf } from '../core/due.js';
import { onEnter, repaintNav } from './router.js';
import { el } from '../core/el.js';
import { registry } from '../core/plugins.js';
import * as bus from '../core/bus.js';
import { today } from '../core/clock.js';

var LIGHTS_POLL_MS = 30000;

function paintBadges() {
  var cal = $('navBadgeCal');
  if (cal) cal.textContent = String(Number(today().slice(8)));   // the logical day, like the calendar
  var open = (store.data.tasks || []).filter(function (t) {
    var b = bucketOf(t);
    return !t.done && (b === 'today' || b === 'overdue');
  }).length;
  var badge = $('navBadgeTasks');
  if (badge) badge.textContent = open ? String(open) : '';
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
    out.push({ go: v.id, label: v.title || v.id, order: Number(nav.order) || 0, kind: 'view' });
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

  var side = document.querySelector('.sidenav .sidenav__group--more');
  if (side) {
    clearGenerated(side);
    var sideEnd = ensurePluginsEntry(side, function () {
      return el('button.sidenav__item', { type: 'button', 'data-go': 'plugins' }, 'Pluginy');
    });
    items.forEach(function (it) {
      side.insertBefore(el('button.sidenav__item', { type: 'button', 'data-go': it.go, 'data-nav-gen': it.kind }, it.label), sideEnd);
    });
  }

  var more = document.querySelector('#moreSheet .morelist');
  if (more) {
    clearGenerated(more);
    var moreEnd = ensurePluginsEntry(more, function () {
      return el('button.morelist__row', { type: 'button', 'data-go': 'plugins', 'data-tab': 'plugins' }, 'Pluginy');
    });
    items.forEach(function (it) {
      more.insertBefore(el('button.morelist__row', { type: 'button', 'data-go': it.go, 'data-tab': it.go, 'data-nav-gen': it.kind }, it.label), moreEnd);
    });
  }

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
  bus.on('layout:pages', setNavPages);
  // core/layout.js announces its pages as a DOM event (and onPagesChange).
  window.addEventListener('kacey:layout-pages', function (ev) { setNavPages(ev.detail); });
  loadPages();

  paintBadges();
  // A task ticked off changes the count; the lights source switched off hides the chip.
  store.onChange(function () { paintBadges(); if (!lightsEnabled()) paintLights(null); });
  setInterval(paintBadges, 60000);
  bus.on('clock', paintBadges);      // back from the background: the timer above slept

  loadLights();
  setInterval(function () { if (!document.hidden) loadLights(); }, LIGHTS_POLL_MS);
  onEnter('lights', loadLights);
  // Back from lightsd's page, the light has probably just changed.
  onEnter('main', loadLights);
}
