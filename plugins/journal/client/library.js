/* =========================================================================
   THE JOURNAL LIBRARY.

   Every entry, filterable and searchable. Cards rather than rows because what
   you are looking for is usually a feeling you half-remember, and a summary is
   the only thing that finds it.

   Filters are derived from the entries' own tags rather than fixed, so a tag
   Kacey adds in conversation turns up here without anything being changed.

   Kacey 2: the journal plugin's library view (plugins/journal/client); the
   pure parts (tags, excerpt, month note, Markdown) are in shared/journal.js.
   ========================================================================= */

import { $, el, fill, store, go, say } from '/js/sdk/kit.js';
import { openEntry, newEntry, forgetEntry } from './journal.js';
import { wordCount, allTags as tagsOf, excerpt, monthNote, whenLabel, toMarkdown } from '../shared/journal.js';

var k = null;

var filter = 'all';
var query = '';
var pendingDelete = null;   // entry id awaiting its second tap

function entries() { return store.data.journal.entries || []; }

function allTags() { return tagsOf(entries(), 6); }

function matching() {
  var q = query.trim().toLowerCase();
  return entries().filter(function (e) {
    var okFilter = filter === 'all'
      || (filter === 'unfinished' ? !!e.unfinished : (e.tags || []).indexOf(filter) >= 0);
    if (!okFilter) return false;
    if (!q) return true;
    return ((e.title || '') + ' ' + (e.text || '') + ' ' + (e.summary || '')).toLowerCase().indexOf(q) >= 0;
  }).slice().reverse();
}

function renderFilters() {
  var options = ['all', 'unfinished'].concat(allTags());
  fill($('libFilters'), options.map(function (f) {
    return el('button.chip.chip--filter', {
      type: 'button', 'aria-pressed': String(filter === f),
      onclick: function () { filter = f; render(); }
    }, f === 'all' ? 'Vše' : f === 'unfinished' ? 'Nedokončené' : f.charAt(0).toUpperCase() + f.slice(1));
  }));
}

/* Two taps, not a dialog. A journal entry is worth confirming — it is the one
   thing here nobody can write again — but a modal for every tidy-up is worse
   than the risk. The armed state reverts on its own after a few seconds. */
function deleteButton(entry) {
  var armed = pendingDelete === entry.id;
  return el('button.btn.btn--sm' + (armed ? '.btn--dangerfill' : '.btn--dangerghost'), {
    type: 'button',
    'aria-label': armed ? 'Opravdu smazat zápis' : 'Smazat zápis',
    onclick: function () {
      if (!armed) {
        pendingDelete = entry.id;
        render();
        setTimeout(function () {
          if (pendingDelete === entry.id) { pendingDelete = null; render(); }
        }, 4000);
        return;
      }
      pendingDelete = null;
      forgetEntry(entry.id);
      store.patch('journal', Object.assign({}, store.data.journal, {
        entries: entries().filter(function (x) { return x.id !== entry.id; })
      }));
      say('Zápis smazán · ' + (entry.title || 'bez názvu'));
    }
  }, armed ? 'Opravdu?' : '×');
}

function render() {
  if (!$('libEntries')) return;
  renderFilters();

  var list = matching();
  var total = entries().length;
  $('libCount').textContent = list.length + ' z ' + total + ' zobrazeno';

  fill($('libEntries'), list.length ? list.map(function (e) {
    return el('article.entry' + (e.unfinished ? '.is-unfinished' : ''), [
      el('div.entry__head', [
        el('span.entry__when', whenLabel(e.created) + (e.unfinished ? ' · nedokončeno' : '')),
        el('span', wordCount(e.text) + ' slov')
      ]),
      el('h3', e.title || 'Bez názvu'),
      el('p', excerpt(e.text)),
      e.summary ? el('p.entry__diag', e.summary) : null,
      el('div.entry__foot', [
        (e.tags || []).map(function (t) {
          return el('button.chip', { type: 'button', onclick: function () { filter = t; render(); } }, t);
        }),
        el('button.btn.btn--sm.push', {
          type: 'button',
          onclick: function () { openEntry(e.id); go('journal'); }
        }, 'Otevřít'),
        deleteButton(e)
      ])
    ]);
  }) : el('div.entry.entry--empty', [
    el('h3', 'Žádný zápis neodpovídá.'),
    el('p.desk-only', 'Zruš filtr, nebo začni novou relaci a vymluv se z toho.'),
    el('button.btn.btn--accent', {
      type: 'button',
      onclick: function () { filter = 'all'; query = ''; $('libQuery').value = ''; render(); }
    }, 'Zrušit filtry')
  ]));

  renderMonthNote();
}

/* A real observation about the month, computed from the entries — a made-up
   one would make the rest of the numbers here untrustworthy. */
function renderMonthNote() {
  $('libMonthNote').textContent = monthNote(entries(), new Date());
}

var wired = false;

export function initLibrary(kctx) {
  k = kctx;
  if (!$('libEntries') || wired) return;
  wired = true;

  $('libQuery').addEventListener('input', function () { query = $('libQuery').value; render(); });
  $('libNew').addEventListener('click', function () { newEntry(); go('journal'); });
  $('libReport').addEventListener('click', function () {
    say('Přehled vzorců se počítá z tvých zápisů — zeptej se na něj Kacey v chatu.');
  });
  $('libExport').addEventListener('click', exportEntries);

  store.onChange(function () { if (k && k.alive()) render(); });
  render();
}

/** The view is shown (index.js view.enter). */
export function renderLibrary() { render(); }

/* Markdown, one file, downloaded locally. Nothing leaves the machine — the
   journal is the most private thing in the app and an export that posted it
   somewhere would be the wrong default. */
function exportEntries() {
  var list = entries();
  if (!list.length) { say('Není co exportovat.'); return; }

  var blob = new Blob([toMarkdown(list, new Date())], { type: 'text/markdown' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'kacey-denik-' + new Date().toISOString().slice(0, 10) + '.md';
  a.click();
  URL.revokeObjectURL(url);
  say('Exportováno ' + list.length + ' zápisů do Markdownu.');
}
