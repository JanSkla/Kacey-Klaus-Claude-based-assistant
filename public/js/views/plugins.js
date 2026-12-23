/* =========================================================================
   Pluginy — the Plugins page (Kacey 2, SKELETON-API.md §3, §6, §7).

   One line per plugin in the sections of the menu: its name, a few words, an
   on/off switch and Podrobnosti. Podrobnosti is a window: the plugin's
   settings, the tools it gives Kacey (each can be taken away), its data and
   health, and folded under them everything it declares next to what it
   actually registered (views, blocks, services, routes, events, frames, jobs,
   tables with columns and row counts, kv keys, files). Import takes a .kpz,
   installs it disabled and asks which capabilities it may have; Exportovat
   downloads one. Odinstalovat is only for plugins that did not ship with Kacey.

   Turning a plugin off that others depend on is refused by the server (409);
   the page then asks whether to turn them off too.

   The first line is the core, not a plugin: no switch, it opens Nastavení.

   The restart notice is global: whenever GET /api/system lists something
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
import { registry, loadPlugins, openModal, confirmSheet, setViewNote } from '../core/plugins.js';
import * as ui from '../sdk/ui.js';

var MAX_KPZ = 20 * 1024 * 1024;

var root = null;          // the view's section
var listEl = null;        // the middle column: Kacey, Denní věci, Noc a domov, and what came later
var sideEl = null;        // the left one: Soubory a zprávy, Kacey sama
var changesEl = null;     // Změny, beside the list
var fileInput = null;
var plugins = [];
var system = null;
var busy = Object.create(null);     // id -> true while a switch is in flight

/* Where a plugin that ships with Kacey stands on the page, and its few words
   (the manifest's description is for its window). Any other plugin is under
   "Další" with the first clause of its description. */
var SECTIONS = [
  { id: 'day', title: 'Denní věci' },
  { id: 'home', title: 'Noc a domov' },
  { id: 'files', title: 'Soubory a zprávy', side: true },
  { id: 'self', title: 'Kacey sama', side: true }
];
var KNOWN = {
  tasks: ['day', 'termíny, štítky, seznamy a focus'],
  calendar: ['day', 'události a synchronizace'],
  routine: ['day', 'jak vypadá běžný týden'],
  journal: ['day', 'zápisy a diktování'],
  timers: ['day', 'rychlé, vlastní a uložené'],
  stickies: ['day', 'poznámky na ploše počítače'],
  'night-and-morning': ['home', 'brief, pravidla, svítání'],
  weather: ['home', 'předpověď na den'],
  lights: ['home', 'světla v místnosti'],
  music: ['home', 'přehrávač a ztlumení'],
  'bedside-kiosk': ['home', 'zámek a druhý monitor'],
  gallery: ['files', 'fotky s popisem'],
  storage: ['files', 'soubory mezi zařízeními'],
  whiteboards: ['files', 'plochy s Kacey'],
  notifications: ['files', 'hlídač zpráv'],
  voice: ['self', 'diktování a slovo KC'],
  'web-search': ['self', 'hledání a čtení stránek'],
  'self-build': ['self', 'nové pluginy z chatu']
};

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

