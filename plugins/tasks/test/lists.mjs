// The lists and tags in tables (1.0.8): what the kv held comes out the same.
import assert from 'node:assert/strict';

import { openStandalone } from '../server/standalone.js';
import { up } from '../migrations/004_lists_tags_from_kv.js';
import { tasktags } from '../server/corelib.js';

let passed = 0;
const test = async (name, fn) => { try { await fn(); passed++; } catch (e) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${e.stack}`); } };
const item = (id, label, done = false, note = '') => ({ id, label, note, done });

await test('a new Kacey has the starting tags and no lists', () => {
  const s = openStandalone();
  assert.deepEqual(s.store.tags(), tasktags.DEFAULT_TAGS);
  assert.deepEqual(s.store.checklists(), {});
  s.close();
});

await test('kv -> tables: same lists in the same order, an empty list stays, kv left alone', async () => {
  const s = openStandalone();
  const lists = { t9: [item('b', 'Druhá', true), item('a', 'První', false, 'pozn.')], t1: [], t5: [item('a', 'Stejné id, jiný úkol')] };
  const tags = [{ id: 'x', name: 'Iks', hint: 'nápověda' }, { id: 'a', name: 'Á' }];
  s.kv.set('checklists', lists); s.kv.set('tags', tags);
  await up({ db: s.db, kv: s.kv });
  await up({ db: s.db, kv: s.kv });
  assert.equal(JSON.stringify(s.store.checklists()), JSON.stringify(lists));
  assert.deepEqual(s.store.tags(), tags);
  assert.deepEqual(s.kv.get('checklists'), lists);
  s.close();
});

await test('all tags deleted stays so', async () => {
  const s = openStandalone();
  s.kv.set('tags', []);
  await up({ db: s.db, kv: s.kv });
  assert.deepEqual(s.store.tags(), []);
  s.close();
});

await test('the generator writes and withdraws one list, the others stay', () => {
  const s = openStandalone();
  s.store.setChecklists({ jiny: [item('q', 'Zůstanu')] });
  s.store.generator.insert({ task_id: 'g1', label: 'Sbalit', checklist: ['Boty', 'Ručník'] });
  assert.deepEqual(s.store.checklists().g1.map((i) => i.label), ['Boty', 'Ručník']);
  s.store.generator.withdraw('g1');
  assert.deepEqual(Object.keys(s.store.checklists()), ['jiny']);
  s.close();
});

console.log(`tasks lists: ${passed} passed`);
