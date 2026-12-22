// Candidates and their approval (SKELETON-API.md §8): what may load at boot, on
// a rescan and on a reload; the hash an accept is checked against; an accept
// whose new version does not start (or whose process dies) goes back to the old
// code and the old rows; the per-revision client path; who gets ctx.plugins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { treeHash } from '../plugins/candidates.js';
import { boot, j, workspace } from './_helpers.mjs';

const GUARDED = { config: { CANDIDATE_APPROVAL: true } };
const labels = (skel, table) => skel.db.db.prepare(`SELECT label FROM ${table} ORDER BY id`).all().map((r) => r.label);

test('an unapproved, held or changed candidate never loads', async () => {
  const ws = workspace('cand-approve', { plugins: ['provider'] });
  ws.addCandidate('provider');
  const dir = path.join(ws.pluginsDir, '.candidates', 'provider');
  let b = await boot(ws, GUARDED);
  try {
    const host = b.skel.host;
    assert.equal(host.get('provider@candidate'), null, 'at boot: a folder nobody approved is left alone');
    assert.deepEqual((await host.rescan()).added, []);

    let hash = treeHash(dir);
    assert.equal((await host.loadCandidate('provider', { hash: 'x'.repeat(64) })).ok, false, 'a hash of something else');
    assert.equal(host.get('provider@candidate'), null);
    assert.equal((await host.loadCandidate('provider', { hash })).ok, true);
    assert.equal(host.get('provider@candidate').status, 'running');

    // its files change under it: reload and rescan both refuse the new code
    appendFileSync(path.join(dir, 'client', 'index.js'), '\n// jinak\n');
    assert.equal((await host.reload('provider@candidate')).ok, false);
    assert.notEqual(host.get('provider@candidate').status, 'running');
    assert.equal((await host.enable('provider@candidate')).ok, false);
    await host.rescan();
    assert.equal(host.get('provider@candidate'), null);

    hash = treeHash(dir);
    await host.loadCandidate('provider', { hash });
    await host.holdCandidate('provider');
    assert.equal(host.get('provider@candidate'), null, 'held: stopped');
    assert.equal((await host.acceptCandidate('provider')).status, 404);
    assert.ok(labels(b.skel, 'p_provider__cand_item'), 'its data stays');
    await b.close();
    b = await boot(ws, GUARDED);
    assert.equal(b.skel.host.get('provider@candidate'), null, 'a hold survives a restart');
    await b.skel.host.loadCandidate('provider', { hash });
    await b.close();
    b = await boot(ws, GUARDED);
    assert.equal(b.skel.host.get('provider@candidate').status, 'running', 'an approved one comes back');
    assert.equal(b.skel.host.get('provider').status, 'running');
  } finally { await b.close(); ws.cleanup(); }
});

test('accept takes exactly the approved files; the plain routes refuse a managed candidate', async () => {
  const ws = workspace('cand-hash', { plugins: ['provider'] });
  ws.addCandidate('provider');
  const dir = path.join(ws.pluginsDir, '.candidates', 'provider');
  const b = await boot(ws, { ...GUARDED, http: true });
  try {
    const { host } = b.skel;
    const hash = treeHash(dir);
    await host.loadCandidate('provider', { hash });
    assert.equal((await j(`${b.url}/api/plugins/provider/accept`, { method: 'POST' })).status, 409);
    assert.equal((await j(`${b.url}/api/plugins/provider@candidate`, { method: 'DELETE' })).status, 409);
    appendFileSync(path.join(dir, 'server', 'index.js'), '\n// po kontrole\n');
    const r = await host.acceptCandidate('provider', { hash });
    assert.equal(r.code, 'HASH');
    assert.equal(host.get('provider').manifest.version, '1.0.0');
    assert.equal(host.get('provider').status, 'running');
    assert.equal(existsSync(path.join(ws.pluginsDir, '.accept-provider')), false);

    // the client is served under its revision, nested modules included
    const row = host.clientList().find((p) => p.id === 'provider');
    assert.match(row.rev, /^[0-9a-f]{12}$/);
    assert.equal((await j(`${b.url}/plugins/provider/~${row.rev}/client/index.js`)).status, 200);
    assert.equal((await j(`${b.url}/plugins/provider/~${row.rev}/shared/util.js`)).status, 200);
    assert.equal((await j(`${b.url}/plugins/provider/~${row.rev}/server/index.js`)).status, 404);
  } finally { await b.close(); ws.cleanup(); }
});

