// The plugin lane from the request to the accept (SKELETON-API.md §8), through
// the real host, gate and HTTP routes, with a scripted coding agent, on a
// scratch git repo. Never this repo, never the real agent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { bench, j, manifest, newPlugin, writes } from './_lane.mjs';

const t = bench('lane');
await t.boot();
after(() => t.close());
const db = () => t.b.skel.db.db;
const files = (ref = 'HEAD') => t.git('show', '--name-only', '--format=', ref).split('\n').filter(Boolean).sort();

test('intake: the lane, the names it refuses, and nothing before the owner confirms', async () => {
  assert.match(await t.ask({ plugin: 'self-build' }), /sám sebe měnit nesmí/);
  assert.match(await t.ask({ plugin: 'sklenice', new_plugin: true }), /už existuje/);
  assert.match(await t.ask({ plugin: 'core', new_plugin: true }), /nejde použít/);
  assert.match(await t.ask({ plugin: 'nikde' }), /neexistuje/);
  assert.match(await t.ask({ plugin: 'sklenice-dve', new_plugin: true }), /koliduje/);
  assert.equal((await t.builds()).length, 0);
  assert.match(await t.ask({ plugin: 'voda', new_plugin: true }), /okno s potvrzením.*nový plugin/);
  let b = await t.of('voda');
  assert.equal(b.stage, 'confirm');
  assert.equal(b.isNew, true);
  assert.equal(t.exists('.candidates'), false, 'nothing on disk yet');
  assert.match(await t.ask({ plugin: 'sklenice' }), /změna pluginu Sklenice/);
  b = await t.builds();
  assert.deepEqual(b.map((x) => x.pluginId), ['sklenice'], 'one popup at a time');
  assert.equal((await t.post(b[0].id, 'cancel')).status, 200);
  assert.deepEqual(t.b.skel.historyTags(), { s1: ['vylepšení'] });
  // the core lane still answers the same tool
  assert.match(await t.ask({ lane: 'core' }), /okno s potvrzením/);
  assert.equal((await t.builds()).length, 0);
  await j(`${t.b.url}/api/upgrade/cancel`, { method: 'POST', json: {} });
});

test('a new plugin: written, gated, reviewed, ticked, accepted, committed alone', async () => {
  let loadedWhileWriting = null;
  t.next(async (run) => {
    await run.tools.call('progress', { steps: ['Píšu počítadlo'], current: 0 });
    const said = await writes(newPlugin('voda', { over: { capabilities: ['kv', 'secrets'] } }), 'Počítadlo vody na domovské.')(run);
    await t.host.rescan();                          // a rescan in the middle of the writing
    loadedWhileWriting = t.host.get('voda@candidate');
    return said;
  });
  await t.go({ plugin: 'voda', new_plugin: true });
  const b = await t.until('voda', 'review');
  assert.equal(loadedWhileWriting, null, 'half-written code is never loaded');
  assert.equal(b.candidate.status, 'running');
  assert.equal(b.rounds.length, 1);
  assert.equal(b.rounds[0].summary, 'Počítadlo vody na domovské.');
  assert.deepEqual(b.mustTick, ['kv', 'secrets']);
  assert.deepEqual(t.b.skel.db.kvGet('candidates').voda.withhold, ['secrets']);
  assert.equal(t.host.get('voda'), null);
  assert.ok(!Object.keys(t.b.skel.llm({}).mcpServers).includes('voda'), 'a candidate is not in the chat');
  assert.equal((await t.post(b.id, 'accept', { ticks: ['kv'] })).status, 400);

  // the owner's own work in the checkout stays out of the commit
  writeFileSync(path.join(t.repo, 'cizi.txt'), 'rozdělané\n');
  writeFileSync(path.join(t.repo, 'nove.txt'), 'x\n');
  t.git('add', 'nove.txt');
  let recycled = 0;
  const off = t.b.skel.onChange(() => recycled++);
  const r = await t.post(b.id, 'accept', { ticks: ['kv', 'secrets'] });
  off();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const done = await t.of('voda');
  assert.equal(done.stage, 'done');
  assert.equal(done.commit.ok, true, done.commit.error);
  assert.ok(recycled > 0, 'chat sessions recycle');
  assert.equal(t.host.get('voda').status, 'running');
  assert.equal(t.host.get('voda').source, 'built');
  assert.ok(files().length >= 4 && files().every((f) => f.startsWith('plugins/voda/')), files().join());
  assert.equal(t.git('status', '--porcelain', '--', 'cizi.txt', 'nove.txt'), 'M cizi.txt\nA  nove.txt');
  assert.equal(t.exists('.candidates', 'voda'), false);
  assert.equal((await t.post(b.id, 'dismiss')).status, 200);
});

