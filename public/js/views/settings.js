/* =========================================================================
   NASTAVENÍ — the core settings view (route `controller`: Kacey 1's
   Controller, whose links, kiosk bookmarks and plugin hooks keep working).

   What is connected and what Kacey is allowed to use. Two kinds of setting:

     - the core settings (core/settings.js, GET/PUT /api/settings), the same
       on every device: Zdroje dat (which calendars the night's rules see),
       Sekce paměti, and Oprávnění nástrojů — the core tools (klaus-memory's
       and kacey-core's); a plugin's own tools are switched on Pluginy →
       Podrobnosti, its settings there too;
     - this device's: reading aloud, the language, the look (Podle času / Den / Večer), the
       readouts (ui/telemetry.js fills them), the two actions.

   Plugins mount their rows into the view's block slots while they are on
   (voice.controls under Hlas; night-and-morning's settings, status and
   checklist). mountCoreSettings(host) draws the three core groups anywhere
   else — the Pluginy page's "Kacey · jádro" row uses it.

   A row marked "zatím není" is a plan, not a stub pretending to work: the
   switch is visibly off and says so when tapped.
   ========================================================================= */

import { $ } from '../core/dom.js';
import { el, fill } from '../core/el.js';
import * as bus from '../core/bus.js';
import * as store from '../core/store.js';
import { onEnter, currentView } from '../ui/router.js';
import { say } from '../ui/toast.js';
import { onTheme, setThemeMode, themeSentence } from '../ui/theme.js';
import { primeTTS, cancelSpeech, feedTTS, flushTTS } from '../voice/tts.js';

/* The calendars Kacey 1 knew; /api/calendar/sources (the calendar plugin)
   adds any other one it holds events from. */
var CALENDARS = [
  { key: 'cal_osobni', name: 'Kalendář · osobní', meta: 'čte se z klaus_memory' },
  { key: 'cal_prace', name: 'Kalendář · práce', meta: 'čte se z klaus_memory' },
  { key: 'cal_rodina', name: 'Kalendář · rodina', meta: 'čte se z klaus_memory' }
];
var PLANNED = [
  { key: 'mail', name: 'Pošta', meta: 'v plánu · souhrny jen ke čtení', planned: true },
  { key: 'health', name: 'Zdraví — spánek, běhy', meta: 'export z hodinek · v plánu', planned: true }
  // Světla v místnosti: the lights plugin's setting `show` (Pluginy → Světla).
  // Hudba — Spotify: the music plugin's setting `showPlayer` (Pluginy → Hudba).
];

var MEMORY = [
  { key: 'people', name: 'Lidé', meta: 'entity a vztahy' },
  { key: 'work', name: 'Práce', meta: 'projekty a rozhodnutí' },
  { key: 'health', name: 'Tělo a zdraví', meta: 'poznámky' },
  { key: 'journal', name: 'Deník', meta: 'zápisy, souhrny' },
  { key: 'dreams', name: 'Noční konsolidace', meta: 'v plánu · noční shrnování', planned: true }
];

/* ---- the core settings, as the server has them ------------------------- */

var core = null;           // the last GET /api/settings, or null before it answers
var loading = null;
var calCounts = null;      // { cal_osobni: { n, name } } from /api/calendar/sources
var painters = [];         // one per place the core groups are drawn

/* "osobní" → its switch key "cal_osobni", the same mapping the night run uses
   (plugins/night-and-morning/server/store.js calendarAllowed). */
function sourceKey(source) {
  return 'cal_' + String(source || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}

function paint() {
  painters = painters.filter(function (p) { return p(); });
}

/** Fetch the core settings (and the calendars' counts); repaints every place. */
export function loadCore() {
  if (loading) return loading;
  loading = fetch('/api/settings', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (b) { if (b && b.values) core = b; })
    .catch(function () { /* offline: keep what is drawn */ })
    .then(function () { loading = null; paint(); });
  fetch('/api/calendar/sources').then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
    if (!b || !b.sources) return;
    calCounts = {};
    b.sources.forEach(function (s) { calCounts[sourceKey(s.source)] = { n: s.count, name: s.source }; });
    paint();
  }).catch(function () { /* the calendar plugin is off: no numbers rather than wrong ones */ });
  return loading;
}

