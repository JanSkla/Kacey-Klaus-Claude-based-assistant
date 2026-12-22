/**
 * self-build, plugin lane — the gate: what a candidate must pass before any of
 * its code runs in Kacey's process.
 *
 *   1. check.mjs   manifest, file kinds, imports and globals (static)
 *   2. live        ids, tools, services and routes against the running plugins
 *   3. test/*.mjs  the plugin's own tests
 *   4. smoke.mjs   the candidate through the real PluginHost, accepted, stopped
 *
 * All of it on a COPY in a temp folder: the candidate's files are copied
 * first, hashed there, and that hash is what the lane later approves and
 * accepts. Steps 1, 3 and 4 are separate node processes with a scrubbed
 * environment (core/test/run-all.mjs), temp databases and Node's permission
 * model: they read the copy and node_modules, write the temp folder, and get
 * no child processes, workers or addons. Node 24's permission model does not
 * cover the network: a test may open a connection, but it has nothing of the
 * owner's to send.
 */

import { spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KEEP_ENV = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'SystemDrive', 'windir', 'WINDIR', 'TZ', 'LANG', 'LC_ALL',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'];
const TEST_MS = 120000;
const NATIVE_CRASH = 0xC0000409;   // a rare crash of node:sqlite at exit on Windows

/** Copying plugin sources: no hidden folders (test/.tmp, .git), no node_modules, no links, no env files. */
export function sourceFilter(from) {
  return (src) => {
    const rel = path.relative(from, src);
    if (!rel) return true;
    if (rel.split(path.sep).some((s) => s === 'node_modules' || s.startsWith('.'))) return false;
    try { return !lstatSync(src).isSymbolicLink(); } catch { return false; }
  };
}

function run(args, { cwd, env, timeout = TEST_MS }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    try { os.setPriority(child.pid, 10); } catch { /* not allowed: normal priority */ }
    let out = '', err = '', late = false;
    child.stdout.on('data', (d) => { out = (out + d).slice(-200000); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, timeout);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err: late ? `${err}\nvypršel čas (${timeout / 1000} s)` : err }); });
  });
}

const lastJson = (out) => {
  for (const l of out.trim().split('\n').reverse()) { if (l.startsWith('{')) { try { return JSON.parse(l); } catch { /* not it */ } } }
  return null;
};

/** What the owner is shown about a candidate against the live version (§8 "Schopnosti"). */
export function difference(next, live) {
  const added = (pick) => { const old = new Set(live ? pick(live) : []); return pick(next).filter((x) => !old.has(x)); };
  const gone = (pick) => { const now = new Set(pick(next)); return live ? pick(live).filter((x) => !now.has(x)) : []; };
  const surfaces = (m) => Object.entries(m.surfaces || {}).flatMap(([kind, list]) => (list || []).map((s) => `${kind}: ${typeof s === 'string' ? s : s.title || s.id}`));
  const out = {};
  for (const [name, pick] of Object.entries({
    capabilities: (m) => m.capabilities, routes: (m) => m.routes, tools: (m) => [...m.tools, ...m.builtinTools],
    sideEffects: (m) => m.sideEffects, jobs: (m) => m.jobs, hostServices: (m) => m.hostServices, surfaces,
  })) out[name] = { added: added(pick), removed: gone(pick) };
  return out;
}

