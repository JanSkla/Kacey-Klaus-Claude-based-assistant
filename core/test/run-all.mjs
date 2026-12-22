#!/usr/bin/env node
/**
 * Kacey 2 — run every skeleton and plugin test (SKELETON-API.md §9).
 *
 *   node core/test/run-all.mjs [filter]
 *
 * Runs core/test/*.mjs (except this file and _helpers-style files starting
 * with '_') and plugins/<id>/test/*.mjs, each in its own node process with a
 * scrubbed environment: only what a process needs to run (PATH, temp dirs,
 * home, Windows system vars, TZ/LANG) plus a fresh temp KACEY_DB, KLAUS_DB
 * (never created — so legacy imports see "no klaus.db" unless a test makes
 * one) and KACEY_DATA_DIR. No Google creds, no real klaus.db, no tokens.
 * Exits non-zero when any file fails. An optional argument filters by path.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const TIMEOUT_MS = Number(process.env.KACEY_TEST_TIMEOUT_MS) || 180000;
const filter = process.argv[2] || '';

const KEEP_ENV = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'SystemDrive', 'windir', 'WINDIR', 'ComSpec', 'COMSPEC',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'TZ', 'LANG', 'LC_ALL', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'];

function listTests() {
  const files = [];
  const add = (dir) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.mjs') || f.startsWith('_') || f === 'run-all.mjs') continue;
      files.push(path.join(dir, f));
    }
  };
  add(HERE);
  const pluginsDir = path.join(REPO, 'plugins');
  if (existsSync(pluginsDir)) {
    for (const id of readdirSync(pluginsDir).sort()) {
      if (id.startsWith('.')) continue;
      add(path.join(pluginsDir, id, 'test'));
    }
  }
  return files.filter((f) => !filter || f.replace(/\\/g, '/').includes(filter));
}

function scrubbedEnv(tmp) {
  const env = {};
  for (const k of KEEP_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
  Object.assign(env, {
    NODE_ENV: 'test',
    KACEY_TEST: '1',
    KACEY_DB: path.join(tmp, 'kacey.db'),
    KLAUS_DB: path.join(tmp, 'klaus.db'),
    KACEY_DATA_DIR: path.join(tmp, 'data'),
    KACEY_SELFUPDATE: 'off',
    KACEY_PREVIEW: '0',
    PORT: '0',
  });
  return env;
}

function runOne(file) {
  return new Promise((resolve) => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'kacey-test-'));
    const started = Date.now();
    const child = spawn(process.execPath, [file], { cwd: REPO, env: scrubbedEnv(tmp), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += `\n[run-all] timeout after ${TIMEOUT_MS} ms\n`; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      try { rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* windows locks */ }
      resolve({ file, ok: code === 0, code, signal, ms: Date.now() - started, out });
    });
  });
}

const files = listTests();
if (!files.length) {
  console.log('[run-all] no test files found');
  process.exit(filter ? 1 : 0);
}
/* Files run side by side (each has its own process, temp dir and databases);
   the report keeps the listing order. KACEY_TEST_JOBS=1 runs them one by one. */
const JOBS = Math.max(1, Number(process.env.KACEY_TEST_JOBS) || Math.min(6, Math.floor(os.availableParallelism() / 2)));
const slots = files.map(() => { let done; const p = new Promise((r) => { done = r; }); return { p, done }; });
let next = 0;
for (let j = 0; j < JOBS; j++) {
  (async () => { while (next < files.length) { const i = next++; slots[i].done(await runOne(files[i])); } })();
}
let failed = 0;
for (let i = 0; i < files.length; i++) {
  const f = files[i];
  const r = await slots[i].p;
  const rel = path.relative(REPO, f).replace(/\\/g, '/');
  if (r.ok) console.log(`ok    ${rel} (${r.ms} ms)`);
  else {
    failed++;
    console.log(`FAIL  ${rel} (exit ${r.code ?? r.signal}, ${r.ms} ms)`);
    console.log(r.out.split('\n').map((l) => `      ${l}`).join('\n'));
  }
}
console.log(`\n[run-all] ${files.length - failed}/${files.length} passed`);
process.exit(failed ? 1 : 0);
