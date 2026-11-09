// The journal's pure helpers (shared/journal.js) and its store (server/store.js)
// on an in-memory database — no skeleton. Kacey 1 had no journal tests; these
// pin the behaviour that was ported (appstate.js readJournal/writeJournal,
// app-tools.js journalAdd + the JOURNAL part of app_read, library.js helpers).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import {
  wordCount, derivedTitle, normalizeEntry, describeEntries, allTags, excerpt, monthNote, whenLabel, toMarkdown,
} from '../shared/journal.js';
import { createStore } from '../server/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

function memStore() {
  const db = new DatabaseSync(':memory:');
  const t = (n) => `p_journal_${n}`;
  db.exec(readFileSync(path.join(HERE, '..', 'migrations', '001_init.sql'), 'utf8').replace(/\{\{t:(\w+)\}\}/g, (_, n) => t(n)));
  const ctx = {
    db: {
      t,
      get: (sql, ...p) => db.prepare(sql).get(...p),
      all: (sql, ...p) => db.prepare(sql).all(...p),
      run: (sql, ...p) => db.prepare(sql).run(...p),
      transaction(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    },
  };
  return { store: createStore(ctx), db };
}

test('wordCount, derivedTitle', () => {
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount('  jedna  dvě\ntři '), 3);
  assert.equal(derivedTitle('Dnes byl dlouhý den plný práce a schůzek. Večer klid.'), 'Dnes byl dlouhý den plný práce');
  assert.equal(derivedTitle('První řádek\ndruhý'), 'První řádek');
  assert.equal(derivedTitle('   '), 'Bez názvu');
});

test('normalizeEntry: defaults, kept fields, tags cleaned, local_only unless said', () => {
  const e = normalizeEntry({ id: 'j1', text: 'Ahoj', tags: [' a ', 'a', '', 'b'], unfinished: 1 }, null, '2026-11-09T10:00:00.000Z');
  assert.deepEqual(e, { id: 'j1', created: '2026-11-09T10:00:00.000Z', updated: '2026-11-09T10:00:00.000Z', title: '', text: 'Ahoj', tags: ['a', 'b'], unfinished: true, sensitivity: 'local_only' });
  const next = normalizeEntry({ id: 'j1', title: 'T', created: 'ignored', sensitivity: 'cloud_safe' }, e, '2026-11-09T11:00:00.000Z');
  assert.equal(next.created, e.created, 'created never moves');
  assert.equal(next.text, 'Ahoj', 'a field left out keeps its value');
  assert.deepEqual(next.tags, ['a', 'b']);
  assert.equal(next.sensitivity, 'cloud_safe');
  assert.equal(normalizeEntry({ id: 'j1', sensitivity: 'weird' }, next).sensitivity, 'local_only');
});

test('describeEntries: titles only, never the text (Kacey 1 app_read JOURNAL)', () => {
  assert.equal(describeEntries([]), '(žádné)');
  const text = describeEntries([
    { id: 'j1', created: '2026-11-08T21:40:00.000Z', title: 'Dlouhý den', text: 'TAJNÉ', unfinished: false },
    { id: 'j2', created: '2026-11-09T07:00:00.000Z', title: '', text: 'x', unfinished: true },
  ]);
  assert.equal(text, '- (j1) 2026-11-08T21:40 "Dlouhý den"\n- (j2) 2026-11-09T07:00 "bez názvu" [rozepsané]');
  assert.ok(!text.includes('TAJNÉ'));
});

