/**
 * Kacey 2 — the Inspect report for one plugin (DECISIONS D4 amendment,
 * SKELETON-API.md §6): what the manifest declares next to what is live, and
 * the plugin's data — its tables (columns, row counts), kv keys, settings and
 * files.
 */

import { existsSync, lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { namespaceTables, tablePrefix } from '../db.js';

function routeList(router) {
  const out = [];
  for (const layer of router?.stack || []) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m]).map((m) => m.toUpperCase());
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) out.push(`${methods.join(',') || 'ALL'} ${p}`);
    } else if (layer.name && layer.name !== '<anonymous>') {
      out.push(`USE ${layer.name}`);
    }
  }
  return out;
}

function dirStats(dir) {
  let count = 0, bytes = 0;
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const a = path.join(d, n);
      const st = lstatSync(a);
      if (st.isDirectory()) walk(a);
      else if (st.isFile()) { count++; bytes += st.size; }
    }
  };
  if (existsSync(dir)) { try { walk(dir); } catch { /* best effort */ } }
  return { count, bytes };
}

async function healthOf(host, rec) {
  const fn = rec.reg?.health;
  if (rec.status !== 'running') return { ok: false, detail: rec.error || rec.status };
  if (!fn) return { ok: true, detail: 'running' };
  try {
    let t;
    const r = await Promise.race([
      Promise.resolve(fn()).finally(() => clearTimeout(t)),
      new Promise((_, rej) => { t = setTimeout(() => rej(new Error('health(): vypršel čas')), 2000); t.unref?.(); }),
    ]);
    return { ok: !!r?.ok, detail: r?.detail ?? null };
  } catch (e) {
    return { ok: false, detail: e.message };
  }
}

export async function inspectPlugin(host, key) {
  const rec = host.get(key);
  if (!rec) return null;
  const m = rec.manifest || rec.rawManifest || {};
  const reg = rec.reg;
  const k = host.kdb;
  const denied = new Set(host.deniedTools()[rec.key] || []);
  const running = rec.status === 'running' && reg;

  const tools = running ? [...reg.tools.values()].map((d) => ({
    name: d.name,
    fullName: rec.candidate ? null : `mcp__${rec.id}__${d.name}`,
    description: d.description,
    allowed: !denied.has(d.name),
  })) : [];
  let personaChars = 0;
  if (running) {
    for (const f of reg.persona) {
      try { const t = typeof f === 'function' ? f() : f; personaChars += typeof t === 'string' ? t.length : 0; } catch { /* skip */ }
    }
  }
  const routes = [
    ...(running && reg.router ? [
      ...routeList(reg.router).map((r) => r.replace(/^(\S+) /, `$1 /p/${rec.key}`)),
      ...(!rec.candidate ? (m.routes || []).map((p) => `legacy ${p}`) : []),
    ] : []),
    // WebSocket upgrades it takes (ctx.ws.upgrade, v2.0 addition)
    ...(running ? (reg.upgrades || []).map((u) => `WS ${u.prefix}`) : []),
  ];

  const prefix = tablePrefix(rec.id, rec.candidate);
  const exclude = rec.candidate ? [] : host.foreignPrefixes(rec, { all: true });
  const tables = namespaceTables(k, prefix, exclude).map((t) => {
    const q = `"${t.name.replace(/"/g, '""')}"`;
    const columns = k.db.prepare(`PRAGMA table_info(${q})`).all()
      .map((c) => ({ name: c.name, type: c.type, notnull: !!c.notnull, pk: !!c.pk }));
    let rows = null;
    try { rows = k.db.prepare(`SELECT COUNT(*) AS n FROM ${q}`).get().n; } catch { /* virtual etc. */ }
    return { name: t.name, columns, rows };
  });
  const kv = k.kvKeys(`${rec.key}:`).map((r) => ({ key: r.key.slice(rec.key.length + 1), bytes: r.bytes }));
  const filesDir = path.join(host.dataDir, 'plugins', rec.key);
  const settings = rec.manifest ? host.settingsOf(rec) : { schema: {}, values: {} };

  return {
    ok: true,
    id: rec.key,
    declared: m,
    live: {
      tools,
      routes,
      frames: running ? [...reg.framesSent] : [],
      clientFrames: running ? [...reg.wsHandlers.keys()] : [],
      events: { emits: running ? [...reg.emitted] : [], subscribes: running ? [...reg.subscribed] : [] },
      services: { provides: running ? [...reg.provided] : [], uses: running ? [...reg.used] : [] },
      jobs: host.scheduler.list(rec.key).map((j) => j.name),
      surfaces: m.surfaces || {},
      personaChars,
      appSections: running ? [...reg.appSections.keys()] : [],
    },
    data: {
      prefix,
      tables,
      kv,
      settings,
      files: { dir: filesDir, ...dirStats(filesDir) },
    },
    health: await healthOf(host, rec),
  };
}
