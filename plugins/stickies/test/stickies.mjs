// Lístečky — the stickies plugin's store (server/stickies.js; Kacey 1
// stickies.js): make, change, delete, Smazat všechny and its Vrátit, the
// limit, finding one by its words, the preview sample. On a throwaway
// node:sqlite database with the plugin's schema (migrations/001_init.sql)
// behind a ctx.db-like handle. Kacey's app_sticky / app_read, the Kacey 1
// import and the routes: test/plugin.mjs (through the real PluginHost).
// Run: node plugins/stickies/test/stickies.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import * as st0 from '../server/stickies.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const raw = new DatabaseSync(':memory:');
raw.exec(readFileSync(path.join(HERE, '..', 'migrations', '001_init.sql'), 'utf8').replace(/\{\{t:(\w+)\}\}/g, 'p_stickies_$1'));
const db = {
  t: (n) => 'p_stickies_' + n,
  prepare: (sql) => raw.prepare(sql),
  get: (sql, ...p) => raw.prepare(sql).get(...p),
  all: (sql, ...p) => raw.prepare(sql).all(...p),
  run: (sql, ...p) => raw.prepare(sql).run(...p),
  transaction: (fn) => { raw.exec('BEGIN'); try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; } },
};

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}
  ${err.stack}`); process.exitCode = 1; }
}

const events = [];
const st = { ...st0.createStickies({ db, emit: (ev) => events.push(ev) }), MAX: st0.MAX, TEXT_MAX: st0.TEXT_MAX, SIZE: st0.SIZE };
const clear = () => raw.exec('DELETE FROM p_stickies_sticky');

/* ---- the notes -------------------------------------------------------------- */

await test('a new note is cleaned, placed or left for the page to place, and announced', () => {
  clear();
  events.length = 0;
  const a = st.create({ text: 'Zavolat do servisu\r\nkvůli autu', x: 40, y: 80, origin: 'p1' });
  assert.match(a.id, /^s[a-z0-9]+$/);
  assert.equal(a.text, 'Zavolat do servisu\nkvůli autu');
  assert.deepEqual([a.x, a.y, a.w, a.h], [40, 80, st.SIZE.w, st.SIZE.h]);
  const b = st.create({ text: 'x'.repeat(3000), by: 'kacey' });
  assert.equal(b.x, null, 'no place: the top right corner');
  assert.equal(b.text.length, st.TEXT_MAX);
  assert.equal(b.origin, 'kacey');
  assert.deepEqual(events.map((e) => [e.event, e.by, e.origin]), [['created', 'user', 'p1'], ['created', 'kacey', '']]);
  assert.deepEqual(st.list().map((n) => n.id), [a.id, b.id], 'oldest first');
});

await test('a change writes only what was sent, kept in bounds', () => {
  const [a] = st.list();
  const moved = st.update(a.id, { x: 12000, y: 'nope', w: 50 }, { origin: 'p1' });
  assert.equal(moved.x, 10000);
  assert.equal(moved.y, null, 'an unreadable place goes back to the corner');
  assert.equal(moved.w, st.SIZE.minW);
  assert.equal(moved.text, a.text, 'the text stays');
  assert.equal(st.update(a.id, { text: 'Jen text' }).x, 10000, 'and the place stays');
  assert.equal(st.update('s-none', { text: 'x' }), null);
  assert.equal(events.at(-1).event, 'changed');
});

await test('a deleted note is gone from the list, and Vrátit brings it back where it was', () => {
  const [a] = st.list();
  const gone = st.remove(a.id, { origin: 'p1' });
  assert.equal(gone.text, 'Jen text');
  assert.ok(!st.list().some((n) => n.id === a.id));
  assert.equal(st.remove(a.id), null, 'not twice');
  assert.equal(events.at(-1).event, 'deleted');
  const back = st.restore(a.id);
  assert.equal(back.x, 10000);
  assert.ok(st.list().some((n) => n.id === a.id));
  assert.throws(() => st.restore(a.id), /vrátit nejde/);
});

await test('a deleted note is purged after a day', () => {
  const [a] = st.list();
  st.remove(a.id);
  raw.prepare('UPDATE p_stickies_sticky SET deleted_at = ? WHERE sticky_id = ?').run('2020-01-01T00:00:00.000Z', a.id);
  st.list();
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM p_stickies_sticky WHERE sticky_id = ?').get(a.id).n, 0);
});

await test('at most twelve: the thirteenth is refused, and so is a Vrátit over the limit', () => {
  clear();
  for (let i = 0; i < st.MAX; i++) st.create({ text: 'Lísteček ' + i });
  assert.throws(() => st.create({ text: 'navíc' }), /Víc lístečků se nevejde/);
  const first = st.list()[0];
  st.remove(first.id);
  st.create({ text: 'místo něj' });
  assert.throws(() => st.restore(first.id), /nevejde/);
});

await test('Smazat všechny: every note goes in one frame, and Vrátit brings the batch back where it was', () => {
  clear();
  events.length = 0;
  assert.deepEqual(st.removeAll(), [], 'nothing to delete, no frame');
  assert.equal(events.length, 0);
  const a = st.create({ text: 'První', x: 10, y: 20 });
  const b = st.create({ text: 'Druhý', by: 'kacey' });
  events.length = 0;
  const order = st.list().map((n) => n.id);
  const gone = st.removeAll({ origin: 'p1' });
  assert.deepEqual(gone.map((n) => n.id), order);
  assert.equal(st.list().length, 0);
  assert.deepEqual(events, [{ event: 'cleared', ids: order, by: 'user', origin: 'p1' }]);
  const back = st.restoreMany([b.id, a.id, a.id, 'nope'], { origin: 'p1' });
  assert.deepEqual(back.map((n) => n.id), order, 'in the list order, once each');
  assert.deepEqual([st.get(a.id).x, st.get(a.id).y], [10, 20], 'where it was');
  assert.deepEqual(events.at(-1), { event: 'restored', ids: order, by: 'user', origin: 'p1' });
  assert.throws(() => st.restoreMany([a.id]), /vrátit nejde/, 'not twice');
  assert.throws(() => st.restoreMany([]), /vrátit nejde/);
});

await test('Vrátit after Smazat všechny brings back only as many as fit', () => {
  clear();
  for (let i = 0; i < 3; i++) st.create({ text: 'Starý ' + i });
  const ids = st.removeAll().map((n) => n.id);
  for (let i = 0; i < st.MAX - 1; i++) st.create({ text: 'Nový ' + i });
  const back = st.restoreMany(ids);
  assert.deepEqual(back.map((n) => n.id), [ids[0]], 'the first in the list order');
  assert.equal(st.list().length, st.MAX);
  assert.throws(() => st.restoreMany(ids), /nevejde/);
});

await test('restoreLast brings back the last delete: one note, or the whole cleared batch', () => {
  clear();
  assert.throws(() => st.restoreLast(), /Žádný smazaný/);
  const a = st.create({ text: 'A' });
  st.create({ text: 'B' });
  st.create({ text: 'C' });
  st.remove(a.id);
  raw.prepare('UPDATE p_stickies_sticky SET deleted_at = ? WHERE sticky_id = ?').run(new Date(Date.now() - 60000).toISOString(), a.id);
  st.removeAll();
  assert.deepEqual(st.restoreLast().map((n) => n.text).sort(), ['B', 'C'], 'the batch, not the older single one');
  assert.deepEqual(st.restoreLast().map((n) => n.text), ['A']);
});

await test('a note is found by its id or its words; an unclear reference finds nothing', () => {
  clear();
  const mum = st.create({ text: 'Zavolat mámě' });
  st.create({ text: 'Koupit mléko a chleba' });
  st.create({ text: 'Koupit dárek' });
  assert.equal(st.find(mum.id).id, mum.id);
  assert.equal(st.find('ten o mámě').id, mum.id);
  assert.equal(st.find('MLÉKO').text, 'Koupit mléko a chleba');
  assert.equal(st.find('koupit'), null, 'two of them');
  assert.equal(st.find(''), null);
  clear();
  const only = st.create({ text: 'Jediný' });
  assert.equal(st.find('ten lísteček').id, only.id, 'with one note, it is that one');
});

await test('the preview gets one sample note, only into a table that never had one', () => {
  clear();
  assert.equal(st.seedSample(), 1);
  assert.equal(st.list()[0].origin, 'kacey');
  assert.equal(st.seedSample(), 0);
});

raw.close();
console.log(`stickies: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
