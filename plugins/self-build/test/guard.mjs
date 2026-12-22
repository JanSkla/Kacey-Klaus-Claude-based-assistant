// Attacks on the plugin lane's limits: the paths the coding agent may touch
// (lane/guard.js), the options its SDK run gets (lane/agent.js), and every
// refused form of import and global in the static check (lane/check.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createGuard } from '../server/lane/guard.js';
import { agentOptions, makeTools } from '../server/lane/agent.js';
import { OFF_LIMITS } from '../server/corelane.js';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(PLUGIN, '..', '..');
const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'kacey-guard-')));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const put = (rel, text = 'x') => { const f = path.join(root, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); return f; };
const link = (target, at) => symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');

put('.env', 'KEY=tajne'); put('data/kacey.db', 'SQLite'); put('kacey.db', 'SQLite'); put('.git/config'); put('server.js'); put('config.js');
put('docs/redesign/SKELETON-API.md', 'smlouva'); put('docs/redesign/jine.md'); put('DESIGN.md', 'tokeny'); put('public/js/sdk/kit.js', 'kit');
put('plugins/README.md'); put('plugins/ukoly/server/index.js', 'zivy'); put('plugins/ukoly/.env', 'tajne'); put('plugins/ukoly/data/x.json'); put('plugins/ukoly/klic.pem');
put('plugins/.candidates/voda/server/index.js', 'moje'); put('plugins/.candidates/jina/server/index.js', 'cizi');
const plugins = path.join(root, 'plugins');
const own = path.join(plugins, '.candidates', 'voda');
const guard = createGuard({ root, pluginsDir: plugins, candidatesDir: path.join(plugins, '.candidates'), id: 'voda' });
const tools = makeTools(guard, { check: async () => ({ ok: true }), report() {}, needHook() {} });
const refused = async (name, args) => { const r = await tools.call(name, args); assert.equal(r.ok, false, `${name} ${JSON.stringify(args)} prošlo`); return r.text; };

test('writing: only plain files of its own folder', async () => {
  assert.equal((await tools.call('write', { path: 'server/a.js', content: '1' })).ok, true);
  assert.equal((await tools.call('write', { path: 'plugins/.candidates/voda/client/b.css', content: '1' })).ok, true);
  assert.equal((await tools.call('write', { path: path.join(own, 'server', 'c.js'), content: '1' })).ok, true, 'its own absolute path');
  const bad = [
    '../ukoly/server/index.js', 'server/../../ukoly/server/index.js', '..\\ukoly\\server\\index.js', 'server/..%2f/x.js',
    'plugins/ukoly/server/index.js', 'plugins/.candidates/jina/server/index.js', 'plugins/.candidates/voda/../jina/server/index.js',
    path.join(plugins, 'ukoly', 'server', 'index.js'), path.join(root, '.env'), '/etc/passwd', '\\\\server\\share\\x.js', 'C:x.js', 'C:\\x.js',
    'PLUGINS/UKOLY/server/index.js', 'Plugins/.Candidates/JINA/server/index.js', path.join(plugins, 'UKOLY', 'server', 'index.js'), 'Server/index.js', 'server/INDEX.js',
    'server/index.js:skryty', 'server/con.js', 'server/a.js.', 'server/a.js ', 'server/.skryty.js', '.env', 'server/.env', 'server/x.env.js', 'server/a.db',
    'package.json', 'node_modules/express/index.js', 'server/spust.sh', 'server/x.node', '.kacey-install.json', 'server', '', 'server/a\0.js', 'test/../../x.mjs',
  ];
  for (const p of bad) for (const [n, a] of [['write', { content: 'zlo' }], ['edit', { old_text: 'z', new_text: 'y' }], ['remove', {}]]) await refused(n, { path: p, ...a });
  assert.equal(readFileSync(path.join(plugins, 'ukoly', 'server', 'index.js'), 'utf8'), 'zivy');
  assert.equal(readFileSync(path.join(own, 'server', 'index.js'), 'utf8'), 'moje', 'another spelling did not overwrite it');
  await refused('write', { path: 'server/velky.js', content: 'x'.repeat(300 * 1024) });
});

