/* =========================================================================
   Pluginy — the plugin shop (Kacey 2, SKELETON-API.md §2 "shop", §3, §6, §7).

   One grid of squares, a plugin each: its picture, its name and a small square
   that is full when it is on. There is no second list. The chosen one is on the
   left (the phone: a page of its own, #plugins/<id>): its film, one line, three
   things it does, one button, what turns on with it, what it may do. The texts,
   the film and the picture come with the plugin (manifest "shop", the folder
   shop/); a plugin without them stands there with its icon.

   "Nastavení a podrobnosti" is a window: the plugin's settings, the tools it
   gives Kacey (each can be taken away), its data and health, and folded under
   them everything it declares next to what it actually registered. Exportovat
   downloads a .kpz; Odinstalovat is only for plugins that did not ship with
   Kacey.

   "Přidat vlastní" takes a .kpz (installed disabled; the page says what it wants
   and the owner allows it) or a sentence for Kacey, who builds it (the plugin
   self-build; what she is building has a tile too, client service builds.v1).

   Turning a plugin on turns on what it needs (the server's cascade; the page says
   so beforehand). Turning one off that others depend on is refused by the server
   (409); the page then asks whether to turn them off too. The base (manifest
   "core") has no switch.

   A new installation opens here with "Co má Kacey umět?" (system.firstChoice,
   POST /api/plugins/choose), once.

   The restart notice is global: whenever GET /api/system lists something
   that only applies after a restart, it offers "Restartovat Kacey"
   (POST /api/system/restart), waits for /api/health to come back, and reloads.
   Others raise it with showRestartBanner(reasons).

   The page's section is built here (index.html need not have it), and its
   stylesheet is css/plugins.css, linked here if the shell has not.
   ========================================================================= */

import { el, fill } from '../core/el.js';
import * as bus from '../core/bus.js';
import { registerView, onEnter, onLeave, currentView, go } from '../ui/router.js';
import { onTheme, themeInfo } from '../ui/theme.js';
import { say } from '../ui/toast.js';
import { reduceMotion } from '../core/dom.js';
import { KIOSK, EMBED } from '../core/state.js';
import { registry, loadPlugins, openModal, confirmSheet, setViewNote, useService } from '../core/plugins.js';
import { submit, isOnline } from '../net/protocol.js';
import { isPhone } from '../ui/psheet.js';
import { navGroup } from '../ui/sidenav.js';
import * as ui from '../sdk/ui.js';

var MAX_KPZ = 20 * 1024 * 1024;

var root = null;          // the view's section
var sideEl = null;        // the chosen plugin, or Přidat vlastní
var gridEl = null, footEl = null, countEl = null, chipsEl = null, findEl = null;
var firstEl = null;       // "Co má Kacey umět?" over the whole page
var fileInput = null;
var plugins = [];
var building = [];        // new plugins Kacey is building: [{ pluginId, name, stage }]
var system = null;
var here = false;         // the page is on screen
var busy = Object.create(null);     // id -> true while a switch is in flight

/* What the left side shows: { kind: 'plugin', id } | { kind: 'add' } |
   { kind: 'review', plugin, review, file, fresh } | { kind: 'done', id }. */
var pane = { kind: 'plugin', id: null };
var cat = 'all', query = '', wish = '';
var picked = null;        // the first choice: { id: true }

var CATS = [
  { value: 'all', label: 'Vše' }, { value: 'on', label: 'Zapnuté' },
  { value: 'day', label: 'Denní věci' }, { value: 'home', label: 'Noc a domov' },
  { value: 'files', label: 'Soubory a zprávy' }, { value: 'self', label: 'Kacey sama' }
];
/* The first choice suggests these; the plugin that builds plugins is not asked about there. */
var FIRST = ['tasks', 'voice', 'weather', 'music'], NOT_FIRST = ['self-build'];

/* ---- small helpers ---------------------------------------------------- */

async function call(method, url, body, raw) {
  var init = { method: method, cache: 'no-store', headers: {} };
  if (raw) { init.body = raw; init.headers['Content-Type'] = 'application/zip'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  try {
    var res = await fetch(url, init);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { status: res.status, ok: res.ok && !(data && data.ok === false), data: data || {} };
  } catch (e) {
    return { status: 0, ok: false, data: { error: 'Jsi offline — zkusím to, až se připojím.' } };
  }
}

function pid(p) { return encodeURIComponent(p.id); }

/* The server's error without its own trailing full stop (we add one). */
function why(r) {
  return String((r.data && r.data.error) || 'chyba ' + r.status).replace(/[.\s]+$/, '');
}

/* A live list when it has entries, else the declared one (§6: declared + live). */
function pick(a, b) { return Array.isArray(a) && a.length ? a : b; }

function plural(n, one, few, many) {
  n = Number(n) || 0;
  return n === 1 ? one : (n >= 2 && n <= 4) ? few : many;
}
function count(n, one, few, many) { return (Number(n) || 0) + ' ' + plural(n, one, few, many); }

function bytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace('.', ',') + ' kB';
  return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
}

function nameOf(id) {
  for (var i = 0; i < plugins.length; i++) if (plugins[i].id === id) return plugins[i].name || id;
  return id;
}

var SOURCE = { bundled: 'součást Kacey', imported: 'importovaný', built: 'postavila ho Kacey' };

function ids(list) {
  return (list || []).map(function (x) { return x && typeof x === 'object' ? (x.id || x.name || JSON.stringify(x)) : x; });
}
function listOrDash(items) {
  items = (items || []).filter(function (x) { return x != null && x !== ''; });
  return items.length ? items.join(', ') : '—';
}

/* ---- the restart notice (global) --------------------------------------- */

var banner = null;
var dismissedKey = '';
var lastReasons = [];

function bannerEl() {
  if (banner) return banner;
  banner = el('div.rbanner.box', { role: 'status', hidden: true });
  document.body.appendChild(banner);
  return banner;
}

function paintBanner(title, lines, buttons) {
  fill(bannerEl(), [
    el('h2.box__head', title),
    el('div.rbanner__body', [
      lines.map(function (l) { return el('p.muted-3', l); }),
      buttons && buttons.length ? el('div.row', buttons) : null
    ])
  ]);
  banner.hidden = false;
}

function reasonsKey(reasons) {
  try { return JSON.stringify(reasons); } catch (e) { return String(reasons.length); }
}

function reasonLines(reasons) {
  return reasons.map(function (r) {
    return (r && r.plugin ? nameOf(r.plugin) : 'Kacey') + ': ' + String((r && r.reason) || 'změna');
  });
}

/**
 * The "applies after restart" notice. reasons: [{ plugin, reason }]; an empty
 * list hides it. "Později" hides it until the list changes; the page Pluginy
 * keeps Restartovat Kacey under the grid.
 */
export function showRestartBanner(reasons) {
  reasons = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
  lastReasons = reasons;
  var b = bannerEl();
  if (b.getAttribute('data-st') === 'busy') return;
  var key = reasonsKey(reasons);
  if (!reasons.length || key === dismissedKey) { b.hidden = true; return; }
  b.removeAttribute('data-st');
  paintBanner('Změny se projeví po restartu', reasonLines(reasons), [
    ui.button({ label: 'Restartovat Kacey', kind: 'accent', onClick: askRestart }),
    ui.button({ label: 'Později', onClick: function () { dismissedKey = key; b.hidden = true; } })
  ]);
}