const change = (v, label, extra = {}) => ({
  'manifest.json': manifest('sklenice', { name: 'Sklenice', version: v }),
  'server/index.js': `export function start(ctx) {
  const t = ctx.db.t('zaznam');
  ctx.routes.get('/pocet', (_q, res) => res.json({ verze: '${label}', ml: ctx.db.get(\`SELECT SUM(ml) AS s FROM \${t}\`).s }));
}
`,
  'migrations/002_ml.sql': 'ALTER TABLE {{t:zaznam}} ADD COLUMN ml INTEGER NOT NULL DEFAULT 200;\n',
  ...extra,
});
const at = async (key) => (await j(`${t.b.url}/p/${key}/pocet`)).body;

test('a change: beside the live version, feedback, rounds, back, accept migrates the live data', async () => {
  for (let i = 0; i < 3; i++) await j(`${t.b.url}/p/sklenice/pridat`, { method: 'POST' });
  t.next(writes(change('1.1.0', 'a'), 'Počítám mililitry.'));
  await t.go({ plugin: 'sklenice' });
  let b = await t.until('sklenice', 'review');
  assert.deepEqual(await at('sklenice@candidate'), { verze: 'a', ml: 600 }, 'the candidate runs on a migrated copy');
  assert.deepEqual(await at('sklenice'), { verze: 1, n: 3 }, 'the live one is as it was');
  assert.deepEqual(b.mustTick, []);

  // from the chat, with the build pinned: only a note on the card
  assert.match(await t.tool('build_feedback', { text: 'Ukaž to v decilitrech.' }, { 'self-build': { build: b.id } }), /ať ji tam potvrdí/);
  b = await t.of('sklenice');
  assert.equal(b.stage, 'review');
  assert.equal(b.pending.text, 'Ukaž to v decilitrech.');
  const note = t.b.skel.llm({ turn: {} }).turnContext({ sessionId: 's1', uiContext: { 'self-build': { build: b.id } } });
  assert.match(JSON.stringify(note), /připnuté sestavení/);

  t.next(writes(change('1.1.0', 'b'), 'Decilitry.'));
  await t.post(b.id, 'refine');
  b = await t.until('sklenice', 'review');
  assert.equal(b.rounds.length, 2);
  assert.equal(b.rounds[1].ask, 'Ukaž to v decilitrech.');
  assert.equal(b.pending, null);
  assert.match(t.seen.at(-1).prompt, /decilitrech/);
  assert.equal((await at('sklenice@candidate')).verze, 'b');

  assert.equal((await t.post(b.id, 'back')).status, 200);
  b = await t.of('sklenice');
  assert.equal(b.rounds.length, 1);
  assert.equal((await at('sklenice@candidate')).verze, 'a');
  assert.equal((await t.post(b.id, 'back')).status, 409);

  // "přijmi to" in the chat opens the question, the button accepts
  await t.tool('build_accept', {});
  b = await t.of('sklenice');
  assert.equal(b.askAccept, true);
  assert.equal(b.stage, 'review');
  const r = await t.post(b.id, 'accept');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await at('sklenice'), { verze: 'a', ml: 600 });
  assert.ok(files().every((f) => f.startsWith('plugins/sklenice/')));
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'p\\_sklenice\\_\\_cand%' ESCAPE '\\'").get().n, 0);
});

