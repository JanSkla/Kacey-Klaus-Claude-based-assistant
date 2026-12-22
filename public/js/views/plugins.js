/* =========================================================================
   Pluginy — the Plugins page (Kacey 2, SKELETON-API.md §3, §6, §7).

   One row per plugin: on/off switch, status and error, where it came from
   (bundled / imported / built), and under it Podrobnosti, the Inspect panel:
   what the plugin declares next to what it actually registered (views, blocks,
   chips, chat cards, tools with their allow switches, services, routes,
   events, frames, jobs), its data (tables with columns and row counts, kv
   keys, settings, files) and its health. Import takes a .kpz and shows the
   review report; the plugin lands disabled. Export downloads one. Uninstall
   is only for plugins that did not ship with Kacey.

   Turning a plugin off that others depend on is refused by the server (409);
   the row then offers "Vypnout i závislé". Enabling an imported plugin asks
   the owner to tick each capability it wants first.

   The first row is Kacey herself (the core, not a plugin: no switch); its
   Podrobnosti hold the core settings — Zdroje dat, Sekce paměti, the core
   tools (views/settings.js mountCoreSettings, the same groups as Nastavení).

   The restart banner is global: whenever GET /api/system lists something
   that only applies after a restart, it offers "Restartovat Kacey"
   (POST /api/system/restart), waits for /api/health to come back, and reloads.
   Others raise it with showRestartBanner(reasons).

   The page's section is built here (index.html need not have it), and its
   stylesheet is css/plugins.css, linked here if the shell has not.
   ========================================================================= */

import { el, fill } from '../core/el.js';
import * as bus from '../core/bus.js';
import { registerView, onEnter, currentView, go } from '../ui/router.js';
import { say } from '../ui/toast.js';
import { registry, loadPlugins, openModal } from '../core/plugins.js';
import { mountCoreSettings } from './settings.js';

var MAX_KPZ = 20 * 1024 * 1024;

var root = null;          // the view's section
var listEl = null;
var metaEl = null;
var reviewEl = null;
var restartStrip = null;
var fileInput = null;
var plugins = [];
var system = null;
var open = Object.create(null);     // id -> true while its inspect panel is open
var busy = Object.create(null);     // id -> true while a switch is in flight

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

var SOURCE = { bundled: 'vestavěný', imported: 'importovaný', built: 'postavený Kacey' };
var STATUS = { running: 'běží', stopped: 'zastaveno', failed: 'chyba', installed: 'vypnuto' };

function statusWord(p) {
  if (p.candidate) return 'kandidát';
  if (!p.enabled) return 'vypnuto';
  return STATUS[p.status] || p.status || '—';
}

function listOrDash(items) {
  items = (items || []).filter(function (x) { return x != null && x !== ''; });
  if (!items.length) return el('span.plug__none', '—');
  return el('span.plug__chips', items.map(function (x) { return el('code.plug__code', String(x)); }));
}

function ids(list) {
  return (list || []).map(function (x) { return x && typeof x === 'object' ? (x.id || x.name || JSON.stringify(x)) : x; });
}

/* ---- the restart banner (global) --------------------------------------- */

var banner = null;
var dismissedKey = '';
var lastReasons = [];

function bannerEl() {
  if (banner) return banner;
  banner = el('div.rbanner', { role: 'status', hidden: true });
  document.body.appendChild(banner);
  return banner;
}

function reasonsKey(reasons) {
  try { return JSON.stringify(reasons); } catch (e) { return String(reasons.length); }
}

function reasonLines(reasons) {
  return reasons.map(function (r) {
    var who = r && r.plugin ? nameOf(r.plugin) : 'Kacey';
    return el('li', [el('b', who), ' — ', String((r && r.reason) || 'změna')]);
  });
}

/**
 * The "applies after restart" alert. reasons: [{ plugin, reason }]; an empty
 * list hides it. "Později" hides it until the list changes; the Plugins page
 * keeps its own strip with the same button.
 */
export function showRestartBanner(reasons) {
  reasons = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
  lastReasons = reasons;
  paintRestartStrip();
  var b = bannerEl();
  if (b.getAttribute('data-st') === 'busy') return;
  var key = reasonsKey(reasons);
  if (!reasons.length || key === dismissedKey) { b.hidden = true; return; }
  fill(b, [
    el('div.rbanner__body', [
      el('b.rbanner__title', 'Změny se projeví po restartu'),
      el('ul.rbanner__list', reasonLines(reasons)),
      el('div.rbanner__acts', [
        el('button.btn.btn--accent', { type: 'button', onclick: restartKacey }, 'Restartovat Kacey'),
        el('button.btn', { type: 'button', onclick: function () { dismissedKey = key; b.hidden = true; } }, 'Později')
      ])
    ])
  ]);
  b.removeAttribute('data-st');
  b.hidden = false;
}

