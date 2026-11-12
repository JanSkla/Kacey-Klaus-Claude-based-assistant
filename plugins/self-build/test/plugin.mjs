// self-build through the real PluginHost: imports Kacey 1's kacey_kv rows
// (upgrade.job / upgrade.last / upgrade.sessions and the Controller's switch)
// out of klaus.db, serves the frozen /api/upgrade* and /preview/ paths,
// defines app_upgrade_request with its `view` enum from the view registry,
// tags the history, provides selfbuild.v1, and answers 404 once disabled.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'self-build', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

// A scratch repo for the lane (never the real one) and its env (run-all says KACEY_SELFUPDATE=off).
const repo = path.join(root, 'repo');
execFileSync('git', ['init', '-q', '-b', 'master', repo]);
writeFileSync(path.join(repo, 'a.txt'), 'a\n');
execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'], { cwd: repo });
execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start'], { cwd: repo });
process.env.KACEY_SELFUPDATE = 'on';
process.env.KACEY_UPGRADE_REPO = repo;
process.env.KACEY_UPGRADE_DIR = path.join(root, 'upgrades');
process.env.KACEY_PREVIEW_PORT = '18397';   // nothing listens there
delete process.env.INVOCATION_ID;

// Kacey 1 rows in klaus.db (the old SCHEMA's kacey_kv).
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);');
const put = legacy.prepare('INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)');
const at = new Date().toISOString();
put.run('upgrade.job', JSON.stringify({
  id: 'uold', stage: 'refining', title: 'Úkoly — skupiny', short: 'Skupiny', slug: 'ukoly-skupiny', branch: 'kaceyFeature/ukoly-skupiny',
  request: 'Přidej skupiny.', bullets: ['Skupiny'], area: 'Úkoly', platforms: ['desktop'], view: 'tasks',
  questions: [], answers: [], note: '', steps: ['a', 'b'], cur: 1, revs: [{ n: 1, sha: 'abc', summary: 'Skupiny.' }], viewRev: 1,
  hist: [], summary: 'Skupiny.', versionFrom: '1.0.22', versionTo: '1.0.23', approvedAt: null, error: null, restart: null, sessionId: 's-old',
}), at);
put.run('upgrade.last', JSON.stringify({ title: 'Staré', short: 'S', view: 'main', version: '1.0.22', at: '2026-01-01T00:00:00.000Z' }), at);
put.run('upgrade.sessions', JSON.stringify(['s-old']), at);
put.run('settings', JSON.stringify({ tools: { 'mcp__kacey-app__app_upgrade_request': false, WebSearch: true } }), at);
legacy.close();

const b = await boot(ws, { http: true, config: { VERSION: '1.0.23', PORT: 18387 } });
try {
  const list = await j(`${b.url}/api/plugins`);
  const me = (list.body.plugins || list.body).find?.((p) => p.id === 'self-build');
  assert.equal(me?.status, 'running', JSON.stringify(me));
  assert.ok(b.skel.services.has('selfbuild.v1'));

  // The legacy import + the lane's restart recovery (refining → review).
  let r = await j(`${b.url}/api/upgrade`);
  assert.equal(r.status, 200);
  assert.equal(r.body.enabled, true);
  assert.equal(r.body.job.stage, 'review');
  assert.match(r.body.job.error, /přerušil restart/);
  assert.equal(r.body.last, null);                    // older than 10 minutes
  assert.deepEqual(b.skel.historyTags(), { 's-old': ['vylepšení'] });
  assert.deepEqual(b.skel.host.deniedTools()['self-build'], ['app_upgrade_request']);

  // The tool's view enum comes from the registry (core views here: no other plugin runs).
  const rec = b.skel.host.get('self-build');
  const def = rec.reg.tools.get('app_upgrade_request');
  assert.ok(def, 'app_upgrade_request defined');
  const views = def.schema.view.options;
  assert.ok(views.includes('main') && views.includes('controller') && views.includes('plugins'), views.join(','));
  assert.ok(!views.includes('upgrade'), 'the comparison itself is no target');
  // Denied in the chat (the Controller's switch), but the handler still answers the host.
  const turn = { sessionId: 's-new' };
  let out = await b.skel.host.callTool('self-build', 'app_upgrade_request', {
    title: 'Kalendář — týden', short: 'Týden', slug: 'kalendar-tyden', request: 'Ukaž týden.', bullets: ['Týden'], area: 'Kalendář',
    platforms: ['desktop'], view: 'main',
  }, turn);
  assert.match(out.content[0].text, /Právě běží jiné vylepšení/);

  // Discard the imported job (its worktree does not exist; the branch delete fails quietly).
  r = await j(`${b.url}/api/upgrade/discard`, { method: 'POST', json: { keep: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.job, null);

  out = await b.skel.host.callTool('self-build', 'app_upgrade_request', {
    title: 'Kalendář — týden', short: 'Týden', slug: 'kalendar-tyden', request: 'Ukaž týden.', bullets: ['Týden'], area: 'Kalendář',
    platforms: ['desktop'], view: 'controller',
  }, turn);
  assert.match(out.content[0].text, /okno s potvrzením/);
  r = await j(`${b.url}/api/upgrade`);
  assert.equal(r.body.job.stage, 'confirm');
  assert.equal(r.body.job.view, 'controller');
  assert.equal(r.body.job.viewTitle, 'Nastavení');      // the core view `controller` (Kacey 1's Controller)
  assert.equal(r.body.job.versionTo, '1.0.24');
  assert.ok(b.frames.some((f) => f.type === 'upgrade' && f.job?.stage === 'confirm'), 'upgrade frame broadcast');
  assert.deepEqual(b.skel.historyTags()['s-new'], ['vylepšení']);

  // Wrong stage → 409; bad JSON → 400; cancel → no job.
  r = await j(`${b.url}/api/upgrade/approve`, { method: 'POST', json: {} });
  assert.equal(r.status, 409);
  r = await fetch(`${b.url}/api/upgrade/refine`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
  assert.equal(r.status, 400);
  r = await j(`${b.url}/api/upgrade/cancel`, { method: 'POST', json: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.job, null);

  // The preview through Kacey's origin: nothing runs → the waiting page.
  r = await fetch(`${b.url}/preview/`);
  assert.equal(r.status, 503);
  assert.match(await r.text(), /Náhled ještě neběží/);
  r = await j(`${b.url}/p/self-build/api/upgrade`);
  assert.equal(r.status, 200);

  // The /preview/ws upgrade is the plugin's (ctx.ws.upgrade, routed by the skeleton).
  const svc = b.skel.services.use('selfbuild.v1');
  assert.equal(svc.previewUpgrade, undefined);
  assert.deepEqual(b.skel.host.get('self-build').reg.upgrades.map((u) => u.prefix), ['/preview/']);
  assert.equal(svc.snapshot().job, null);

  // Disabled: the legacy paths are gone (no Kacey 1 handler behind them any more in this app).
  await b.skel.host.disable('self-build');
  r = await j(`${b.url}/api/upgrade`);
  assert.equal(r.status, 404);
  assert.deepEqual(b.skel.historyTags(), {});
} finally {
  await b.close();
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows */ }
}
console.log('self-build plugin: ok');