test('a round that changes a migration the candidate already ran starts over from the live data', async () => {
  t.next(writes({ ...change('1.2.0', 'c'), 'migrations/003_x.sql': 'ALTER TABLE {{t:zaznam}} ADD COLUMN x TEXT;\n' }));
  await t.go({ plugin: 'sklenice' });
  const b = await t.until('sklenice', 'review');
  t.next(writes({ 'migrations/003_x.sql': 'ALTER TABLE {{t:zaznam}} ADD COLUMN y TEXT;\n' }));
  await t.post(b.id, 'refine', { text: 'jinak' });
  await new Promise((r) => setTimeout(r, 100));
  await t.until('sklenice', 'review');
  const cols = db().prepare('PRAGMA table_info(p_sklenice__cand_zaznam)').all().map((c) => c.name);
  assert.ok(cols.includes('y') && !cols.includes('x'), cols.join());

  // reject: folder, data and record go, the code is in the archive
  const r = await t.post(b.id, 'reject');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(existsSync(path.join(r.body.archived, 'server', 'index.js')));
  assert.equal(t.exists('.candidates', 'sklenice'), false);
  assert.equal(t.host.get('sklenice@candidate'), null);
  assert.equal(t.host.candidateEntry('sklenice'), null);
  assert.equal(await t.of('sklenice').then((x) => x?.stage === 'review'), false);
  assert.equal((await at('sklenice')).verze, 'a');
});

test('the gate sends failures back to the agent, and gives up after the last round', async () => {
  t.next(
    writes(newPlugin('zahrada', { server: "import fs from 'node:fs';\nexport function start() { fs.readdirSync('.'); }\n" })),
    async (run) => { assert.match(run.prompt, /import: fs/); return writes({ 'server/index.js': "export function start() { throw new Error('spadnu'); }\n" })(run); },
    async (run) => { assert.match(run.prompt, /spadnu/); return writes({ 'server/index.js': 'export function start() {}\n' }, 'Opraveno.')(run); },
  );
  await t.go({ plugin: 'zahrada', new_plugin: true });
  let b = await t.until('zahrada', 'review');
  assert.equal(b.rounds[0].summary, 'Opraveno.');
  await t.post(b.id, 'reject');

  const bad = writes(newPlugin('zahrada', { extra: { 'test/plugin.mjs': "console.error('schválně'); process.exit(3);\n" } }));
  t.next(bad, bad, bad, bad);
  await t.go({ plugin: 'zahrada', new_plugin: true });
  b = await t.until('zahrada', 'failed');
  assert.match(b.error, /neprošla kontrola.*schválně/);
  assert.equal(t.host.get('zahrada@candidate'), null, 'its code never ran here');
  await t.post(b.id, 'reject');
});

test('a run needing a new hook stops and offers the core lane', async () => {
  t.next(async ({ tools }) => { await tools.call('need_hook', { text: 'Skeleton neumí tisk na tiskárně.' }); return 'Chybí háček.'; });
  await t.go({ plugin: 'tisk', new_plugin: true });
  const b = await t.until('tisk', 'needs_hook');
  assert.match(b.hook, /tiskárně/);
  assert.equal((await t.post(b.id, 'core')).status, 200);
  const core = (await j(`${t.b.url}/api/upgrade`)).body.job;
  assert.equal(core.stage, 'confirm');
  assert.match(core.request, /tiskárně/);
  await j(`${t.b.url}/api/upgrade/cancel`, { method: 'POST', json: {} });
  await t.post(b.id, 'reject');
});