export function createGate({ plugins, log = () => {} }) {
  /* Step 2: against what runs now. */
  function againstLive(m, id) {
    const problems = [];
    const others = plugins.list().filter((p) => !p.candidate && p.id !== id).map((p) => plugins.get(p.id)?.manifest).filter(Boolean);
    const clash = plugins.clash(id);
    if (clash) problems.push(`id ${id} koliduje s pluginem ${clash}`);
    for (const o of others) {
      for (const t of m.tools) if (o.tools.includes(t)) problems.push(`nástroj ${t} už má plugin ${o.id}`);
      for (const s of m.provides) if (o.provides.includes(s)) problems.push(`službu ${s} už poskytuje plugin ${o.id}`);
      for (const r of m.routes) if (o.routes.some((x) => r === x || r.startsWith(`${x}/`) || x.startsWith(`${r}/`))) problems.push(`cestu ${r} už má plugin ${o.id}`);
      for (const v of m.surfaces.views || []) if ((o.surfaces.views || []).some((x) => x.id === v.id)) problems.push(`obrazovku ${v.id} už má plugin ${o.id}`);
    }
    for (const s of m.requires) {
      if (!others.some((o) => o.provides.includes(s))) problems.push(`vyžaduje službu ${s}, kterou žádný přijatý plugin neposkytuje`);
    }
    const live = plugins.get(id)?.manifest;
    for (const s of live?.provides || []) {
      if (m.provides.includes(s)) continue;
      const need = others.filter((o) => o.requires.includes(s)).map((o) => o.id);
      if (need.length) problems.push(`přestal poskytovat ${s}, který potřebuje ${need.join(', ')}`);
    }
    return problems;
  }

  /** The live plugin plus every plugin its candidate's services come from. */
  function needed(m) {
    const all = plugins.list().filter((p) => !p.candidate).map((p) => plugins.get(p.id)).filter((p) => p?.manifest);
    const out = new Map();
    const visit = (requires) => {
      for (const s of requires) for (const p of all) if (p.manifest.provides.includes(s) && !out.has(p.id)) { out.set(p.id, p); visit(p.manifest.requires); }
    };
    visit(m.requires);
    out.delete(m.id);
    return [...out.values()];
  }

  /**
   * Check a candidate. onStep(label) for the card. Returns
   * { ok, hash, problems: [text], kept: [text], manifest, diff, facts, tests: n }.
   * tests: false = the quick static part only (the agent's `check` tool).
   */
  async function check(id, { full = true, onStep = () => {} } = {}) {
    const dir = path.join(plugins.candidatesDir, id);
    const live = plugins.get(id);
    const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'kacey-gate-')));
    const repo = path.join(tmp, 'repo');
    const cand = path.join(tmp, 'cand', id);
    const out = { ok: false, hash: null, problems: [], kept: [], manifest: null, diff: null, facts: null, tests: 0 };
    const stop = (...problems) => { out.problems.push(...problems.flat()); return out; };
    try {
      onStep('Kontroluji kód');
      mkdirSync(path.dirname(cand), { recursive: true });
      cpSync(dir, cand, { recursive: true, verbatimSymlinks: true });
      try { out.hash = plugins.treeHash(cand); } catch (e) { return stop(e.message); }
      const liveCopy = path.join(tmp, 'live', id);
      if (live) cpSync(live.dir, liveCopy, { recursive: true, filter: sourceFilter(live.dir) });
      for (const part of ['core', 'public', 'persona', 'config.js', 'package.json']) {
        const from = path.join(plugins.root, part);
        if (existsSync(from)) cpSync(from, path.join(repo, part), { recursive: true, filter: sourceFilter(from) });
      }
      const modules = path.join(plugins.root, 'node_modules');
      const realModules = realpathSync.native(modules);
      symlinkSync(realModules, path.join(repo, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
      cpSync(HERE, path.join(repo, 'lane'), { recursive: true });

      const env = {};
      for (const k of KEEP_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
      const home = path.join(tmp, 'home');
      mkdirSync(home);
      Object.assign(env, {
        HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, NODE_ENV: 'test', KACEY_TEST: '1',
        KACEY_SELFUPDATE: 'off', KACEY_PREVIEW: '0', PORT: '0',
      });
      const limits = ['--permission', `--allow-fs-read=${tmp}`, `--allow-fs-read=${realModules}`, `--allow-fs-write=${tmp}`];
      const dbEnv = (name) => {
        const d = path.join(tmp, 'data', name);
        mkdirSync(d, { recursive: true });
        return { ...env, KACEY_DB: path.join(d, 'kacey.db'), KLAUS_DB: path.join(d, 'klaus.db'), KACEY_DATA_DIR: d };
      };

      const st = await run([...limits, '--expose-internals', path.join(repo, 'lane', 'check.mjs'), repo, cand, ...(live ? [liveCopy] : [])], { cwd: repo, env });
      const sr = lastJson(st.out);
      if (!sr) return stop(`Kontrola kódu nedoběhla: ${(st.err || st.out).trim().slice(-600)}`);
      out.kept = sr.kept;
      out.manifest = sr.manifest || null;
      if (!sr.ok) return stop(sr.problems);
      const m = sr.manifest;
      out.diff = difference(m, live?.manifest || null);
      const clash = againstLive(m, id);
      if (clash.length) return stop(clash);
      if (!full) { out.ok = true; return out; }

      const pluginsDir = path.join(repo, 'plugins');
      cpSync(cand, path.join(pluginsDir, id), { recursive: true });
      const deps = needed(m);
      for (const p of deps) cpSync(p.dir, path.join(pluginsDir, p.id), { recursive: true, filter: sourceFilter(p.dir) });

      onStep('Spouštím testy');
      const testDir = path.join(pluginsDir, id, 'test');
      const tests = existsSync(testDir) ? readdirSync(testDir).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort() : [];
      if (!tests.length) return stop('Plugin nemá žádný test (test/*.mjs).');
      for (const f of tests) {
        let r = await run([...limits, path.join(testDir, f)], { cwd: repo, env: dbEnv(`t-${f}`) });
        if (r.code === NATIVE_CRASH) { log(`${id}: test ${f} spadl v Node (0xC0000409), zkouším znovu`); r = await run([...limits, path.join(testDir, f)], { cwd: repo, env: dbEnv(`t2-${f}`) }); }
        if (r.code !== 0) return stop(`Test ${f} neprošel (kód ${r.code}):\n${`${r.out}\n${r.err}`.trim().slice(-3000)}`);
        out.tests++;
      }

      onStep('Zkouším plugin spustit');
      const smokeDir = path.join(repo, 'smoke');
      if (live) cpSync(liveCopy, path.join(smokeDir, id), { recursive: true });
      for (const p of deps) cpSync(path.join(pluginsDir, p.id), path.join(smokeDir, p.id), { recursive: true });
      cpSync(cand, path.join(smokeDir, '.candidates', id), { recursive: true });
      const smoke = async (n) => {
        const e = dbEnv(`smoke${n}`);
        return run([...limits, path.join(repo, 'lane', 'smoke.mjs'), repo, smokeDir, id, e.KACEY_DATA_DIR], { cwd: repo, env: e, timeout: 60000 });
      };
      let s = await smoke(1);
      let r = lastJson(s.out);
      if (!r && s.code === NATIVE_CRASH) { s = await smoke(2); r = lastJson(s.out); }
      if (!r?.ok) return stop(`Zkušební start neprošel: ${r ? [r.error, ...(r.logs || []).slice(-5)].join('\n') : (s.err || s.out).trim().slice(-1500) || `kód ${s.code}`}`);
      out.facts = r.facts;
      out.ok = true;
      return out;
    } catch (e) {
      return stop(`Kontrola selhala: ${e.message}`);
    } finally {
      try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { log(`dočasná složka kontroly zůstala: ${e.message}`); }
    }
  }

  return { check };
}

/** The version of a plugin folder, or null. */
export function versionIn(dir) {
  try { return JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')).version || null; } catch { return null; }
}
