// The core lane (Kacey 1 test/selfupdate.mjs, adapted): the job from the popup
// to the switch, on a scratch git repo, with a stand-in for the coding agent
// and no preview process. Never the real repo, never the real agent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createCoreLane, slugify, bumpPatch } from '../server/corelane.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kacey-upgrade-'));
const repo = path.join(dir, 'repo');
delete process.env.INVOCATION_ID;           // never "exit so systemd restarts" here

const sh = (args, cwd = repo) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString().trim();
execFileSync('git', ['init', '-q', '-b', 'master', repo]);
writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.1', scripts: { test: 'node -e "process.exit(0)"' } }, null, 2));
writeFileSync(path.join(repo, 'app.js'), 'export const tasks = [];\n');
sh(['add', '-A']);
sh(['commit', '-qm', 'start']);

// The job bumps the running app's version (cfg.version), not the scratch repo's.
const VERSION = '1.0.23';
const NEXT = bumpPatch(VERSION);
const store = new Map();
const kv = { get: (k, f = null) => (store.has(k) ? JSON.parse(store.get(k)) : f), set: (k, v) => store.set(k, JSON.stringify(v)) };
const frames = [];
const restarts = [];
const banners = [];
const cfg = {
  enabled: true, repo, upgradeDir: path.join(dir, 'upgrades'), previewPort: 18093,
  version: VERSION, restartCmd: '', unit: 'kacey', effort: 'high', klausDb: null, kaceyDb: null,
};
const su = createCoreLane({
  cfg, kv,
  broadcast: (f) => frames.push(f),
  views: () => [{ id: 'main', title: 'Chat' }, { id: 'tasks', title: 'Úkoly' }],
  restart: (why) => restarts.push(why),
  restartRequired: (text) => banners.push(text),
});
su.init();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) {
    process.exitCode = 1;
    console.error(`FAIL ${name}\n  ${err.stack || err.message}${err.cause ? `\n  cause: ${err.cause.message || err.cause}` : ''}`);
  }
}

async function until(stage, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const j = su.current();
    if (j?.stage === stage) return j;
    if (j?.stage === 'failed') throw new Error(`failed: ${j.error}`);
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`stage ${su.current()?.stage}, wanted ${stage}`);
}

const SPEC = {
  title: 'Úkoly — třídění podle skupin', short: 'Úkoly — skupiny', slug: 'Úkoly skupiny!',
  request: 'Přidej novou funkci do úkolů, kde se úkoly mohou třídit podle skupin.',
  bullets: ['Skupiny úkolů, sbalitelné', 'Přepínač skupina / termín'], area: 'Úkoly', platforms: ['desktop'],
  view: 'tasks',
  questions: [
    { title: 'Jak vznikají skupiny?', key: 'Skupiny', multi: false, options: ['Ručně', 'Podle oblasti'], default: [1] },
    { title: 'Kde?', key: 'Oblast', multi: true, options: ['Úkoly', 'Domovská', 'Telefon'], default: [0, 1] },
  ],
};

/* The stand-in agent: writes a file per call, reports a plan, says one line. */
let calls = 0;
su._test.setAgent(async ({ prompt, dir: wd, report }) => {
  calls++;
  report(['Navrhuji obrazovku Úkoly', 'Domovská'], 0);
  report(null, 1);
  writeFileSync(path.join(wd, `step${calls}.txt`), prompt.slice(0, 200));
  return `Revize ${calls}: skupiny Práce · Zdraví.`;
});

await test('slugs are ASCII and branch-safe', () => {
  assert.equal(slugify('Úkoly — třídění podle skupin'), 'ukoly-trideni-podle-skupin');
  assert.equal(slugify('!!!'), 'funkce');
});

await test('a request with questions opens the questions popup', () => {
  const r = su.request(SPEC, 'sess-1');
  assert.equal(r.ok, true);
  const j = su.current();
  assert.equal(j.stage, 'questions');
  assert.equal(j.branch, 'kaceyFeature/ukoly-skupiny');
  assert.equal(j.view, 'tasks');
  assert.equal(j.viewTitle, 'Úkoly');
  assert.deepEqual(j.questions[1].def, [0, 1]);
  assert.equal(frames.at(-1).type, 'upgrade');
  assert.deepEqual(su.sessionsWithUpgrade(), ['sess-1']);
});

