/**
 * The plugin lane's test bench: a scratch git repo whose plugins/ holds
 * self-build and a small live plugin ("sklenice"), booted through the real
 * skeleton with HTTP. The coding agent is a script: agent.next(fn) queues what
 * the next run does with the very tools the real one gets.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN = path.resolve(HERE, '..');
export const REPO = path.resolve(PLUGIN, '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);
export { j };

export const manifest = (id, over = {}) => JSON.stringify({
  id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true, capabilities: ['db'],
  surfaces: { blocks: [{ id: 'dnes', title: 'Dnes' }] }, ...over,
}, null, 2);

const LIVE_SERVER = `export function start(ctx) {
  const t = ctx.db.t('zaznam');
  ctx.routes.get('/pocet', (_q, res) => res.json({ verze: 1, n: ctx.db.get(\`SELECT COUNT(*) AS n FROM \${t}\`).n }));
  ctx.routes.post('/pridat', (_q, res) => { ctx.db.run(\`INSERT INTO \${t} (co) VALUES ('voda')\`); res.json({ ok: true }); });
}
`;
export const CLIENT = `import { ui } from '/js/sdk/kit.js';
export default function register(k) {
  k.block('dnes', { title: 'Dnes', mount: (host) => { ui.card({ host, title: 'Dnes', body: 'ahoj' }); } });
}
`;
/* The least a plugin's own test can be: it loads the server module. */
export const TEST = "import { start } from '../server/index.js';\nif (typeof start !== 'function') process.exit(1);\n";

export function bench(name) {
  const root = path.join(HERE, '.tmp', `${name}-${process.pid}-${Math.random().toString(36).slice(2, 7)}`);
  const repo = path.join(root, 'repo');
  const pluginsDir = path.join(repo, 'plugins');
  mkdirSync(pluginsDir, { recursive: true });
  for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'self-build', part), { recursive: true });
  const live = path.join(pluginsDir, 'sklenice');
  for (const d of ['server', 'client', 'migrations', 'test']) mkdirSync(path.join(live, d), { recursive: true });
  writeFileSync(path.join(live, 'manifest.json'), manifest('sklenice', { name: 'Sklenice' }));
  writeFileSync(path.join(live, 'server', 'index.js'), LIVE_SERVER);
  writeFileSync(path.join(live, 'client', 'index.js'), CLIENT);
  writeFileSync(path.join(live, 'migrations', '001_init.sql'), 'CREATE TABLE {{t:zaznam}} (id INTEGER PRIMARY KEY, co TEXT NOT NULL);\n');
  writeFileSync(path.join(live, 'test', 'plugin.mjs'), TEST);
  writeFileSync(path.join(repo, 'cizi.txt'), 'a\n');
  writeFileSync(path.join(repo, '.gitignore'), 'plugins/.candidates/\nplugins/.accept-*/\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  git('init', '-q', '-b', 'master'); git('config', 'core.autocrlf', 'false'); git('add', '-A'); git('commit', '-qm', 'start');

  Object.assign(process.env, { KACEY_TEST: '1', KACEY_SELFUPDATE: 'on', KACEY_UPGRADE_REPO: repo, KACEY_UPGRADE_DIR: path.join(root, 'upgrades') });
  const script = [];
  const seen = [];
  globalThis.kaceyBuildAgent = async (run) => {
    seen.push(run);
    const fn = script.shift();
    if (!fn) throw new Error('stand-in agent: nothing scripted');
    return fn(run);
  };
  const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };
  const t = {
    root, repo, pluginsDir, dataDir: ws.dataDir, git, seen, b: null,
    next: (...fns) => script.push(...fns),
    async boot() { t.b = await boot(ws, { http: true, config: { VERSION: '9.9.9', PORT: 18388, CANDIDATE_APPROVAL: true } }); return t.b; },
    get host() { return t.b.skel.host; },
    tool: async (name, args, uiContext = {}) => (await t.host.callTool('self-build', name, args, { sessionId: 's1', uiContext })).content[0].text,
    ask: (over = {}) => t.tool('app_upgrade_request', {
      lane: 'plugin', title: 'Pití vody — počítadlo', short: 'Voda', slug: 'voda', request: 'Chci počítat vodu.', bullets: ['Počítadlo'],
      area: 'Domů', platforms: ['telefon'], view: 'main', ...over,
    }),
    builds: async () => (await j(`${t.b.url}/p/self-build/builds`)).body.builds,
    of: async (plugin) => (await t.builds()).filter((x) => x.pluginId === plugin).at(-1) || null,
    post: (id, what, json = {}) => j(`${t.b.url}/p/self-build/builds/${id}/${what}`, { method: 'POST', json }),
    async until(plugin, stage, ms = 60000) {
      const end = Date.now() + ms;
      let x;
      while (Date.now() < end) {
        x = await t.of(plugin);
        if (x?.stage === stage) return x;
        if (x?.stage === 'failed' && stage !== 'failed') throw new Error(`failed: ${x.error}`);
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error(`${plugin}: stav ${x?.stage} (${x?.error}), čekám ${stage}`);
    },
    async go(over = {}) {                         // request → the owner's "Spustit"
      const text = await t.ask(over);
      const x = (await t.builds()).find((y) => ['confirm', 'questions'].includes(y.stage));
      assert.ok(x, text);
      assert.equal((await t.post(x.id, 'start')).status, 200);
      return x;
    },
    exists: (...p) => existsSync(path.join(pluginsDir, ...p)),
    async close() {
      await t.b?.close();
      try { rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch { /* windows locks */ }
      try { if (!readdirSync(path.join(HERE, '.tmp')).length) rmSync(path.join(HERE, '.tmp'), { recursive: true }); } catch { /* another test */ }
    },
  };
  return t;
}

/** A stand-in run that writes files (every write must be accepted) and says a sentence. */
export const writes = (files, summary = 'Hotovo.') => async ({ tools }) => {
  for (const [p, content] of Object.entries(files)) {
    const r = await tools.call('write', { path: p, content });
    assert.ok(r.ok, `${p}: ${r.text}`);
  }
  return summary;
};
export const newPlugin = (id, { server = 'export function start(ctx) { ctx.kv.set("x", 1); }\n', over = {}, extra = {} } = {}) => ({
  'manifest.json': manifest(id, { name: 'Voda', version: '0.1.0', capabilities: ['kv'], ...over }),
  'server/index.js': server, 'client/index.js': CLIENT, 'test/plugin.mjs': TEST, ...extra,
});
