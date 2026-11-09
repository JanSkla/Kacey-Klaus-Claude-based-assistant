// The PluginHost and the server ctx, end to end on the fixture plugins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { ServiceUnavailable } from '../services.js';
import { boot, workspace, FIXTURES } from './_helpers.mjs';

const kv = (skel, key) => skel.db.kvGet(key);

test('boot: topological start, failed plugin, migrations with legacy import, snapshot', async () => {
  const ws = workspace('host-boot');
  // Kacey 1 data the migrator imports
  const legacy = new DatabaseSync(ws.klausDb);
  legacy.exec(`CREATE TABLE kacey_thing (thing_id TEXT PRIMARY KEY, label TEXT);
    INSERT INTO kacey_thing VALUES ('a', 'Alfa'), ('b', 'Beta');`);
  legacy.close();
  const b = await boot(ws);
  try {
    const { skel } = b;
    const host = skel.host;
    const st = Object.fromEntries(host.list().map((p) => [p.id, p.status]));
    assert.deepEqual(st, { broken: 'failed', consumer: 'running', migrator: 'running', provider: 'running' });
    const order = host.startOrder;
    assert.ok(order.indexOf('provider') < order.indexOf('consumer'), `provider before consumer: ${order}`);
    assert.match(host.get('broken').error, /boom při startu/);
    assert.equal(host.get('broken').failures, 1);

    // migrations: {{t:}} tables + legacy rows + 003 column
    const rows = skel.db.db.prepare('SELECT thing_id, label, note FROM p_migrator_thing ORDER BY thing_id').all();
    assert.deepEqual(rows.map((r) => [r.thing_id, r.label, r.note]), [['a', 'Alfa', null], ['b', 'Beta', null]]);
    const migs = skel.db.db.prepare(`SELECT plugin, name FROM core_migration WHERE plugin != 'core' ORDER BY plugin, name`).all();
    assert.deepEqual(migs.map((m) => `${m.plugin}/${m.name}`), ['migrator/001_init.sql', 'migrator/002_legacy.js', 'migrator/003_note.sql', 'provider/001_init.sql']);
    const backups = readdirSync(path.join(ws.dataDir, 'backups')).filter((f) => f.endsWith('.db'));
    assert.equal(backups.length, 1, 'one snapshot per boot');
    // klaus.db is never written
    const l2 = new DatabaseSync(ws.klausDb, { readOnly: true });
    assert.equal(l2.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'p\\_%' ESCAPE '\\'`).get().n, 0);
    l2.close();

    // ctx: declarations enforced, capabilities gated
    assert.ok(b.logs.some((l) => l.includes('[provider]') && l.includes('"nope"')), 'undeclared tool logged');
    assert.ok(b.logs.some((l) => l.includes('"undeclared.v1"')), 'undeclared service logged');
    assert.equal(skel.services.has('undeclared.v1'), false);
    assert.equal(kv(skel, 'consumer:dbDenied'), 'CAPABILITY');
    assert.equal(kv(skel, 'consumer:enhanced'), false);
    assert.deepEqual(kv(skel, 'provider:started'), { tag: 'v1', candidate: false, dryRun: false });

    // services between plugins
    const demo = skel.services.use('demo.v1');
    assert.equal(demo.add('x'), 1);
    assert.equal(demo.count(), 1);

    // events: provider emits, consumer receives, browsers get an event frame
    demo.ping({ n: 1 });
    assert.deepEqual(kv(skel, 'consumer:lastPing'), { n: 1 });
    assert.ok(b.frames.some((f) => f.type === 'event' && f.name === 'provider.ping'));
    assert.ok(b.frames.some((f) => f.type === 'event' && f.name === 'plugin.enabled' && f.payload.id === 'provider'));

    // describe, appSections
    const d = skel.describe();
    assert.deepEqual(d.map((x) => x.plugin).sort(), ['consumer', 'migrator', 'provider']);
    assert.equal(d.find((x) => x.plugin === 'migrator').text, 'věcí: 2');
    assert.equal(skel.appSections.has('demo'), true);
    assert.equal(skel.appSections.has('tasks'), false);
    assert.deepEqual(skel.appSections.read(), { demo: { items: [] } });
    const out = skel.appSections.write('demo', { items: [1] }, { origin: 'tab-1', rev: 1 });
    assert.deepEqual(out, { items: [1] });
    assert.deepEqual(b.frames.at(-1), { type: 'app_changed', section: 'demo', origin: 'tab-1' });
    assert.throws(() => skel.appSections.write('demo', {}, { rev: 5 }), (e) => e.code === 'CONFLICT');
    assert.throws(() => skel.appSections.write('nope', {}), (e) => e.code === 'UNKNOWN_SECTION');

    // client frames
    const got = [];
    assert.equal(skel.handleClientFrame({ type: 'provider.hello', text: 'čau' }, { sessionId: 's1', send: (f) => got.push(f) }), true);
    assert.deepEqual(got, [{ type: 'provider.frame', echo: 'čau', candidate: false }]);
    assert.equal(skel.handleClientFrame({ type: 'undeclared.frame' }, { send() {} }), false);
    assert.equal(skel.handleClientFrame({ type: 'user_message' }, { send() {} }), false);

    // clock.day through the scheduler tick reaches plugin subscriptions
    skel.bus.emit('clock.day', { day: '2030-01-01' }, { local: true });
    assert.equal(kv(skel, 'provider:lastDay'), '2030-01-01');
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('llm(): per-plugin MCP servers, allow-list, denied tools, persona, turn context, observers, aliases', async () => {
  const ws = workspace('host-llm', { plugins: ['provider', 'consumer'] });
  const b = await boot(ws);
  try {
    const { skel } = b;
    let sid = 's-1';
    const sentFrames = [];
    const turn = { sessionId: () => sid, images: () => [], uiContext: () => ({ provider: { board: 'b1' } }), send: (f) => sentFrames.push(f) };
    const l = skel.llm({ turn });
    assert.deepEqual(Object.keys(l.mcpServers).sort(), ['consumer', 'provider']);
    assert.equal(l.mcpServers.provider.type, 'sdk');
    assert.equal(l.mcpServers.provider.name, 'provider');
    assert.deepEqual(l.allowedTools.sort(), ['mcp__consumer__consumer_ask', 'mcp__provider__demo_echo', 'mcp__provider__demo_fail']);
    assert.deepEqual(l.builtinTools, ['WebSearch']);
    assert.equal(l.persona.length, 1);
    assert.equal(l.persona[0].id, 'provider');
    assert.match(l.persona[0].text, /umíš opakovat/);
    assert.match(l.persona[0].text, /Pozdrav: Ahoj/);
    assert.equal(l.toolAliases['mcp__kacey-app__demo_echo'], 'mcp__provider__demo_echo');
    assert.equal(l.turnContext({ n: 7 }), 'provider-note 7');
    assert.ok(b.logs.some((x) => x.includes('turn context spadl')), 'throwing turn context isolated');
    l.onToolResult({ name: 'WebSearch', input: {}, result: {}, isError: false, send() {} });
    assert.equal(kv(skel, 'consumer:lastTool'), 'WebSearch');

    // a second call builds fresh server instances
    const l2 = skel.llm({ turn });
    assert.notEqual(l2.mcpServers.provider.instance, l.mcpServers.provider.instance);

    // tool calls go through host.callTool with the turn resolved at call time
    const { resolveTurn } = await import('../plugins/llm.js');
    let r = await skel.host.callTool('provider', 'demo_echo', { text: 'ahoj' }, resolveTurn(turn));
    assert.deepEqual(r, { content: [{ type: 'text', text: 'AHOJ|s-1|{"board":"b1"}' }] });
    sid = 's-2';
    r = await skel.host.callTool('provider', 'demo_echo', { text: 'x' }, resolveTurn(turn));
    assert.match(r.content[0].text, /\|s-2\|/);
    r = await skel.host.callTool('provider', 'demo_fail', {}, resolveTurn(turn));
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /nástroj spadl/);
    r = await skel.host.callTool('consumer', 'consumer_ask', { q: 'q' }, resolveTurn(turn));
    assert.equal(r.content[0].text, 'echo:q');

    // denied tools leave the allow-list (and the server when all are denied)
    let changed = 0;
    const off = skel.onChange(() => changed++);
    assert.equal(skel.host.setDeniedTools('provider', ['demo_fail', 'WebSearch']).ok, true);
    assert.equal(skel.host.setDeniedTools('provider', ['bogus']).ok, false);
    assert.equal(changed, 1);
    off();
    const l3 = skel.llm({ turn });
    assert.deepEqual(l3.allowedTools.sort(), ['mcp__consumer__consumer_ask', 'mcp__provider__demo_echo']);
    assert.deepEqual(l3.builtinTools, []);
    skel.host.setDeniedTools('consumer', ['consumer_ask']);
    assert.equal(skel.llm({ turn }).mcpServers.consumer, undefined);

    // the settings feed the persona fragment
    const rec = skel.host.get('provider');
    assert.equal(skel.host.setSettings(rec, { greeting: 'Nazdar' }).ok, true);
    assert.equal(skel.host.setSettings(rec, { greeting: 5 }).ok, false);
    assert.equal(skel.host.setSettings(rec, { theme: 'dark' }).ok, false, 'device-scoped settings are not stored server side');
    assert.match(skel.llm({ turn }).persona[0].text, /Pozdrav: Nazdar/);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('enable / disable: dependents, cascade, ServiceUnavailable, disposal, auto-disable after 3 failures', async () => {
  const ws = workspace('host-life');
  const b = await boot(ws);
  try {
    const { skel } = b;
    const host = skel.host;
    const changes = [];
    skel.onChange((e) => changes.push(e.reason));

    // a provider with a running hard dependent cannot be disabled without cascade
    let r = await host.disable('provider');
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.deepEqual(r.dependents, ['consumer']);
    assert.equal(host.get('provider').status, 'running');

    const demo = skel.services.use('demo.v1');
    assert.equal(demo.tag(), 'v1');
    r = await host.disable('provider', { cascade: true });
    assert.equal(r.ok, true);
    assert.deepEqual(r.affected, ['consumer', 'provider']);
    assert.equal(host.get('consumer').status, 'installed');
    assert.equal(host.get('provider').status, 'installed');
    assert.throws(() => demo.tag(), ServiceUnavailable);
    assert.equal(kv(skel, 'provider:stopped'), true);
    assert.equal(kv(skel, 'provider:onStopRan'), true);
    assert.deepEqual(skel.scheduler.list('provider'), [], 'jobs disposed');
    assert.equal(skel.appSections.has('demo'), false);
    assert.deepEqual(Object.keys(skel.llm({}).mcpServers), []);
    assert.ok(b.frames.some((f) => f.type === 'event' && f.name === 'plugin.disabled' && f.payload.id === 'provider'));
    assert.ok(changes.includes('disable'));

    // enabling the consumer alone fails; with cascade it brings the provider up first
    r = await host.enable('consumer');
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.deepEqual(r.missing, ['demo.v1']);
    assert.deepEqual(r.providers, ['provider']);
    r = await host.enable('consumer', { cascade: true });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.affected, ['provider', 'consumer']);
    assert.equal(demo.tag(), 'v1', 'the old proxy works again');
    // the state survives in core_plugin
    const row = skel.db.db.prepare(`SELECT enabled, status, source FROM core_plugin WHERE id = 'consumer'`).get();
    assert.deepEqual({ ...row }, { enabled: 1, status: 'running', source: 'bundled' });

    // the broken plugin: failures count up; the 3rd consecutive failure auto-disables
    assert.equal(host.get('broken').failures, 1);
    r = await host.enable('broken');      // enable resets the counter, then fails
    assert.equal(r.ok, false);
    assert.match(r.error, /boom/);
    await host.reload('broken');
    await host.reload('broken');
    const br = host.get('broken');
    assert.equal(br.failures, 3);
    assert.equal(br.enabled, false);
    assert.match(br.error, /Automaticky vypnuto po 3/);
    assert.equal(skel.db.db.prepare(`SELECT enabled FROM core_plugin WHERE id = 'broken'`).get().enabled, 0);

    assert.equal((await host.enable('nope')).status, 404);
    assert.equal((await host.disable('nope')).status, 404);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('state persists across restarts; disabled stays disabled', async () => {
  const ws = workspace('host-persist', { plugins: ['provider', 'consumer'] });
  let b = await boot(ws);
  await b.skel.host.disable('consumer');
  await b.close();
  b = await boot(ws);
  try {
    assert.equal(b.skel.host.get('consumer').status, 'installed');
    assert.equal(b.skel.host.get('provider').status, 'running');
    // migrations are not re-run, no snapshot when nothing is pending
    assert.equal(readdirSync(path.join(ws.dataDir, 'backups')).length, 1);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('hot reload: changed nested module is re-imported without a restart', async () => {
  const ws = workspace('host-reload', { plugins: ['provider'] });
  const b = await boot(ws);
  try {
    const { skel } = b;
    const demo = skel.services.use('demo.v1');
    assert.equal(demo.tag(), 'v1');
    const before = skel.host.get('provider').hash;
    writeFileSync(path.join(ws.pluginsDir, 'provider', 'server', 'lib.js'), "export const TAG = 'v2';\n");
    const res = await skel.host.rescan();
    assert.deepEqual(res.changed, ['provider']);
    assert.notEqual(skel.host.get('provider').hash, before);
    assert.equal(skel.host.get('provider').status, 'running');
    assert.equal(demo.tag(), 'v2', 'nested ./lib.js reloaded via the ?v= resolve hook');

    // a new plugin folder appears -> discovered and started
    const { cpSync } = await import('node:fs');
    cpSync(path.join(FIXTURES, 'plugins', 'migrator'), path.join(ws.pluginsDir, 'migrator'), { recursive: true });
    const r2 = await skel.host.rescan();
    assert.deepEqual(r2.added, ['migrator']);
    assert.equal(skel.host.get('migrator').status, 'running');
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('candidates: own namespace seeded from live, dry-run, own events, accept / reject', async () => {
  const ws = workspace('host-cand', { plugins: ['provider', 'consumer'] });
  const b = await boot(ws);
  try {
    const { skel } = b;
    const host = skel.host;
    const demo = skel.services.use('demo.v1');
    demo.add('live-1');
    demo.add('live-2');

    ws.addCandidate('provider');
    const r = await host.rescan();
    assert.deepEqual(r.added, ['provider@candidate']);
    const cand = host.get('provider@candidate');
    assert.equal(cand.status, 'running', cand.error);
    assert.equal(cand.candidate, true);
    assert.equal(cand.source, 'built');
    assert.deepEqual(kv(skel, 'provider@candidate:started'), { tag: 'cand', candidate: true, dryRun: true });

    // namespace: seeded copy + the candidate's own new migration
    const db = skel.db.db;
    const candRows = db.prepare('SELECT label, note FROM p_provider__cand_item ORDER BY id').all();
    assert.deepEqual(candRows.map((x) => x.label), ['live-1', 'live-2']);
    assert.ok('note' in candRows[0], '002_note ran on the candidate copy only');
    assert.equal(db.prepare('PRAGMA table_info(p_provider_item)').all().some((c) => c.name === 'note'), false);
    assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE type='index' AND name = 'p_provider__cand_item_label'`).get(), 'index copied');

    // the live service is still the live plugin's
    assert.equal(demo.tag(), 'v1');
    // candidate jobs are registered but paused
    assert.ok(skel.scheduler.list('provider@candidate').every((j) => j.paused));
    // candidate client frames only when addressed
    const got = [];
    skel.handleClientFrame({ type: 'provider.hello', text: 'x', plugin: 'provider@candidate' }, { send: (f) => got.push(f) });
    assert.deepEqual(got, [{ type: 'provider.frame', echo: 'x', candidate: true }]);
    // candidate events live in their own namespace: live subscribers do not react
    skel.db.kvSet('consumer:lastPing', null);
    cand.ctx.events.emit('provider.ping', { from: 'cand' });
    assert.equal(kv(skel, 'consumer:lastPing'), null);
    assert.ok(b.frames.some((f) => f.type === 'event' && f.name === 'provider@candidate.ping'));
    // candidate frames are stamped
    cand.ctx.frames.broadcast({ type: 'provider.frame', x: 1 });
    assert.deepEqual(b.frames.at(-1), { type: 'provider.frame', x: 1, candidate: 'provider@candidate' });
    // candidates are not part of the chat
    assert.deepEqual(Object.keys(skel.llm({}).mcpServers).sort(), ['consumer', 'provider']);
    // client list carries it, flagged
    const cl = host.clientList().find((p) => p.id === 'provider@candidate');
    assert.equal(cl.base, '/plugins/provider@candidate/client/');
    assert.equal(cl.candidateOf, 'provider');

    // reject: folder and namespace gone, live untouched
    const rj = await host.rejectCandidate('provider');
    assert.equal(rj.ok, true);
    assert.equal(host.get('provider@candidate'), null);
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'p_provider__cand%'`).get().n, 0);
    assert.equal(existsSync(path.join(ws.pluginsDir, '.candidates', 'provider')), false);
    assert.equal(demo.count(), 2);

    // accept: the candidate's code replaces the live plugin, live data migrates
    ws.addCandidate('provider');
    await host.rescan();
    assert.equal(host.get('provider@candidate').status, 'running');
    const ac = await host.acceptCandidate('provider');
    assert.equal(ac.ok, true, ac.error);
    assert.ok(existsSync(ac.backup), 'old version kept for rollback');
    assert.equal(host.get('provider').manifest.version, '1.1.0');
    assert.equal(demo.tag(), 'cand');
    assert.equal(demo.count(), 2);
    assert.ok(db.prepare('PRAGMA table_info(p_provider_item)').all().some((c) => c.name === 'note'), 'live got 002_note');
    assert.equal(host.get('consumer').status, 'running');
    assert.equal(host.get('provider@candidate'), null);
  } finally {
    await b.close();
    ws.cleanup();
  }
});