/** A few words for the line: ours, or the first clause of the plugin's own description. */
function shortWords(p) {
  if (KNOWN[p.id] && p.source === 'bundled') return KNOWN[p.id][1];
  var first = String(p.description || '').split(/[:;(]|\.\s|\.$/)[0].trim();
  return (first.length > 70 ? first.slice(0, 68).replace(/\s+\S*$/, '') + '…' : first) || SOURCE[p.source] || '';
}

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
 * list hides it. "Později" hides it until the list changes; the Plugins page
 * keeps the same under Změny.
 */
export function showRestartBanner(reasons) {
  reasons = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
  lastReasons = reasons;
  paintChanges();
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

function paintChanges() {
  if (!changesEl) return;
  fill(changesEl, [
    lastReasons.length
      ? [el('p.muted-3', 'Tohle se projeví po restartu:'), el('div.lines', reasonLines(lastReasons).map(function (l) { return ui.row({ title: l }); }))]
      : el('p.muted-3', 'Některé změny se projeví po restartu. Teď žádná nečeká.'),
    el('div.row', ui.button({ label: 'Restartovat Kacey', onClick: askRestart }))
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
}

/* ---- the list ---------------------------------------------------------- */

function paintNote() {
  var all = plugins.filter(function (p) { return !p.candidate; });
  setViewNote('plugins', all.filter(function (p) { return p.enabled; }).length + ' z ' + all.length + ' zapnuto');
}

async function refresh() {
  var r = await call('GET', '/api/plugins');
  if (!r.ok) {
    fill(sideEl, []);
    fill(listEl, ui.empty({ text: r.status === 404
      ? 'Tahle verze serveru pluginy ještě nemá.'
      : String(r.data.error || 'Seznam pluginů se nenačetl.') }));
    return;
  }
  plugins = Array.isArray(r.data.plugins) ? r.data.plugins : [];
  if (r.data.system) {
    system = Object.assign({}, system || {}, r.data.system);
    showRestartBanner(r.data.system.restartRequired || []);
  }
  paintNote();
  paintList();
}

function group(title, rows) {
  return rows.length ? [el('h2.sideh', title), el('div.lines', rows)] : null;
}

function paintList() {
  if (!listEl) return;
  // The switch or the button that was pressed keeps the focus over the redraw.
  var at = document.activeElement, held = at && root.contains(at) && at.closest('[data-id]');
  var heldId = held && held.getAttribute('data-id'), heldSwitch = at && at.classList.contains('switch');

  var known = function (p) { return !p.candidate && p.source === 'bundled' && KNOWN[p.id]; };
  var order = Object.keys(KNOWN);
  var inSection = function (id) {
    return plugins.filter(function (p) { return known(p) && KNOWN[p.id][0] === id; })
      .sort(function (a, b) { return order.indexOf(a.id) - order.indexOf(b.id); }).map(row);
  };
  var byName = function (a, b) { return String(a.name || a.id).localeCompare(String(b.name || b.id), 'cs'); };

  fill(sideEl, SECTIONS.filter(function (s) { return s.side; }).map(function (s) { return group(s.title, inSection(s.id)); }));
  fill(listEl, [
    group('Kacey', [ui.row({
      title: 'Jádro', meta: 'chat, paměť, kalendář, nastavení. Nejde vypnout',
      trailing: system && system.version ? 'KC ' + system.version : 'otevřít', onClick: function () { go('controller'); }
    })]),
    group('Ke zkoušce', plugins.filter(function (p) { return p.candidate; }).sort(byName).map(row)),
    SECTIONS.filter(function (s) { return !s.side; }).map(function (s) { return group(s.title, inSection(s.id)); }),
    group('Další', plugins.filter(function (p) { return !p.candidate && !known(p); }).sort(byName).map(row))
  ]);

  if (heldId) {
    var again = root.querySelector('[data-id="' + CSS.escape(heldId) + '"]');
    var target = again && (heldSwitch ? again.querySelector('.switch') : again.querySelector('.linkbtn'));
    if (target) target.focus({ preventScroll: true });
  }
}

function linkBtn(label, name, run, danger) {
  return el('button.linkbtn' + (danger ? '.linkbtn--danger' : ''), { type: 'button', 'aria-label': label + ': ' + name, onclick: run }, label);
}

function row(p) {
  var name = p.name || p.id;
  var failed = !p.candidate && p.enabled && p.status === 'failed';
  var node = ui.row({
    title: name,
    meta: failed || p.error ? 'nefunguje: ' + String(p.error || 'nespustil se') : shortWords(p),
    trailing: p.candidate
      // A candidate is compared, accepted and rejected on self-build's page.
      ? [registry.views.has('builds') ? linkBtn('Porovnat', name, function () { go('builds'); }) : null, linkBtn('Podrobnosti', name, function () { openPlugin(p); })]
      : [
        ui['switch']({
          on: !!p.enabled, label: name, disabled: !!p.core, busy: !!busy[p.id],
          tip: p.core ? 'Součást jádra, nejde vypnout' : null,
          onChange: function () { toggle(p); }
        }),
        linkBtn('Podrobnosti', name, function () { openPlugin(p); })
      ]
  });
  node.setAttribute('data-id', p.id + (p.candidate ? '@candidate' : ''));
  if (failed || p.error) node.classList.add('is-err');
  return node;
}

/* ---- on / off ---------------------------------------------------------- */

async function toggle(p) {
  if (busy[p.id] || p.core) return;
  /* An imported plugin runs only with the capabilities the owner ticks; the
     server needs that list (grant) with the enable request. */
  var grant;
  if (!p.enabled && p.source === 'imported') {
    if ((p.capabilities || []).length) {
      grant = await askCapabilities(p);
      if (!grant) { paintList(); return; }
    } else grant = [];
  }
  await setEnabled(p, !p.enabled, false, grant);
}

async function setEnabled(p, on, cascade, grant) {
  var name = p.name || p.id;
  busy[p.id] = true;
  paintList();
  var body = {};
  if (cascade) body.cascade = true;
  if (on && Array.isArray(grant)) body.capabilities = grant;
  var r = await call('POST', '/api/plugins/' + pid(p) + '/' + (on ? 'enable' : 'disable'), body);
  busy[p.id] = false;

  if (r.status === 409 && !on && Array.isArray(r.data.dependents) && r.data.dependents.length) {
    await refresh();
    var yes = await confirmSheet('Bez něj nemůžou běžet: ' + r.data.dependents.map(nameOf).join(', ') + '. Vypnou se s ním.',
      { title: 'Vypnout ' + name, ok: 'Vypnout i závislé', cancel: 'Nechat', danger: true });
    if (yes) await setEnabled(p, false, true);
    return;
  }
  if (!r.ok) {
    say((on ? 'Zapnout ' : 'Vypnout ') + name + ' se nepovedlo: ' + why(r) + '.');
    await refresh();
    return;
  }
  var affected = (r.data.affected || []).filter(function (id) { return id !== p.id; });
  say(name + (on ? ' zapnut' : ' vypnut') + (affected.length ? ', i ' + affected.map(nameOf).join(', ') : ''));
  await refresh();
  loadPlugins();
  checkSystem();
}

var CAP_WORDS = {
  db: 'vlastní tabulky', kv: 'vlastní klíče', files: 'vlastní složka se soubory',
  llm: 'volat jazykový model', 'memory.read': 'číst paměť Kacey', 'memory.write': 'zapisovat do paměti Kacey',
  'calendar.write': 'zapisovat do kalendáře', 'notifications.read': 'číst oznámení z telefonu',
  secrets: 'číst klíče z nastavení serveru', 'audio.speak': 'mluvit', 'audio.mic': 'poslouchat mikrofon',
  'device.screen': 'ovládat obrazovku', schedule: 'plánované úlohy', net: 'přístup na internet',
  'process.spawn': 'spouštět programy', 'http.public': 'přijímat data zvenku'
};

function capWord(c) {
  if (CAP_WORDS[c]) return CAP_WORDS[c];
  if (/^host:/.test(c)) return 'mluvit se službou ' + c.slice(5);
  return c;
}

/**
 * Which capabilities an imported plugin may have: every one it wants has to be
 * ticked before it can run. Resolves to the list, or null when it stays off.
 * `extra`: nodes under them (the import's review).
 */
function askCapabilities(p, extra) {
  var caps = p.capabilities || [], ticked = [];
  return new Promise(function (resolve) {
    var answered = false, yes = null;
    var sheet = openModal({
      title: extra ? 'Import pluginu' : 'Zapnout plugin',
      mount: function (body) {
        fill(body, [
          el('h3.sideh', ['Projdi, co plugin chce', el('span.muted-3', (p.name || p.id) + (p.version ? ' ' + p.version : ''))]),
          el('p.muted-3', caps.length ? 'Zaškrtni, s čím souhlasíš. Zapnout jde, až souhlasíš se vším.' : 'Nechce žádná zvláštní oprávnění.'),
          caps.length ? el('div.lines', caps.map(function (c) {
            return ui.row({ title: capWord(c), leading: ui.check({ on: false, label: capWord(c), onChange: function (on) {
              ticked = ticked.filter(function (x) { return x !== c; }).concat(on ? [c] : []);
              yes.disabled = ticked.length < caps.length;
            } }) });
          })) : null,
          (p.sideEffects || []).length ? el('p.muted-3', 'Může mít vedlejší účinky: ' + p.sideEffects.join(', ') + '.') : null,
          extra || null
        ]);
      },
      actions: [
        { label: 'Povolit a zapnout', kind: 'accent', run: function (close) { answered = true; close(); resolve(caps.filter(function (c) { return ticked.indexOf(c) >= 0; })); } },
        { label: 'Nechat vypnutý', run: function (close) { answered = true; close(); resolve(null); } }
      ],
      onClose: function () { if (!answered) resolve(null); }
    });
    yes = sheet.el.querySelector('.btn--accent');
    yes.disabled = caps.length > 0;
  });
}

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
      ['Oprávnění', caps.length ? caps.map(capWord).join(', ') : 'žádná'],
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

/* ---- import ------------------------------------------------------------- */

function importFailed(fileName, text, retry) {
  openModal({
    title: 'Import pluginu',
    mount: function (body) { fill(body, [el('h3.sideh', fileName + ' se nepodařilo importovat'), el('p.plugwin__err', String(text))]); },
    actions: (retry ? [{ label: retry.label, kind: 'danger', run: function (close) { close(); retry.run(); } }] : []).concat([{ label: 'Zavřít', kind: retry ? '' : 'accent' }])
  });
}

async function importFile(file, cascade) {
  if (!file) return;
  if (file.size > MAX_KPZ) { importFailed(file.name, 'Balíček je větší než 20 MB.'); return; }
  say('Importuji ' + file.name);
  var buf;
  try { buf = await file.arrayBuffer(); } catch (e) { importFailed(file.name, 'Soubor se nepodařilo přečíst.'); return; }
  var r = await call('POST', '/api/plugins/import' + (cascade ? '?cascade=1' : ''), undefined, buf);
  if (r.status === 409 && Array.isArray(r.data.dependents) && r.data.dependents.length && !cascade) {
    importFailed(file.name, 'Na pluginu závisí ' + r.data.dependents.map(nameOf).join(', ') + '. Při nahrazení se vypnou.',
      { label: 'Nahradit a vypnout závislé', run: function () { importFile(file, true); } });
    return;
  }
  if (!r.ok) { importFailed(file.name, r.data.error || 'Import se nepovedl (' + r.status + ').'); return; }
  await refresh();
  checkSystem();

  // Installed, but off: what it wants, and whether to turn it on.
  var got = r.data.plugin && typeof r.data.plugin === 'object' ? r.data.plugin : { id: r.data.plugin };
  var p = plugins.filter(function (x) { return x.id === got.id && !x.candidate; })[0] || got;
  var rv = r.data.review || {}, files = rv.files || [];
  var total = files.reduce(function (s, f) { return s + (Number(f.bytes) || 0); }, 0);
  var grant = await askCapabilities(Object.assign({}, p, { capabilities: rv.capabilities || p.capabilities, sideEffects: rv.sideEffects || p.sideEffects }), [
    ui.readout({ rows: [
      ['Nástroje pro Kacey', listOrDash(ids(rv.tools))],
      ['Adresy', listOrDash(rv.routes)],
      ['Soubory', count(files.length, 'soubor', 'soubory', 'souborů') + ', ' + bytes(total)]
    ] }),
    files.length ? el('details.plugwin__all', [el('summary', 'Seznam souborů'),
      ui.readout({ rows: files.map(function (f) { return [f.path, bytes(f.bytes)]; }) })]) : null
  ]);
  if (grant) await setEnabled(p, true, false, grant);
  else say((p.name || p.id) + ' je nainstalovaný, ale vypnutý');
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
  root.classList.add('view--sides', 'view--plugins');

  fileInput = el('input', {
    type: 'file', accept: '.kpz,.zip,application/zip', hidden: true, 'aria-hidden': 'true', tabindex: '-1',
    onchange: function () { var f = fileInput.files && fileInput.files[0]; fileInput.value = ''; importFile(f); }
  });
  sideEl = el('div.col.sidecol');
  listEl = el('div.col.page', el('p.muted-3', 'Načítám pluginy…'));
  changesEl = el('div.plugwin');

  fill(root, [
    sideEl, listEl,
    el('div.col.sidecol', [
      el('div.pagedock', ui.button({ label: 'Importovat plugin', kind: 'accent', onClick: function () { fileInput.click(); } })),
      el('section', [el('h2.sideh', 'Změny'), changesEl]),
      fileInput
    ])
  ]);
  paintChanges();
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
