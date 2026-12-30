// HTTP: /api/plugins*, /api/system*, /api/layouts/*, static assets, the route dispatcher.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';

import { readZip, writeZip } from '../kpz.js';
import { createSkeleton } from '../skeleton.js';
import { boot, j, workspace } from './_helpers.mjs';

test('plugins API, inspect, settings, tools, dispatcher, assets', async () => {
  const ws = workspace('routes');
  const b = await boot(ws, { http: true });
  const u = b.url;
  try {
    let r = await j(`${u}/api/plugins`);
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.deepEqual(r.body.system, { version: b.skel.config.VERSION, api: '2.0.0', restartRequired: [], firstChoice: true });
    const prov = r.body.plugins.find((p) => p.id === 'provider');
    for (const k of ['id', 'name', 'version', 'description', 'icon', 'author', 'source', 'enabled', 'status', 'error', 'core', 'candidate', 'candidateOf',
      'requires', 'provides', 'enhances', 'capabilities', 'sideEffects', 'surfaces', 'settings', 'design', 'shop', 'needs', 'usedBy']) assert.ok(k in prov, k);
    assert.equal(prov.status, 'running');
    assert.equal(prov.source, 'bundled');
    assert.equal(r.body.plugins.find((p) => p.id === 'broken').status, 'failed');

    r = await j(`${u}/api/plugins/client`);
    const ids = r.body.plugins.map((p) => p.id);
    assert.deepEqual([...ids].sort(), ['consumer', 'migrator', 'provider']);
    assert.ok(ids.indexOf('provider') < ids.indexOf('consumer'), 'dependency order');
    const pc = r.body.plugins.find((p) => p.id === 'provider');
    assert.equal(pc.base, '/plugins/provider/client/');
    assert.equal(pc.entry, 'index.js');
    assert.equal(r.body.plugins.find((p) => p.id === 'consumer').entry, null);
    assert.equal(r.body.plugins.some((p) => p.id === 'broken'), false);

    // static assets: client + shared served, server never
    r = await fetch(`${u}/plugins/provider/client/index.js`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /register/);
    assert.equal((await fetch(`${u}/plugins/provider/shared/util.js`)).status, 200);
    assert.equal((await fetch(`${u}/plugins/provider/server/index.js`)).status, 404);
    assert.equal((await fetch(`${u}/plugins/provider/client/../server/index.js`)).status, 404);
    assert.equal((await fetch(`${u}/plugins/provider/manifest.json`)).status, 404);
    assert.equal((await fetch(`${u}/plugins/ghost/client/index.js`)).status, 404);

    // dispatcher: /p/<id>/ stripped, legacy prefix at root, per-call error isolation
    r = await j(`${u}/p/provider/hello`);
    assert.deepEqual(r.body, { ok: true, tag: 'v1', plugin: 'provider' });
    r = await j(`${u}/api/demo-legacy/ping`);
    assert.deepEqual(r.body, { ok: true, legacy: true, tag: 'v1' });
    r = await j(`${u}/p/provider/boom`);
    assert.equal(r.status, 500);
    assert.match(r.body.error, /route spadla/);
    assert.ok(b.logs.some((l) => l.includes('[provider] route GET /p/provider/boom')));
    r = await j(`${u}/p/provider/missing`);
    assert.equal(r.status, 404, 'unknown plugin path falls through to the app');
    r = await j(`${u}/p/broken/x`);
    assert.equal(r.status, 404);
    assert.match(r.body.error, /vypnutý/);
    r = await j(`${u}/p/ghost/x`);
    assert.equal(r.status, 404);

    // inspect
    r = await j(`${u}/api/plugins/provider/inspect`);
    assert.equal(r.status, 200);
    const ins = r.body;
    assert.equal(ins.id, 'provider');
    assert.equal(ins.declared.id, 'provider');
    assert.deepEqual(ins.live.tools.map((t) => t.fullName), ['mcp__provider__demo_echo', 'mcp__provider__demo_fail']);
    assert.ok(ins.live.tools.every((t) => t.allowed));
    assert.ok(ins.live.routes.includes('GET /p/provider/hello'), ins.live.routes.join());
    assert.ok(ins.live.routes.includes('legacy /api/demo-legacy'));
    assert.deepEqual(ins.live.clientFrames, ['provider.hello']);
    assert.deepEqual(ins.live.services, { provides: ['demo.v1'], uses: [] });
    assert.deepEqual(ins.live.jobs.sort(), ['nightly', 'refresh']);
    assert.deepEqual(ins.live.appSections, ['demo']);
    assert.ok(ins.live.personaChars > 20);
    const t = ins.data.tables.find((x) => x.name === 'p_provider_item');
    assert.deepEqual(t.columns.map((c) => c.name), ['id', 'label']);
    assert.equal(t.rows, 0);
    assert.equal(t.columns[0].pk, true);
    assert.ok(ins.data.kv.some((k) => k.key === 'started' && k.bytes > 0));
    assert.deepEqual(ins.data.settings.values, { greeting: 'Ahoj', loud: false });
    assert.equal(ins.data.files.count, 0);
    assert.deepEqual(ins.health, { ok: true, detail: 'tag v1' });
    r = await j(`${u}/api/plugins/broken/inspect`);
    assert.equal(r.body.health.ok, false);
    assert.equal((await j(`${u}/api/plugins/ghost/inspect`)).status, 404);

    // settings
    r = await j(`${u}/api/plugins/provider/settings`);
    assert.deepEqual(r.body.values, { greeting: 'Ahoj', loud: false });
    r = await j(`${u}/api/plugins/provider/settings`, { method: 'PUT', json: { values: { loud: true } } });
    assert.equal(r.status, 200);
    assert.equal(r.body.values.loud, true);
    r = await j(`${u}/api/plugins/provider/settings`, { method: 'PUT', json: { key: 'loud', value: 'ano' } });
    assert.equal(r.status, 400);
    assert.ok(r.body.errors.loud);

    // tools
    r = await j(`${u}/api/plugins/provider/tools`, { method: 'POST', json: { denied: ['demo_fail'] } });
    assert.deepEqual(r.body, { ok: true, denied: ['demo_fail'] });
    r = await j(`${u}/api/plugins/provider/inspect`);
    assert.equal(r.body.live.tools.find((x) => x.name === 'demo_fail').allowed, false);
    r = await j(`${u}/api/plugins/provider/tools`, { method: 'POST', json: { denied: ['zzz'] } });
    assert.equal(r.status, 400);

    // secrets: write-only
    r = await j(`${u}/api/plugins/provider/secrets/API_KEY`, { method: 'PUT', json: { value: 's3cret' } });
    assert.equal(r.body.ok, true);
    r = await j(`${u}/api/plugins/provider/secrets`);
    assert.deepEqual(r.body.secrets.map((s) => s.name), ['API_KEY']);
    assert.ok(!JSON.stringify(r.body).includes('s3cret'));
    assert.equal(b.skel.host.get('provider').ctx.secrets.get('API_KEY'), 's3cret');

    // disable with dependents -> 409; cascade -> ok; routes gate
    r = await j(`${u}/api/plugins/provider/disable`, { method: 'POST', json: {} });
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.dependents, ['consumer']);
    r = await j(`${u}/api/plugins/provider/disable`, { method: 'POST', json: { cascade: true } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.affected, ['consumer', 'provider']);
    assert.equal((await j(`${u}/p/provider/hello`)).status, 404);
    assert.equal((await j(`${u}/api/demo-legacy/ping`)).status, 404, 'legacy prefix falls through when disabled');
    r = await j(`${u}/api/plugins/consumer/enable`, { method: 'POST', json: {} });
    assert.equal(r.status, 409);
    r = await j(`${u}/api/plugins/consumer/enable`, { method: 'POST', json: { cascade: true } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.affected, ['provider', 'consumer']);
    assert.equal((await j(`${u}/p/provider/hello`)).body.ok, true);
    r = await j(`${u}/api/plugins/broken/enable`, { method: 'POST' });
    assert.equal(r.status, 500);
    assert.match(r.body.error, /boom/);

    // bundled plugins cannot be uninstalled
    r = await j(`${u}/api/plugins/migrator`, { method: 'DELETE', json: {} });
    assert.equal(r.status, 400);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('export -> import -> grant -> enable -> uninstall (+ data), import refusals', async () => {
  const src = workspace('kpz-src', { plugins: ['migrator'] });
  const dst = workspace('kpz-dst', { plugins: [] });
  const a = await boot(src, { http: true });
  const b = await boot(dst, { http: true });
  try {
    let res = await fetch(`${a.url}/api/plugins/migrator/export`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    assert.match(res.headers.get('content-disposition'), /migrator-1\.0\.0\.kpz/);
    const kpz = Buffer.from(await res.arrayBuffer());
    assert.ok(readZip(kpz).some((e) => e.path === 'migrations/002_legacy.js'));

    let r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: kpz, headers: { 'content-type': 'application/zip' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.plugin.id, 'migrator');
    assert.equal(r.body.plugin.source, 'imported');
    assert.equal(r.body.plugin.enabled, false);
    assert.equal(r.body.plugin.status, 'installed');
    assert.deepEqual(r.body.review.capabilities, ['db']);
    assert.ok(r.body.review.files.some((f) => f.path === 'manifest.json' && f.bytes > 0));
    assert.ok(existsSync(path.join(dst.pluginsDir, 'migrator', 'manifest.json')));

    // same id from another author is refused
    const other = writeZip(readZip(kpz).map((e) => (e.path === 'manifest.json'
      ? { ...e, data: Buffer.from(e.data.toString().replace('"Kacey"', '"Někdo"')) } : e)));
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: other, headers: { 'content-type': 'application/zip' } });
    assert.equal(r.status, 409);
    // garbage / bad manifest / traversal
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: Buffer.from('nope'), headers: { 'content-type': 'application/zip' } });
    assert.equal(r.status, 400);
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: writeZip([{ path: 'manifest.json', data: '{"id":"x"}' }]), headers: { 'content-type': 'application/zip' } });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /manifest/i);
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: writeZip([{ path: 'readme.md', data: 'x' }]), headers: { 'content-type': 'application/zip' } });
    assert.match(r.body.error, /manifest\.json/);
    r = await j(`${b.url}/api/plugins/import`, {
      method: 'POST',
      body: writeZip([...readZip(kpz).map((e) => (e.path === 'manifest.json' ? { ...e, data: Buffer.from(e.data.toString().replace('"migrator"', '"other-one"')) } : e)), { path: 'node_modules/x/index.js', data: 'x' }]),
      headers: { 'content-type': 'application/zip' },
    });
    assert.match(r.body.error, /node_modules/);
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST' });
    assert.equal(r.status, 400);

    // enabling an imported plugin needs the owner's capability grant
    r = await j(`${b.url}/api/plugins/migrator/enable`, { method: 'POST', json: {} });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'grant_required');
    assert.deepEqual(r.body.capabilities, ['db']);
    r = await j(`${b.url}/api/plugins/migrator/enable`, { method: 'POST', json: { capabilities: ['db'] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(b.skel.host.get('migrator').status, 'running');
    assert.ok(b.skel.db.db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'p_migrator_thing'`).get());

    // upgrade from the same author keeps the old version and installs disabled
    const v2 = writeZip(readZip(kpz).map((e) => (e.path === 'manifest.json'
      ? { ...e, data: Buffer.from(e.data.toString().replace('"1.0.0"', '"1.0.1"')) } : e)));
    r = await j(`${b.url}/api/plugins/import`, { method: 'POST', body: v2, headers: { 'content-type': 'application/zip' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.upgradedFrom, '1.0.0');
    assert.ok(existsSync(r.body.backup));
    assert.equal(b.skel.host.get('migrator').status, 'installed');

    // uninstall with deleteData drops the namespace and the migrations record
    r = await j(`${b.url}/api/plugins/migrator`, { method: 'DELETE', json: { deleteData: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.dropped, ['p_migrator_thing']);
    assert.equal(existsSync(path.join(dst.pluginsDir, 'migrator')), false);
    assert.equal(b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'migrator'`).get().n, 0);
    assert.equal((await j(`${b.url}/api/plugins`)).body.plugins.length, 0);
  } finally {
    await a.close();
    await b.close();
    src.cleanup();
    dst.cleanup();
  }
});

