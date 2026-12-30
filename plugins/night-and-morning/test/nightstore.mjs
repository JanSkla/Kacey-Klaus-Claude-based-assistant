// The rules' storage and the preview over a real (throwaway) kacey.db:
// server/store.js on the live tasks.v1 / routine.v1 / calendar.v1 of the
// copied plugins. The starter rules, validation on write, the cascade, and a
// preview reading klaus_memory's calendar table (through the calendar plugin)
// with the Controller's calendar switches. Kacey 1: test/nightstore.mjs.

import assert from 'node:assert/strict';

import { workspace, addEvent, boot, nightDb, services, runner } from './_rig.mjs';
import { createNightStore } from '../server/store.js';

/* klaus_memory's calendar, as much of it as the rules read. */
const inDays = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
const ws = workspace('nightstore', {
  klaus(cal) {
    addEvent(cal, 'ev_gym', 'Posilovna s Petrem', inDays(3, 7).toISOString(), inDays(3, 8, 30).toISOString());
    addEvent(cal, 'ev_work', 'Gym — pracovní', inDays(4, 18).toISOString(), inDays(4, 19).toISOString(), 'cloud_safe', 'práce');
    addEvent(cal, 'ev_far', 'Posilovna', inDays(20, 7).toISOString(), inDays(20, 8).toISOString());
  },
});

const b = await boot(ws);
const { test, done } = runner();
try {
  const { db, kv } = nightDb(b.skel);
  let sources = {};
  const nightstore = createNightStore({ db, kv, services: services(b.skel, { sources: () => sources }) });
  const tasks = () => b.skel.services.use('tasks.v1');

  await test('the copied plugins run', () => {
    for (const id of ['tasks', 'routine', 'calendar']) assert.equal(b.skel.host.get(id)?.status, 'running', id);
  });

  await test('the starter rules are seeded once', () => {
    assert.equal(nightstore.seedStarterRules(), true);
    assert.equal(nightstore.seedStarterRules(), false);
    const sets = nightstore.listRulesets();
    assert.equal(sets.length, 1);
    assert.equal(sets[0].name, 'Základní');
    assert.deepEqual(sets[0].rules.map((r) => r.name), ['Posilovna', 'Běh ráno']);
    assert.ok(sets[0].rules.every((r) => !r.invalid));
  });

  await test('a deleted starter stays deleted', () => {
    const beh = nightstore.listRulesets()[0].rules.find((r) => r.name === 'Běh ráno');
    nightstore.deleteRule(beh.id);
    nightstore.seedStarterRules();
    assert.deepEqual(nightstore.listRulesets()[0].rules.map((r) => r.name), ['Posilovna']);
  });

  await test('an invalid rule is refused with a readable reason, and nothing is written', () => {
    assert.throws(() => nightstore.upsertRule({ name: 'Nic', trigger: { sources: ['calendar'] }, timing: { anchor: 'morning_of' }, task: { label: 'x' } }),
      /calendar_match/);
    assert.equal(nightstore.listRulesets()[0].rules.length, 1);
  });

  await test('a partial update merges with the stored rule', () => {
    const gym = nightstore.listRulesets()[0].rules[0];
    const { rule, before } = nightstore.upsertRule({ id: gym.id, timing: { anchor: 'evening_before', at: '21:00' } });
    assert.equal(before.timing.at, '20:00');
    assert.equal(rule.timing.at, '21:00');
    assert.equal(rule.task.label, 'Sbalit tašku na posilovnu');
    nightstore.upsertRule({ id: gym.id, timing: { anchor: 'evening_before', at: '20:00' } });
  });

  await test('a new rule without a ruleset lands in the first one', () => {
    const { rule } = nightstore.upsertRule({
      name: 'Zubař', trigger: { sources: ['calendar'], calendar_match: ['zubař'] },
      timing: { anchor: 'before_start', offset_min: 60 }, task: { label: 'Kartička pojišťovny' },
    });
    assert.equal(rule.ruleset_id, nightstore.listRulesets()[0].id);
  });

  await test('a disabled ruleset takes its rules out of the active set', () => {
    const set = nightstore.listRulesets()[0];
    nightstore.upsertRuleset({ id: set.id, enabled: false });
    assert.equal(nightstore.activeRules().rules.length, 0);
    nightstore.upsertRuleset({ id: set.id, enabled: true });
    assert.equal(nightstore.activeRules().rules.length, 2);
  });

  await test('the preview reads the calendar and honours the controller\'s calendar switches', () => {
    const from = new Date();
    const to = new Date(from.getTime() + 7 * 86400000);
    const items = nightstore.previewWindow({ from, to, now: from });
    const byEvent = items.map((i) => i.about.event_id).sort();
    assert.deepEqual(byEvent, ['ev_gym', 'ev_work'], 'the far event is outside 7 days');
    sources = { cal_prace: false };          // Nastavení → Zdroje dat (the core setting, ctx.coreSettings in the app)
    assert.deepEqual(nightstore.previewWindow({ from, to, now: from }).map((i) => i.about.event_id), ['ev_gym']);
  });

  await test('the preview marks existing and suppressed keys', () => {
    const from = new Date();
    const to = new Date(from.getTime() + 7 * 86400000);
    const [it] = nightstore.previewWindow({ from, to, now: from });
    // The suppress list is the tasks plugin's (tasks.v1 generator).
    tasks().generator.suppress(it.source_key, 'deleted');
    assert.equal(nightstore.previewWindow({ from, to, now: from })[0].status, 'suppressed');
  });

  await test('deleting a ruleset deletes its rules', () => {
    const set = nightstore.listRulesets()[0];
    nightstore.deleteRuleset(set.id);
    assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${db.t('rule')}`).n, 0);
  });

  await test('without the calendar plugin the preview is empty, not an error', async () => {
    b.skel.host.get('calendar').manifest.core = false;   // part of the base: only a test can turn it off
    await b.skel.host.disable('calendar', { cascade: true });
    assert.equal(b.skel.services.has('calendar.v1'), false);
    assert.deepEqual(nightstore.readCalendar(new Date(), new Date(Date.now() + 86400000)), []);
  });
} finally {
  await b.close();
  ws.cleanup();
}
done('nightstore');
