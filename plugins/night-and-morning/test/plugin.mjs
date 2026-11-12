// night-and-morning through the real PluginHost, with tasks / routine /
// calendar beside it: the Kacey 1 import (rules, runs, proposals, kv,
// settings, a switched-off tool), the frozen routes (/api/night…,
// /api/proposals…, /api/rules…, /api/morning…, /api/brief/audio), the app
// section `morning`, the tools, the frames (night_state, morning, app_changed)
// and the client frame morning_ack, a night run with a fake model, the
// settings, the client entry being served.

import assert from 'node:assert/strict';

import path from 'node:path';

import { workspace, addEvent, boot, j, runner } from './_rig.mjs';

const ID = 'night-and-morning';
const today = new Date();
const inDays = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.toISOString(); };

/* Kacey 1's tables in klaus.db (db.js SCHEMA as of c9904b6), with a few rows. */
const ws = workspace('plugin', {
  withNight: true,
  klaus(k) {
    addEvent(k, 'ev_gym', 'Posilovna', inDays(2, 7), inDays(2, 8));
    addEvent(k, 'ev_zubar', 'Zubař', inDays(1, 9), inDays(1, 10));
    k.exec(`
      CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE kacey_ruleset (ruleset_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE kacey_rule (rule_id TEXT PRIMARY KEY, ruleset_id TEXT NOT NULL REFERENCES kacey_ruleset(ruleset_id) ON DELETE CASCADE,
        name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, trigger TEXT NOT NULL,
        timing TEXT NOT NULL, task TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE kacey_dream_run (logical_date TEXT PRIMARY KEY, status TEXT NOT NULL, trigger TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1, started_at TEXT NOT NULL, finished_at TEXT, report TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE kacey_proposal (proposal_id TEXT PRIMARY KEY, logical_date TEXT NOT NULL, label TEXT NOT NULL, due_at TEXT,
        reason TEXT NOT NULL DEFAULT '', about_event TEXT, about_title TEXT NOT NULL DEFAULT '', about_end TEXT,
        kind TEXT NOT NULL DEFAULT '', confidence REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        decided_at TEXT, final_task_id TEXT, created_at TEXT NOT NULL);
    `);
    const t = '2026-10-01T10:00:00.000Z';
    k.prepare('INSERT INTO kacey_ruleset VALUES (?, ?, ?, ?, ?, ?, ?)').run('rs_old', 'Základní', 'Kacey 1', 1, 0, t, t);
    k.prepare('INSERT INTO kacey_rule VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('rl_gym', 'rs_old', 'Posilovna', 1, 0,
      JSON.stringify({ sources: ['calendar'], calendar_match: ['posilovna'] }), JSON.stringify({ anchor: 'evening_before', at: '20:00' }),
      JSON.stringify({ label: 'Sbalit tašku' }), t, t);
    k.prepare('INSERT INTO kacey_dream_run VALUES (?, ?, ?, ?, ?, ?, ?)').run('2026-10-02', 'done', 'sleep', 1, t, t, JSON.stringify({ rules: { created: [] } }));
    k.prepare('INSERT INTO kacey_dream_run VALUES (?, ?, ?, ?, ?, ?, ?)').run('2026-10-03', 'running', 'sleep', 1, t, null, '{}');
    k.prepare(`INSERT INTO kacey_proposal (proposal_id, logical_date, label, due_at, reason, about_event, about_title, kind, confidence, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('pr_abc123def456', '2026-10-02', 'Najít kartičku', inDays(1, 7).slice(0, 10) + 'T07:30',
      'Zítra zubař.', 'ev_zubar', 'Zubař', 'find_card', 0.8, 'pending', t);
    const kv = k.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
    kv.run('settings', JSON.stringify({
      night: { enabled: false, sleep_delay_min: 45 }, injected: { weather: false }, briefPrompt: 'Krátce, prosím.',
      tools: { 'mcp__kacey-app__rule_delete': false, 'mcp__kacey-app__rules_list': true },
    }), t);
    kv.run('morning.checklist', JSON.stringify({ items: [{ key: 'teeth', label: 'Zuby' }, { key: 'pills', label: 'Léky' }], once: [] }), t);
    kv.run('learning.closed_kinds', JSON.stringify(['go_gym']), t);
    kv.run('rules.seeded', 'true', t);
  },
});

/* The platform services the night uses, faked. */
const llmCalls = [], screenCalls = [], spoken = [];
const services = {
  llm: {
    async run({ system, prompt, mcp }) {
      llmCalls.push({ system, prompt, mcp });
      if (String(system).includes('noční plánovač')) return { text: '{"duplicates":[],"proposals":[]}' };
      return { text: 'Dobré ráno. Dnes máte posilovnu. Hezký den.' };
    },
  },
  tts: { synthesize: async (text) => { spoken.push(text); return Buffer.from('RIFF' + text); }, voices: () => [] },
  screen: {
    hold() {}, release() {}, isLocked: () => false, onLockChange: () => () => {},
    on: (r) => screenCalls.push(['on', r]), off: (r, o) => screenCalls.push(['off', r, o]), wake: (r) => screenCalls.push(['wake', r]),
    status: () => ({ state: 'on', backend: 'none', lid: 'open' }), readLid: () => 'open',
    setIdleMinutes: (fn) => screenCalls.push(['idle', fn()]),
  },
  persona: { render: (at) => `PERSONA ${at.toISOString()}` },
};

const audioDir = path.join(ws.root, 'brief-audio');
const b = await boot(ws, { http: true, config: { services, NIGHT_CLOCK: 'off', BRIEF_AUDIO_DIR: audioDir, OWNER_PROFILE: 'Pán.' } });
const { test, done } = runner();
const frames = () => b.frames;
try {
  const { skel, url } = b;
  const rec = () => skel.host.get(ID);

  await test('runs after tasks, routine and calendar', () => {
    assert.equal(rec()?.status, 'running', JSON.stringify(rec()?.error));
    assert.ok(skel.services.has('night.v1'));
  });

  await test('Kacey 1 import: rules, runs (a running one comes over failed), proposals, kv, settings, a switched-off tool', async () => {
    const r = await j(`${url}/api/rules`);
    assert.deepEqual(r.body.rulesets.map((s) => s.id), ['rs_old']);
    assert.equal(r.body.rulesets[0].rules[0].id, 'rl_gym');
    const runs = (await j(`${url}/api/night/runs`)).body.runs;
    assert.deepEqual(runs.map((x) => [x.logical_date, x.status]), [['2026-10-03', 'failed'], ['2026-10-02', 'done']]);
    const ps = (await j(`${url}/api/proposals?status=pending`)).body.proposals;
    assert.equal(ps.length, 1);
    assert.equal(ps[0].about_start, null);
    const s = (await j(`${url}/api/night/settings`)).body;
    assert.equal(s.night.enabled, false);
    assert.equal(s.night.sleep_delay_min, 45);
    assert.equal(s.night.fallback, '04:00', 'defaults under what was stored');
    assert.equal(s.injected.weather, false);
    assert.equal(s.injected.cal, true);
    assert.equal(s.briefPrompt, 'Krátce, prosím.');
    assert.deepEqual(skel.host.deniedTools()[ID], ['rule_delete']);
    assert.deepEqual(skel.appSections.read().morning.items.map((i) => i.key), ['teeth', 'pills']);
    // The skeleton serves the legacy application document (core/routes/app.js) with the plugin's section in it.
    const app = (await j(`${url}/api/app`)).body;
    assert.deepEqual(app.morning.items.map((i) => i.key), ['teeth', 'pills']);
    assert.equal(app.settings, undefined, 'no Kacey 1 settings section');
  });

  await test('the starter rules are not seeded again (rules.seeded came over)', async () => {
    const r = await j(`${url}/api/rules`);
    assert.equal(r.body.rulesets.length, 1);
  });

  await test('rules routes: create, preview, delete; every write is app_changed rules', async () => {
    const before = frames().length;
    const put = await j(`${url}/api/rules/new`, { method: 'PUT', json: {
      name: 'Zubař', ruleset_id: 'rs_old', trigger: { sources: ['calendar'], calendar_match: ['zubař'] },
      timing: { anchor: 'before_start', offset_min: 60 }, task: { label: 'Kartička' },
    } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.rule.name, 'Zubař');
    assert.ok(frames().slice(before).some((f) => f.type === 'app_changed' && f.section === 'rules'));
    const pv = await j(`${url}/api/rules/preview`, { method: 'POST', json: { rule_id: put.body.rule.id } });
    assert.equal(pv.status, 200);
    assert.ok(pv.body.items.some((i) => i.about.event_id === 'ev_zubar'), JSON.stringify(pv.body));
    const bad = await j(`${url}/api/rules/preview`, { method: 'POST', json: { rule: { trigger: { sources: ['calendar'] } } } });
    assert.equal(bad.status, 400);
    const del = await j(`${url}/api/rules/${put.body.rule.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal(del.body.rulesets[0].rules.length, 1);
    const set = await j(`${url}/api/rules/sets/new`, { method: 'PUT', json: { name: 'Dovolená', enabled: false } });
    assert.equal(set.body.ruleset.enabled, false);
    assert.equal((await j(`${url}/api/rules/sets/${set.body.ruleset.id}`, { method: 'DELETE' })).status, 200);
  });

  await test('the tools are the plugin\'s, with the Kacey 1 names', async () => {
    const tools = rec().reg.tools;
    for (const n of ['rules_list', 'ruleset_upsert', 'rule_upsert', 'rule_delete', 'rule_preview', 'app_morning_add']) assert.ok(tools.has(n), n);
    const list = await tools.get('rules_list').handler({});
    assert.match(list.content[0].text, /SADA \(rs_old\) „Základní“/);
    const before = frames().length;
    const add = await tools.get('app_morning_add').handler({ label: 'Zalít kytky', once: true });
    assert.match(add.content[0].text, /jen na ráno/);
    const f = frames().slice(before).find((x) => x.type === 'app_changed' && x.section === 'morning');
    assert.ok(f && f.undo, 'Kacey\'s write carries the undo');
    assert.equal(skel.appSections.read().morning.once[0].label, 'Zalít kytky');
    const up = await tools.get('rule_upsert').handler({ name: 'X', trigger: { sources: ['calendar'] } });
    assert.equal(up.isError, true);
  });

  await test('app section morning: PUT through the skeleton', async () => {
    await skel.appSections.write('morning', { items: [{ key: 'teeth', label: 'Vyčistit zuby' }], once: [] }, { origin: 'page-1' });
    assert.deepEqual(skel.appSections.read().morning.items, [{ key: 'teeth', label: 'Vyčistit zuby' }]);
    assert.ok(frames().some((f) => f.type === 'app_changed' && f.section === 'morning' && f.origin === 'page-1'));
  });

  await test('proposals: accept makes a dream task through tasks.v1; offers and closing', async () => {
    const before = frames().length;
    const r = await j(`${url}/api/proposals/pr_abc123def456`, { method: 'POST', json: { action: 'accept' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.task.origin, 'dream');
    assert.ok(skel.services.use('tasks.v1').get('tp_abc123def456'));
    const sent = frames().slice(before);
    assert.ok(sent.some((f) => f.type === 'app_changed' && f.section === 'tasks' && f.quiet === true));
    assert.ok(sent.some((f) => f.type === 'app_changed' && f.section === 'proposals'));
    assert.ok(sent.some((f) => f.type === 'night_state'));
    assert.equal((await j(`${url}/api/proposals/pr_abc123def456`, { method: 'POST', json: { action: 'reject' } })).status, 400);
    const offers = await j(`${url}/api/proposals/offers`);
    assert.deepEqual(offers.body.offers, []);
    assert.equal((await j(`${url}/api/proposals/offers/find_card/close`, { method: 'POST', json: { reason: 'declined' } })).status, 200);
    assert.equal((await j(`${url}/api/proposals/offers/BAD!/close`, { method: 'POST', json: {} })).status, 400);
  });

  await test('the night state and the cycle', async () => {
    const st = (await j(`${url}/api/night`)).body;
    assert.equal(st.enabled, false);
    assert.equal(st.lightsd.mode, 'down', 'no lights plugin');
    assert.equal(st.screen.backend, 'none');
    assert.ok(st.morning && st.morning.logical_date);
    const cy = (await j(`${url}/api/night/cycle?date=2026-10-02`)).body;
    assert.equal(cy.date, '2026-10-02');
    assert.equal(cy.run.status, 'done');
    assert.equal(cy.settings.sleep_delay_min, 45);
    assert.equal((await j(`${url}/api/night/sunrise`, { method: 'POST', json: { minutes: 15 } })).status, 503, 'no lights plugin');
  });

  await test('settings: PUT merges, emits night-and-morning.settings, and the screen idle setting reaches nobody in tests (no clock)', async () => {
    const before = frames().length;
    const r = await j(`${url}/api/night/settings`, { method: 'PUT', json: { night: { enabled: true, bogus: 1 }, injected: { mail: true }, briefPrompt: 'Ahoj' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.night.enabled, true);
    assert.equal('bogus' in r.body.night, false);
    assert.equal(r.body.night.sleep_delay_min, 45);
    assert.equal(r.body.injected.mail, true);
    assert.ok(frames().slice(before).some((f) => f.type === 'event' && f.name === 'night-and-morning.settings' && f.payload.briefPrompt === 'Ahoj'));
    assert.equal(screenCalls.some((c) => c[0] === 'idle'), false, 'NIGHT_CLOCK off: the plugin does not take the screen');
  });

  await test('a night run by hand (wait): the model, the brief with audio through ctx.tts, tasks through tasks.v1', async () => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const D = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const r = await j(`${url}/api/night/run`, { method: 'POST', json: { wait: true, date: D } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(['done', 'failed'].includes(r.body.run.status));
    assert.equal(r.body.run.report.brief.status, 'done', JSON.stringify(r.body.run.report));
    assert.ok(llmCalls.some((c) => c.system.startsWith('PERSONA ') && c.mcp === 'none'), 'the brief in Kacey\'s voice (ctx.persona.render), no tools');
    assert.equal(r.body.run.report.brief.audio, 3, 'three lines rendered through ctx.tts');
    const audio = await fetch(`${url}/api/brief/audio/${D}/0`);
    assert.equal(audio.status, 200);
    assert.equal((await audio.text()).slice(0, 4), 'RIFF');
    assert.equal((await fetch(`${url}/api/brief/audio/${D}/9`)).status, 404);
    assert.equal((await fetch(`${url}/api/brief/audio/nope/0`)).status, 400);
    const again = await j(`${url}/api/night/run`, { method: 'POST', json: { wait: true, date: D } });
    assert.equal(again.status, 409);
  });

  await test('the morning: start by hand sends the `morning` frame and lights the screen; tick; morning_ack', async () => {
    const before = frames().length;
    const r = await j(`${url}/api/morning/start`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.body.morning.state, 'active');
    const m = frames().slice(before).find((f) => f.type === 'morning');
    assert.ok(m, 'the morning frame');
    assert.equal(m.manual, true);
    assert.ok(screenCalls.some((c) => c[0] === 'on' && c[1] === 'morning'));
    const key = r.body.morning.items.find((i) => !i.auto).key;
    const t = await j(`${url}/api/morning/tick`, { method: 'POST', json: { key, done: true } });
    assert.equal(t.body.morning.items.find((i) => i.key === key).done, true);
    assert.equal((await j(`${url}/api/morning/tick`, { method: 'POST', json: { key: 'nope', done: true } })).status, 400);
    const handled = skel.handleClientFrame({ type: 'morning_ack', logical_date: r.body.morning.logical_date }, { sessionId: null, send() {} });
    assert.ok(handled);
    assert.equal((await j(`${url}/api/morning`)).body.morning.delivered, true);
    const ed = await j(`${url}/api/morning/today`, { method: 'POST', json: { items: [{ key, label: 'Zuby' }, { label: 'Nové' }] } });
    assert.equal(ed.status, 200);
    const idle = await j(`${url}/api/morning/idle`, { method: 'POST' });
    assert.ok(['ended', 'done'].includes(idle.body.morning.state), idle.body.morning.state);
    assert.ok(screenCalls.some((c) => c[0] === 'off' && c[2] && c[2].release === true));
  });

  await test('the service night.v1 and a presence.interaction event do not throw', () => {
    const n = skel.services.use('night.v1');
    assert.ok(n.state().run);
    assert.equal(n.rulesets()[0].id, 'rs_old');
    skel.bus.emit('presence.interaction', { kind: 'key' }, { local: true });
  });

  await test('the client entry and its files are served', async () => {
    for (const f of ['index.js', 'nightapi.js', 'brief.js', 'morning.js', 'rules.js', 'proposals.js', 'nightview.js', 'controls.js',
      'checkedit.js', 'host.js', 'view.css', 'brief.html', 'morning.html', 'rules.html', 'proposals.html']) {
      const r = await fetch(`${url}/plugins/${ID}/client/${f}`);
      assert.equal(r.status, 200, f);
    }
    assert.equal((await fetch(`${url}/plugins/${ID}/shared/rulewords.js`)).status, 200);
    assert.equal((await fetch(`${url}/plugins/${ID}/server/index.js`)).status, 404, 'server code is never served');
  });

  await test('disabled: the legacy routes go 404 (the strangler falls through)', async () => {
    await skel.host.disable(ID);
    assert.equal((await fetch(`${url}/api/rules`)).status, 404);
    await skel.host.enable(ID);
    assert.equal((await fetch(`${url}/api/rules`)).status, 200);
  });
} finally {
  await b.close();
  ws.cleanup();
}
done('night-and-morning plugin');