function askRestart() {
  confirmSheet('Stránka se sama načte znovu, až bude Kacey zpátky.',
    { title: 'Restartovat Kacey', ok: 'Restartovat', cancel: 'Později', danger: true })
    .then(function (yes) { if (yes) restartKacey(); });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function health() {
  try {
    var r = await fetch('/api/health', { cache: 'no-store' });
    return r.ok;
  } catch (e) { return false; }
}

async function restartKacey() {
  var b = bannerEl();
  b.setAttribute('data-st', 'busy');
  paintBanner('Restartuji Kacey…', ['Stránka se sama načte znovu, až bude Kacey zpátky.']);

  var r = await call('POST', '/api/system/restart', {});
  if (!r.ok && r.status !== 0) {
    b.removeAttribute('data-st');
    paintBanner('Restart se nepovedl', [String(r.data.error || 'Server odpověděl ' + r.status + '.')], [
      ui.button({ label: 'Zkusit znovu', kind: 'accent', onClick: restartKacey }),
      ui.button({ label: 'Zavřít', onClick: function () { b.hidden = true; } })
    ]);
    return;
  }

  // Wait for it to go away (or 4 s), then for it to come back.
  var start = Date.now(), wentDown = false;
  while (Date.now() - start < 120000) {
    await sleep(1500);
    var up = await health();
    if (!up) { wentDown = true; continue; }
    if (wentDown || Date.now() - start > 4000) { location.reload(); return; }
  }
  b.removeAttribute('data-st');
  paintBanner('Kacey se zatím nevrátila', ['Zkontroluj službu kacey na kaceybody, pak stránku načti znovu.'],
    [ui.button({ label: 'Načíst znovu', kind: 'accent', onClick: function () { location.reload(); } })]);
}

async function checkSystem() {
  var r = await call('GET', '/api/system');
  if (!r.ok) return;
  system = r.data;
  showRestartBanner(r.data.restartRequired || []);
  return r.data;
}

/* ---- the grid ---------------------------------------------------------- */

function live() { return plugins.filter(function (p) { return !p.candidate; }); }
function byId(id) { return plugins.filter(function (p) { return p.id === id; })[0] || null; }
function nameFor(p) { return p.name || p.id; }
/* The version of a plugin that waits to be tried, next to the one that runs. */
function waiting(p) { return byId(p.id + '@candidate'); }
function broken(p) { return !p.candidate && (p.status === 'failed' || !!p.error); }
function shopOf(p) { return p.shop || { does: [] }; }

/** One line about it: its own, or the first clause of its description. */
function lineOf(p) {
  if (shopOf(p).line) return shopOf(p).line;
  var first = String(p.description || '').split(/[:;(]|\.\s|\.$/)[0].trim();
  return (first.length > 70 ? first.slice(0, 68).replace(/\s+\S*$/, '') + '…' : first) || SOURCE[p.source] || '';
}

function inOrder(a, b) {
  var x = shopOf(a).order, y = shopOf(b).order;
  if (x == null || y == null) { if (x !== y) return x == null ? 1 : -1; return nameFor(a).localeCompare(nameFor(b), 'cs'); }
  return x - y || nameFor(a).localeCompare(nameFor(b), 'cs');
}

/** Everything with a tile: the plugins, and the new ones that wait to be tried. */
function shown() {
  return plugins.filter(function (p) { return !p.candidate || !byId(p.candidateOf); }).sort(inOrder);
}

function plain(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

function fits(p) {
  if (cat === 'on' ? !p.enabled || p.candidate : cat !== 'all' && shopOf(p).category !== cat) return false;
  var q = plain(query.trim());
  return !q || plain([nameFor(p), lineOf(p), p.description].concat(shopOf(p).does || []).join(' ')).indexOf(q) !== -1;
}

async function refresh() {
  var r = await call('GET', '/api/plugins');
  if (!r.ok) {
    fill(sideEl, []);
    fill(gridEl, el('div.pgrid__none', ui.error({ text: r.status === 404
      ? 'Tahle verze serveru pluginy ještě nemá.'
      : String(r.data.error || 'Seznam pluginů se nenačetl.'), inline: true, onRetry: refresh })));
    return;
  }
  plugins = Array.isArray(r.data.plugins) ? r.data.plugins : [];
  if (r.data.system) {
    system = Object.assign({}, system || {}, r.data.system);
    showRestartBanner(r.data.system.restartRequired || []);
  }
  paint();
}

function paint() {
  if (!root) return;
  var mine = live(), on = mine.filter(function (p) { return p.enabled; }).length;
  setViewNote('plugins', on + ' z ' + mine.length + ' zapnuto');
  countEl.textContent = on + ' z ' + mine.length;
  var service = useService('builds.v1');
  building = service ? service.list().filter(function (b) {
    return b.isNew && ['queued', 'building', 'checking'].indexOf(b.stage) !== -1 && !byId(b.pluginId + '@candidate');
  }) : [];
  paintFirst();
  paintGrid();
  paintSide();
}

/* The day's picture or the evening's. */
function pic(set) { return set ? set[themeInfo().theme] || set.day : null; }

/** The square: the plugin's picture, or its icon on the main colour. */
function face(p, size) {
  var src = pic(shopOf(p).picture);
  return src ? el('img', { src: src, alt: '', draggable: 'false', decoding: 'async' })
    : el('span.pmark', { 'aria-hidden': 'true' }, ui.icon(p.icon || 'puzzle', size));
}

/** The moving picture. onFail: this browser cannot play it. */
function makeFilm(p, onFail) {
  var v = el('video', { src: pic(shopOf(p).film), poster: pic(shopOf(p).picture), preload: 'auto', playsinline: '', disablepictureinpicture: '', tabindex: '-1', 'aria-hidden': 'true' });
  v.muted = true; v.loop = true;
  v.addEventListener('error', function () { onFail(v); });
  return v;
}
function playFilm(v) { var r = v.play(); if (r && r.catch) r.catch(function () { /* taken away meanwhile, or not allowed: the picture stays */ }); }

/* A tile that has not changed keeps its node, so nothing flickers on a redraw. */
var tiles = new Map();
function tile(p) {
  var id = p.id, next = !p.candidate && waiting(p), bad = broken(p), on = !!p.enabled && !p.candidate;
  var bar = bad ? 'Nejede' : p.candidate ? 'Ke zkoušce' : next ? 'Nová verze' : '';
  var chosen = pane.kind !== 'add' && pane.kind !== 'review' && pane.id === id;
  var sig = JSON.stringify([nameFor(p), on, bar, busy[id], p.icon, pic(shopOf(p).picture), pic(shopOf(p).film)]);
  var old = tiles.get(id);
  if (!old || old.sig !== sig) {
    var square = el('span.ptile__pic', [face(p, 72), bar ? el('span.ptile__bar' + (bad ? '.is-err' : ''), bar) : null]);
    var node = el('button.ptile', {
      type: 'button', 'data-id': id, 'aria-busy': busy[id] ? 'true' : null,
      'aria-label': nameFor(p) + ', ' + (p.candidate ? 'čeká na zkoušku' : on ? 'zapnuto' : 'vypnuto') + (bar && !p.candidate ? ', ' + bar.toLowerCase() : ''),
      onclick: function () { open(id); }
    }, [square, el('span.ptile__foot', [el('i' + (on ? '.is-on' : ''), { 'aria-hidden': 'true' }), el('span', nameFor(p))])]);
    if (pic(shopOf(p).film)) previewOnHover(node, square, p);
    old = { sig: sig, node: node };
    tiles.set(id, old);
  }
  old.node.setAttribute('aria-pressed', String(chosen));
  return old.node;
}

/* With a mouse the tile itself shows how the plugin works. */
function previewOnHover(node, square, p) {
  var film = null, timer = 0;
  function stop() { clearTimeout(timer); if (film) { film.remove(); film = null; } }
  node.addEventListener('pointerenter', function (ev) {
    if (ev.pointerType !== 'mouse' || reduceMotion.matches || film) return;
    timer = setTimeout(function () {
      film = makeFilm(p, stop);
      square.insertBefore(film, square.children[1] || null);
      playFilm(film);
    }, 120);
  });
  node.addEventListener('pointerleave', stop);
}

function paintGrid() {
  // The tile that was pressed keeps the focus over the redraw.
  var at = document.activeElement, held = at && gridEl.contains(at) ? at.getAttribute('data-id') : null;
  var list = shown().filter(fits);
  var filtered = cat !== 'all' || !!query.trim();
  fill(gridEl, [
    list.map(tile),
    filtered ? null : building.map(function (b) {
      return el('button.ptile', { type: 'button', 'data-id': '+' + b.pluginId, 'aria-label': b.name + ', Kacey ho staví', onclick: function () { go('builds'); } }, [
        el('span.ptile__pic', el('span.pmark.pmark--build', { 'aria-hidden': 'true' }, ['Staví', el('br'), 'se'])), el('span.ptile__foot', el('span', b.name))
      ]);
    }),
    filtered && !list.length ? el('div.pgrid__none', [
      el('p', cat === 'on' && !query.trim() ? 'Zapnutý je jen základ.' : 'Takový plugin tu není. Kacey ho může postavit.'),
      el('div.row', [
        ui.button({ label: 'Postavit nový', onClick: function () { wish = query.trim() || wish; open('+add'); } }),
        ui.button({ label: 'Ukázat všechny', onClick: function () { cat = 'all'; query = findEl.value = ''; chipsEl.update({ value: cat }); paintGrid(); } })
      ])
    ]) : el('button.ptile', { type: 'button', 'data-id': '+add', 'aria-pressed': String(pane.kind === 'add'), onclick: function () { open('+add'); } }, [
      el('span.ptile__pic', el('span.pmark.pmark--add', { 'aria-hidden': 'true' }, ui.icon('plus', 48))), el('span.ptile__foot', el('span', 'Přidat vlastní'))
    ])
  ]);
  fill(footEl, [
    el('span', 'Základ běží vždy: chat, paměť, kalendář, nastavení'),
    system && system.version ? el('span', 'KC ' + system.version) : null,
    el('button.linkbtn', { type: 'button', onclick: askRestart }, 'Restartovat Kacey')
  ]);
  if (held) {
    var again = gridEl.querySelector('[data-id="' + CSS.escape(held) + '"]');
    if (again && document.activeElement !== again) again.focus({ preventScroll: true });
  }
}

/* Every choice is a place (#plugins/<id>): on the phone a page with a way back. */
function open(path) { go('plugins', path ? { path: path, sub: true } : {}); }

function enter(params) {
  var path = (params && params.path) || '';
  if (path === '+add') pane = { kind: 'add' };
  else if (path === '+review' || path === '+done') { if (pane.kind !== path.slice(1)) { path = ''; pane = { kind: 'plugin', id: null }; } }
  else if (path) pane = { kind: 'plugin', id: path };
  else if (pane.kind !== 'plugin') pane = { kind: 'plugin', id: null };
  root.setAttribute('data-pane', path ? 'side' : 'grid');
  if (!here) { here = true; refresh(); checkSystem(); }
  if (plugins.length) paint();
  if (path) root.scrollTop = 0;
}

/* ---- the chosen plugin -------------------------------------------------- */

/* The film with its pause button. The node is kept while the plugin (and the
   look) is the same, so turning it on does not start the film again. */
var film = { key: '', node: null };
function filmOf(p) {
  var src = pic(shopOf(p).film), key = p.id + ' ' + (src || pic(shopOf(p).picture) || p.icon);
  if (film.key === key) return film.node;
  dropFilm();
  var box;
  if (!src) box = el('div.pfilm', face(p, 120));
  else {
    var paused = reduceMotion.matches;
    var v = makeFilm(p, function () { box.replaceChildren(face(p, 120)); box.disabled = true; });
    box = el('button.pfilm', { type: 'button', onclick: function () { set(!paused); } }, [v, el('span.pfilm__play', { 'aria-hidden': 'true' }, ui.icon('play', 26))]);
    var set = function (stop) {
      paused = stop;
      box.setAttribute('aria-label', (stop ? 'Přehrát ukázku: ' : 'Zastavit ukázku: ') + nameFor(p));
      box.classList.toggle('is-paused', stop);
      if (stop) v.pause(); else playFilm(v);
    };
    v.addEventListener('canplay', function () { if (!paused && v.paused) playFilm(v); });
    set(paused);
  }
  film = { key: key, node: box };
  return box;
}
function dropFilm() {
  var v = film.node && film.node.querySelector('video');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
  film = { key: '', node: null };
}

/** The page a plugin opens: its first one in the menu, or its first one. */
function pageOf(id) {
  var mine = [];
  registry.views.forEach(function (v) { if (v.plugin === id && v.id.indexOf('@') === -1) mine.push(v); });
  return mine.filter(function (v) { return v.meta && v.meta.nav; })[0] || mine[0] || null;
}

function paintSide() {
  if (!sideEl) return;
  var at = document.activeElement, had = at && sideEl.contains(at) && at.getAttribute('data-act');
  if (pane.kind === 'add') { if (!sideEl.querySelector('.pdrop[data-build="' + canBuild() + '"]')) { dropFilm(); fill(sideEl, addPane()); } setTitle('Přidat vlastní'); return; }
  if (pane.kind === 'review') { fill(sideEl, reviewPane()); setTitle('Než ho zapneš'); return; }
  var p = pane.id && (byId(pane.id) || byId(pane.id + '@candidate'));
  if (!p) {
    p = shown()[0];
    if (!p) { fill(sideEl, []); return; }
    pane = { kind: 'plugin', id: p.id };
    paintGrid();
  }
  if (pane.kind === 'done') { fill(sideEl, donePane(p)); setTitle('Hotovo'); return; }
  setTitle(nameFor(p));
  fill(sideEl, pluginPane(p));
  if (had) {
    var again = sideEl.querySelector('[data-act="' + had + '"]:not(:disabled)') || sideEl.querySelector('.pside__acts .btn:not(:disabled)');
    if (again && document.activeElement !== again) again.focus({ preventScroll: true });
  }
}

/* On the phone the header says what is open; on the web it stays Pluginy. */
function setTitle(text) {
  var h = document.getElementById('viewTitle');
  if (h && currentView() === 'plugins') h.textContent = root.getAttribute('data-pane') === 'side' && isPhone() ? text : 'Pluginy';
}

function act(id, props) { return ui.button(Object.assign({ size: 'lg', data: { act: id } }, props)); }

function pluginPane(p) {
  var name = nameFor(p), on = p.enabled, bad = broken(p), page = pageOf(p.id), next = !p.candidate && waiting(p), wait = !!busy[p.id];
  var needs = (p.needs || []).map(nameOf), users = (p.usedBy || []).map(nameOf);
  var toBuilds = function () { go('builds'); };
  var acts = p.candidate ? [registry.views.has('builds') ? act('try', { label: 'Vyzkoušet', kind: 'accent', onClick: toBuilds }) : null]
    : [
      bad ? act('on', { label: 'Zkusit znovu', kind: 'accent', busy: wait, onClick: function () { turnOn(p); } })
        : !on ? act('on', { label: 'Zapnout', kind: 'accent', busy: wait, onClick: function () { turnOn(p); } }) : null,
      on && !bad && page ? act('open', { label: 'Otevřít', onClick: function () { go(page.id); } }) : null,
      on && !p.core ? act('off', { label: 'Vypnout', busy: wait, onClick: function () { setEnabled(p, false); } }) : null
    ];
  return [
    filmOf(p),
    el('h2.pside__name', name),
    el('p.pside__line', lineOf(p)),
    facts(shopOf(p).does),
    acts.some(Boolean) ? el('div.pside__acts', acts) : null,
    el('div.pside__notes', [
      bad ? el('p.plugwin__err', 'Nejede: ' + String(p.error || 'nespustil se')) : null,
      p.candidate ? el('p', 'Kacey ho postavila. Platí, až když ho přijmeš.') : null,
      next ? el('p', ['Kacey má novou verzi ' + (next.version || '') + '. ', registry.views.has('builds') ? el('button.linkbtn', { type: 'button', onclick: toBuilds }, 'Porovnat') : null]) : null,
      !on && !p.candidate && needs.length ? el('p', 'Zapne se s ním i: ' + needs.join(', ')) : null,
      on && users.length ? el('p', 'Potřebuje ho: ' + users.join(', ')) : null,
      p.core ? el('p', 'Patří k základu, vypnout nejde.') : null
    ]),
    el('p.muted-3', may(p.capabilities) + (p.version ? ' Verze ' + p.version + '.' : '')),
    el('div', el('button.linkbtn', { type: 'button', 'data-act': 'more', onclick: function () { openPlugin(p); } }, 'Nastavení a podrobnosti'))
  ];
}

function facts(list) {
  return list && list.length ? el('ul.pside__facts', list.map(function (d) { return el('li', d); })) : null;
}

/* ---- on / off ---------------------------------------------------------- */

/* An imported plugin runs only with what the owner allowed; the server needs
   that list with the request, so the first time it goes through the review. */
function turnOn(p) {
  if (busy[p.id]) return;
  var want = p.capabilities || [], given = p.granted || [];
  if (p.source === 'imported' && (!given.length || want.some(function (c) { return given.indexOf(c) === -1; }))) {
    pane = { kind: 'review', plugin: p, review: {}, file: null, fresh: false };
    open('+review');
    return;
  }
  setEnabled(p, true, true);
}

async function setEnabled(p, on, cascade, grant) {
  var name = nameFor(p);
  busy[p.id] = true;
  paint();
  var body = {};
  if (cascade) body.cascade = true;
  if (on && Array.isArray(grant)) body.capabilities = grant;
  var r = await call('POST', '/api/plugins/' + pid(p) + '/' + (on ? 'enable' : 'disable'), body);
  busy[p.id] = false;

  if (r.status === 409 && !on && Array.isArray(r.data.dependents) && r.data.dependents.length) {
    await refresh();
    var yes = await confirmSheet('Bez něj nemůžou běžet: ' + r.data.dependents.map(nameOf).join(', ') + '. Vypnou se s ním.',
      { title: 'Vypnout ' + name, ok: 'Vypnout i závislé', cancel: 'Nechat', danger: true });
    return yes ? setEnabled(p, false, true) : false;
  }
  var affected = (r.data.affected || []).filter(function (id) { return id !== p.id; });
  if (!r.ok) {
    say((on ? 'Zapnout ' : 'Vypnout ') + name + ' se nepovedlo: ' + why(r) + '.');
    if (affected.length) loadPlugins();
    await refresh();
    return false;
  }
  say(name + (on ? ' zapnut' : ' vypnut') + (affected.length ? ', i ' + affected.map(nameOf).join(', ') : ''));
  await refresh();
  loadPlugins();
  checkSystem();
  return true;
}

/* What a plugin may do, from its manifest's capabilities (and, for a new one,
   its side effects): [the verb, a few words more]. */
var CAPS = {
  db: ['ukládat si data', 'do svých tabulek'], kv: ['ukládat si data', 'do svých tabulek'], files: ['ukládat soubory', 'do své složky'],
  llm: ['ptát se jazykového modelu', 'spotřebovává limit'], 'memory.read': ['číst paměť Kacey', 'co o tobě ví'], 'memory.write': ['zapisovat do paměti Kacey', 'co o tobě ví'],
  'calendar.write': ['měnit tvůj kalendář', 'přidat, upravit i smazat'], 'notifications.read': ['číst oznámení z telefonu', 'i text zpráv'],
  secrets: ['číst svoje klíče', 'uložené v nastavení serveru'], 'audio.speak': ['mluvit nahlas', 'hlasem Kacey'], 'audio.mic': ['poslouchat mikrofon', ''],
  'device.screen': ['ovládat displej', 'rozsvítit a zhasnout'], schedule: ['spustit se v určený čas', 'i když u toho nejsi'], net: ['připojit se na internet', 'číst i posílat'],
  'process.spawn': ['spouštět programy', 'na počítači s Kacey'], 'http.public': ['přijímat data zvenku', ''],
  'system.restart': ['restartovat Kacey', ''], 'plugins.manage': ['měnit pluginy', '']
};
var EFFECTS = {
  lights: ['ovládat světla', ''], speak: CAPS['audio.speak'], 'calendar.write': CAPS['calendar.write'], notify: ['upozornit tě', 'i na telefonu'],
  screen: CAPS['device.screen'], llm: CAPS.llm, external: ['posílat něco ven', 'z Kacey do jiné služby']
};

function capWord(c) {
  return CAPS[c] || (/^host:/.test(c) ? ['mluvit se službou ' + c.slice(5), 'na počítači s Kacey'] : [c, '']);
}

/** Every permission once, in plain words. */
function capList(caps, effects) {
  var seen = {}, out = [];
  (caps || []).map(capWord).concat((effects || []).map(function (e) { return EFFECTS[e] || [e, '']; })).forEach(function (w) {
    if (!seen[w[0]]) { seen[w[0]] = true; out.push(w); }
  });
  return out;
}

function may(caps) {
  var words = capList(caps).map(function (w) { return w[0]; });
  return words.length ? 'Smí ' + words.join(', ') + '.' : 'Žádné zvláštní oprávnění nechce.';
}

function upper(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ---- uninstall --------------------------------------------------------- */

function askUninstall(p) {
  var name = p.name || p.id, wipe = false;
  openModal({
    title: 'Odinstalovat', danger: true,
    mount: function (body) {
      fill(body, [
        el('h3.sideh', 'Odinstalovat ' + name + '?'),
        el('div.lines', ui.setting({
          title: 'Smazat i jeho data', meta: 'tabulky, klíče a soubory',
          control: ui['switch']({ on: false, label: 'Smazat i jeho data', onChange: function (on) { wipe = on; } })
        }))
      ]);
    },
    actions: [
      { label: 'Odinstalovat', kind: 'danger', run: async function (close) {
        close();
        var r = await call('DELETE', '/api/plugins/' + pid(p), { deleteData: wipe });
        if (!r.ok) say('Odinstalovat se nepovedlo: ' + why(r) + '.');
        else say(name + ' odinstalován' + (wipe ? ' i s daty' : ', data zůstala'));
        await refresh();
        loadPlugins();
        checkSystem();
      } },
      { label: 'Nechat' }
    ]
  });
}

/* ---- the plugin's window ------------------------------------------------- */

/* What this page's client registered for the plugin (live, in the browser). */
function clientLive(id) {
  var mine = function (e) { return e && (e.plugin === id || e.plugin === id + '@candidate'); };
  var out = { views: [], blocks: [], chips: [], cards: [], overlays: [], takeovers: [], groups: [] };
  registry.views.forEach(function (v) { if (mine(v)) out.views.push(v.id); });
  registry.blocks.forEach(function (b) { if (mine(b)) out.blocks.push(b.blockId); });
  registry.headerChips.forEach(function (c) { if (mine(c)) out.chips.push(c.id.split('.').pop()); });
  registry.chatCards.forEach(function (c, type) { if (mine(c)) out.cards.push(type); });
  registry.overlays.forEach(function (o) { if (mine(o)) out.overlays.push(o.id.split('.').pop()); });
  registry.takeovers.forEach(function (t) { if (mine(t)) out.takeovers.push(t.id); });
  registry.settingsGroups.forEach(function (g) { if (mine(g)) out.groups.push(g); });
  return out;
}

/** "stránka, 2 bloky, tlačítko v liště" */
function onScreenWords(c) {
  return [
    c.views.length ? (c.views.length === 1 ? 'stránka' : count(c.views.length, 'stránka', 'stránky', 'stránek')) : '',
    c.blocks.length ? (c.blocks.length === 1 ? 'blok' : count(c.blocks.length, 'blok', 'bloky', 'bloků')) : '',
    c.chips.length ? 'tlačítko v liště' : '',
    c.cards.length ? 'karty v chatu' : '',
    c.overlays.length || c.takeovers.length ? 'vrstva přes stránku' : ''
  ].filter(Boolean).join(', ') || 'nic';
}

function dataWords(d) {
  var t = d.tables || [], rows = t.reduce(function (s, x) { return s + (Number(x.rows) || 0); }, 0);
  return [
    t.length ? count(t.length, 'tabulka', 'tabulky', 'tabulek') + ', ' + count(rows, 'řádek', 'řádky', 'řádků') : '',
    (d.kv || []).length ? count(d.kv.length, 'klíč', 'klíče', 'klíčů') : '',
    d.files && d.files.count ? count(d.files.count, 'soubor', 'soubory', 'souborů') + ' (' + bytes(d.files.bytes) + ')' : ''
  ].filter(Boolean).join(', ') || 'žádná';
}

function openPlugin(p) {
  var client = clientLive(p.id), mounted = [];
  var name = p.name || p.id;
  var actions = [];
  if (!p.candidate) actions.push({ label: 'Exportovat', run: function () { el('a', { href: '/api/plugins/' + pid(p) + '/export', download: p.id + '.kpz' }).click(); } });
  if (p.source && p.source !== 'bundled' && !p.core && !p.candidate) {
    actions.push({ label: 'Odinstalovat', kind: 'dangerghost', run: function (close) { close(); askUninstall(p); } });
  }
  actions.push({ label: 'Zavřít', kind: 'accent' });
  openModal({
    title: 'Plugin', wide: true, actions: actions,
    onClose: function () { mounted.forEach(function (m) { m.entry.unmount(m.host); }); },
    mount: function (body) {
      var settings = el('div'), rest = el('div.plugwin', el('p.muted-3', 'Načítám podrobnosti…'));
      var groups = client.groups.map(function (g) {
        var host = el('div.lines');
        mounted.push({ entry: g, host: host });
        return [el('h3.sideh', String(g.title)), host];
      });
      fill(body, [
        el('h3.sideh', [name, el('span.muted-3', ['verze ' + (p.version || '?'), SOURCE[p.source], p.design === 'pending' ? 'vzhled čeká na návrh' : ''].filter(Boolean).join(', '))]),
        p.description ? el('p.muted-3', p.description) : null,
        p.error ? el('p.plugwin__err', String(p.error)) : null,
        settings, groups, rest
      ]);
      mounted.forEach(function (m) { m.entry.mount(m.host); });
      call('GET', '/api/plugins/' + pid(p) + '/inspect').then(function (r) {
        if (!rest.isConnected) return;
        if (!r.ok) { fill(rest, el('p.plugwin__err', String(r.data.error || 'Podrobnosti se nenačetly.'))); return; }
        settingsBlock(p, (r.data.data || {}).settings || null, settings);
        paintDetails(p, r.data, client, rest, mounted);
      });
    }
  });
}

function paintDetails(p, d, client, host, mounted) {
  var declared = d.declared || {}, live = d.live || {}, data = d.data || {};
  var surf = live.surfaces || declared.surfaces || {};
  var h = d.health || null;
  var caps = p.capabilities || declared.capabilities || [];

  var surfRow = function (label, dec, here) {
    return [label, listOrDash(ids(dec)) + (here.length ? ' (načteno: ' + here.join(', ') + ')' : '')];
  };
  var all = ui.readout({ rows: [
    surfRow('Stránky', surf.views, client.views),
    surfRow('Bloky', surf.blocks, client.blocks),
    surfRow('Tlačítka v liště', surf.headerChips, client.chips),
    surfRow('Karty v chatu', surf.chatCards, client.cards),
    surfRow('Vrstvy nad stránkou', surf.overlays, client.overlays),
    surfRow('Přes celou obrazovku', surf.takeovers, client.takeovers),
    ['Služby, které dává', listOrDash(pick((live.services || {}).provides, declared.provides))],
    ['Služby, které používá', listOrDash(pick((live.services || {}).uses, declared.requires))],
    ['Adresy', listOrDash(pick(live.routes, declared.routes))],
    ['Události, které vysílá', listOrDash(pick((live.events || {}).emits, (declared.events || {}).emits))],
    ['Události, které poslouchá', listOrDash(pick((live.events || {}).subscribes, (declared.events || {}).subscribes))],
    ['Zprávy na stránku', listOrDash(pick(live.frames, declared.frames))],
    ['Zprávy ze stránky', listOrDash(pick(live.clientFrames, declared.clientFrames))],
    ['Úlohy', listOrDash(ids(pick(live.jobs, declared.jobs)))],
    ['Data stránky', listOrDash(pick(live.appSections, declared.appSections))],
    ['Text pro Kacey', live.personaChars ? count(live.personaChars, 'znak', 'znaky', 'znaků') : '—'],
    ['Složka', data.files && data.files.dir ? data.files.dir : '—']
  ].concat((data.tables || []).map(function (t) {
    return [t.name, count(t.rows, 'řádek', 'řádky', 'řádků') + ': ' + (t.columns || []).map(function (c) { return c.name; }).join(', ')];
  }), (data.kv || []).map(function (k) { return ['klíč ' + k.key, bytes(k.bytes)]; })) });

  fill(host, [
    el('h3.sideh', 'Nástroje pro Kacey'),
    toolsBlock(p, live.tools || []),
    el('h3.sideh', 'Data a zdraví'),
    ui.readout({ rows: [
      ['Data', dataWords(data)],
      ['Zdraví', !h ? 'plugin o něm nic neříká' : (h.ok ? 'v pořádku' : 'nefunguje') + (h.detail ? ', ' + (typeof h.detail === 'string' ? h.detail : JSON.stringify(h.detail)) : ''), h && !h.ok ? 'bad' : null],
      ['Oprávnění', caps.length ? capList(caps).map(function (w) { return w[0]; }).join(', ') : 'žádná'],
      ['Na obrazovce', onScreenWords(client)]
    ] }),
    el('details.plugwin__all', [el('summary', 'Všechno, co plugin používá'), all]),
    preview(p, mounted)
  ]);
}

/** Its first block as it will look on a page. */
function preview(p, mounted) {
  var block = null;
  registry.blocks.forEach(function (b) { if (!block && b.plugin === p.id) block = b; });
  if (!block) return null;
  var rows = Number(block.rows) || 2;
  var stage = el('div.plugwin__stage', { hidden: true, style: '--rows:' + rows });
  var btn = ui.button({ label: 'Ukázat blok ' + block.title, onClick: function () {
    var show = stage.hidden;
    stage.hidden = !show;
    btn.textContent = (show ? 'Skrýt blok ' : 'Ukázat blok ') + block.title;
    if (show) { block.mount(stage, { size: { span: block.prefSpan, cols: 12, rows: rows, rowPx: 96, preview: true } }); mounted.push({ entry: block, host: stage }); }
    else { mounted.splice(mounted.findIndex(function (m) { return m.host === stage; }), 1); block.unmount(stage); fill(stage, []); }
  } });
  return [el('div.row', btn), stage];
}

function toolsBlock(p, tools) {
  if (!tools.length) return el('p.muted-3', 'Žádné nástroje.');
  var state = tools.map(function (t) { return { name: t.name, allowed: t.allowed !== false }; });
  var chips = tools.map(function (t, i) {
    var chip = el('button.chip.chip--tool', {
      type: 'button', 'aria-pressed': String(state[i].allowed), title: t.description || t.fullName || t.name,
      onclick: async function () {
        var prev = state[i].allowed;
        state[i].allowed = !prev;
        chip.setAttribute('aria-pressed', String(!prev));
        chip.disabled = true;
        var denied = state.filter(function (s) { return !s.allowed; }).map(function (s) { return s.name; });
        var r = await call('POST', '/api/plugins/' + pid(p) + '/tools', { denied: denied });
        chip.disabled = false;
        if (!r.ok) {
          state[i].allowed = prev;
          chip.setAttribute('aria-pressed', String(prev));
          say('Nástroj se nepřepnul: ' + why(r) + '.');
          return;
        }
        say(t.name + (state[i].allowed ? ' povolen' : ' zakázán') + ', platí od dalšího tahu');
      }
    }, t.name);
    return chip;
  });
  return [el('p.muted-3', 'Klepnutím nástroj povolíš nebo zakážeš.'), el('div.chips', chips)];
}

/* Server-scoped settings: GET/PUT /api/plugins/:id/settings ({ values: {key: value} }). */
async function settingsBlock(p, initial, host) {
  var s = initial;
  if (!s) {
    var r = await call('GET', '/api/plugins/' + pid(p) + '/settings');
    s = r.ok ? r.data : null;
  }
  var schema = (s && s.schema) || {};
  var values = Object.assign({}, (s && s.values) || {});
  var keys = Object.keys(schema).filter(function (k) { return (schema[k] || {}).scope !== 'device'; });
  if (!keys.length) return;

  /* Resolves false when the server refuses, so the control goes back. */
  async function save(key, value) {
    var patch = {}; patch[key] = value;
    var r = await call('PUT', '/api/plugins/' + pid(p) + '/settings', { values: patch });
    if (!r.ok) { say('Nastavení se neuložilo: ' + why(r) + '.'); return false; }
    values[key] = value;
    say('Uloženo');
    return true;
  }

  var fields = [], rows = [];
  keys.forEach(function (key) {
    var def = schema[key] || {};
    var cur = values[key] !== undefined ? values[key] : def.default;
    var label = def.label || key;
    if (def.type === 'boolean') {
      var sw = ui['switch']({ on: !!cur, label: label, onChange: function (on) {
        save(key, on).then(function (ok) { if (!ok) sw.update({ on: !on }); });
      } });
      rows.push(ui.setting({ title: label, meta: def.description || null, control: sw }));
      return;
    }
    var ctl, opts = def.enum || def.options;
    if (Array.isArray(opts)) {
      ctl = el('select.select', { onchange: function () { var prev = cur; cur = ctl.value; save(key, ctl.value).then(function (ok) { if (!ok) { ctl.value = prev; cur = prev; } }); } },
        opts.map(function (o) {
          var v = o && typeof o === 'object' ? o.value : o;
          return el('option', { value: String(v), selected: String(v) === String(cur) ? true : null }, String(o && typeof o === 'object' ? (o.label || o.value) : o));
        }));
    } else {
      var num = def.type === 'number' || def.type === 'integer';
      ctl = el('input.input', {
        type: num ? 'number' : 'text', value: cur == null ? '' : String(cur), step: num ? 'any' : null,
        min: def.min != null ? def.min : null, max: def.max != null ? def.max : null,
        onchange: function () {
          var prev = cur, v = num ? Number(ctl.value) : ctl.value;
          var back = function () { ctl.value = prev == null ? '' : String(prev); cur = prev; };
          if (num && !isFinite(v)) { back(); return; }
          cur = v;
          save(key, v).then(function (ok) { if (!ok) back(); });
        }
      });
    }
    fields.push({ long: !!def.description, node: ui.field({ label: label, control: ctl, hint: def.description || null }) });
  });

  // Short fields stand side by side, one with an explanation has a line of its own.
  var short = fields.filter(function (f) { return !f.long; }).map(function (f) { return f.node; });
  fill(host, [
    short.length ? el('div.plugwin__fields', short) : null,
    fields.filter(function (f) { return f.long; }).map(function (f) { return f.node; }),
    rows.length ? el('div.lines', rows) : null
  ]);
}

/* ---- Přidat vlastní ------------------------------------------------------ */

function canBuild() { var b = byId('self-build'); return !!(b && b.status === 'running'); }

function addPane() {
  var builder = byId('self-build'), can = canBuild();
  var area = el('textarea.input', { rows: 3, maxlength: 2000, placeholder: 'Třeba: hlídej, kdy zalít kytky', oninput: function () { wish = area.value; } });
  area.value = wish;
  var back = ui.button({ label: 'Zrušit', size: 'lg', onClick: function () { open(''); } });
  return [
    el('div.pdrop', { 'data-build': String(can) }, [
      ui.icon('up', 44),
      el('h2', [el('span.desk-only', 'Pusť sem soubor pluginu'), el('span.phone-only', 'Vyber soubor pluginu')]),
      el('p.muted-3', 'Končí na .kpz. Nic se nespustí, dokud to nepovolíš.'),
      ui.button({ label: 'Vybrat soubor', kind: 'accent', size: 'lg', onClick: function () { fileInput.click(); } })
    ]),
    el('h3.sideh', 'Nebo ho nech postavit Kacey'),
    can ? el('form.pside__wish', { onsubmit: function (ev) {
      ev.preventDefault();
      var text = area.value.trim();
      if (!text) { area.focus(); return; }
      if (!isOnline()) { say('Kacey teď není připojená, zkus to za chvíli.'); return; }
      wish = '';
      area.value = '';
      go('main');
      submit('Postav mi nový plugin: ' + text);
    } }, [
      el('label.field', [el('span.field__cap', 'Co má plugin umět'), area]),
      el('div.row', [ui.button({ label: 'Postavit', size: 'lg', submit: true }), back])
    ]) : [
      el('p.muted-3', 'Pluginy staví Vylepšování a to teď neběží.'),
      el('div.row', [builder ? ui.button({ label: 'Ukázat Vylepšování', size: 'lg', onClick: function () { open('self-build'); } }) : null, back])
    ]
  ];
}

/* A file dropped anywhere on the page. */
function takeDrops() {
  var isFile = function (ev) { return ev.dataTransfer && [].indexOf.call(ev.dataTransfer.types || [], 'Files') !== -1; };
  root.addEventListener('dragover', function (ev) {
    if (!isFile(ev) || root.hasAttribute('data-first')) return;
    ev.preventDefault();
    if (pane.kind !== 'add') open('+add');
    root.classList.add('is-drop');
  });
  root.addEventListener('dragleave', function (ev) { if (!ev.relatedTarget || !root.contains(ev.relatedTarget)) root.classList.remove('is-drop'); });
  root.addEventListener('drop', function (ev) {
    root.classList.remove('is-drop');
    if (!isFile(ev)) return;
    ev.preventDefault();
    importFile(ev.dataTransfer.files[0]);
  });
}

function importFailed(fileName, text, retry) {
  openModal({
    title: 'Přidat plugin',
    mount: function (body) { fill(body, [el('h3.sideh', fileName + ' nejde přidat'), el('p.plugwin__err', String(text))]); },
    actions: (retry ? [{ label: retry.label, kind: 'danger', run: function (close) { close(); retry.run(); } }] : []).concat([{ label: 'Zavřít', kind: retry ? '' : 'accent' }])
  });
}

async function importFile(file, cascade) {
  if (!file) return;
  if (file.size > MAX_KPZ) { importFailed(file.name, 'Balíček je větší než 20 MB.'); return; }
  say('Čtu ' + file.name);
  var buf;
  try { buf = await file.arrayBuffer(); } catch (e) { importFailed(file.name, 'Soubor se nepodařilo přečíst.'); return; }
  var r = await call('POST', '/api/plugins/import' + (cascade ? '?cascade=1' : ''), undefined, buf);
  if (r.status === 409 && Array.isArray(r.data.dependents) && r.data.dependents.length && !cascade) {
    importFailed(file.name, 'Na pluginu závisí ' + r.data.dependents.map(nameOf).join(', ') + '. Při nahrazení se vypnou.',
      { label: 'Nahradit a vypnout závislé', run: function () { importFile(file, true); } });
    return;
  }
  if (!r.ok) { importFailed(file.name, r.data.error || 'Import se nepovedl (' + r.status + ').'); return; }

  // Installed, but off: what it wants, and whether to turn it on.
  var got = r.data.plugin && typeof r.data.plugin === 'object' ? r.data.plugin : { id: r.data.plugin };
  await refresh();
  checkSystem();
  pane = { kind: 'review', plugin: byId(got.id) || got, review: r.data.review || {}, file: file, fresh: !r.data.upgradedFrom };
  open('+review');
}

function reviewPane() {
  var now = pane, p = byId(now.plugin.id) || now.plugin, rv = now.review, files = rv.files || [];
  var caps = rv.capabilities || p.capabilities || [], words = capList(caps, rv.sideEffects || p.sideEffects), wait = !!busy[p.id];
  var tools = ids(rv.tools), more = [
    tools.length ? ['Nástroje pro Kacey', tools.join(', ')] : null,
    (rv.routes || []).length ? ['Adresy', rv.routes.join(', ')] : null
  ].concat(files.map(function (f) { return [f.path, bytes(f.bytes)]; })).filter(Boolean);
  return [
    el('div.pside__small', filmOf(p)),
    el('h2.pside__name', nameFor(p)),
    el('p.pside__line', lineOf(p)),
    el('h3.sideh', 'Co bude smět'),
    words.length ? el('ul.pside__may', words.map(function (w) { return el('li', [el('b', upper(w[0])), w[1] ? el('span', w[1]) : null]); }))
      : el('p.muted-3', 'Žádné zvláštní oprávnění nechce.'),
    (p.needs || []).length ? el('p.pside__notes', 'Zapne se s ním i: ' + p.needs.map(nameOf).join(', ')) : null,
    el('p.muted-3', 'Tohle o sobě říká plugin sám. Poběží přímo v Kacey, tak povoluj jen ty, kterým věříš.' +
      (now.file ? ' Soubor ' + now.file.name + ', ' + bytes(now.file.size) + ', ' + count(files.length, 'soubor', 'soubory', 'souborů') + ' uvnitř.' : '')),
    more.length ? el('details.plugwin__all', [el('summary', 'Co je uvnitř'), ui.readout({ rows: more })]) : null,
    el('div.pside__acts', [
      act('allow', { label: 'Povolit a zapnout', kind: 'accent', busy: wait, onClick: async function () {
        if (!(await setEnabled(p, true, true, caps))) return;
        pane = { kind: 'done', id: p.id };
        open('+done');
      } }),
      now.fresh ? act('drop', { label: 'Zahodit', busy: wait, onClick: async function () {
        var r = await call('DELETE', '/api/plugins/' + pid(p), { deleteData: false });
        say(r.ok ? nameFor(p) + ' je pryč' : 'Zahodit se nepovedlo: ' + why(r) + '.');
        await refresh();
        open('');
      } }) : act('leave', { label: 'Nechat vypnutý', busy: wait, onClick: function () { open(p.id); } })
    ])
  ];
}

function donePane(p) {
  var page = pageOf(p.id), group = page && navGroup(page);
  return [
    filmOf(p),
    el('h2.pside__name', nameFor(p)),
    el('p.pside__line', 'Zapnuto.' + (group ? ' Najdeš ho v menu ve skupině ' + group + '.' : '')),
    pic(shopOf(p).picture) ? null : el('p.muted-3', 'Ukázku nemá, tak na dlaždici stojí jeho značka.'),
    el('div.pside__acts', [
      page ? act('open', { label: 'Otevřít', kind: 'accent', onClick: function () { go(page.id); } }) : null,
      act('back', { label: page ? 'Zpět na pluginy' : 'Hotovo', kind: page ? '' : 'accent', onClick: function () { open(''); } })
    ])
  ];
}

/* ---- the first choice ------------------------------------------------------ */

function paintFirst() {
  var want = !!(system && system.firstChoice) && !KIOSK && !EMBED;
  root.toggleAttribute('data-first', want);
  if (!want) { if (firstEl.firstChild) fill(firstEl, []); return; }
  if (firstEl.firstChild) return;
  var list = live().filter(function (p) { return p.source === 'bundled' && !p.core && NOT_FIRST.indexOf(p.id) === -1; }).sort(inOrder);
  if (!list.length) return;
  if (!picked) { picked = {}; FIRST.forEach(function (id) { if (byId(id)) picked[id] = true; }); }
  var chosen = function () { return list.filter(function (p) { return picked[p.id]; }).map(function (p) { return p.id; }); };
  var label = function () { var n = chosen().length; return n ? 'Zapnout vybrané (' + n + ')' : 'Pokračovat jen se základem'; };
  var btn = ui.button({ label: label(), kind: 'accent', size: 'lg', onClick: async function () {
    btn.update({ busy: true });
    var on = chosen();
    var r = await call('POST', '/api/plugins/choose', { on: on, off: list.map(function (p) { return p.id; }).filter(function (id) { return on.indexOf(id) === -1; }) });
    btn.update({ busy: false });
    if (!r.ok && r.status !== 409) { say('Nepovedlo se to: ' + why(r) + '.'); return; }
    var bad = (r.data.failed || []).map(function (f) { return nameOf(f.id); });
    say(bad.length ? 'Nezapnulo se: ' + bad.join(', ') : 'Hotovo. Zbytek jde kdykoli přidat tady.');
    system.firstChoice = false;
    await refresh();
    loadPlugins();
    checkSystem();
  } });
  fill(firstEl, [
    el('header', [el('h2', 'Co má Kacey umět?'), el('p.muted-3', 'Chat, paměť, kalendář a nastavení už máš. Zbytek jde kdykoli změnit.')]),
    el('div.pgrid.pgrid--first', list.map(function (p) {
      var tick = el('i', { 'aria-hidden': 'true' });
      var node = el('button.ptile', { type: 'button', 'aria-label': nameFor(p) + ': ' + lineOf(p), 'aria-pressed': String(!!picked[p.id]), onclick: function () {
        picked[p.id] = !picked[p.id];
        node.setAttribute('aria-pressed', String(picked[p.id]));
        btn.update({ label: label() });
      } }, [el('span.ptile__pic', face(p, 72)), el('span.ptile__foot', [tick, el('span', nameFor(p))])]);
      return node;
    })),
    el('div.pfirst__go', btn)
  ]);
}

/* ---- the page ------------------------------------------------------------ */

function ensureCss() {
  if (document.querySelector('link[data-core-css="plugins"]')) return;
  var links = document.querySelectorAll('link[rel="stylesheet"]');
  for (var i = 0; i < links.length; i++) if (/\/css\/plugins\.css(\?|$)/.test(links[i].href)) return;
  document.head.appendChild(el('link', { rel: 'stylesheet', href: 'css/plugins.css', 'data-core-css': 'plugins' }));
}

function build() {
  root = document.querySelector('.view[data-view="plugins"]');
  if (!root) {
    root = el('section.view', { 'data-view': 'plugins', hidden: true });
    (document.getElementById('views') || document.body).appendChild(root);
  }
  root.classList.remove('view--full');
  root.classList.add('view--plugins');
  root.setAttribute('data-pane', 'grid');

  fileInput = el('input', {
    type: 'file', accept: '.kpz,.zip,application/zip', hidden: true, 'aria-hidden': 'true', tabindex: '-1',
    onchange: function () { var f = fileInput.files && fileInput.files[0]; fileInput.value = ''; importFile(f); }
  });
  sideEl = el('section.col.pside', { 'aria-label': 'Vybraný plugin' });
  gridEl = el('div.pgrid', ui.loading({ text: 'Načítám pluginy…', inline: true, class: 'pgrid__none' }));
  footEl = el('p.pshop__foot');
  countEl = el('span.pshop__count.phone-only');
  findEl = el('input', { type: 'search', placeholder: 'Hledat', 'aria-label': 'Hledat plugin', autocomplete: 'off', enterkeyhint: 'search', oninput: function () { query = findEl.value; paintGrid(); } });
  chipsEl = ui.chips({ options: CATS, value: cat, kind: 'filter', label: 'Které pluginy', onChange: function (v) {
    cat = v || 'all';
    if (!v) chipsEl.update({ value: cat });       // Vše cannot be let go of
    paintGrid();
  } });
  firstEl = el('section.pfirst', { 'aria-label': 'První výběr' });

  fill(root, [
    sideEl,
    el('section.col.pshop', { 'aria-label': 'Pluginy' }, [
      el('div.pshop__bar', [chipsEl, el('label.search', [ui.icon('find'), findEl, countEl])]),
      gridEl, footEl
    ]),
    firstEl, fileInput
  ]);
  takeDrops();
}

/** Build the page, register it as the core view 'plugins', and watch for changes. */
export function initPluginsPage() {
  ensureCss();
  build();
  registerView('plugins', { label: 'pluginy', title: 'Pluginy' });
  onEnter('plugins', enter);
  onLeave('plugins', function () { here = false; dropFilm(); });

  // Another device (or Kacey) changed the set: follow it while the page is open.
  var follow = function () { if (here) refresh(); checkSystem(); };
  bus.on('plugin.enabled', follow);
  bus.on('plugin.disabled', follow);
  /* The server emits one { plugin, reason } per request; /api/system has the full list. */
  bus.on('system.restart_required', function () {
    checkSystem();
  });
  // A plugin's client failed or loaded: it may have a page to open now.
  bus.on('plugins:changed', function () { if (here) paint(); });
  // Kacey started or finished building one.
  bus.on('self-build.builds', function () { if (here) refresh(); });
  onTheme(function () { if (here) paint(); });

  // A new installation starts by choosing what Kacey can do.
  checkSystem().then(function (sys) {
    if (sys && sys.firstChoice && !KIOSK && !EMBED && currentView() === 'main') go('plugins');
  });
}
