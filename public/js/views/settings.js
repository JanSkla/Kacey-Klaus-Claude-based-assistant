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
import { onTheme, setThemeMode, themeInfo, themeSentence } from '../ui/theme.js';
import { primeTTS, cancelSpeech, feedTTS, flushTTS } from '../voice/tts.js';
import { confirmSheet, setViewNote } from '../core/plugins.js';
import * as ui from '../sdk/ui.js';
import { mountSecurity } from './security.js';

/* The calendars Kacey 1 knew; /api/calendar/sources (the calendar plugin)
   adds any other one it holds events from. */
var CALENDARS = [
  { key: 'cal_osobni', name: 'Osobní kalendář', meta: 'čte se z klaus_memory' },
  { key: 'cal_prace', name: 'Pracovní kalendář', meta: 'čte se z klaus_memory' },
  { key: 'cal_rodina', name: 'Rodinný kalendář', meta: 'čte se z klaus_memory' }
];
var PLANNED = [
  { key: 'mail', name: 'Pošta', meta: 'v plánu, souhrny jen ke čtení', planned: true },
  { key: 'health', name: 'Zdraví', meta: 'v plánu, export z hodinek', planned: true }
  // Světla v místnosti: the lights plugin's setting `show` (Pluginy → Světla).
  // Hudba — Spotify: the music plugin's setting `showPlayer` (Pluginy → Hudba).
];

var MEMORY = [
  { key: 'people', name: 'Lidé', meta: 'entity a vztahy' },
  { key: 'work', name: 'Práce', meta: 'projekty a rozhodnutí' },
  { key: 'health', name: 'Tělo a zdraví', meta: 'poznámky' },
  { key: 'journal', name: 'Deník', meta: 'zápisy a souhrny' },
  { key: 'dreams', name: 'Noční konsolidace', meta: 'v plánu, noční shrnování', planned: true }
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
      if (!rows.some(function (r) { return r.key === k; })) rows.push({ key: k, name: 'Kalendář ' + calCounts[k].name, meta: 'čte se z klaus_memory' });
    });
  }
  return rows.concat(PLANNED);
}

function metaOf(group, row) {
  if (group === 'sources' && calCounts && calCounts[row.key]) return eventsWord(calCounts[row.key].n);
  if (group === 'memory' && row.key === 'journal') {
    // The journal plugin's entries (its app section), when it is on.
    var n = ((store.data.journal || {}).entries || []).length;
    return row.meta + (n ? ', ' + n : '');
  }
  return row.meta;
}

function toggleRow(group, row) {
  if (row.planned) {
    return ui.row({
      title: row.name, meta: row.meta, trailing: 'zatím ne',
      onClick: function () { say(row.name + ' zatím není hotové, přepínač přibude, až to dorazí.'); }
    });
  }
  var on = (value(group, {}) || {})[row.key] !== false;
  return ui.setting({
    title: row.name, meta: metaOf(group, row),
    control: ui['switch']({
      on: on, label: row.name, disabled: !core,
      onChange: function (v) {
        var next = Object.assign({}, value(group, {}));
        next[row.key] = v;
        save(group, next);
      }
    })
  });
}

/* The core's tools in plain words; the tool's own name is in the tooltip. */
var TOOL_WORDS = {
  memory_search: 'Hledat v paměti', memory_get_facts: 'Číst fakta', memory_entity_candidates: 'Hledat osoby a věci',
  memory_briefing: 'Číst přehled', memory_remember: 'Zapisovat do paměti', memory_retract_fact: 'Mazat z paměti',
  memory_open_session: 'Začít sezení', memory_close_session: 'Ukončit sezení', memory_ingest_turn: 'Ukládat rozhovor',
  journal_day: 'Číst den v deníku', journal_search: 'Hledat v deníku',
  calendar_day: 'Číst kalendář', calendar_conflicts: 'Hledat kolize', calendar_create: 'Přidat událost',
  calendar_update: 'Upravit událost', calendar_delete: 'Smazat událost', calendar_sync: 'Synchronizovat kalendář',
  calendar_sources: 'Číst zdroje kalendáře', app_read: 'Číst aplikaci', layout_read: 'Číst rozložení', layout_edit: 'Upravit rozložení'
};
function toolWord(t) { return TOOL_WORDS[t.name] || t.name; }

function toolChips() {
  var tools = (core && core.tools) || [];
  if (!tools.length) return el('p.muted-3', core ? 'Server nehlásí žádné nástroje jádra.' : 'Načítám…');
  var denied = value('deniedTools', []) || [];
  return tools.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (t) {
    var on = denied.indexOf(t.fullName) === -1;
    return el('button.chip.chip--tool', {
      type: 'button', 'aria-pressed': String(on), title: t.fullName + (on ? ', povoleno' : ', zakázáno'),
      onclick: function () {
        var next = (value('deniedTools', []) || []).filter(function (n) { return n !== t.fullName; });
        if (on) next.push(t.fullName);
        save('deniedTools', next, toolWord(t) + (on ? ': zakázáno' : ': povoleno') + ', platí od příští relace');
      }
    }, toolWord(t));
  });
}

function refusedNote() {
  var refused = (core && core.refused) || [];
  if (!refused.length) return null;
  return [
    el('p.muted-3', 'Server trvale zakazuje: ' + refused.join(', ') + '.')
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
    $('themeFlip').textContent = info.theme === 'day' ? 'Ukázat večer' : 'Ukázat den';
  });
  $('themeFlip').addEventListener('click', function () { setThemeMode(themeInfo().theme === 'day' ? 'evening' : 'day'); });
  setViewNote('controller', 'co je připojené a co smí Kacey použít');

  $('introPlay').addEventListener('click', function () { if (window.kaceyLoading) window.kaceyLoading.play(); });

  $('testVoice').addEventListener('click', function () {
    primeTTS();
    cancelSpeech();
    feedTTS('Zkouška reproduktoru. Slyšíš mě. ');
    flushTTS();
    say('Přehrávám zkušební větu.');
  });

  $('layoutOpen').addEventListener('click', function () {
    import('../core/layout.js').then(function (m) { m.openLayoutWindow(); });
  });
  $('restartSession').addEventListener('click', function () {
    confirmSheet('Otevře se nová konverzace. Paměť, úkoly i kalendář zůstanou.',
      { title: 'Restartovat relaci', ok: 'Restartovat relaci', cancel: 'Nechat', danger: true }).then(function (yes) {
      if (!yes) return;
      restartSession();
      say('Relace restartována');
    });
  });

  /* Hlasitost Kacey, the wake word, Přepis řeči and the voice select: the voice
     plugin's rows, mounted into the Hlas group's block slot (voice.controls).
     Noc a ráno, Stav noci and Ranní checklist: the night-and-morning plugin's
     blocks in their slots. */

  onEnter('controller', mountSecurity($('ctrlSecurity')));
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