test('library helpers: tags by frequency, excerpt, month note, labels, Markdown', () => {
  const es = [
    { tags: ['práce', 'sen'] }, { tags: ['sen'] }, { tags: ['auto'] }, { tags: [] }, {},
  ];
  assert.deepEqual(allTags(es), ['sen', 'auto', 'práce']);
  assert.deepEqual(allTags(es, 1), ['sen']);
  assert.equal(excerpt(''), 'Prázdný zápis.');
  assert.equal(excerpt('Jedna. Dvě! Tři? Čtyři.'), 'Jedna. Dvě!');
  assert.equal(excerpt('a'.repeat(300)).length, 218);
  const now = new Date(2026, 10, 9, 12, 0);
  const at = (d, h) => new Date(2026, 10, d, h, 5).toISOString();
  assert.equal(monthNote([], now), 'Tenhle měsíc zatím nic.');
  assert.equal(monthNote([{ created: at(2, 23) }, { created: at(3, 1) }, { created: at(4, 14) }, { created: new Date(2026, 9, 1).toISOString() }], now),
    '3 zápisů. 2 z nich mezi 22:00 a 02:00.');
  assert.equal(monthNote([{ created: at(4, 14) }], now), '1 zápisů.');
  assert.equal(whenLabel(at(9, 8), now), 'Dnes 08:05');
  assert.equal(whenLabel(at(3, 21), now), '3. 11. 21:05');
  assert.equal(whenLabel('nesmysl', now), '—');
  const md = toMarkdown([{ title: 'A', created: at(9, 8), tags: ['x', 'y'], text: 'Text.' }, { title: '', created: at(3, 21), text: '' }], now);
  assert.equal(md, '# Deník\n\n## A\n\n*Dnes 08:05 · x, y*\n\nText.\n\n---\n\n## Bez názvu\n\n*3. 11. 21:05*\n\n\n');
});

test('store: add (Kacey 1 journalAdd), list oldest first, upsert, remove', () => {
  const { store, db } = memStore();
  assert.throws(() => store.add({ text: '  ' }), (e) => e.code === 'EMPTY');
  const a = store.add({ text: 'První zápis o dnešku. A další věta.', tags: ['den'] });
  assert.match(a.id, /^j\d+$/);
  assert.equal(a.title, 'První zápis o dnešku');
  assert.equal(a.unfinished, false);
  assert.equal(a.sensitivity, 'local_only', 'the journal does not leave the machine unless said');
  const b = store.add({ text: 'Druhý', title: 'Vlastní nadpis' });
  assert.notEqual(a.id, b.id, 'two adds in the same millisecond get different ids');
  assert.equal(b.title, 'Vlastní nadpis');
  assert.deepEqual(store.list().map((e) => e.id).sort(), [a.id, b.id].sort());
  assert.equal(store.count(), 2);
  const up = store.upsert({ id: a.id, text: 'Přepsáno', unfinished: true });
  assert.equal(up.text, 'Přepsáno');
  assert.equal(up.created, a.created);
  assert.deepEqual(up.tags, ['den']);
  assert.equal(up.unfinished, true);
  assert.deepEqual(store.meta(up), { id: a.id, created: a.created, updated: up.updated, title: a.title, tags: ['den'], unfinished: true, sensitivity: 'local_only', words: 1 });
  assert.equal(store.remove('nope'), null);
  assert.equal(store.remove(b.id).id, b.id);
  assert.equal(store.count(), 1);
  db.close();
});

test('store.replaceAll: the legacy PUT /api/app/journal (whole journal), sensitivity kept', () => {
  const { store, db } = memStore();
  store.upsert({ id: 'j1', created: '2026-11-01T10:00:00.000Z', text: 'a', sensitivity: 'cloud_safe' });
  store.upsert({ id: 'j2', created: '2026-11-02T10:00:00.000Z', text: 'b' });
  const out = store.replaceAll({ entries: [
    { id: 'j1', created: '2026-11-01T10:00:00.000Z', title: 'A', text: 'a2', tags: ['t'], unfinished: false },
    { id: 'j3', created: '2026-11-03T10:00:00.000Z', title: 'C', text: 'c', tags: [], unfinished: true },
    { title: 'bez id', text: 'd' },
  ] });
  assert.equal(out.entries.length, 3);
  const byId = Object.fromEntries(out.entries.map((e) => [e.id, e]));
  assert.equal(byId.j2, undefined, 'an entry left out is gone (Kacey 1 writeJournal)');
  assert.equal(byId.j1.text, 'a2');
  assert.equal(byId.j1.sensitivity, 'cloud_safe', 'a page that does not send sensitivity does not reset it');
  assert.equal(byId.j3.sensitivity, 'local_only');
  assert.equal(byId.j3.unfinished, true);
  assert.deepEqual(out.entries.map((e) => e.created).slice(0, 2), ['2026-11-01T10:00:00.000Z', '2026-11-03T10:00:00.000Z']);
  assert.deepEqual(store.replaceAll(null), { entries: [] });
  assert.deepEqual(store.replaceAll({ entries: 'x' }), { entries: [] });
  db.close();
});

console.log(`journal: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