test('layouts and system', async () => {
  const ws = workspace('layouts', { plugins: [] });
  let shutdownCalls = 0;
  const b = await boot(ws, { http: true, config: { shutdown: () => { shutdownCalls++; } } });
  const u = b.url;
  try {
    let r = await j(`${u}/api/layouts/desktop`);
    assert.deepEqual(r.body, { ok: true, role: 'desktop', layout: null, isDefault: true });
    const layout = { pages: [{ id: 'home', title: 'Domů', icon: 'home', nav: true, blocks: [{ block: 'core.chat', span: 8, rows: 'fill' }, { block: 'tasks.today', span: 4, rows: 3 }] }] };
    r = await j(`${u}/api/layouts/desktop`, { method: 'PUT', json: { layout } });
    assert.equal(r.status, 200);
    r = await j(`${u}/api/layouts/desktop`);
    assert.deepEqual(r.body.layout, layout);
    assert.equal(r.body.isDefault, false);
    assert.ok(b.frames.some((f) => f.type === 'event' && f.name === 'layout.changed' && f.payload.role === 'desktop'));
    assert.equal((await j(`${u}/api/layouts/phone`)).body.layout, null);
    r = await j(`${u}/api/layouts/desktop`, { method: 'PUT', json: { layout: { pages: [{ id: 'x', blocks: [{ block: 'a', span: 99 }] }] } } });
    assert.equal(r.status, 400);
    r = await j(`${u}/api/layouts/desktop`, { method: 'PUT', json: { layout: { pages: [{ id: 'x', blocks: [] }, { id: 'x', blocks: [] }] } } });
    assert.equal(r.status, 400);
    assert.equal((await j(`${u}/api/layouts/toaster`)).status, 404);
    r = await j(`${u}/api/layouts/desktop/reset`, { method: 'POST' });
    assert.deepEqual(r.body, { ok: true, role: 'desktop', layout: null, isDefault: true });
    assert.equal((await j(`${u}/api/layouts/desktop`)).body.layout, null);

    r = await j(`${u}/api/system`);
    assert.deepEqual(Object.keys(r.body).sort(), ['api', 'firstChoice', 'ok', 'restartRequired', 'version']);
    // restartRequired surfaces
    b.skel.host.addRestartRequired('provider', 'nová verze sidecaru');
    r = await j(`${u}/api/system`);
    assert.deepEqual(r.body.restartRequired, [{ plugin: 'provider', reason: 'nová verze sidecaru' }]);
    delete process.env.KACEY_RESTART_CMD;
    r = await j(`${u}/api/system/restart`, { method: 'POST' });
    assert.deepEqual(r.body, { ok: true, how: 'exit' });
    await new Promise((res) => setTimeout(res, 450));
    assert.equal(shutdownCalls, 1, 'config.shutdown called after 300 ms');
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('routes before start(): lists answer, db routes wait', async () => {
  const ws = workspace('prestart', { plugins: ['provider'] });
  const app = express();
  const skel = await createSkeleton({ app, config: { KACEY_DB: ws.kaceyDb, KLAUS_DB: ws.klausDb, KACEY_DATA_DIR: ws.dataDir, pluginsDir: ws.pluginsDir }, log: () => {} });
  let server;
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  const u = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.deepEqual((await j(`${u}/api/plugins`)).body.plugins, []);
    assert.equal((await j(`${u}/api/layouts/desktop`)).status, 503);
    assert.deepEqual(skel.llm({}).allowedTools, []);
    let changed = 0;
    skel.onChange(() => changed++);
    await skel.start();
    assert.ok(changed >= 1);
    assert.equal((await j(`${u}/api/plugins`)).body.plugins[0].status, 'running');
    assert.equal((await j(`${u}/api/layouts/desktop`)).status, 200);
  } finally {
    await new Promise((r) => server.close(r));
    await skel.stop();
    ws.cleanup();
  }
});