function paintRestartStrip() {
  if (!restartStrip) return;
  if (!lastReasons.length) { restartStrip.hidden = true; return; }
  fill(restartStrip, [
    el('div.plugins__restarttext', [
      el('b', 'Změny se projeví po restartu'),
      el('em', lastReasons.map(function (r) { return (r.plugin ? nameOf(r.plugin) : 'Kacey') + ': ' + (r.reason || 'změna'); }).join(' · '))
    ]),
    el('button.btn.btn--sm.btn--accent', { type: 'button', onclick: restartKacey }, 'Restartovat Kacey')
  ]);
  restartStrip.hidden = false;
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
  fill(b, el('div.rbanner__body', [
    el('b.rbanner__title', [el('span.rbanner__dot', { 'aria-hidden': 'true' }), 'Restartuji Kacey…']),
    el('p.rbanner__sub', 'Stránka se sama načte znovu, až bude Kacey zpátky.')
  ]));
  b.hidden = false;

  var r = await call('POST', '/api/system/restart', {});
  if (!r.ok && r.status !== 0) {
    b.removeAttribute('data-st');
    fill(b, el('div.rbanner__body', [
      el('b.rbanner__title', 'Restart se nepovedl'),
      el('p.rbanner__sub', String(r.data.error || 'Server odpověděl ' + r.status + '.')),
      el('div.rbanner__acts', [
        el('button.btn.btn--accent', { type: 'button', onclick: restartKacey }, 'Zkusit znovu'),
        el('button.btn', { type: 'button', onclick: function () { b.hidden = true; } }, 'Zavřít')
      ])
    ]));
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
  fill(b, el('div.rbanner__body', [
    el('b.rbanner__title', 'Kacey se zatím nevrátila'),
    el('p.rbanner__sub', 'Zkontroluj službu kacey na kaceybody, pak stránku načti znovu.'),
    el('div.rbanner__acts', [
      el('button.btn.btn--accent', { type: 'button', onclick: function () { location.reload(); } }, 'Načíst znovu')
    ])
  ]));
}

async function checkSystem() {
  var r = await call('GET', '/api/system');
  if (!r.ok) return;
  system = r.data;
  showRestartBanner(r.data.restartRequired || []);
  paintMeta();
}

/* ---- the list ---------------------------------------------------------- */

function paintMeta() {
  if (!metaEl) return;
  var on = plugins.filter(function (p) { return p.enabled && !p.candidate; }).length;
  var all = plugins.filter(function (p) { return !p.candidate; }).length;
  var bits = [on + ' z ' + all + ' zapnuto'];
  if (system && system.version) bits.push('KC ' + system.version);
  if (system && system.api) bits.push('API ' + system.api);
  metaEl.textContent = bits.join(' · ');
}

async function refresh() {
  var r = await call('GET', '/api/plugins');
  if (!r.ok) {
    fill(listEl, el('p.empty', r.status === 404
      ? 'Tahle verze serveru pluginy ještě nemá.'
      : String(r.data.error || 'Seznam pluginů se nenačetl.')));
    return;
  }
  plugins = Array.isArray(r.data.plugins) ? r.data.plugins : [];
  if (r.data.system) {
    system = Object.assign({}, system || {}, r.data.system);
    showRestartBanner(r.data.system.restartRequired || []);
  }
  paintMeta();
  paintList();
}

function paintList() {
  if (!listEl) return;
  if (!plugins.length) {
    fill(listEl, [coreRow(), el('p.empty', 'Zatím žádné pluginy. Importuj .kpz, nebo řekni Kacey, ať nějaký postaví.')]);
    return;
  }
  var sorted = plugins.slice().sort(function (a, b) {
    if (!!a.candidate !== !!b.candidate) return a.candidate ? 1 : -1;
    return String(a.name || a.id).localeCompare(String(b.name || b.id), 'cs');
  });
  fill(listEl, [coreRow()].concat(sorted.map(row)));
}

/* Kacey herself: the skeleton. Always on; Podrobnosti = the core settings. */
var CORE_KEY = 'core';     // a reserved plugin id (core/plugins/manifest.js), so no plugin's row shares it

function coreRow() {
  var art = el('article.plug', { 'data-id': CORE_KEY, 'data-st': 'running' });
  art.appendChild(el('div.srow.plug__row', [
    el('div.srow__text', [
      el('b.plug__name', [
        el('span', 'Kacey'),
        el('span.plug__ver', system && system.version ? ' ' + system.version : ''),
        el('span.plug__badges', [el('span.plug__badge', 'jádro')])
      ]),
      el('em', 'Chat, paměť a kalendář, nastavení jádra, rozložení stránek a tahle stránka. Nejde vypnout.')
    ]),
    el('span.srow__state.is-on', 'běží')
  ]));
  var inspect = el('div.plug__inspect', { hidden: !open[CORE_KEY] });
  var paint = function () {
    var box = el('div');
    fill(inspect, el('div.plug__grid', [section('Nastavení jádra', box)]));
    mountCoreSettings(box);
  };
  var more = el('button.link.plug__more', {
    type: 'button',
    'aria-expanded': String(!!open[CORE_KEY]),
    onclick: function () {
      open[CORE_KEY] = !open[CORE_KEY];
      more.setAttribute('aria-expanded', String(!!open[CORE_KEY]));
      more.textContent = open[CORE_KEY] ? 'Podrobnosti ▴' : 'Podrobnosti ▾';
      inspect.hidden = !open[CORE_KEY];
      if (open[CORE_KEY]) paint();
      else fill(inspect, []);
    }
  }, open[CORE_KEY] ? 'Podrobnosti ▴' : 'Podrobnosti ▾');
  art.appendChild(el('div.plug__acts', [
    more,
    el('button.link.plug__act', { type: 'button', 'data-go': 'controller' }, 'Otevřít Nastavení')
  ]));
  art.appendChild(inspect);
  if (open[CORE_KEY]) paint();
  return art;
}

function row(p) {
  var art = el('article.plug', { 'data-id': p.id, 'data-st': p.candidate ? 'candidate' : p.enabled ? (p.status || 'running') : 'off' });

  var badges = [el('span.plug__badge', SOURCE[p.source] || p.source || 'plugin')];
  if (p.core) badges.push(el('span.plug__badge', 'jádro'));
  if (p.candidate) badges.push(el('span.plug__badge.plug__badge--acc', 'kandidát' + (p.candidateOf ? ' · ' + nameOf(p.candidateOf) : '')));
  if (p.design === 'pending') badges.push(el('span.plug__badge', 'design čeká'));

  var state = el('span.srow__state' + (p.status === 'failed' ? '.plug__state--err' : p.enabled && p.status === 'running' ? '.is-on' : ''), { 'aria-live': 'polite' }, statusWord(p));

  var sw = null;
  if (!p.candidate) {
    sw = el('button.switch', {
      type: 'button',
      'aria-pressed': String(!!p.enabled),
      'aria-label': (p.enabled ? 'Vypnout ' : 'Zapnout ') + (p.name || p.id),
      title: p.core ? 'Jádro Kacey — nejde vypnout' : (p.enabled ? 'Vypnout' : 'Zapnout'),
      disabled: p.core || busy[p.id] ? true : null,
      onclick: function () { toggle(p, art); }
    }, el('span.switch__knob'));
    if (busy[p.id]) sw.classList.add('is-busy');
  }

  art.appendChild(el('div.srow.plug__row', [
    el('div.srow__text', [
      el('b.plug__name', [
        el('span', p.name || p.id),
        el('span.plug__ver', p.version ? ' ' + p.version : ''),
        el('span.plug__badges', badges)
      ]),
      el('em', p.description || '')
    ]),
    state,
    sw
  ]));

  if (p.error) art.appendChild(el('p.plug__err', String(p.error)));

  var confirmBox = el('div.confirm.plug__confirm', { hidden: true });
  art.appendChild(confirmBox);

  var inspect = el('div.plug__inspect', { hidden: !open[p.id] });
  var more = el('button.link.plug__more', {
    type: 'button',
    'aria-expanded': String(!!open[p.id]),
    onclick: function () {
      open[p.id] = !open[p.id];
      more.setAttribute('aria-expanded', String(!!open[p.id]));
      more.textContent = open[p.id] ? 'Podrobnosti ▴' : 'Podrobnosti ▾';
      inspect.hidden = !open[p.id];
      if (open[p.id]) paintInspect(p, inspect);
      else fill(inspect, []);
    }
  }, open[p.id] ? 'Podrobnosti ▴' : 'Podrobnosti ▾');

  var acts = [more];
  if (!p.candidate) {
    acts.push(el('a.link.plug__act', { href: '/api/plugins/' + pid(p) + '/export', download: p.id + '.kpz' }, 'Exportovat'));
  }
  // A candidate is compared, accepted and rejected on self-build's card.
  if (p.candidate && registry.views.has('builds')) acts.push(el('button.link.plug__act', { type: 'button', onclick: function () { go('builds'); } }, 'Porovnat a rozhodnout'));
  if (p.source && p.source !== 'bundled' && !p.core && !p.candidate) {
    acts.push(el('button.link.link--muted.plug__act', { type: 'button', onclick: function () { askUninstall(p, confirmBox); } }, 'Odinstalovat'));
  }
  art.appendChild(el('div.plug__acts', acts));
  art.appendChild(inspect);
  if (open[p.id]) paintInspect(p, inspect);
  return art;
}

/* ---- on / off ---------------------------------------------------------- */

async function toggle(p, art) {
  if (busy[p.id] || p.core) return;
  /* An imported plugin runs only with the capabilities the owner ticks; the
     server needs that list (grant) with the enable request. */
  var grant;
  if (!p.enabled && p.source === 'imported') {
    if ((p.capabilities || []).length) {
      grant = await askCapabilities(p);
      if (!grant) return;
    } else grant = [];
  }
  await setEnabled(p, !p.enabled, false, art, grant);
}

async function setEnabled(p, on, cascade, art, grant) {
  busy[p.id] = true;
  paintList();
  var body = {};
  if (cascade) body.cascade = true;
  if (on && Array.isArray(grant)) body.capabilities = grant;
  var r = await call('POST', '/api/plugins/' + pid(p) + '/' + (on ? 'enable' : 'disable'), body);
  busy[p.id] = false;

  if (r.status === 409 && !on && Array.isArray(r.data.dependents) && r.data.dependents.length) {
    await refresh();
    var box = listEl.querySelector('.plug[data-id="' + CSS.escape(p.id) + '"] .plug__confirm');
    if (box) askCascade(p, r.data.dependents, box);
    return;
  }
  if (!r.ok) {
    say((on ? 'Zapnout ' : 'Vypnout ') + (p.name || p.id) + ' se nepovedlo — ' + why(r) + '.');
    await refresh();
    return;
  }
  var affected = (r.data.affected || []).filter(function (id) { return id !== p.id; });
  say((p.name || p.id) + (on ? ' zapnut' : ' vypnut') + (affected.length ? ' · i ' + affected.map(nameOf).join(', ') : '') + '.');
  await refresh();
  loadPlugins();
  checkSystem();
}

function askCascade(p, dependents, box) {
  var names = dependents.map(nameOf);
  fill(box, [
    el('div', [
      el('b', 'Na pluginu ' + (p.name || p.id) + ' závisí: ' + names.join(', ') + '.'),
      el('em', 'Bez něj nemůžou běžet — vypnou se s ním.')
    ]),
    el('span.row.push', [
      el('button.btn.btn--sm', { type: 'button', onclick: function () { box.hidden = true; } }, 'Nechat'),
      el('button.btn.btn--sm.btn--dangerfill', { type: 'button', onclick: function () { box.hidden = true; setEnabled(p, false, true); } }, 'Vypnout i závislé')
    ])
  ]);
  box.hidden = false;
}

var CAP_WORDS = {
  db: 'vlastní tabulky v kacey.db', kv: 'vlastní klíče', files: 'vlastní složka se soubory',
  llm: 'volat jazykový model', 'memory.read': 'číst paměť Kacey', 'memory.write': 'zapisovat do paměti Kacey',
  'calendar.write': 'zapisovat do kalendáře', 'notifications.read': 'číst oznámení z telefonu',
  secrets: 'číst proměnné prostředí (klíče)', 'audio.speak': 'mluvit', 'audio.mic': 'poslouchat mikrofon',
  'device.screen': 'ovládat obrazovku', schedule: 'plánované úlohy', net: 'přístup na internet',
  'process.spawn': 'spouštět programy'
};

function capWord(c) {
  if (CAP_WORDS[c]) return CAP_WORDS[c];
  if (/^host:/.test(c)) return 'mluvit se službou ' + c.slice(5);
  return c;
}

function askCapabilities(p) {
  var caps = p.capabilities || [];
  var ticked = {};
  return new Promise(function (resolve) {
    var answered = false;
    var go = null;
    function sync() {
      var all = caps.every(function (c) { return ticked[c]; });
      if (go) go.disabled = !all;
    }
    var sheet = openModal({
      title: 'Zapnout ' + (p.name || p.id),
      mount: function (body, close) {
        body.appendChild(el('p.muted', 'Importovaný plugin chce tato oprávnění. Zaškrtni každé, se kterým souhlasíš.'));
        body.appendChild(el('div.plug__caps', caps.map(function (c) {
          var box = el('button.tickbox', {
            type: 'button', 'aria-pressed': 'false', 'aria-label': capWord(c),
            onclick: function () {
              ticked[c] = !ticked[c];
              box.setAttribute('aria-pressed', String(!!ticked[c]));
              box.textContent = ticked[c] ? '✓' : '';
              sync();
            }
          });
          return el('div.plug__cap', [box, el('span', [el('code.plug__code', c), ' ', capWord(c)])]);
        })));
        if ((p.sideEffects || []).length) {
          body.appendChild(el('p.plug__capnote', 'Může mít vedlejší účinky: ' + p.sideEffects.join(', ') + '.'));
        }
        go = el('button.btn.btn--accent', {
          type: 'button', disabled: true,
          onclick: function () { answered = true; close(); resolve(caps.filter(function (c) { return ticked[c]; })); }
        }, 'Povolit a zapnout');
        var foot = el('div.sheet__foot', [
          el('button.btn.push', { type: 'button', onclick: function () { answered = true; close(); resolve(null); } }, 'Zrušit'),
          go
        ]);
        body.parentNode.appendChild(foot);
      },
      onClose: function () { if (!answered) resolve(null); }
    });
    return sheet;
  });
}

/* ---- uninstall --------------------------------------------------------- */

function askUninstall(p, box) {
  var deleteData = false;
  var tick = el('button.tickbox', {
    type: 'button', 'aria-pressed': 'false', 'aria-label': 'Smazat i data',
    onclick: function () {
      deleteData = !deleteData;
      tick.setAttribute('aria-pressed', String(deleteData));
      tick.textContent = deleteData ? '✓' : '';
    }
  });
  fill(box, [
    el('div', [
      el('b', 'Odinstalovat ' + (p.name || p.id) + '?'),
      el('label.plug__tick', [tick, el('span', 'Smazat i jeho data (tabulky, klíče, soubory)')])
    ]),
    el('span.row.push', [
      el('button.btn.btn--sm', { type: 'button', onclick: function () { box.hidden = true; } }, 'Nechat'),
      el('button.btn.btn--sm.btn--dangerfill', {
        type: 'button',
        onclick: async function () {
          box.hidden = true;
          var r = await call('DELETE', '/api/plugins/' + pid(p), { deleteData: deleteData });
          if (!r.ok) say('Odinstalovat se nepovedlo — ' + why(r) + '.');
          else say((p.name || p.id) + ' odinstalován' + (deleteData ? ' i s daty.' : ' · data zůstala.'));
          delete open[p.id];
          await refresh();
          loadPlugins();
          checkSystem();
        }
      }, 'Odinstalovat')
    ])
  ]);
  box.hidden = false;
}

/* ---- inspect ------------------------------------------------------------ */

function section(title, children) {
  return el('section.plug__sec', [el('h3.subhead', title), children]);
}

function dl(rows) {
  return el('dl.plug__dl', rows.filter(Boolean).map(function (r) {
    return el('div.plug__dlrow', [el('dt', r[0]), el('dd', r[1])]);
  }));
}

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

async function paintInspect(p, host) {
  fill(host, el('p.empty', 'Načítám podrobnosti…'));
  var r = await call('GET', '/api/plugins/' + pid(p) + '/inspect');
  if (!host.isConnected || !open[p.id]) return;
  if (!r.ok) { fill(host, el('p.plug__err', String(r.data.error || 'Podrobnosti se nenačetly.'))); return; }
  var d = r.data;
  var declared = d.declared || {};
  var live = d.live || {};
  var data = d.data || {};
  var surf = live.surfaces || declared.surfaces || {};
  var client = clientLive(p.id);

  function surfRow(label, declaredList, clientList) {
    var dec = ids(declaredList);
    var extra = clientList && clientList.length ? el('span.plug__live', ' · načteno: ' + clientList.join(', ')) : null;
    return [label, el('span', [listOrDash(dec), extra])];
  }

  var iface = el('div', [
    dl([
      surfRow('Pohledy', surf.views, client.views),
      surfRow('Bloky', surf.blocks, client.blocks),
      surfRow('Čipy v hlavičce', surf.headerChips, client.chips),
      surfRow('Karty v chatu', surf.chatCards, client.cards),
      surfRow('Překryvy', surf.overlays, client.overlays),
      surfRow('Převzetí obrazovky', surf.takeovers, client.takeovers),
      ['Služby · poskytuje', listOrDash(pick((live.services || {}).provides, declared.provides))],
      ['Služby · používá', listOrDash(pick((live.services || {}).uses, declared.requires))],
      ['Cesty', listOrDash(pick(live.routes, declared.routes))],
      ['Události · vysílá', listOrDash(pick((live.events || {}).emits, (declared.events || {}).emits))],
      ['Události · odebírá', listOrDash(pick((live.events || {}).subscribes, (declared.events || {}).subscribes))],
      ['Rámce · server → stránka', listOrDash(pick(live.frames, declared.frames))],
      ['Rámce · stránka → server', listOrDash(pick(live.clientFrames, declared.clientFrames))],
      ['Úlohy', listOrDash(pick(live.jobs, declared.jobs))],
      ['Sekce /api/app', listOrDash(pick(live.appSections, declared.appSections))],
      ['Persona', live.personaChars ? live.personaChars + ' ' + plural(live.personaChars, 'znak', 'znaky', 'znaků') : '—']
    ]),
    toolsBlock(p, live.tools || [])
  ]);

  var tables = (data.tables || []);
  var dataBlock = el('div', [
    el('p.plug__cap2', 'TABULKY'),
    tables.length ? el('div.plug__tables', tables.map(function (t) {
      return el('div.plug__table', [
        el('div.plug__tablehead', [el('code.plug__code', t.name), el('span.plug__meta', (t.rows == null ? '?' : t.rows) + ' ' + plural(t.rows, 'řádek', 'řádky', 'řádků'))]),
        el('div.plug__cols', (t.columns || []).map(function (c) {
          var flags = [c.type || ''];
          if (c.pk) flags.push('pk');
          if (c.notnull) flags.push('not null');
          return el('span.plug__col', [el('b', c.name), ' ', flags.filter(Boolean).join(' ')]);
        }))
      ]);
    })) : el('p.plug__none', 'Žádné tabulky.'),
    el('p.plug__cap2', 'KLÍČE'),
    (data.kv || []).length ? dl(data.kv.map(function (k) { return [k.key, bytes(k.bytes)]; })) : el('p.plug__none', 'Žádné klíče.'),
    el('p.plug__cap2', 'SOUBORY'),
    data.files ? el('p.plug__line', [
      el('code.plug__code', data.files.dir || '—'), ' · ',
      (data.files.count || 0) + ' ' + plural(data.files.count, 'soubor', 'soubory', 'souborů') + ' · ' + bytes(data.files.bytes)
    ]) : el('p.plug__none', 'Bez souborů.')
  ]);

  var settingsHost = el('div');
  settingsBlock(p, data.settings || null, settingsHost);

  var h = d.health || null;
  var healthBlock = h
    ? el('p.plug__health', { 'data-ok': h.ok ? '1' : '0' }, [el('span.plug__dot', { 'aria-hidden': 'true' }), h.ok ? 'V pořádku' : 'Nefunguje', h.detail ? ' — ' + (typeof h.detail === 'string' ? h.detail : JSON.stringify(h.detail)) : ''])
    : el('p.plug__none', 'Plugin o svém zdraví nic neříká.');

  var parts = [
    section('Rozhraní', iface),
    section('Data', dataBlock),
    section('Nastavení', settingsHost),
    section('Zdraví', healthBlock)
  ];

  // Device settings from the plugin's own UI, and a preview of its first block.
  if (client.groups.length) {
    var gh = el('div.plug__groups');
    client.groups.forEach(function (g) {
      var box = el('div.plug__group', [el('p.plug__cap2', String(g.title).toUpperCase())]);
      var inner = el('div');
      box.appendChild(inner);
      gh.appendChild(box);
      g.mount(inner);
    });
    parts.push(section('Na tomhle zařízení', gh));
  }
  var firstBlock = null;
  registry.blocks.forEach(function (b) { if (!firstBlock && b.plugin === p.id) firstBlock = b; });
  if (firstBlock) {
    var stage = el('div.plug__preview', { hidden: true, style: '--rows:' + (Number(firstBlock.rows) || 2) });
    var btn = el('button.btn.btn--sm', {
      type: 'button',
      onclick: function () {
        if (stage.hidden) { stage.hidden = false; firstBlock.mount(stage, { size: { span: firstBlock.prefSpan, cols: 12, rows: Number(firstBlock.rows) || 2, rowPx: 96, preview: true } }); btn.textContent = 'Skrýt náhled'; }
        else { firstBlock.unmount(stage); fill(stage, []); stage.hidden = true; btn.textContent = 'Ukázat náhled'; }
      }
    }, 'Ukázat náhled');
    parts.push(section('Náhled · ' + firstBlock.title, el('div', [btn, stage])));
  }

  fill(host, el('div.plug__grid', parts));
}

function toolsBlock(p, tools) {
  if (!tools.length) return el('div', [el('p.plug__cap2', 'NÁSTROJE PRO KACEY'), el('p.plug__none', 'Žádné nástroje.')]);
  var state = tools.map(function (t) { return { name: t.name, allowed: t.allowed !== false }; });
  var rows = tools.map(function (t, i) {
    var sw = el('button.switch', {
      type: 'button',
      'aria-pressed': String(state[i].allowed),
      'aria-label': (state[i].allowed ? 'Zakázat ' : 'Povolit ') + t.name,
      onclick: async function () {
        var prev = state[i].allowed;
        state[i].allowed = !prev;
        sw.setAttribute('aria-pressed', String(state[i].allowed));
        sw.disabled = true; sw.classList.add('is-busy');
        var denied = state.filter(function (s) { return !s.allowed; }).map(function (s) { return s.name; });
        var r = await call('POST', '/api/plugins/' + pid(p) + '/tools', { denied: denied });
        sw.disabled = false; sw.classList.remove('is-busy');
        if (!r.ok) {
          state[i].allowed = prev;
          sw.setAttribute('aria-pressed', String(prev));
          say('Nástroj se nepřepnul — ' + why(r) + '.');
          return;
        }
        say(t.name + (state[i].allowed ? ' povolen' : ' zakázán') + ' · platí od dalšího tahu.');
      }
    }, el('span.switch__knob'));
    return el('div.srow.plug__tool', [
      el('div.srow__text', [el('b', el('code.plug__code', t.fullName || t.name)), el('em', t.description || '')]),
      sw
    ]);
  });
  return el('div', [el('p.plug__cap2', 'NÁSTROJE PRO KACEY'), el('div', rows)]);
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
  if (!keys.length) { fill(host, el('p.plug__none', 'Plugin nemá žádná nastavení.')); return; }

  async function save(key, value, undo) {
    var patch = {}; patch[key] = value;
    var r = await call('PUT', '/api/plugins/' + pid(p) + '/settings', { values: patch });
    if (!r.ok) { say('Nastavení se neuložilo — ' + why(r) + '.'); undo(); return; }
    values[key] = value;
    say('Uloženo.');
  }

  fill(host, keys.map(function (key) {
    var def = schema[key] || {};
    var cur = values[key] !== undefined ? values[key] : def.default;
    var label = def.label || key;
    var ctl;
    if (def.type === 'boolean') {
      ctl = el('button.switch', {
        type: 'button', 'aria-pressed': String(!!cur), 'aria-label': label,
        onclick: function () {
          var next = ctl.getAttribute('aria-pressed') !== 'true';
          ctl.setAttribute('aria-pressed', String(next));
          save(key, next, function () { ctl.setAttribute('aria-pressed', String(!next)); });
        }
      }, el('span.switch__knob'));
    } else if (Array.isArray(def.enum) || Array.isArray(def.options)) {
      var opts = def.enum || def.options;
      ctl = el('select.select.plug__input', {
        'aria-label': label,
        onchange: function () { var prev = cur; cur = ctl.value; save(key, ctl.value, function () { ctl.value = prev; cur = prev; }); }
      }, opts.map(function (o) {
        var v = o && typeof o === 'object' ? o.value : o;
        var l = o && typeof o === 'object' ? (o.label || o.value) : o;
        return el('option', { value: String(v), selected: String(v) === String(cur) ? true : null }, String(l));
      }));
    } else {
      var num = def.type === 'number' || def.type === 'integer';
      ctl = el('input.input.plug__input', {
        type: num ? 'number' : 'text', value: cur == null ? '' : String(cur), 'aria-label': label,
        min: def.min != null ? def.min : null, max: def.max != null ? def.max : null,
        onchange: function () {
          var prev = cur;
          var v = num ? Number(ctl.value) : ctl.value;
          if (num && !isFinite(v)) { ctl.value = prev == null ? '' : String(prev); return; }
          cur = v;
          save(key, v, function () { ctl.value = prev == null ? '' : String(prev); cur = prev; });
        }
      });
    }
    return el('div.srow.plug__setting', [
      el('div.srow__text', [el('b', label), def.description ? el('em', def.description) : null]),
      ctl
    ]);
  }));
}

/* ---- import ------------------------------------------------------------- */

async function importFile(file, cascade) {
  if (!file) return;
  if (file.size > MAX_KPZ) {
    showReview({ error: 'Balíček je větší než 20 MB.' }, file.name);
    return;
  }
  showReview({ busy: true }, file.name);
  var buf;
  try { buf = await file.arrayBuffer(); } catch (e) { showReview({ error: 'Soubor se nepodařilo přečíst.' }, file.name); return; }
  var r = await call('POST', '/api/plugins/import' + (cascade ? '?cascade=1' : ''), undefined, buf);
  if (r.status === 409 && Array.isArray(r.data.dependents) && r.data.dependents.length && !cascade) {
    showReview({
      error: 'Na pluginu závisí ' + r.data.dependents.map(nameOf).join(', ') + ' — při nahrazení se vypnou.',
      retry: { label: 'Nahradit a vypnout závislé', run: function () { importFile(file, true); } }
    }, file.name);
    return;
  }
  if (!r.ok) { showReview({ error: r.data.error || 'Import se nepovedl (' + r.status + ').' }, file.name); return; }
  showReview(r.data, file.name);
  await refresh();
  checkSystem();
}

function showReview(res, fileName) {
  if (!reviewEl) return;
  reviewEl.hidden = false;
  var close = el('button.sheet__close.push', { type: 'button', 'aria-label': 'Zavřít', onclick: function () { reviewEl.hidden = true; fill(reviewEl, []); } }, '×');
  if (res.busy) {
    reviewEl.removeAttribute('data-st');
    fill(reviewEl, [el('div.plugins__reviewhead', [el('b', 'Importuji ' + fileName + '…'), close])]);
    return;
  }
  if (res.error) {
    reviewEl.setAttribute('data-st', 'err');
    fill(reviewEl, [
      el('div.plugins__reviewhead', [el('b', 'Import ' + fileName + ' se nepovedl'), close]),
      el('p.plug__err', String(res.error)),
      res.retry ? el('span.row.push', [
        el('button.btn.btn--sm.btn--dangerfill', { type: 'button', onclick: res.retry.run }, res.retry.label)
      ]) : null
    ]);
    return;
  }
  reviewEl.setAttribute('data-st', 'ok');
  var pl = res.plugin && typeof res.plugin === 'object' ? res.plugin : { id: res.plugin };
  var rv = res.review || {};
  var files = rv.files || [];
  var total = files.reduce(function (s, f) { return s + (Number(f.bytes) || 0); }, 0);
  fill(reviewEl, [
    el('div.plugins__reviewhead', [
      el('b', 'Nainstalováno vypnuté · ' + (pl.name || pl.id || fileName) + (pl.version ? ' ' + pl.version : '')),
      close
    ]),
    el('p.plug__line', 'Projdi, co plugin chce. Zapneš ho přepínačem v seznamu — předtím odsouhlasíš jeho oprávnění.'),
    dl([
      ['Oprávnění', listOrDash(rv.capabilities)],
      ['Vedlejší účinky', listOrDash(rv.sideEffects)],
      ['Nástroje', listOrDash(ids(rv.tools))],
      ['Cesty', listOrDash(rv.routes)],
      ['Soubory', files.length + ' ' + plural(files.length, 'soubor', 'soubory', 'souborů') + ' · ' + bytes(total)]
    ]),
    files.length ? el('details.plug__files', [
      el('summary', 'Seznam souborů'),
      el('ul.plug__filelist', files.map(function (f) { return el('li', [el('code.plug__code', f.path), el('span.plug__meta', bytes(f.bytes))]); }))
    ]) : null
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
    root = el('section.view.view--full', { 'data-view': 'plugins', hidden: true });
    (document.getElementById('views') || document.body).appendChild(root);
  }
  root.classList.add('view--plugins');

  metaEl = el('span.card__meta.plugins__meta', '');
  fileInput = el('input', {
    type: 'file', accept: '.kpz,.zip,application/zip', hidden: true, 'aria-hidden': 'true', tabindex: '-1',
    onchange: function () { var f = fileInput.files && fileInput.files[0]; fileInput.value = ''; importFile(f); }
  });
  restartStrip = el('div.plugins__restart', { hidden: true });
  reviewEl = el('div.plugins__review', { hidden: true, 'aria-live': 'polite' });
  listEl = el('div.plugins__list', el('p.empty', 'Načítám pluginy…'));

  fill(root, el('section.card.plugins', [
    el('div.card__head', [
      el('h2.card__title.card__title--lg', 'Pluginy'),
      metaEl,
      el('span.row.push', [
        el('button.btn.btn--sm', { type: 'button', onclick: function () { fileInput.click(); } }, 'Importovat .kpz'),
        fileInput
      ])
    ]),
    el('div.card__body.card__body--scroll.plugins__body', [restartStrip, reviewEl, listEl])
  ]));
}

/** Build the page, register it as the core view 'plugins', and watch for changes. */
export function initPluginsPage() {
  ensureCss();
  build();
  registerView('plugins', { label: 'pluginy', title: 'Pluginy' });
  onEnter('plugins', function () { refresh(); checkSystem(); });

  // Another device (or Kacey) changed the set: follow it while the page is open.
  var follow = function () { if (currentView() === 'plugins') refresh(); checkSystem(); };
  bus.on('plugin.enabled', follow);
  bus.on('plugin.disabled', follow);
  /* The server emits one { plugin, reason } per request; /api/system has the full list. */
  bus.on('system.restart_required', function () {
    checkSystem();
  });
  // A plugin's client failed or loaded: its row may say so.
  bus.on('plugins:changed', function () { if (currentView() === 'plugins') paintList(); });

  checkSystem();
}