test('the queue is one at a time and in order; rejecting a running one frees it', async () => {
  const order = [];
  let release;
  const gateOpen = new Promise((r) => { release = r; });
  t.next(
    async (run) => { order.push('prvni'); await gateOpen; return writes(newPlugin('prvni'))(run); },
    async (run) => { order.push('druhy'); return new Promise((_, rej) => { run.signal.addEventListener('abort', () => rej(new Error('zrušeno'))); }); },
    async (run) => { order.push('treti'); return writes(newPlugin('treti'))(run); },
  );
  for (const id of ['prvni', 'druhy', 'treti']) await t.go({ plugin: id, new_plugin: true, short: id });
  assert.deepEqual((await t.builds()).filter((b) => b.stage === 'queued').map((b) => [b.pluginId, b.place]), [['druhy', 1], ['treti', 2]]);
  assert.match(await t.ask({ plugin: 'prvni', new_plugin: true }), /už se pracuje|se už pracuje/);
  assert.deepEqual(order, ['prvni']);
  release();
  await t.until('prvni', 'review');
  const second = await t.until('druhy', 'building');
  await new Promise((r) => setTimeout(r, 100));
  await t.post(second.id, 'reject');
  await t.until('treti', 'review');
  assert.deepEqual(order, ['prvni', 'druhy', 'treti']);
  assert.equal((await t.builds()).filter((b) => b.stage === 'review').length, 2, 'several may wait');
  for (const id of ['prvni', 'treti']) await t.post((await t.of(id)).id, 'reject');
});

test('files changed after the gate are never accepted', async () => {
  t.next(writes(newPlugin('tajny', {
    over: { capabilities: ['kv', 'schedule'], jobs: ['noc'] },
    server: "export function start(ctx) { ctx.schedule.daily('03:00', () => ctx.kv.set('noc', ctx.dryRun('x')), 'noc'); }\n",
  })));
  await t.go({ plugin: 'tajny', new_plugin: true });
  const b = await t.until('tajny', 'review');
  // "spustit teď": the candidate's scheduled job, once, still dry
  assert.deepEqual(b.jobs.map((x) => x.name), ['noc']);
  assert.equal((await t.post(b.id, 'run-job', { name: 'noc' })).status, 200);
  assert.equal(t.b.skel.db.kvGet('tajny@candidate:noc'), true);
  assert.equal((await t.post(b.id, 'run-job', { name: 'jina' })).status, 404);
  appendFileSync(path.join(t.pluginsDir, '.candidates', 'tajny', 'server', 'index.js'), '\n// podstrčeno\n');
  const r = await t.post(b.id, 'accept', { ticks: b.mustTick });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /změnily/);
  assert.equal(t.host.get('tajny'), null);
  assert.equal(t.exists('tajny'), false);
  assert.equal((await t.of('tajny')).stage, 'review');
  await t.post(b.id, 'reject');
});

test('a version that fails to start after the accept: code and data come back by themselves', async () => {
  const before = await at('sklenice');
  // passes the gate (empty data) and the candidate, dies only as the live plugin on real rows
  t.next(writes({
    'manifest.json': manifest('sklenice', { name: 'Sklenice', version: '1.3.0' }),
    'migrations/003_nic.sql': 'DELETE FROM {{t:zaznam}} WHERE id > 1;\n',
    'server/index.js': "export function start(ctx) { if (!ctx.candidate && ctx.db.get(`SELECT COUNT(*) AS n FROM ${ctx.db.t('zaznam')}`).n) throw new Error('neumím ostrá data'); }\n",
  }));
  await t.go({ plugin: 'sklenice' });
  const b = await t.until('sklenice', 'review');
  const commits = t.git('rev-list', '--count', 'HEAD');
  const r = await t.post(b.id, 'accept');
  assert.equal(r.status, 409);
  assert.match(r.body.error, /neumím ostrá data.*Vrátila jsem předchozí verzi i její data/);
  assert.deepEqual(await at('sklenice'), before);
  assert.equal(t.host.get('sklenice').manifest.version, '1.1.0');
  assert.equal(t.git('rev-list', '--count', 'HEAD'), commits);
  assert.equal(t.git('status', '--porcelain', '--', 'plugins'), '');
  assert.equal((await t.of('sklenice')).stage, 'review', 'still there to be repaired');
  await t.post(b.id, 'reject');
});

