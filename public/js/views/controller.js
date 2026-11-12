/* =========================================================================
   THE CONTROLLER.

   What is connected, and what Kacey is allowed to use. Everything here is a
   real switch: the tool chips are sent to the agent as the allow-list when the
   next session opens, and the data sources and memory sections are stored where
   the rest of the app reads them.

   The telemetry readouts live in this view too (js/ui/telemetry.js fills them).
   They belong with the switches: this is the page you open when you want to
   know what Kacey is actually doing.

   A row marked "not built yet" is not a stub pretending to work — the switch
   is visibly dashed and says so when tapped. Better than hiding the plan.
   ========================================================================= */

import { $ } from '../core/dom.js';
import { el, fill } from '../core/el.js';
import * as store from '../core/store.js';
import { onEnter, currentView } from '../ui/router.js';
import { say } from '../ui/toast.js';
import { primeTTS, cancelSpeech, feedTTS, flushTTS } from '../voice/tts.js';
import { go } from '../ui/router.js';

var SOURCES = [
  { key: 'cal_osobni', name: 'Kalendář · osobní', meta: 'čte se z klaus_memory' },
  { key: 'cal_prace', name: 'Kalendář · práce', meta: 'čte se z klaus_memory' },
  { key: 'cal_rodina', name: 'Kalendář · rodina', meta: 'čte se z klaus_memory' },
  { key: 'mail', name: 'Pošta', meta: 'v plánu · souhrny jen ke čtení', planned: true },
  { key: 'health', name: 'Zdraví — spánek, běhy', meta: 'export z hodinek · v plánu', planned: true },
  // Světla v místnosti: the lights plugin's setting `show` (Pluginy → Světla).
  // Hudba — Spotify: the music plugin's setting `showPlayer` (Pluginy → Hudba).
];

/* "osobní" → its switch key "cal_osobni", the same mapping the night run uses (plugins/night-and-morning/server/store.js). */
function sourceKey(source) {
  return 'cal_' + String(source || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

var calCounts = null;      // { cal_osobni: 41, … } from /api/calendar/sources, or null before it answers

function loadCalCounts() {
  return fetch('/api/calendar/sources').then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
    if (!b || !b.sources) return;
    calCounts = {};
    b.sources.forEach(function (s) { calCounts[sourceKey(s.source)] = s.count; });
    if ($('ctrlSources')) fill($('ctrlSources'), SOURCES.map(function (r) { return toggleRow('sources', r); }));
  }).catch(function () { /* no numbers rather than wrong ones */ });
}

function eventsWord(n) { return n + (n === 1 ? ' událost' : n > 1 && n < 5 ? ' události' : ' událostí'); }

/** A row's meta with the number the design puts after it, when there is a real one. */
function metaOf(group, row) {
  if (group === 'sources' && calCounts && calCounts[row.key] != null) return row.meta + ' · ' + eventsWord(calCounts[row.key]);
  if (group === 'memory' && row.key === 'journal') {
    var n = ((store.data.journal || {}).entries || []).length;
    return row.meta + (n ? ' · ' + n : '');
  }
  return row.meta;
}

var MEMORY = [
  { key: 'people', name: 'Lidé', meta: 'entity a vztahy' },
  { key: 'work', name: 'Práce', meta: 'projekty a rozhodnutí' },
  { key: 'health', name: 'Tělo a zdraví', meta: 'poznámky' },
  { key: 'journal', name: 'Deník', meta: 'zápisy, souhrny' },
  { key: 'dreams', name: 'Noční konsolidace', meta: 'v plánu · noční shrnování', planned: true }
];

function toggleRow(group, row) {
  var on = (store.data.settings[group] || {})[row.key] !== false;

  var sw = el('button.switch', {
    type: 'button', 'aria-label': 'Přepnout ' + row.name,
    'aria-pressed': String(row.planned ? false : on),
    disabled: row.planned || false,
    onclick: function () {
      if (row.planned) { say(row.name + ' zatím není hotové — přepínač ožije, až to dorazí.'); return; }
      store.flip(group, row.key);
    }
  }, el('span.switch__knob'));

  // A disabled button does not fire click, so the explanation needs its own
  // target — otherwise tapping a planned row does nothing at all.
  var wrap = row.planned
    ? el('span', {
        onclick: function () { say(row.name + ' zatím není hotové — přepínač ožije, až to dorazí.'); },
        style: 'display:contents'
      }, sw)
    : sw;

  return el('div.srow', [
    el('span.srow__text', [el('b', row.name), el('em', metaOf(group, row))]),
    el('span.srow__state' + (row.planned ? '.is-planned' : ''),
      row.planned ? 'zatím není' : (on ? 'používá se' : 'vypnuto')),
    wrap
  ]);
}

/** A tool's short name — the MCP prefix is the same on every one of them. */
function shortName(tool) {
  var parts = String(tool).split('__');
  return parts[parts.length - 1] || tool;
}

function renderTools() {
  var tools = store.data.settings.tools || {};
  var names = Object.keys(tools).sort();

  fill($('ctrlTools'), names.length ? names.map(function (name) {
    var on = tools[name] !== false;
    return el('button.chip.chip--tool', {
      type: 'button', 'aria-pressed': String(on), title: name,
      onclick: function () {
        store.flip('tools', name);
        say(shortName(name) + (on ? ' zakázán.' : ' povolen.') + ' Platí od příští relace.');
      }
    }, shortName(name) + (on ? '' : ' · zakázáno'));
  }) : el('p.muted-3', 'Server zatím nehlásí žádné nástroje.'));

  var denied = store.data.deniedTools || [];
  fill($('ctrlDenied'), denied.length
    ? [el('p.denied__lede', ['Trvale zakázané konfigurací serveru', el('span.desk-only', ' — přepínač tu není, protože by nic nedělal'), ':']),
       el('p.denied__list', denied.map(shortName).join(', '))]
    : null);
}

/* "Noc a ráno", "Stav noci" (with "Spustit noční běh teď") and "Ranní checklist" are
   the night-and-morning plugin's blocks, mounted into the Controller's block
   slots (night-and-morning.settings / .status / .checklist). */

/* The second monitor is the bedside-kiosk plugin's settings group. */

/* Hlasitost Kacey (the voice plugin) shows when Kacey set it itself. */

function render() {
  if (!$('ctrlSources')) return;
  if (!calCounts) loadCalCounts();
  fill($('ctrlSources'), SOURCES.map(function (r) { return toggleRow('sources', r); }));
  fill($('ctrlMemory'), MEMORY.map(function (r) { return toggleRow('memory', r); }));
  renderTools();
}

export function initController(restartSession) {
  if (!$('ctrlSources')) return;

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
     plugin's rows, mounted into the Hlas group's block slot (voice.controls). */

  onEnter('controller', render);
  store.onChange(function () { if (currentView() === 'controller') render(); });
}