function value(key, fallback) {
  var v = core && core.values ? core.values[key] : undefined;
  return v === undefined ? fallback : v;
}

/** PUT one core setting; the change is drawn at once and taken back if the server refuses. */
function save(key, next, undoText) {
  var prev = value(key, undefined);
  if (core) core.values[key] = next;
  paint();
  var body = { values: {} };
  body.values[key] = next;
  return fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
    .then(function (res) {
      if (!res.ok) throw new Error((res.b && res.b.errors && res.b.errors[key]) || (res.b && res.b.error) || 'chyba');
      if (core && res.b && res.b.values) core.values = res.b.values;
      paint();
      if (undoText) say(undoText);
    })
    .catch(function (err) {
      if (core) core.values[key] = prev;
      paint();
      say('Nastavení se neuložilo — ' + String(err.message || err).replace(/[.\s]+$/, '') + '.');
    });
}

/* ---- the rows ------------------------------------------------------------ */

function eventsWord(n) { return n + (n === 1 ? ' událost' : n > 1 && n < 5 ? ' události' : ' událostí'); }

function sourceRows() {
  var rows = CALENDARS.slice();
  if (calCounts) {
    Object.keys(calCounts).forEach(function (k) {
      if (!rows.some(function (r) { return r.key === k; })) rows.push({ key: k, name: 'Kalendář · ' + calCounts[k].name, meta: 'čte se z klaus_memory' });
    });
  }
  return rows.concat(PLANNED);
}

function metaOf(group, row) {
  if (group === 'sources' && calCounts && calCounts[row.key]) return row.meta + ' · ' + eventsWord(calCounts[row.key].n);
  if (group === 'memory' && row.key === 'journal') {
    // The journal plugin's entries (its app section), when it is on.
    var n = ((store.data.journal || {}).entries || []).length;
    return row.meta + (n ? ' · ' + n : '');
  }
  return row.meta;
}

function toggleRow(group, row) {
  var switches = value(group, {}) || {};
  var on = switches[row.key] !== false;
  var planned = function () { say(row.name + ' zatím není hotové — přepínač ožije, až to dorazí.'); };

  var sw = el('button.switch', {
    type: 'button', 'aria-label': 'Přepnout ' + row.name,
    'aria-pressed': String(row.planned ? false : on),
    disabled: row.planned || !core,
    onclick: function () {
      if (row.planned) { planned(); return; }
      var next = Object.assign({}, value(group, {}));
      next[row.key] = !on;
      save(group, next);
    }
  }, el('span.switch__knob'));

  // A disabled button does not fire click, so the explanation needs its own
  // target — otherwise tapping a planned row does nothing at all.
  var wrap = row.planned ? el('span', { onclick: planned, style: 'display:contents' }, sw) : sw;

  return el('div.srow', [
    el('span.srow__text', [el('b', row.name), el('em', metaOf(group, row))]),
    el('span.srow__state' + (row.planned ? '.is-planned' : ''),
      row.planned ? 'zatím není' : (on ? 'používá se' : 'vypnuto')),
    wrap
  ]);
}

function toolChips() {
  var tools = (core && core.tools) || [];
  if (!tools.length) return el('p.muted-3', core ? 'Server nehlásí žádné nástroje jádra.' : 'Načítám…');
  var denied = value('deniedTools', []) || [];
  return tools.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (t) {
    var on = denied.indexOf(t.fullName) === -1;
    return el('button.chip.chip--tool', {
      type: 'button', 'aria-pressed': String(on), title: t.fullName,
      onclick: function () {
        var next = (value('deniedTools', []) || []).filter(function (n) { return n !== t.fullName; });
        if (on) next.push(t.fullName);
        save('deniedTools', next, t.name + (on ? ' zakázán.' : ' povolen.') + ' Platí od příští relace.');
      }
    }, t.name + (on ? '' : ' · zakázáno'));
  });
}

