/**
 * Shared helpers for the skeleton tests (files starting with '_' are not run
 * by run-all.mjs).
 *
 * A workspace is a temp folder INSIDE the repo (core/test/.tmp/…) so the
 * copied fixture plugins resolve 'zod' from the repo's node_modules exactly
 * like a real plugins/<id>/ does. It is removed by cleanup().
 */

import { cpSync, mkdirSync, rmdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { createSkeleton } from '../skeleton.js';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..', '..');
export const FIXTURES = path.join(HERE, 'fixtures');

export function workspace(name, { plugins = ['provider', 'consumer', 'broken', 'migrator'] } = {}) {
  const root = path.join(HERE, '.tmp', `${name}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  const pluginsDir = path.join(root, 'plugins');
  mkdirSync(pluginsDir, { recursive: true });
  for (const p of plugins) cpSync(path.join(FIXTURES, 'plugins', p), path.join(pluginsDir, p), { recursive: true });
  const dataDir = path.join(root, 'data');
  return {
    root,
    pluginsDir,
    dataDir,
    kaceyDb: path.join(dataDir, 'kacey.db'),
    klausDb: path.join(root, 'klaus.db'),
    addCandidate(id) {
      cpSync(path.join(FIXTURES, 'candidates', id), path.join(pluginsDir, '.candidates', id), { recursive: true });
    },
    cleanup() {
      try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
      try { rmdirSync(path.dirname(root)); } catch { /* not empty: another test still runs */ }
    },
  };
}

/**
 * Boot a skeleton on a workspace. With http: true also an express app on a
 * random port. Captures broadcast frames, sendTo frames and log lines.
 */
export async function boot(ws, { http = false, config = {}, start = true } = {}) {
  const frames = [], sent = [], logs = [];
  const app = http ? express() : null;
  const skel = await createSkeleton({
    app,
    broadcast: (f) => frames.push(f),
    sendTo: (sid, f) => sent.push({ sid, f }),
    log: (...a) => { logs.push(a.map(String).join(' ')); if (process.env.DEBUG) console.log(...a); },
    config: {
      KACEY_DB: ws.kaceyDb,
      KLAUS_DB: ws.klausDb,
      KACEY_DATA_DIR: ws.dataDir,
      pluginsDir: ws.pluginsDir,
      ...config,
    },
  });
  if (start) await skel.start();
  let server = null, url = null;
  if (http) {
    app.use((req, res) => res.status(404).json({ ok: false, error: 'not found (test app)' }));
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    url = `http://127.0.0.1:${server.address().port}`;
  }
  return {
    skel, app, url, frames, sent, logs,
    async close() {
      if (server) await new Promise((r) => server.close(r));
      await skel.stop();
    },
  };
}

export async function j(url, init = {}) {
  const opts = { ...init };
  if (opts.json !== undefined) {
    opts.body = JSON.stringify(opts.json);
    opts.headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
    delete opts.json;
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}