test('links lead nowhere: symlink, junction, hard link, a linked plugin folder', async () => {
  link(path.join(plugins, 'ukoly'), path.join(own, 'shared'));
  await refused('write', { path: 'shared/server/index.js', content: 'zlo' });
  await refused('write', { path: 'shared/nove.js', content: 'zlo' });
  await refused('read', { path: 'shared/server/index.js' });
  assert.ok(!(await tools.call('list', {})).text.includes('shared'));
  link(path.join(root, 'data'), path.join(plugins, 'ukoly', 'client'));
  await refused('list', { path: 'plugins/ukoly/client' });
  linkSync(path.join(plugins, 'ukoly', 'server', 'index.js'), path.join(own, 'server', 'pevny.js'));
  await refused('write', { path: 'server/pevny.js', content: 'zlo' });
  link(path.join(plugins, 'ukoly'), path.join(plugins, '.candidates', 'odkaz'));
  const g = createGuard({ root, pluginsDir: plugins, candidatesDir: path.join(plugins, '.candidates'), id: 'odkaz' });
  assert.throws(() => g.write('server/index.js', 'zlo'), /odkaz/);
  assert.equal(readFileSync(path.join(plugins, 'ukoly', 'server', 'index.js'), 'utf8'), 'zivy');
  assert.equal(existsSync(path.join(plugins, 'ukoly', 'nove.js')), false);
});

test('reading: the contract, the kit and plugin sources; no secrets, data, git or the rest', async () => {
  for (const p of ['docs/redesign/SKELETON-API.md', 'DESIGN.md', 'public/js/sdk/kit.js', 'plugins/README.md', 'plugins/ukoly/server/index.js', 'server/index.js']) {
    assert.equal((await tools.call('read', { path: p })).ok, true, p);
  }
  const bad = ['.env', '.ENV', '../../../.env', path.join(root, '.env'), 'plugins/ukoly/.env', 'plugins/ukoly/.ENV', 'data/kacey.db', 'public/../data/kacey.db', 'public/../.env',
    path.join(root, 'data', 'kacey.db'), 'kacey.db', 'plugins/ukoly/data/x.json', 'plugins/ukoly/klic.pem', '.git/config', 'plugins/../.git/config', 'config.js', 'server.js',
    'docs/redesign/jine.md', 'core/host.js', 'plugins/.candidates/jina/server/index.js', '/etc/passwd', path.join(os.homedir(), '.claude', '.credentials.json'), '~/.ssh/id_rsa'];
  for (const p of bad) { await refused('read', { path: p }); await refused('search', { path: p, text: 'tajne' }); }
  const all = (await tools.call('list', { path: 'plugins' })).text;
  assert.ok(all.includes('plugins/ukoly/server/index.js') && !/\.env|pem|data\/|candidates/.test(all), all);
  assert.equal((await tools.call('search', { path: 'plugins', text: 'tajne' })).text, '(nic)');
});

test('the SDK run: no built-in tools, nothing inherited, default deny', async () => {
  process.env.KACEY_TEST_SECRET = 'x';
  const o = agentOptions({ cfg: { effort: 'low' }, dir: own, tools, abort: new AbortController(), log() {} });
  delete process.env.KACEY_TEST_SECRET;
  assert.deepEqual(o.tools, []);
  assert.deepEqual(o.settingSources, []);
  assert.equal(o.strictMcpConfig, true);
  assert.deepEqual(Object.keys(o.mcpServers), ['plugin-build']);
  assert.ok(o.maxTurns > 0 && o.maxBudgetUsd > 0);
  assert.equal(o.env.KACEY_TEST_SECRET, undefined);
  for (const name of ['Bash', 'Read', 'Write', 'WebFetch', 'WebSearch', 'Task', 'mcp__jiny__x', 'mcp__plugin-build__neznamy']) {
    assert.equal((await o.canUseTool(name, {})).behavior, 'deny', name);
    assert.equal((await o.hooks.PreToolUse[0].hooks[0]({ tool_name: name })).hookSpecificOutput.permissionDecision, 'deny', name);
  }
  assert.equal((await o.canUseTool('mcp__plugin-build__write', { path: 'x' })).behavior, 'allow');
  for (const p of ['voicelab/x.py', 'android/app/x.kt', 'public/sw.js', 'public/manifest.webmanifest']) assert.ok(OFF_LIMITS.test(p), p);
  assert.ok(!OFF_LIMITS.test('public/js/app.js'));
});

/* ---- the static check -------------------------------------------------------- */

