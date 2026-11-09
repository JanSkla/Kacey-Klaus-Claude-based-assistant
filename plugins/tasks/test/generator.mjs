// tasks.v1 `generator` — the night routine's only way to write generated
// tasks (docs/DREAM.md §9; Kacey 1 nightstore.js insertGeneratedTask,
// withdrawTask, moveTask, setTaskNote, suppress, taskBySourceKey). In-memory
// store (test/_rig.mjs).
// Run: node plugins/tasks/test/generator.mjs

import assert from 'node:assert/strict';

import { rig } from './_rig.mjs';

const r = rig();
const { store } = r;
const g = store.generator;

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

await test('insert: a rule task with its checklist, tagged by its text, the revision bumped', () => {
  const r0 = store.rev();
  const t = g.insert({
    task_id: 'tr_1', label: 'Sbalit tašku', meta: 'pravidlo', due_at: '2030-01-10T20:00', duration_min: 15,
    origin: 'rule', rule_id: 'rl_gym', source_key: 'r:rl_gym|cal:ev_1', reason: 'Posilovna', note: 'pozn',
    checklist: ['Boty', 'Ručník'],
  });
  assert.equal(t.origin, 'rule');
  assert.equal(t.source_key, 'r:rl_gym|cal:ev_1');
  assert.equal(t.duration, 15);
  assert.deepEqual(store.checklists().tr_1.map((i) => i.label), ['Boty', 'Ručník']);
  assert.ok(store.rev() > r0);
  assert.deepEqual(g.existingKeys(), ['r:rl_gym|cal:ev_1']);
});

await test('an accepted proposal carries when and what about', () => {
  const t = g.insert({
    task_id: 'tp_1', label: 'Koupit dárek', origin: 'dream', source_key: 'p:pr_1', reason: 'Narozeniny',
    proposal: { decided_at: '2030-01-10T07:12:00.000Z', about_start: '2030-01-12T10:00:00.000Z', about_event: 'ev_9' },
  });
  assert.equal(t.origin, 'dream');
  assert.deepEqual(t.proposal, { decided_at: '2030-01-10T07:12:00.000Z', about_start: '2030-01-12T10:00:00.000Z', about_event: 'ev_9' });
  assert.equal(t.tag, 'rodina');
});

await test('list by origin, undone only by default', () => {
  assert.deepEqual(g.list({ origin: 'rule' }).map((x) => x.task_id), ['tr_1']);
  store.update('tr_1', { done: true });
  assert.deepEqual(g.list({ origin: 'rule' }), []);
  assert.equal(g.list({ origin: 'rule', undoneOnly: false }).length, 1);
  store.update('tr_1', { done: false });
  assert.equal(store.get('tr_1').origin, 'rule', 'a tick keeps it generated');
});

await test('move, note, bySourceKey', () => {
  g.move('tr_1', '2030-01-11T07:00');
  assert.equal(store.get('tr_1').due_at, '2030-01-11T07:00');
  g.setNote('r:rl_gym|cal:ev_1', null);
  assert.equal(g.bySourceKey('r:rl_gym|cal:ev_1').note, null);
  assert.equal(g.bySourceKey('nope'), null);
});

await test('withdraw takes the task and its list, without suppressing the key', () => {
  g.withdraw('tr_1');
  assert.equal(store.get('tr_1'), null);
  assert.ok(!('tr_1' in store.checklists()));
  assert.deepEqual(g.suppressedKeys(), []);
});

await test('suppress (merged) and the owner deleting a generated task (deleted)', () => {
  g.suppress('r:rl_gym|rt:4-28', 'merged');
  store.remove('tp_1');
  assert.deepEqual(g.suppressedKeys().sort(), ['p:pr_1', 'r:rl_gym|rt:4-28']);
  g.suppress('r:rl_gym|rt:4-28', 'deleted');   // already there: kept as it was
  assert.equal(r.raw.prepare(`SELECT reason FROM p_tasks_suppress WHERE source_key = 'r:rl_gym|rt:4-28'`).get().reason, 'merged');
});

await test('a stale list from a page is refused (409) after the generator wrote', () => {
  const rev = store.rev();
  g.insert({ task_id: 'tr_2', label: 'Večer', origin: 'rule', source_key: 'r:x|cal:y' });
  assert.throws(() => store.write([], { baseRev: rev }), (e) => e.code === 'CONFLICT' && e.rev === store.rev());
  assert.ok(store.get('tr_2'));
});

r.close();
console.log(`generator: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