await test('a view the registry does not know falls back to the chat', () => {
  su.request({ ...SPEC, view: 'nonsense', questions: [] }, null);
  assert.equal(su.current().view, 'main');
  su.cancel();
});

await test('a second request while one is waiting replaces the popup; while drafting it is refused', async () => {
  assert.equal(su.request({ ...SPEC, questions: [] }, null).ok, true);
  assert.equal(su.current().stage, 'confirm');
  su.cancel();
  assert.equal(su.current(), null);
  su.request(SPEC, 'sess-1');
});

await test('start → drafting on a kaceyFeature branch → review with revision 1', async () => {
  su.start({ answers: [[0], [2, 2, 9]], note: 'Zdraví nahoru' });
  const d = su.current();
  assert.equal(d.stage, 'drafting');
  assert.deepEqual(d.answers, [[0], [2]]);          // out-of-range dropped, duplicates merged
  assert.equal(su.request(SPEC, null).ok, false);   // busy
  const j = await until('review');
  assert.equal(j.revs.length, 1);
  assert.equal(j.viewRev, 1);
  assert.equal(j.summary, 'Revize 1: skupiny Práce · Zdraví.');
  assert.deepEqual(j.hist.map((h) => h.who), ['Jan · zadání', 'Jan · doplnění', 'Kacey · revize 1']);
  assert.match(sh(['log', '--oneline', 'kaceyFeature/ukoly-skupiny']), /návrh \(revize 1\)/);
  assert.equal(sh(['rev-parse', '--abbrev-ref', 'HEAD']), 'master');   // the running checkout did not move
  assert.equal(existsSync(path.join(repo, 'step1.txt')), false);
});

await test('the job survives in kv (Kacey 1 kacey_kv upgrade.job)', () => {
  assert.equal(kv.get('job').stage, 'review');
});

await test('the steps follow the agent\'s plan between the host\'s own', () => {
  const seen = frames.map((f) => f.job?.steps?.join(' | ')).filter(Boolean);
  assert.ok(seen.includes('Větev vytvořena | Navrhuji obrazovku Úkoly | Domovská | Commit a náhled'), seen.join('\n'));
});

await test('a prompt makes revision 2; restoring goes back to 1', async () => {
  su.refine({ text: 'Zdraví dej nahoru.' });
  assert.equal(su.current().stage, 'refining');
  let j = await until('review');
  assert.equal(j.revs.length, 2);
  assert.equal(j.viewRev, 2);
  assert.ok(existsSync(path.join(cfg.upgradeDir, 'ukoly-skupiny', 'step2.txt')));
  await su.restorePrev();
  j = su.current();
  assert.equal(j.revs.length, 1);
  assert.equal(j.hist.at(-1).who, 'Kacey · revize 1');
  assert.equal(existsSync(path.join(cfg.upgradeDir, 'ukoly-skupiny', 'step2.txt')), false);
});

await test('approve → finalizing → ready, the last number bumped, tests ran', async () => {
  su.approve();
  assert.equal(su.current().stage, 'finalizing');
  const j = await until('ready');
  assert.equal(j.versionTo, NEXT);
  assert.equal(j.restart, 'manual');
  const pkg = JSON.parse(readFileSync(path.join(cfg.upgradeDir, 'ukoly-skupiny', 'package.json'), 'utf8'));
  assert.equal(pkg.version, NEXT);
});

await test('switch merges into the running checkout, clears the job, raises the restart banner', async () => {
  const out = await su.switchNow();
  assert.equal(out.restart, 'manual');
  assert.equal(su.current(), null);
  assert.ok(existsSync(path.join(repo, 'step1.txt')));
  assert.equal(JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version, NEXT);
  assert.equal(existsSync(path.join(cfg.upgradeDir, 'ukoly-skupiny')), false);
  assert.equal(su.snapshot().last.version, NEXT);
  assert.equal(su.snapshot().last.viewTitle, 'Úkoly');
  assert.equal(frames.at(-1).switching.version, NEXT);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(restarts.length, 0);                 // 'manual': no restart of our own
  assert.equal(banners.length, 1);
  assert.match(banners[0], new RegExp(NEXT.replace(/\./g, '\\.')));
});