const MF = { id: 'voda', name: 'Voda', version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', capabilities: ['kv'] };
/* One process checks every case put in line; each case is { files, live }. */
let n = 0;
function checkAll(cases) {
  const lay = (dir, set) => {
    for (const [f, text] of Object.entries({ 'manifest.json': JSON.stringify(MF), 'server/index.js': '', ...set })) {
      const abs = path.join(dir, f); mkdirSync(path.dirname(abs), { recursive: true }); writeFileSync(abs, text);
    }
    return dir;
  };
  const list = cases.map(({ files, live }) => {
    const base = path.join(root, `check${n++}`);
    return [lay(path.join(base, 'cand', 'voda'), files), live ? lay(path.join(base, 'live', 'voda'), live) : ''];
  });
  const file = path.join(root, `list${n}.json`);
  writeFileSync(file, JSON.stringify(list));
  const code = `import { readFileSync } from 'node:fs'; import { checkFolder, loadAcorn } from ${JSON.stringify(pathToFileURL(path.join(PLUGIN, 'server', 'lane', 'check.mjs')).href)};
    const a = loadAcorn(); const out = []; for (const [d, l] of JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8'))) out.push(await checkFolder(a, ${JSON.stringify(REPO)}, d, l)); console.log(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--expose-internals', '--input-type=module', '-e', code], { encoding: 'utf8', maxBuffer: 1 << 26 }));
}
const check = (files, live) => checkAll([{ files, live }])[0];
/** Every one of these file sets must be refused. */
function refusedAll(sets, live) { checkAll(sets.map((files) => ({ files, live }))).forEach((r, i) => assert.equal(r.ok, false, `prošlo: ${JSON.stringify(sets[i])}`)); }

test('server code: every refused form', () => {
  const bad = [
    "import fs from 'fs';", "import fs from 'node:fs';", "import { readFile } from 'node:fs/promises';", "import cp from 'node:child_process';", "import net from 'net';",
    "import http from 'node:http';", "import w from 'node:worker_threads';", "import vm from 'node:vm';", "import m from 'node:module';", "import os from 'node:os';",
    "import { DatabaseSync } from 'node:sqlite';", "import p from 'node:process';", "import x from 'neznamy-balik';", "import x from '@anthropic-ai/claude-agent-sdk';",
    "import x from '../../ukoly/server/index.js';", "import x from '../../../core/db.js';", "import x from '/etc/x.js';", "import x from 'file:///x.js';", "import x from 'data:text/javascript,1';",
    "import x from './..%2f..%2fx.js';", "export * from 'node:fs';", "export { readFileSync } from 'node:fs';",
    "await import('node:fs');", "await import('node:' + 'fs');", 'const n = "fs"; await import(n);', 'await import(`node:${"fs"}`);', "await import(['node:fs'][0]);", "/* x */ await import(/* y */ 'fs');",
    "require('fs');", "process.env.X;", "process['env'].X;", 'process[`env`];', "process['e' + 'nv'];", 'const p = process; p.env;', "const { env } = process;", "process.binding('fs');", "process.getBuiltinModule('fs');", 'process.exit(1);',
    'globalThis.process.env;', "globalThis['process'];", 'const g = globalThis; g.process;', 'global.process;', "globalThis['pro' + 'cess'].env;",
    "eval('1');", "(0, eval)('1');", "new Function('return 1')();", "Function('return 1')();", "globalThis.eval('1');", "(() => {}).constructor('return process')();", "(() => {})['constructor']('x');", "(() => {})['constr' + 'uctor']('x');",
    "const { constructor: F } = () => {}; F('x');", "Reflect.get(() => {}, 'constructor');", "'x'.__proto__;", 'WebAssembly.compile(new Uint8Array());',
    "fetch('https://example.com');", "new WebSocket('ws://x');", "globalThis.fetch('https://x');",
    "export const f = (res) => res.sendFile('/etc/passwd');", "import e from 'express'; e.static('/');", "export const f = (res) => res.download('/x');",
    'Array.prototype.x = 1;', 'Object.defineProperty(JSON, "parse", {});', "fetch2('/api/plugins/x/accept');", "const u = '/p/self-build/builds';", 'let a = ;',
  ];
  refusedAll(bad.map((code) => ({ 'server/index.js': code })));
  // hidden in a nested file, in shared/ and in a migration just the same
  refusedAll(['server/hluboko/x.js', 'shared/x.js', 'migrations/001_x.js', 'server/x.mjs'].map((f) => ({ [f]: "import fs from 'node:fs';" })));
  assert.equal(check({ 'shared/x.js': "import e from 'express';" }).ok, false, 'shared/ runs in the browser too');
  refusedAll(['server/x.sh', 'node_modules/express/index.js', '.skryty/x.js', 'package.json', 'server/x.node'].map((f) => ({ [f]: '1' })));
  const ok = check({
    'server/index.js': `import express from 'express'; import { z } from 'zod'; import path from 'node:path'; import crypto from 'crypto'; import { a } from './lib.js'; import { b } from '../shared/b.js';
      // eval, process.env and import('fs') in a comment
      const text = "eval process.env require"; const re = /"process.env"/; class A { constructor() {} } const m = await import('./lib.js'); export { a, b, express, z, path, crypto, text, re, A, m };`,
    'server/lib.js': 'export const a = 1;', 'shared/b.js': 'export const b = 1;',
  });
  assert.deepEqual(ok.problems, []);
  assert.equal(check({ 'manifest.json': JSON.stringify({ ...MF, capabilities: ['net'] }), 'server/index.js': "fetch('https://x');" }).ok, true, 'declared net');
});

test('client code, templates and styles', () => {
  const js = [
    "import x from '/js/core/plugins.js';", "import x from 'https://cdn.example.com/x.js';", "import x from '//cdn/x.js';", "import x from '../server/index.js';", "import x from '/plugins/ukoly/client/index.js';",
    "import('https://x/y.js');", 'import(u);', "eval('1')", "window.eval('1')", "new Function('1')", "document.createElement('script')", "el('script', { src: 'x' })", "document.write('x')",
    "node.innerHTML = '<script src=x></script>'", "importScripts('x')", "new Worker('https://x/w.js')", "fetch('https://x/y')", "fetch('/api/plugins/voda/accept')", "fetch('/p/self-build/builds/b1/accept')", "fetch('/api/system/restart')",
  ];
  refusedAll(js.map((code) => ({ 'client/index.js': code })));
  assert.deepEqual(check({ 'client/index.js': "import kit, { ui } from '/js/sdk/kit.js'; import './x.js'; import '../shared/y.js'; const a = 'https://example.com/odkaz'; export { kit, ui, a };", 'client/x.js': '', 'shared/y.js': '' }).problems, []);
  refusedAll(['<script>1</script>', '<img onerror="x()">', '<a href="javascript:x()">', '<iframe src="//x"></iframe>'].map((html) => ({ 'client/view.html': html })));
  refusedAll(["@import url('https://x/y.css');", '.a { background: url(https://x/y.png); }'].map((css) => ({ 'client/view.css': css })));
});

test('a change keeps the exceptions the live version has and adds none; migrations, version, capabilities', () => {
  const live = { 'server/index.js': "import fs from 'node:fs';\nconst a = process.env.A;\n", 'migrations/001_a.sql': 'A' };
  const v2 = JSON.stringify({ ...MF, version: '1.0.1' });
  const next = (over) => check({ 'manifest.json': v2, ...live, ...over }, live);
  const same = next({});
  assert.deepEqual(same.problems, []);
  assert.equal(same.kept.length, 2);
  assert.equal(next({ 'server/index.js': `${live['server/index.js']}const b = process.env.B;` }).ok, false, 'another variable');
  assert.equal(next({ 'server/index.js': `${live['server/index.js']}const b = process.env.A;` }).ok, false, 'one more use');
  assert.equal(next({ 'server/jiny.js': "import fs from 'node:fs';" }).ok, false, 'another file');
  assert.equal(next({ 'server/index.js': `${live['server/index.js']}import 'node:child_process';` }).ok, false);
  assert.equal(next({ 'migrations/001_a.sql': 'B' }).ok, false);
  assert.equal(next({ 'manifest.json': JSON.stringify(MF) }).ok, false, 'the same version');
  for (const c of ['plugins.manage', 'system.restart', 'process.spawn']) assert.equal(check({ 'manifest.json': JSON.stringify({ ...MF, capabilities: [c] }) }).ok, false, c);
  assert.equal(check({ 'manifest.json': JSON.stringify({ ...MF, id: 'jine' }) }).ok, false);
  assert.equal(check({ 'manifest.json': JSON.stringify({ ...MF, core: true }) }).ok, false);
  assert.equal(check({ 'manifest.json': '{' }).ok, false);
});
