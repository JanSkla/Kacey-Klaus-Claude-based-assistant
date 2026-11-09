/* =========================================================================
   journal — client entry (Kacey 1: public/js/views/journal.js, library.js,
   the journal + library sections of index.html).

   - views: journal (Deník — one entry at a time, typed or dictated; a
     primary nav item, order 30), library (Knihovna deníku — every entry as
     a card, search, tag filters, delete, Markdown export);
   - block: today (Deník — the rozepsaný zápis / the last one, Nový zápis,
     Knihovna) for the layout mesh;
   - client service notes.v1 for other plugin UIs / the shell:
     { entries, open(id), newEntry(), startDictation() }.

   Data: the legacy app section `journal` ({ entries }) through the kit's
   store (GET /api/app, PUT /api/app/journal with origin) — owned by this
   plugin's server. Kacey's app_journal_add arrives as app_changed with undo
   (the store reloads and offers Vrátit zpět).
   ========================================================================= */

import { el, fill, store, go } from '/js/sdk/kit.js';
import {
  initJournal, enterJournal, stopDictation, startDictation, newEntry, openEntry, entries, disposeJournal
} from './journal.js';
import { initLibrary, renderLibrary } from './library.js';
import { wordCount, whenLabel } from '../shared/journal.js';

export default function register(k) {
  var views = [
    k.view({
      id: 'journal', template: './view.html', css: './view.css', className: 'view--triple',
      enter: function () { enterJournal(); },
      // Leaving the view must let go of the microphone.
      leave: function () { stopDictation(); }
    }),
    k.view({
      id: 'library', template: './library.html', css: './view.css', className: 'view--wide',
      enter: function () { renderLibrary(); }
    })
  ];

  k.provide('notes.v1', {
    entries: entries,
    open: function (id) { openEntry(id); go('journal'); },
    newEntry: function () { newEntry(); go('journal'); },
    startDictation: function () { go('journal'); startDictation(); }
  });

  /* ---- block journal.today -------------------------------------------- */
  var hosts = new Set();

  function renderBlock(host) {
    var all = entries();
    var open = all.filter(function (e) { return e.unfinished; }).pop() || null;
    var last = all.length ? all[all.length - 1] : null;
    var lines = [];
    if (open) {
      lines.push(el('p.journal-today__line', ['Rozepsané: ', el('b', open.title || 'Bez názvu'), ' · ' + wordCount(open.text) + ' slov']));
    }
    if (last && last !== open) {
      lines.push(el('p.journal-today__line', ['Poslední: ', el('b', last.title || 'Bez názvu'), ' · ' + whenLabel(last.created)]));
    }
    if (!lines.length) lines.push(el('p.muted-3.journal-today__line', 'Zatím žádný zápis.'));

    fill(host, el('section.card.journal-today', { 'data-plugin': 'journal' }, [
      el('div.card__head', [
        el('h2.card__title', 'Deník'),
        el('span.muted.push', all.length + ' zápisů')
      ]),
      el('div.journal-today__body', lines),
      el('div.card__foot.row', [
        el('button.btn.btn--accent.btn--sm', {
          type: 'button',
          onclick: function () { if (open) openEntry(open.id); else newEntry(); go('journal'); }
        }, open ? 'Pokračovat' : 'Nový zápis'),
        el('button.btn.btn--sm', { type: 'button', onclick: function () { go('library'); } }, 'Knihovna')
      ])
    ]));
  }

  k.block({
    id: 'today',
    css: './view.css',
    mount: function (host) { hosts.add(host); renderBlock(host); },
    unmount: function (host) { hosts.delete(host); }
  });

  Promise.all(views.map(function (v) { return v && v.mounted; })).then(function () {
    if (!k.alive()) return;
    initJournal(k);
    initLibrary(k);
  });
  store.onChange(function () {
    if (!k.alive()) return;
    hosts.forEach(renderBlock);
  });
  k.onDispose(function () { disposeJournal(); hosts.clear(); });
}