await test('discarding deletes the branch, or keeps it archived', async () => {
  su.request({ ...SPEC, slug: 'kalendar', questions: [] }, null);
  su.start({});
  await until('review');
  await su.discard({ keep: true });
  assert.equal(su.current(), null);
  assert.equal(sh(['branch', '--list', 'kaceyFeature/kalendar']), 'kaceyFeature/kalendar');
  // The same name again gets a suffix rather than reusing the archived branch.
  su.request({ ...SPEC, slug: 'kalendar', questions: [] }, null);
  su.start({});
  const j = await until('review');
  assert.equal(j.branch, 'kaceyFeature/kalendar-2');
  await su.discard({ keep: false });
  assert.equal(sh(['branch', '--list', 'kaceyFeature/kalendar-2']), '');
});

await test('an agent that changes nothing fails the draft, and the job says why', async () => {
  su._test.setAgent(async () => 'Nic.');
  su.request({ ...SPEC, slug: 'prazdne', questions: [] }, null);
  su.start({});
  const end = Date.now() + 10000;
  while (su.current()?.stage !== 'failed' && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
  assert.equal(su.current().stage, 'failed');
  assert.match(su.current().error, /nic nezměnil/);
  await su.discard({});
});

await test('a restart mid-step: drafting → failed, refining → review (init)', () => {
  kv.set('job', { id: 'ux', stage: 'refining', title: 'T', short: 'T', slug: 'nothing-here', branch: 'kaceyFeature/x', revs: [{ n: 1, sha: 'a', summary: 's' }], steps: ['a'], cur: 0, questions: [], hist: [] });
  const again = createCoreLane({ cfg, kv, views: () => [] });
  again.init();
  assert.equal(again.current().stage, 'review');
  assert.match(again.current().error, /přerušil restart/);
  kv.set('job', { id: 'uy', stage: 'drafting', title: 'T', short: 'T', slug: 's', branch: 'b', revs: [], steps: [], cur: 0, questions: [], hist: [] });
  const third = createCoreLane({ cfg, kv, views: () => [] });
  third.init();
  assert.equal(third.current().stage, 'failed');
  again.stop(); third.stop();
  kv.set('job', null);
});

await test('switching with the restart command set restarts through the core', async () => {
  const restarts2 = [];
  const lane = createCoreLane({ cfg: { ...cfg, restartCmd: 'true' }, kv, views: () => [{ id: 'main', title: 'Chat' }],
    restart: (why) => restarts2.push(why), restartRequired: () => assert.fail('no banner with a command') });
  lane._test.setAgent(async ({ dir: wd, report }) => { report(['A'], 0); writeFileSync(path.join(wd, 'cmd.txt'), 'x'); return 'Hotovo.'; });
  lane.request({ ...SPEC, slug: 'prikaz', questions: [] }, null);
  lane.start({});
  for (let i = 0; i < 400 && lane.current()?.stage !== 'review'; i++) await new Promise((r) => setTimeout(r, 30));
  lane.approve();
  for (let i = 0; i < 400 && lane.current()?.stage !== 'ready'; i++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(lane.current().restart, 'cmd');
  const out = await lane.switchNow();
  assert.equal(out.restart, 'cmd');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(restarts2.length, 1);
  lane.stop();
});

await test('the preview is served under /preview/ with the shim, and its API passes through', async () => {
  const http = await import('node:http');
  const express = (await import('express')).default;
  const stand = http.createServer((req, res) => {
    if (req.url.split('?')[0] === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: 'x' }); res.end('<!doctype html><html><head><title>K</title></head><body>new</body></html>'); }
    else { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ path: req.url })); }
  });
  await new Promise((r) => stand.listen(18093, '127.0.0.1', r));
  const app = express();
  app.use('/preview', su.previewHttp);
  const main = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${main.address().port}`;
  try {
    const page = await fetch(`${base}/preview/?embed=1`);
    const html = await page.text();
    assert.match(html, /<head><base href="\/preview\/"><script>/);
    assert.match(html, /<body>new<\/body>/);
    assert.equal(page.headers.get('etag'), null);
    const api = await fetch(`${base}/preview/api/health?x=1`).then((r) => r.json());
    assert.equal(api.path, '/api/health?x=1');
  } finally {
    stand.close();
    main.close();
  }
  // Nothing listening: a page that says so, not a hang.
  const app2 = express();
  app2.use('/preview', su.previewHttp);
  const main2 = await new Promise((r) => { const s = app2.listen(0, '127.0.0.1', () => r(s)); });
  const down = await fetch(`http://127.0.0.1:${main2.address().port}/preview/`);
  assert.equal(down.status, 503);
  main2.close();
});

su.stop();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold a file */ }
console.log(`self-build corelane: ${passed} passed`);