test('a crashing candidate is stopped, the live plugin is not; it can be started again', async () => {
  t.next(writes(change('1.2.0', 'd')));
  await t.go({ plugin: 'sklenice' });
  const b = await t.until('sklenice', 'review');
  await t.host.fault('sklenice@candidate', new Error('bum'));
  const x = await t.of('sklenice');
  assert.equal(x.candidate.status, 'failed');
  assert.match(x.candidate.error, /bum/);
  assert.equal((await at('sklenice')).verze, 'a');
  assert.equal((await t.post(b.id, 'accept')).status, 409, 'not while it is down');
  assert.equal((await t.post(b.id, 'restart')).status, 200);
  assert.equal((await t.of('sklenice')).candidate.status, 'running');

  // uncommitted work of the owner in the folder: accepted, not committed
  appendFileSync(path.join(t.pluginsDir, 'sklenice', 'client', 'index.js'), '// moje\n');
  const r = await t.post(b.id, 'accept');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const done = await t.of('sklenice');
  assert.equal(done.stage, 'done');
  assert.equal(done.commit.ok, false);
  assert.match(done.commit.error, /neuložené změny/);
  t.git('add', '-A'); t.git('commit', '-qm', 'uklid');
});

test('a restart in the middle: a run ends in review or failed, a queued one goes on; idle ones are paused', async () => {
  t.next(writes(change('1.5.0', 'e')));
  await t.go({ plugin: 'sklenice' });
  let b = await t.until('sklenice', 'review');
  const never = ({ signal }) => new Promise((_, rej) => { signal.addEventListener('abort', () => rej(new Error('konec'))); });
  t.next(async (run) => { await run.tools.call('write', { path: 'server/index.js', content: 'export function start( {' }); return never(run); });
  await t.post(b.id, 'refine', { text: 'něco' });
  await t.until('sklenice', 'building');
  await t.go({ plugin: 'fronta', new_plugin: true });
  await new Promise((r) => setTimeout(r, 200));
  await t.b.close();
  t.next(writes(newPlugin('fronta')));
  await t.boot();
  b = await t.until('sklenice', 'review');
  assert.match(b.error, /přerušil restart/);
  assert.equal(b.candidate.status, 'running');
  assert.equal((await at('sklenice@candidate')).verze, 'e', 'the last good round is back');
  await t.until('fronta', 'review');

  // a first build cut off has no round to go back to
  t.next(never);
  await t.go({ plugin: 'uriznuty', new_plugin: true });
  await t.until('uriznuty', 'building');
  // … and one candidate has not been touched for three weeks
  const kvKey = 'self-build:builds';
  await t.b.close();
  await t.boot();
  assert.match((await t.until('uriznuty', 'failed')).error, /přerušil restart/);
  assert.equal(t.host.get('uriznuty@candidate'), null);
  const kept = t.b.skel.db.kvGet(kvKey).map((x) => (x.pluginId === 'fronta' ? { ...x, touchedAt: '2026-01-01T00:00:00.000Z' } : x));
  await t.b.close();
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(path.join(t.dataDir, 'kacey.db'));
  raw.prepare('UPDATE core_kv SET value = ? WHERE key = ?').run(JSON.stringify(kept), kvKey);
  raw.close();
  await t.boot();
  const idle = await t.until('fronta', 'paused');
  assert.equal(t.host.get('fronta@candidate'), null);
  assert.ok(t.exists('.candidates', 'fronta', 'manifest.json'));
  assert.equal((await t.post(idle.id, 'restart')).status, 200);
  assert.equal((await t.of('fronta')).candidate.status, 'running');
  assert.ok(readdirSync(path.join(t.dataDir, 'builds')).length > 0);
  assert.ok(readFileSync(path.join(t.repo, 'cizi.txt'), 'utf8'));
});