test('an accept whose new version does not start gives back the old code and the old rows', async () => {
  const ws = workspace('cand-undo', { plugins: ['provider', 'consumer'] });
  ws.addCandidate('provider');
  const dir = path.join(ws.pluginsDir, '.candidates', 'provider');
  // starts as a candidate, not as the live plugin — after its migration rewrote the rows
  writeFileSync(path.join(dir, 'migrations', '003_ruin.sql'), "UPDATE {{t:item}} SET label = 'zničeno';");
  const src = readFileSync(path.join(dir, 'server', 'index.js'), 'utf8');
  writeFileSync(path.join(dir, 'server', 'index.js'), src.replace('export async function start(ctx) {', "export async function start(ctx) {\n  if (!ctx.candidate) { ctx.kv.set('started', 'nová'); throw new Error('nenaběhnu'); }"));
  const b = await boot(ws, GUARDED);
  try {
    const { skel } = b; const { host } = skel;
    const demo = skel.services.use('demo.v1');
    demo.add('první'); demo.add('druhá');
    skel.db.kvSet('settings:provider', { greeting: 'Nazdar' });
    const hash = treeHash(dir);
    assert.equal((await host.loadCandidate('provider', { hash })).ok, true);
    const r = await host.acceptCandidate('provider', { hash });
    assert.equal(r.ok, false);
    assert.equal(r.rolledBack, true);
    assert.match(r.error, /nenaběhnu/);
    const live = host.get('provider');
    assert.equal(live.status, 'running');
    assert.equal(live.manifest.version, '1.0.0');
    assert.equal(live.failures, 0);
    assert.equal(live.source, 'bundled');
    assert.deepEqual(labels(skel, 'p_provider_item'), ['první', 'druhá']);
    assert.equal(skel.db.db.prepare('PRAGMA table_info(p_provider_item)').all().some((c) => c.name === 'note'), false);
    assert.ok(skel.db.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='p_provider_item_label'").get());
    assert.equal(demo.add('třetí'), 3, 'the sequence went back too');
    assert.equal(skel.db.kvGet('provider:started').tag, 'v1');
    assert.equal(skel.db.kvGet('settings:provider').greeting, 'Nazdar');
    assert.equal(host.get('provider@candidate').status, 'running', 'the candidate is still there to be repaired');
    assert.equal(host.get('consumer').status, 'running');
    assert.equal(skel.db.kvGet('candidates.accepting'), null);
  } finally { await b.close(); ws.cleanup(); }
});

test('a new plugin that does not start leaves nothing behind; a cut-off accept is undone at boot', async () => {
  const ws = workspace('cand-new', { plugins: ['provider'] });
  const dir = path.join(ws.pluginsDir, '.candidates', 'novy');
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  mkdirSync(path.join(dir, 'migrations'));
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: 'novy', name: 'Nový', version: '0.1.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', capabilities: ['db'] }));
  writeFileSync(path.join(dir, 'migrations', '001_x.sql'), 'CREATE TABLE {{t:x}} (a TEXT);');
  writeFileSync(path.join(dir, 'server', 'index.js'), "export function start(ctx) { if (!ctx.candidate) throw new Error('ne'); }\n");
  let b = await boot(ws, GUARDED);
  try {
    let { skel } = b;
    const hash = treeHash(dir);
    assert.equal((await skel.host.loadCandidate('novy', { hash })).ok, true);
    const r = await skel.host.acceptCandidate('novy', { hash });
    assert.equal(r.rolledBack, true);
    assert.equal(skel.host.get('novy'), null);
    assert.equal(existsSync(path.join(ws.pluginsDir, 'novy')), false);
    assert.equal(skel.db.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'p_novy_x'").get().n, 0);
    assert.equal(skel.db.db.prepare("SELECT COUNT(*) AS n FROM core_plugin WHERE id = 'novy'").get().n, 0);

    // the process dies half way: the live folder is gone, the marker stands
    skel.services.use('demo.v1').add('zůstanu');
    const live = skel.host.get('provider');
    const undo = {
      id: 'provider', hadRow: true, hadFiles: false, backup: skel.host.keepOldVersion(live),
      snapshot: skel.db.db && skel.host.kdb.snapshot(skel.host.backupsDir), live: { enabled: true, source: 'bundled', granted: null },
    };
    skel.db.kvSet('candidates.accepting', undo);
    skel.db.db.exec("DELETE FROM p_provider_item");
    writeFileSync(path.join(ws.pluginsDir, 'provider', 'manifest.json'), '{ půlka');
    await b.close();
    b = await boot(ws, GUARDED);
    ({ skel } = b);
    assert.equal(skel.host.get('provider').status, 'running');
    assert.deepEqual(labels(skel, 'p_provider_item'), ['zůstanu']);
  } finally { await b.close(); ws.cleanup(); }
});

test('withheld capabilities, treeHash refuses links, ctx.plugins is for bundled plugins only', async () => {
  const ws = workspace('cand-caps', { plugins: ['provider'] });
  ws.addCandidate('provider');
  const dir = path.join(ws.pluginsDir, '.candidates', 'provider');
  const b = await boot(ws, GUARDED);
  process.env.KACEY_TEST_SECRET = 'tajné';
  try {
    const { host } = b.skel;
    const hash = treeHash(dir);
    await host.loadCandidate('provider', { hash, withhold: ['secrets'] });
    const cand = host.get('provider@candidate').ctx;
    assert.equal(cand.env('KACEY_TEST_SECRET'), undefined);
    assert.equal(cand.secrets.get('KACEY_TEST_SECRET'), undefined);
    assert.equal(host.get('provider').ctx.env('KACEY_TEST_SECRET'), 'tajné');
    assert.throws(() => cand.plugins.list, /plugins\.manage/);
    symlinkSync(path.join(ws.pluginsDir, 'provider'), path.join(dir, 'odkaz'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => treeHash(dir), /odkaz/);
    assert.equal((await host.reload('provider@candidate')).ok, false);
  } finally { delete process.env.KACEY_TEST_SECRET; await b.close(); ws.cleanup(); }
});