function refusedNote() {
  var refused = (core && core.refused) || [];
  if (!refused.length) return null;
  return [
    el('p.denied__lede', ['Trvale zakázané konfigurací serveru', el('span.desk-only', ' — přepínač tu není, protože by nic nedělal'), ':']),
    el('p.denied__list', refused.join(', '))
  ];
}

/* ---- where they are drawn ----------------------------------------------- */

/** A painter for one set of hosts; false once they left the page. */
function painter(hosts) {
  return function () {
    if (!hosts.sources.isConnected) return false;
    fill(hosts.sources, sourceRows().map(function (r) { return toggleRow('sources', r); }));
    fill(hosts.memory, MEMORY.map(function (r) { return toggleRow('memory', r); }));
    fill(hosts.tools, toolChips());
    fill(hosts.denied, refusedNote());
    return true;
  };
}

/**
 * The three core groups into `host` (the Pluginy page's core row): Zdroje
 * dat, Sekce paměti, Oprávnění nástrojů — kept current while it is shown.
 */
export function mountCoreSettings(host) {
  var hosts = { sources: el('div'), memory: el('div'), tools: el('div.chips'), denied: el('div.denied') };
  fill(host, [
    el('p.plug__cap2', 'ZDROJE DAT'), hosts.sources,
    el('p.plug__cap2', 'SEKCE PAMĚTI'), hosts.memory,
    el('p.plug__cap2', 'NÁSTROJE JÁDRA'),
    el('p.ctrl__lede', 'Paměť a kalendář (klaus-memory) a nástroje aplikace (kacey-core). Nástroje pluginů se přepínají u každého pluginu.'),
    hosts.tools, hosts.denied
  ]);
  var p = painter(hosts);
  painters.push(p);
  p();
  loadCore();
}

export function initSettings(restartSession) {
  if (!$('ctrlSources')) return;

  var p = painter({ sources: $('ctrlSources'), memory: $('ctrlMemory'), tools: $('ctrlTools'), denied: $('ctrlDenied') });
  painters.push(p);
  p();

  /* Vzhled: this device's. The sentence keeps up with the clock (ui/theme.js). */
  var looks = $('themeSeg').querySelectorAll('[data-theme-mode]');
  Array.prototype.forEach.call(looks, function (b) {
    b.addEventListener('click', function () { setThemeMode(b.dataset.themeMode); });
  });
  onTheme(function (info) {
    Array.prototype.forEach.call(looks, function (b) { b.setAttribute('aria-pressed', String(b.dataset.themeMode === info.mode)); });
    $('themeSay').textContent = themeSentence(info);
  });

  $('introPlay').addEventListener('click', function () { if (window.kaceyLoading) window.kaceyLoading.play(); });

  $('testVoice').addEventListener('click', function () {
    primeTTS();
    cancelSpeech();
    feedTTS('Zkouška reproduktoru. Slyšíš mě. ');
    flushTTS();
    say('Přehrávám zkušební větu.');
  });

  $('restartSession').addEventListener('click', function () {
    restartSession();
    say('Relace restartována — otevírá se nová.');
  });

  /* Hlasitost Kacey, the wake word, Přepis řeči and the voice select: the voice
     plugin's rows, mounted into the Hlas group's block slot (voice.controls).
     Noc a ráno, Stav noci and Ranní checklist: the night-and-morning plugin's
     blocks in their slots. */

  onEnter('controller', loadCore);
  /* Another device (or a second tab) changed them: the server's core event. */
  bus.on('settings.changed', function (p) {
    if (p && p.values && core) { core.values = p.values; paint(); }
    else loadCore();
  });
  /* A plugin came or went: the calendar's counts may have appeared or gone. */
  bus.on('plugin.enabled', loadCore);
  bus.on('plugin.disabled', loadCore);
  /* The journal's count beside Deník follows the app document — redrawn only
     while one of the two pages shows it (the store changes many times a
     second while the routine is painted). */
  store.onChange(function () { var v = currentView(); if (v === 'controller' || v === 'plugins') paint(); });
}
