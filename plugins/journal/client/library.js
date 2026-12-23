/* =========================================================================
   THE JOURNAL LIBRARY.

   Every entry, a line each: its title, its tags, its day. Searching goes
   through the text too, and then a line shows a piece of it, because what
   you are looking for is usually a feeling you half-remember.

   Filters are derived from the entries' own tags rather than fixed, so a tag
   Kacey adds in conversation turns up here without anything being changed.

   Kacey 2: the journal plugin's library view (plugins/journal/client); the
   pure parts (tags, excerpt, month note, Markdown) are in shared/journal.js.
   ========================================================================= */

import { $, el, fill, ui, store, go, say, submit } from '/js/sdk/kit.js';
import { openEntry, newEntry, forgetEntry } from './journal.js';
import { allTags as tagsOf, excerpt, monthNote, shortDay, tagWord, toMarkdown } from '../shared/journal.js';

var k = null;

var filter = 'all';
var query = '';
var MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
var pendingDelete = null;   // entry id awaiting its second tap

function entries() { return store.data.journal.entries || []; }

function allTags() { return tagsOf(entries(), 12); }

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
    }, f === 'all' ? 'Vše' : f === 'unfinished' ? 'Nedokončené' : tagWord(f));
  }));
}

/* Two taps, not a dialog, and a way back after. A journal entry is worth
   confirming: it is the one thing here nobody can write again. The armed
   state reverts on its own after a few seconds. */
function deleteButton(entry) {
  var armed = pendingDelete === entry.id;
  return el('button.link.link--danger', {
    type: 'button', 'aria-label': (armed ? 'Opravdu smazat zápis ' : 'Smazat zápis ') + (entry.title || ''),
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
      write(entries().filter(function (x) { return x.id !== entry.id; }));
      say('Zápis smazán', { label: 'Vrátit', run: function () {
        if (entries().some(function (x) { return x.id === entry.id; })) return;
        write(entries().concat([entry]).sort(function (a, b) { return a.created < b.created ? -1 : a.created > b.created ? 1 : 0; }));
      } });
    }
  }, armed ? 'Opravdu?' : 'Smazat');
}
function write(next) { store.patch('journal', Object.assign({}, store.data.journal, { entries: next })); }

/* A piece of the text around what was searched for. */
function found(e) {
  var q = query.trim().toLowerCase(), text = String(e.text || '').replace(/\s+/g, ' ');
  var at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at === -1) return q ? excerpt(e.text) : null;
  return (at > 40 ? '…' : '') + text.slice(Math.max(0, at - 40), at + q.length + 80) + (text.length > at + q.length + 80 ? '…' : '');
}

function row(e) {
  var under = (e.tags || []).map(tagWord);
  if (e.unfinished) under.push('nedokončené');
  var piece = found(e);
  return ui.row({
    key: e.id, title: e.title || 'Bez názvu', tip: e.summary || excerpt(e.text),
    meta: [under.length ? under.join(', ') : 'bez štítku', piece ? el('span.jrlib__find', piece) : null],
    trailing: [shortDay(e.created), deleteButton(e)],
    onClick: function () { openEntry(e.id); go('journal'); }
  });
}

function render() {
  if (!$('libEntries')) return;
  renderFilters();
  var list = matching(), total = entries().length;
  var words = total + (total === 1 ? ' zápis' : total >= 2 && total <= 4 ? ' zápisy' : ' zápisů');
  if (k) {
    k.viewNote('library', list.length === total ? words : list.length + ' z ' + words);
    k.nav.badge('library', total ? String(total) : '');
  }
  fill($('libEntries'), list.length ? list.map(row) : [
    el('p.muted-3', total ? 'Žádný zápis neodpovídá.' : 'Zatím žádný zápis. Začni nový a vymluv se z toho.'),
    total ? el('div.row', ui.button({ label: 'Zrušit filtry', onClick: function () { filter = 'all'; query = ''; $('libQuery').value = ''; render(); } })) : null
  ]);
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
    go('main');
    submit('Udělej mi přehled deníku za ' + MONTHS[new Date().getMonth()] + ': o čem jsem psal nejčastěji a co se opakovalo.');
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
