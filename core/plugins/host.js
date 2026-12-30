/**
 * Kacey 2 — the PluginHost (SKELETON-API.md §3, DECISIONS D1).
 *
 * Discovers plugins/<id>/manifest.json and plugins/.candidates/<id>/ (loaded
 * as '<id>@candidate'), keeps core_plugin in sync, and runs the lifecycle:
 *   import (?v=<content hash>) -> migrate -> start(ctx) -> running
 *   stop(ctx) -> automatic disposal of everything registered through ctx
 * Starts in topological order of `requires`, stops in reverse; refuses to
 * disable a provider with running hard dependents unless cascade; marks a
 * plugin failed when start() throws and auto-disables it after 3 consecutive
 * start failures.
 *
 * Hot reload of nested modules: a resolve hook (module.registerHooks, Node
 * ≥ 22.15) appends the parent's ?v=<hash> to relative imports inside the
 * same plugin folder, so a changed server/lib.js is re-imported too. Old
 * module instances stay in memory until the next process restart (D1).
 *
 * Events: 'changed' after any enable/disable/reload/import/uninstall/
 * candidate/settings-of-tools change.
 */

import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import nodeModule from 'node:module';
import {
  cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  dropNamespace, migratePlugin, namespaceTables, tablePrefix, makeGuard, withoutForeignKeys,
} from '../db.js';
import { readZip, packDir, stripCommonRoot, unpackTo, KpzError, INSTALL_MARKER } from '../kpz.js';
import { createCtx, toToolResult } from './ctx.js';
import { restoreNamespace, treeHash } from './candidates.js';
import { validateManifest, checkSetting, compareSemver, API_VERSION } from './manifest.js';

const nowIso = () => new Date().toISOString();
const START_TIMEOUT_MS = 30000;
const STOP_TIMEOUT_MS = 10000;
const MAX_FAILURES = 3;
const CANDIDATES_KEY = 'candidates';            // core_kv: the approvals (candidates.js)
const ACCEPTING_KEY = 'candidates.accepting';  // core_kv: an accept in progress (recoverAccept)
const SKELETON_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const clashMessage = (other) => `id koliduje se jmenným prostorem pluginu ${other}`;

// ---------------------------------------------------------------------------
// ?v= propagation for nested plugin modules
// ---------------------------------------------------------------------------

const versionRoots = new Map(); // v -> plugin dir href with trailing '/'
let hooksInstalled = false;
function installHooks() {
  if (hooksInstalled || typeof nodeModule.registerHooks !== 'function') return;
  hooksInstalled = true;
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      const r = nextResolve(specifier, context);
      const parent = context.parentURL;
      if (!parent || !r || typeof r.url !== 'string' || !r.url.startsWith('file:') || r.url.includes('?')) return r;
      const q = parent.indexOf('?');
      if (q < 0) return r;
      const v = new URLSearchParams(parent.slice(q)).get('v');
      const root = v && versionRoots.get(v);
      if (root && r.url.startsWith(root)) return { ...r, url: `${r.url}?v=${v}` };
      return r;
    },
  });
}

function withTimeout(promise, ms, what) {
  let t;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what}: vypršel čas (${ms / 1000} s)`)), ms); t.unref?.(); }),
  ]);
}

/** Hash of manifest + server/ shared/ migrations/ persona — what a reload must notice. */
export function contentHash(dir, salt = '', parts = ['manifest.json', 'server', 'shared', 'migrations', 'persona.md']) {
  const h = createHash('sha1');
  h.update(salt);
  const walk = (abs, rel) => {
    if (!existsSync(abs)) return;
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      for (const n of readdirSync(abs).sort()) if (n !== 'node_modules' && n !== '.git') walk(path.join(abs, n), `${rel}/${n}`);
    } else if (st.isFile()) {
      h.update(rel); h.update('\0'); h.update(readFileSync(abs)); h.update('\0');
    }
  };
  for (const part of parts) walk(path.join(dir, part), part);
  return h.digest('hex').slice(0, 12);
}

/* core_kv: true while a new installation has not chosen its plugins yet. */
const FIRST_CHOICE = 'plugins.first_choice';

export class PluginHost extends EventEmitter {
  /**
   * opts: { kdb, bus, services, scheduler, clock, config, platform, broadcast,
   *         sendTo, log, pluginsDir, dataDir, legacy, restart }
   * restart(reason) -> { how } (v2.0 addition, plugin self-build): the core
   * restart (core/restart.js) behind ctx.system.restart.
   */
  constructor(opts) {
    super();
    this.kdb = opts.kdb;
    this.bus = opts.bus;
    this.services = opts.services;
    this.scheduler = opts.scheduler;
    this.clock = opts.clock;
    this.config = opts.config || {};
    this.platform = opts.platform || {};
    this.broadcast = opts.broadcast || (() => {});
    this.sendTo = opts.sendTo || (() => {});
    this.log = opts.log || console.log;
    this.pluginsDir = path.resolve(opts.pluginsDir);
    this.dataDir = path.resolve(opts.dataDir);
    this.legacy = opts.legacy || null;
    this.restartFn = typeof opts.restart === 'function' ? opts.restart : null;
    this.records = new Map();   // key -> rec
    this.startOrder = [];       // keys in the order they started
    this.restartList = [];      // [{ plugin, reason }]
    this.started = false;
    this.lock = Promise.resolve();
    this.publicConfig = Object.freeze(Object.fromEntries(Object.entries(this.config)
      .filter(([, v]) => typeof v !== 'function' && !(v && typeof v === 'object' && !Array.isArray(v)))));
    installHooks();
  }

  /**
   * Host-wide async mutex: lifecycle operations (enable, disable, reload,
   * rescan, import, uninstall, accept/reject, fault) run one at a time, so a
   * second enable cannot start a plugin twice and a disable cannot race an
   * in-flight start(). Internal cascades call the unlocked _bodies.
   */
  serial(fn) {
    const p = this.lock.then(fn, fn);
    this.lock = p.catch(() => {});
    return p;
  }

  get candidatesDir() { return path.join(this.pluginsDir, '.candidates'); }
  get backupsDir() { return path.join(this.dataDir, 'backups'); }

  changed(reason) { this.emit('changed', { reason }); }

  // -------------------------------------------------------------------------
  // core_plugin
  // -------------------------------------------------------------------------

  row(key) { return this.kdb.db.prepare('SELECT * FROM core_plugin WHERE id = ?').get(key) || null; }

  persist(rec) {
    const db = this.kdb.db;
    const now = nowIso();
    const existing = this.row(rec.key);
    if (!existing) {
      db.prepare(`INSERT INTO core_plugin (id, enabled, version, status, error, installed_at, source, candidate_of, failures, granted, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(rec.key, rec.enabled ? 1 : 0, rec.manifest?.version ?? null, rec.status, rec.error,
        now, rec.source, rec.candidate ? rec.id : null, rec.failures || 0, rec.granted ? JSON.stringify(rec.granted) : null, now);
    } else {
      db.prepare(`UPDATE core_plugin SET enabled = ?, version = ?, status = ?, error = ?, source = ?, candidate_of = ?, failures = ?, granted = ?, updated_at = ?
        WHERE id = ?`).run(rec.enabled ? 1 : 0, rec.manifest?.version ?? existing.version, rec.status, rec.error, rec.source,
        rec.candidate ? rec.id : null, rec.failures || 0, rec.granted ? JSON.stringify(rec.granted) : null, now, rec.key);
    }
  }

  // -------------------------------------------------------------------------
  // discovery
  // -------------------------------------------------------------------------

  readFolder(dir, candidate) {
    const id = path.basename(dir);
    const key = candidate ? `${id}@candidate` : id;
    const rec = {
      key, id, candidate, dir, manifest: null, manifestError: null, warnings: [],
      hash: null, mod: null, ctx: null, reg: null,
      status: 'installed', error: null, enabled: false, source: candidate ? 'built' : 'bundled', failures: 0, granted: null,
    };
    let raw = null;
    try { raw = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch (e) { rec.manifestError = `manifest.json: ${e.message}`; }
    if (raw) {
      const v = validateManifest(raw, { expectedId: id, apiVersion: API_VERSION });
      rec.warnings = v.warnings;
      if (v.ok) rec.manifest = v.manifest;
      else { rec.manifestError = v.errors.join('; '); rec.rawManifest = raw; }
    }
    if (!candidate && existsSync(path.join(dir, INSTALL_MARKER))) { rec.source = 'imported'; rec.importedMarker = true; }
    rec.shop = this.shopOf(rec);
    rec.hash = contentHash(dir, key);
    rec.rev = contentHash(dir, key, ['manifest.json', 'client', 'shared']); // what an open page must notice
    return rec;
  }

  /** What the page Pluginy shows: the manifest's words and the film and picture in shop/. */
  shopOf(rec) {
    const url = (...names) => {
      const n = names.find((x) => existsSync(path.join(rec.dir, 'shop', x)));
      return n ? `/plugins/${encodeURIComponent(rec.key)}/shop/${n}` : null;
    };
    const both = (day, evening) => (day || evening ? { day: day || evening, evening: evening || day } : null);
    const s = rec.manifest?.shop || {};
    return {
      line: s.line || '',
      category: s.category || null,
      does: [...(s.does || [])],
      order: s.order ?? null,
      film: both(url('day.mp4'), url('evening.mp4')),
      picture: both(url('day.png', 'day.webp'), url('evening.png', 'evening.webp')),
    };
  }

  scanDirs() {
    const out = [];
    const scan = (root, candidate) => {
      if (!existsSync(root)) return;
      for (const name of readdirSync(root).sort()) {
        if (name.startsWith('.') || name.startsWith('_')) continue;
        const dir = path.join(root, name);
        let st;
        try { st = lstatSync(dir); } catch { continue; }
        if (!st.isDirectory() || st.isSymbolicLink()) continue;
        if (!existsSync(path.join(dir, 'manifest.json'))) continue;
        if (candidate && !this.candidateAllowed(name, dir)) continue;
        out.push({ dir, candidate });
      }
    };
    scan(this.pluginsDir, false);
    scan(this.candidatesDir, true);
    return out;
  }

  /** Load the stored state (enabled, source, …) into a fresh record. */
  adopt(rec) {
    const row = this.row(rec.key);
    if (row) {
      rec.enabled = !!row.enabled;
      rec.source = row.source || rec.source;
      // the folder's import marker outranks a row claiming 'bundled'
      if (rec.importedMarker && rec.source === 'bundled') rec.source = 'imported';
      rec.failures = row.failures || 0;
      try { rec.granted = row.granted ? JSON.parse(row.granted) : null; } catch { rec.granted = null; }
    } else {
      rec.enabled = rec.candidate ? true : rec.source === 'imported' ? false : (rec.manifest ? rec.manifest.enabledByDefault : false);
    }
    if (rec.manifest?.core) rec.enabled = true;
    if (rec.manifestError) { rec.status = 'failed'; rec.error = rec.manifestError; }
    else if (rec.clashWith) { rec.status = 'failed'; rec.error = clashMessage(rec.clashWith); }
    else if (row && !row.enabled && row.error && (row.failures || 0) >= MAX_FAILURES) {
      // keep the reason of an auto-disable across restarts
      rec.status = 'failed'; rec.error = row.error;
    } else rec.status = rec.enabled ? 'stopped' : 'installed';
    this.persist(rec);
    return rec;
  }

  /** Scan the folders. Returns { added, removed, changed } keys. */
  discover() {
    const seen = new Set();
    const added = [], changed = [];
    const found = this.scanDirs().map(({ dir, candidate }) => {
      const fresh = this.readFolder(dir, candidate);
      const row = this.kdb ? this.row(fresh.key) : null;
      return { fresh, since: row?.installed_at || '~' };
    });
    // already-known plugins win a namespace clash over newcomers
    found.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.fresh.key.localeCompare(b.fresh.key)));
    for (const { fresh } of found) {
      seen.add(fresh.key);
      const cur = this.records.get(fresh.key);
      if (!cur) {
        fresh.clashWith = this.namespaceClash(fresh);
        this.records.set(fresh.key, this.adopt(fresh));
        added.push(fresh.key);
        continue;
      }
      if (cur.hash !== fresh.hash || cur.manifestError !== fresh.manifestError) changed.push(fresh.key);
    }
    const removed = [...this.records.keys()].filter((k) => !seen.has(k));
    return { added, removed, changed };
  }

  get(key) { return this.records.get(key) || null; }
  all() { return [...this.records.values()]; }
  running() { return this.startOrder.map((k) => this.records.get(k)).filter((r) => r && r.status === 'running'); }

  // -------------------------------------------------------------------------
  // capabilities, prefixes, small helpers used by ctx
  // -------------------------------------------------------------------------

  isFirstParty(rec) { return rec.source !== 'imported' && (rec.manifest?.author === 'Kacey' || rec.source === 'built'); }

  effectiveCapabilities(rec) {
    const declared = rec.manifest?.capabilities || [];
    if (rec.source !== 'imported') return declared;
    const granted = new Set(rec.granted || []);
    return declared.filter((c) => granted.has(c));
  }

  /**
   * Prefixes that start with this plugin's but are not its own (§4.1 guard).
   * A plugin refused for a namespace clash does not count for the guard (the
   * older plugin owns those names); with { all: true } it does — used when
   * listing, copying or dropping data, so nothing of the newcomer is touched.
   */
  foreignPrefixes(rec, { all = false } = {}) {
    const own = tablePrefix(rec.id, rec.candidate);
    const out = [];
    if (!rec.candidate) out.push(tablePrefix(rec.id, true));
    for (const other of this.records.values()) {
      if (other.id === rec.id || (!all && other.clashWith)) continue;
      const p = tablePrefix(other.id, false);
      if (p.length > own.length && p.startsWith(own)) out.push(p);
    }
    return out;
  }

  /**
   * Id of another plugin whose table namespace overlaps this one ('a' vs
   * 'a-b': p_a_ is a prefix of p_a_b_), or null. Plugins already flagged as
   * clashing do not count, so the older one keeps running.
   */
  namespaceClash(rec) {
    const mine = tablePrefix(rec.id, false);
    for (const o of this.records.values()) {
      if (o === rec || o.id === rec.id || o.clashWith) continue;
      const theirs = tablePrefix(o.id, false);
      if (mine.startsWith(theirs) || theirs.startsWith(mine)) return o.id;
    }
    return null;
  }

  hostServiceUrl(name) {
    const hs = this.platform.hostServices;
    if (typeof hs === 'function') return hs(name) ?? null;
    if (hs && typeof hs.url === 'function') return hs.url(name) ?? null;
    if (hs && typeof hs === 'object' && hs[name]) return hs[name];
    const c = this.config;
    const defaults = { lightsd: c.LIGHTSD_URL, nowplayingd: c.NOWPLAYING_URL, xtts: c.XTTS_URL, stt: c.STT_URL };
    return defaults[name] || null;
  }

  /**
   * v2.0 addition (plugin self-build): the routable views right now — the
   * core ones (Chat, Nastavení — route `controller` —, Pluginy) and every running live plugin's
   * manifest.surfaces.views — as [{ id, title, plugin }]. What
   * app_upgrade_request offers as its `view` target (Kacey 1 VIEW_NAMES).
   */
  viewRegistry() {
    const out = [
      { id: 'main', title: 'Chat', plugin: 'core' },
      { id: 'controller', title: 'Nastavení', plugin: 'core' },
      { id: 'plugins', title: 'Pluginy', plugin: 'core' },
    ];
    const seen = new Set(out.map((v) => v.id));
    for (const rec of this.running()) {
      if (rec.candidate || !rec.manifest) continue;
      for (const v of rec.manifest.surfaces?.views || []) {
        if (!v || !v.id || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push({ id: v.id, title: String(v.title || v.label || v.id), plugin: rec.id });
      }
    }
    return out;
  }

  addRestartRequired(plugin, reason) {
    if (this.restartList.some((r) => r.plugin === plugin && r.reason === reason)) return;
    this.restartList.push({ plugin, reason });
    this.bus.emit('system.restart_required', { plugin, reason });
    this.changed('restart');
  }

  deniedTools() { return this.kdb ? this.kdb.kvGet('tools.denied', {}) || {} : {}; }
  setDeniedTools(key, denied) {
    const rec = this.get(key);
    if (!rec?.manifest) return { ok: false, status: 404, error: 'Plugin nenalezen' };
    const known = new Set([...rec.manifest.tools, ...rec.manifest.builtinTools]);
    const bad = (denied || []).filter((n) => !known.has(n));
    if (bad.length) return { ok: false, status: 400, error: `Neznámé nástroje: ${bad.join(', ')}` };
    const all = this.deniedTools();
    if (denied && denied.length) all[key] = [...new Set(denied)]; else delete all[key];
    this.kdb.kvSet('tools.denied', all);
    this.changed('tools');
    return { ok: true, denied: all[key] || [] };
  }

  // -------------------------------------------------------------------------
  // settings
  // -------------------------------------------------------------------------

  settingsOf(rec) {
    const schema = rec.manifest?.settings || {};
    const stored = this.kdb.kvGet(`settings:${rec.key}`, {}) || {};
    const values = {};
    for (const [n, def] of Object.entries(schema)) {
      if (def.scope === 'device') continue;
      values[n] = Object.prototype.hasOwnProperty.call(stored, n) ? stored[n] : def.default;
    }
    return { schema, values };
  }

  /** Validate + store; fires the plugin's onChange listeners. Returns { ok, values, errors }. */
  setSettings(rec, patch) {
    const schema = rec.manifest?.settings || {};
    const errors = {};
    const clean = {};
    for (const [n, v] of Object.entries(patch || {})) {
      const def = schema[n];
      if (!def) { errors[n] = 'neznámé nastavení'; continue; }
      if (def.scope === 'device') { errors[n] = 'nastavení zařízení se ukládá v prohlížeči'; continue; }
      const c = checkSetting(def, v);
      if (!c.ok) errors[n] = c.error; else clean[n] = c.value;
    }
    if (Object.keys(errors).length) return { ok: false, errors, values: this.settingsOf(rec).values };
    const key = `settings:${rec.key}`;
    const prev = this.kdb.kvGet(key, {}) || {};
    const next = { ...prev, ...clean };
    this.kdb.kvSet(key, next);
    const values = this.settingsOf(rec).values;
    for (const fn of rec.reg?.settingsListeners || []) {
      for (const n of Object.keys(clean)) {
        try { const r = fn(n, values[n], values); r?.catch?.((e) => this.log(`[${rec.key}] settings listener:`, e.message)); }
        catch (e) { this.log(`[${rec.key}] settings listener:`, e.message); }
      }
    }
    return { ok: true, values };
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------

  /** A per-operation context: one snapshot before the first pending migration. */
  op() {
    let taken = false;
    return {
      snapshot: () => {
        if (taken) return;
        taken = true;
        try {
          const f = this.kdb.snapshot(this.backupsDir);
          if (f) this.log(`[plugins] snapshot před migracemi: ${f}`);
        } catch (e) { this.log('[plugins] snapshot selhal:', e.message); }
      },
    };
  }

  providersOf(service, { runningOnly = true } = {}) {
    return this.all().filter((r) => !r.candidate && r.manifest && r.manifest.provides.includes(service)
      && (!runningOnly || r.status === 'running'));
  }

  missingRequires(rec) {
    return (rec.manifest?.requires || []).filter((s) => !this.providersOf(s).length);
  }

  /** Which plugins enabling `rec` turns on with it, the ones they need first. */
  needsOf(rec, seen = new Set()) {
    seen.add(rec.key);
    const out = [];
    for (const s of this.missingRequires(rec)) {
      const p = this.providersOf(s, { runningOnly: false })[0];
      if (!p || seen.has(p.key)) continue;
      out.push(...this.needsOf(p, seen), p.key);
    }
    return out;
  }

  /** Enabled, valid records in start order (providers first). Cycles -> failed. */
  topoOrder(recs) {
    const keys = new Set(recs.map((r) => r.key));
    const deps = new Map();
    for (const r of recs) {
      const d = new Set();
      for (const s of r.manifest.requires) {
        for (const p of recs) if (p !== r && !p.candidate && p.manifest.provides.includes(s)) d.add(p.key);
      }
      // a candidate starts after its live plugin
      if (r.candidate && keys.has(r.id)) d.add(r.id);
      deps.set(r.key, d);
    }
    const order = [], done = new Set();
    let progress = true;
    const sorted = [...recs].sort((a, b) => (a.candidate - b.candidate) || a.key.localeCompare(b.key));
    while (progress) {
      progress = false;
      for (const r of sorted) {
        if (done.has(r.key)) continue;
        if ([...deps.get(r.key)].every((d) => done.has(d))) { order.push(r); done.add(r.key); progress = true; }
      }
    }
    const cyclic = sorted.filter((r) => !done.has(r.key));
    return { order, cyclic };
  }

  startAll() { return this.serial(() => this._startAll()); }

  async _startAll() {
    this.started = true;
    const op = this.op();
    const recs = this.all().filter((r) => r.enabled && r.manifest && r.status !== 'running');
    const { order, cyclic } = this.topoOrder(recs);
    for (const r of cyclic) this.markFailed(r, 'Cyklická závislost služeb (requires)', false);
    for (const r of order) await this.startOne(r, op);
    this.changed('start');
  }

  async stopAll() {
    for (const key of [...this.startOrder].reverse()) {
      const r = this.records.get(key);
      if (r) await this.stopOne(r, { keepEnabled: true });
    }
    this.started = false;
  }

  markFailed(rec, message, countFailure = true) {
    rec.status = 'failed';
    rec.error = message;
    if (countFailure) {
      rec.failures = (rec.failures || 0) + 1;
      if (rec.failures >= MAX_FAILURES && !rec.manifest?.core) {
        rec.enabled = false;
        rec.error = `Automaticky vypnuto po ${MAX_FAILURES} selháních: ${message}`;
      }
    }
    this.persist(rec);
    this.log(`[plugins] ${rec.key} selhal: ${rec.error}`);
  }

  async importModule(rec) {
    const file = path.join(rec.dir, 'server', 'index.js');
    if (!existsSync(file)) return null;
    versionRoots.set(rec.hash, pathToFileURL(rec.dir).href + '/');
    return import(`${pathToFileURL(file).href}?v=${rec.hash}`);
  }

  /** import -> migrate -> start. Never throws; sets status. */
  async startOne(rec, op = this.op()) {
    if (!rec.manifest) { this.markFailed(rec, rec.manifestError || 'neplatný manifest', false); return false; }
    if (rec.status === 'running') return true;
    if (rec.candidate && !this.candidateAllowed(rec.id, rec.dir)) {
      this.markFailed(rec, 'Kandidát neprošel kontrolou (nebo se od ní změnil) — nespouštím ho.', false);
      return false;
    }
    rec.clashWith = null;
    rec.clashWith = this.namespaceClash(rec);
    if (rec.clashWith) { this.markFailed(rec, clashMessage(rec.clashWith), false); return false; }
    const missing = this.missingRequires(rec);
    if (missing.length) {
      this.markFailed(rec, `Chybí požadované služby: ${missing.join(', ')}`, false);
      return false;
    }
    rec.status = 'starting';
    rec.error = null;
    const ctx = createCtx(this, rec);
    const reg = rec.reg;
    rec.ctx = ctx;
    // true when this start was overtaken (disabled / restarted / shut down meanwhile)
    const superseded = () => rec.ctx !== ctx || !rec.enabled || !this.started;
    try {
      rec.mod = await this.importModule(rec);
      if (rec.candidate) this.seedCandidate(rec);
      const prefix = tablePrefix(rec.id, rec.candidate);
      await migratePlugin({
        k: this.kdb, key: rec.key, dir: rec.dir, prefix,
        guard: makeGuard(prefix, () => this.foreignPrefixes(rec), rec.key),
        ctx, legacy: this.legacy, beforeFirst: op.snapshot, version: rec.hash,
        importFn: (url) => { versionRoots.set(rec.hash, pathToFileURL(rec.dir).href + '/'); return import(url); },
      });
      const personaFile = path.join(rec.dir, rec.manifest.persona || 'persona.md');
      if (existsSync(personaFile) && personaFile.startsWith(rec.dir)) {
        const text = readFileSync(personaFile, 'utf8').trim();
        if (text) reg.persona.unshift(text);
      }
      if (rec.mod && typeof rec.mod.start === 'function') {
        await withTimeout(rec.mod.start(ctx), START_TIMEOUT_MS, `${rec.key}.start()`);
      }
      if (rec.candidate && rec.seededEmpty && reg.previewSeed && !superseded()) {
        try { await reg.previewSeed(); } catch (e) { this.log(`[${rec.key}] previewSeed:`, e.message); }
      }
    } catch (e) {
      this.dispose(rec, reg);
      if (superseded()) {
        if (rec.ctx === ctx) { rec.ctx = null; rec.status = rec.enabled ? 'stopped' : 'installed'; this.persist(rec); }
        return false;
      }
      this.markFailed(rec, e?.message || String(e));
      return false;
    }
    if (superseded()) {
      // never mark a start running that something else already overtook
      if (rec.mod && typeof rec.mod.stop === 'function') {
        try { await withTimeout(rec.mod.stop(ctx), STOP_TIMEOUT_MS, `${rec.key}.stop()`); }
        catch (e) { this.log(`[${rec.key}] stop() selhal:`, e.message); }
      }
      this.dispose(rec, reg);
      if (rec.ctx === ctx) {
        rec.ctx = null;
        if (rec.status === 'starting') rec.status = rec.enabled ? 'stopped' : 'installed';
        this.persist(rec);
      }
      this.log(`[plugins] ${rec.key}: start předběhnut vypnutím — zahozen`);
      return false;
    }
    rec.status = 'running';
    rec.failures = 0;
    rec.error = null;
    this.persist(rec);
    this.startOrder = this.startOrder.filter((k) => k !== rec.key).concat(rec.key);
    this.bus.emit('plugin.enabled', { id: rec.key });
    return true;
  }

  /**
   * A plugin leaked an error outside the request boundary (unhandled
   * rejection, throw in a timer). Stop it and count the failure (3 in a row
   * auto-disable it). Resolves true when the plugin is known.
   */
  fault(key, err) {
    const rec = this.get(key);
    if (!rec) return Promise.resolve(false);
    const message = `Neošetřená chyba: ${err?.message || err}`;
    this.log(`[plugins] ${key}: ${message}`);
    return this.serial(async () => {
      if (rec.status === 'running' || rec.status === 'starting') await this.stopOne(rec, { keepEnabled: true });
      this.markFailed(rec, message);
      this.changed('fault');
      return true;
    });
  }

  /** Release everything registered through ctx. */
  dispose(rec, reg = rec.reg) {
    if (!reg) return;
    for (const fn of [...reg.stopFns].reverse()) {
      try { const r = fn(); r?.catch?.(() => {}); } catch (e) { this.log(`[${rec.key}] onStop:`, e.message); }
    }
    for (const c of reg.jobs) { try { c(); } catch { /* gone */ } }
    for (const off of reg.offs) { try { off(); } catch { /* gone */ } }
    // services are keyed by plugin: only withdraw when this is the live instance
    if (reg === rec.reg) this.services.withdrawAll(rec.key);
    reg.stopFns = []; reg.jobs = []; reg.offs = [];
    reg.tools.clear(); reg.wsHandlers.clear(); reg.appSections.clear(); reg.settingsListeners.clear();
    reg.upgrades = [];
    reg.persona = []; reg.turnContext = []; reg.toolObservers = []; reg.historyCards = []; reg.historyTags = [];
    reg.router = null; reg.describe = null; reg.health = null;
  }

  async stopOne(rec, { keepEnabled = false } = {}) {
    const wasRunning = rec.status === 'running';
    if (wasRunning && rec.mod && typeof rec.mod.stop === 'function') {
      try { await withTimeout(rec.mod.stop(rec.ctx), STOP_TIMEOUT_MS, `${rec.key}.stop()`); }
      catch (e) { this.log(`[${rec.key}] stop() selhal:`, e.message); }
    }
    this.dispose(rec);
    this.startOrder = this.startOrder.filter((k) => k !== rec.key);
    if (!rec.manifest) rec.status = 'failed';
    else if (!(keepEnabled && rec.status === 'failed')) rec.status = rec.enabled ? 'stopped' : 'installed';
    this.persist(rec);
    if (wasRunning) this.bus.emit('plugin.disabled', { id: rec.key });
  }

  /** Running plugins that hard-depend on a service only `rec` provides. */
  dependentsOf(rec) {
    if (!rec.manifest || rec.candidate) return [];
    const sole = rec.manifest.provides.filter((s) => !this.providersOf(s).some((p) => p !== rec));
    if (!sole.length) return [];
    return this.all().filter((r) => r !== rec && r.manifest && (r.status === 'running' || r.status === 'starting')
      && r.manifest.requires.some((s) => sole.includes(s))).map((r) => r.key);
  }

  enable(key, opts = {}) { return this.serial(() => this._enable(key, opts)); }

  async _enable(key, { cascade = false, capabilities } = {}, _depth = 0) {
    const rec = this.get(key);
    if (!rec) return { ok: false, status: 404, error: 'Plugin nenalezen', affected: [] };
    if (!rec.manifest) return { ok: false, status: 400, error: rec.manifestError || 'neplatný manifest', affected: [] };
    if (rec.source === 'imported') {
      if (Array.isArray(capabilities)) {
        rec.granted = rec.manifest.capabilities.filter((c) => capabilities.includes(c));
        this.persist(rec);
      }
      if (!rec.granted) {
        return { ok: false, status: 400, code: 'grant_required', error: 'Nejdřív potvrďte schopnosti importovaného pluginu.', capabilities: rec.manifest.capabilities, affected: [] };
      }
    }
    if (rec.status === 'running' || rec.status === 'starting') return { ok: true, affected: [] };
    rec.clashWith = null;
    rec.clashWith = this.namespaceClash(rec);
    if (rec.clashWith) {
      rec.status = 'failed'; rec.error = clashMessage(rec.clashWith); this.persist(rec);
      return { ok: false, status: 409, error: `Plugin ${rec.key}: ${rec.error}.`, affected: [] };
    }
    const affected = [];
    const missing = this.missingRequires(rec);
    if (missing.length) {
      const providers = [];
      const unresolved = [];
      for (const s of missing) {
        const p = this.providersOf(s, { runningOnly: false }).find((r) => r.manifest);
        if (p) providers.push(p.key); else unresolved.push(s);
      }
      if (!cascade || unresolved.length || _depth > 10) {
        return { ok: false, status: 409, error: `Chybí služby: ${missing.join(', ')}`, missing, providers, affected };
      }
      for (const pk of [...new Set(providers)]) {
        const r = await this._enable(pk, { cascade: true }, _depth + 1);
        if (!r.ok) {
          const done = [...affected, ...(r.affected || [])];
          if (_depth === 0 && done.length) this.changed('enable');     // the ones before it did start
          return { ...r, error: `${this.get(pk)?.manifest?.name || pk}: ${r.error}`, affected: done };
        }
        affected.push(...r.affected);
      }
    }
    rec.enabled = true;
    rec.failures = 0;
    rec.status = 'stopped';
    this.persist(rec);
    const ok = this.started ? await this.startOne(rec) : true;
    affected.push(key);
    if (_depth === 0) this.changed('enable');
    return ok ? { ok: true, affected } : { ok: false, status: 500, error: rec.error, affected };
  }

  disable(key, opts = {}) { return this.serial(() => this._disable(key, opts)); }

  async _disable(key, { cascade = false } = {}, _depth = 0) {
    const rec = this.get(key);
    if (!rec) return { ok: false, status: 404, error: 'Plugin nenalezen', affected: [] };
    if (rec.manifest?.core) return { ok: false, status: 400, error: 'Základní plugin nelze vypnout.', affected: [] };
    const dependents = this.dependentsOf(rec);
    const affected = [];
    if (dependents.length && !cascade) {
      return { ok: false, status: 409, error: `Na pluginu závisí: ${dependents.join(', ')}`, dependents, affected };
    }
    for (const d of dependents) {
      const r = await this._disable(d, { cascade: true }, _depth + 1);
      affected.push(...(r.affected || []));
    }
    rec.enabled = false;
    await this.stopOne(rec);
    rec.status = rec.manifest ? 'installed' : 'failed';
    if (rec.manifest) rec.error = null;
    this.persist(rec);
    affected.push(key);
    if (_depth === 0) this.changed('disable');
    return { ok: true, affected };
  }

  // -------------------------------------------------------------------------
  // the first choice of a new installation (page Pluginy)
  // -------------------------------------------------------------------------

  get firstChoice() { return !!this.kdb && this.kdb.kvGet(FIRST_CHOICE, null) === true; }

  /** Before discover(): is this a new installation, with no plugin on record and nothing from Kacey 1? */
  noteFirstRun() {
    if (this.kdb.db.prepare('SELECT 1 FROM core_plugin LIMIT 1').get()) return;
    if (this.legacy?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'").get()) return;
    this.kdb.kvSet(FIRST_CHOICE, true);
  }

  /** { on, off }: turn these on (with what they need) and those off. Once: 409 later. */
  choose(want = {}) { return this.serial(() => this._choose(want)); }

  async _choose({ on = [], off = [] }) {
    if (!this.firstChoice) return { ok: false, status: 409, error: 'První výběr už proběhl.' };
    const mine = (id) => { const r = this.get(id); return r && r.manifest && !r.candidate && r.source === 'bundled' ? r : null; };
    const failed = [];
    for (const id of off) {
      const r = mine(id);
      if (r && r.enabled && !r.manifest.core && !on.includes(id)) await this._disable(id, { cascade: true }, 1);
    }
    for (const id of on) {
      if (!mine(id)) continue;
      const r = await this._enable(id, { cascade: true }, 1);
      if (!r.ok) failed.push({ id, error: r.error });
    }
    this.kdb.kvSet(FIRST_CHOICE, false);
    this.changed('choose');
    return { ok: true, failed };
  }

  /** Re-read the folder and restart if running (hot reload). */
  reload(key) { return this.serial(() => this._reload(key)); }

  async _reload(key) {
    const rec = this.get(key);
    if (!rec) return { ok: false, status: 404, error: 'Plugin nenalezen' };
    const wasRunning = rec.status === 'running';
    if (wasRunning) await this.stopOne(rec, { keepEnabled: true });
    if (rec.candidate && !this.candidateAllowed(rec.id, rec.dir)) {
      this.markFailed(rec, 'Kandidát neprošel kontrolou (nebo se od ní změnil) — nespouštím ho.', false);
      this.changed('reload');
      return { ok: false, status: 409, error: rec.error };
    }
    const fresh = this.readFolder(rec.dir, rec.candidate);
    Object.assign(rec, {
      manifest: fresh.manifest, manifestError: fresh.manifestError, warnings: fresh.warnings, rawManifest: fresh.rawManifest,
      hash: fresh.hash, rev: fresh.rev, mod: null,
    });
    if (fresh.importedMarker && rec.source === 'bundled') rec.source = 'imported';
    rec.clashWith = null;
    rec.clashWith = this.namespaceClash(rec);
    if (rec.manifestError) { rec.status = 'failed'; rec.error = rec.manifestError; this.persist(rec); }
    else if (rec.clashWith) { rec.status = 'failed'; rec.error = clashMessage(rec.clashWith); this.persist(rec); }
    else if (rec.enabled && this.started) { rec.status = 'stopped'; await this.startOne(rec); }
    else { rec.status = rec.enabled ? 'stopped' : 'installed'; rec.error = null; this.persist(rec); }
    this.changed('reload');
    return { ok: rec.status !== 'failed', error: rec.error, status: rec.status === 'failed' ? 500 : 200 };
  }

  /** Pick up added / removed / changed folders. */
  rescan() { return this.serial(() => this._rescan()); }

  async _rescan() {
    const { added, removed, changed } = this.discover();
    for (const key of removed) {
      const rec = this.records.get(key);
      await this.stopOne(rec);
      this.records.delete(key);
    }
    for (const key of changed) await this._reload(key);
    if (this.started) {
      const fresh = added.map((k) => this.get(k)).filter((r) => r.enabled && r.manifest);
      const { order } = this.topoOrder(fresh);
      for (const r of order) await this.startOne(r);
    }
    if (added.length || removed.length || changed.length) this.changed('rescan');
    return { added, removed, changed };
  }

  // -------------------------------------------------------------------------
  // candidates
  // -------------------------------------------------------------------------

  /** The approval entry of a candidate ({ hash, withhold }), or null (candidates.js). */
  candidateEntry(id) { return (this.kdb?.kvGet(CANDIDATES_KEY, {}) || {})[id] || null; }

  setCandidateEntry(id, entry) {
    const all = this.kdb.kvGet(CANDIDATES_KEY, {}) || {};
    if (entry) all[id] = entry; else delete all[id];
    this.kdb.kvSet(CANDIDATES_KEY, all);
  }

  /**
   * May this candidate folder's code run now? Only while its files are exactly
   * the approved ones. A folder nobody approved loads only where the skeleton
   * was created without config.CANDIDATE_APPROVAL (the tests; server.js sets
   * it unless KACEY_CANDIDATES=any, for hand-made candidates in development).
   */
  candidateAllowed(id, dir) {
    const entry = this.candidateEntry(id);
    if (!entry) return !this.config.CANDIDATE_APPROVAL;
    if (!entry.hash) return false;
    try { return treeHash(dir) === entry.hash; } catch { return false; }
  }

  /** Stop a candidate and keep its folder from loading while someone writes in it. Its data stays. */
  holdCandidate(id) {
    return this.serial(async () => {
      this.setCandidateEntry(id, { hash: null });
      const rec = this.get(`${id}@candidate`);
      if (rec) {
        await this.stopOne(rec, { keepEnabled: true });
        this.records.delete(rec.key);
        this.changed('candidate');
      }
      return { ok: true };
    });
  }

  /**
   * Approve exactly the files whose treeHash is `hash` and (re)start the
   * candidate. withhold: capabilities it declares but does not get yet
   * ('secrets', 'memory.read' — the owner has not ticked them). reseed: start
   * again from a fresh copy of the live data (its applied migrations changed).
   */
  loadCandidate(id, { hash, withhold = [], reseed = false } = {}) {
    return this.serial(async () => {
      const key = `${id}@candidate`;
      const dir = path.join(this.candidatesDir, id);
      const old = this.get(key);
      if (old) { await this.stopOne(old, { keepEnabled: true }); this.records.delete(key); }
      this.setCandidateEntry(id, { hash: String(hash || ''), withhold });
      if (!this.candidateAllowed(id, dir)) {
        this.setCandidateEntry(id, { hash: null });
        this.changed('candidate');
        return { ok: false, status: 409, error: 'Soubory kandidáta se od kontroly změnily.' };
      }
      if (reseed) this.dropData(key, id, true);
      const rec = this.adopt(this.readFolder(dir, true));
      Object.assign(rec, { enabled: true, failures: 0, error: rec.manifestError });
      this.records.set(key, rec);
      const ok = this.started ? await this.startOne(rec) : true;
      this.changed('candidate');
      return { ok, error: rec.error };
    });
  }

  /** What ctx.plugins gives the self-build plugin (capability plugins.manage). */
  managerApi(rec) {
    const summary = (key) => { const r = this.get(key); return r ? { ...this.summary(r), manifest: r.manifest, dir: r.dir } : null; };
    return {
      root: SKELETON_ROOT, pluginsDir: this.pluginsDir, candidatesDir: this.candidatesDir, dataDir: this.dataDir,
      list: () => this.list(),
      get: summary,
      dependents: (id) => { const r = this.get(id); return r ? this.dependentsOf(r) : []; },
      clash: (id) => this.namespaceClash({ id, candidate: false }),
      treeHash,
      entry: (id) => this.candidateEntry(id),
      hold: (id) => this.holdCandidate(id),
      load: (id, opts) => this.loadCandidate(id, opts),
      reject: (id) => this.serial(() => this._rejectCandidate(id, { force: true })),
      accept: (id, opts) => this.acceptCandidate(id, opts),
      jobs: (id) => this.scheduler.list(`${id}@candidate`),
      runJob: (id, name) => this.scheduler.runJob(`${id}@candidate`, name),
      onChange: (fn) => { this.on('changed', fn); const off = () => this.off('changed', fn); rec.reg.offs.push(off); return off; },
    };
  }

  /** Seed p_<id>__cand_* from the live tables the first time a candidate starts. */
  seedCandidate(rec) {
    const k = this.kdb;
    const candPrefix = tablePrefix(rec.id, true);
    const livePrefix = tablePrefix(rec.id, false);
    if (namespaceTables(k, candPrefix).length || k.db.prepare('SELECT 1 FROM core_migration WHERE plugin = ?').get(rec.key)) return;
    const live = namespaceTables(k, livePrefix, [candPrefix, ...this.foreignPrefixes({ id: rec.id, candidate: false }, { all: true }).filter((p) => p !== candPrefix)]);
    rec.seededEmpty = live.length === 0;
    const rename = (sql) => sql.replace(new RegExp(`\\b${livePrefix}`, 'g'), candPrefix);
    withoutForeignKeys(k, () => k.transaction(() => {
      for (const t of live) {
        k.db.exec(rename(t.sql));
        k.db.exec(`INSERT INTO "${candPrefix}${t.name.slice(livePrefix.length)}" SELECT * FROM "${t.name}"`);
      }
      const idx = k.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND substr(tbl_name, 1, ?) = ?`).all(livePrefix.length, livePrefix);
      for (const i of idx) if (!i.sql.includes(candPrefix)) k.db.exec(rename(i.sql));
      const migs = k.db.prepare('SELECT name, applied_at FROM core_migration WHERE plugin = ?').all(rec.id);
      const ins = k.db.prepare('INSERT OR IGNORE INTO core_migration (plugin, name, applied_at) VALUES (?, ?, ?)');
      for (const m of migs) ins.run(rec.key, m.name, m.applied_at);
      for (const kv of k.kvKeys(`${rec.id}:`)) k.kvSet(`${rec.key}:${kv.key.slice(rec.id.length + 1)}`, k.kvGet(kv.key));
      const s = k.kvGet(`settings:${rec.id}`);
      if (s) k.kvSet(`settings:${rec.key}`, s);
    }));
  }

  dropData(key, id, candidate) {
    const k = this.kdb;
    const prefix = tablePrefix(id, candidate);
    const exclude = candidate ? [] : this.foreignPrefixes({ id, candidate: false }, { all: true });
    const dropped = dropNamespace(k, prefix, exclude);
    for (const kv of k.kvKeys(`${key}:`)) k.kvDelete(kv.key);
    k.kvDelete(`settings:${key}`);
    k.db.prepare('DELETE FROM core_migration WHERE plugin = ?').run(key);
    if (!candidate) k.db.prepare('DELETE FROM core_secret WHERE plugin = ?').run(id);
    rmSync(path.join(this.dataDir, 'plugins', key), { recursive: true, force: true });
    const denied = this.deniedTools();
    if (denied[key]) { delete denied[key]; k.kvSet('tools.denied', denied); }
    return dropped;
  }

  rejectCandidate(id) { return this.serial(() => this._rejectCandidate(id)); }

  /** force: also when no record is loaded (a held or half-written folder). */
  async _rejectCandidate(id, { force = false } = {}) {
    const key = `${id}@candidate`;
    const rec = this.get(key);
    if (!rec && !force) return { ok: false, status: 404, error: 'Kandidát nenalezen' };
    if (rec) await this.stopOne(rec);
    this.dropData(key, id, true);
    rmSync(path.join(this.candidatesDir, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.records.delete(key);
    this.setCandidateEntry(id, null);
    this.kdb.db.prepare('DELETE FROM core_plugin WHERE id = ?').run(key);
    this.changed('candidate');
    return { ok: true };
  }

  /**
   * Accept a candidate. The files are copied aside first and that copy is
   * compared with the approved hash, so what goes live is what was approved.
   * Then: snapshot, keep the live folder (plugin-versions/), swap, start the
   * new version on the live data (its migrations run). Only when it starts is
   * the candidate dropped; otherwise the previous folder and the plugin's rows
   * from the snapshot come back and the candidate stays ({ rolledBack: true }).
   * Files under data/plugins/<id>/ are not part of the snapshot.
   */
  acceptCandidate(id, opts = {}) { return this.serial(() => this._acceptCandidate(id, opts)); }

  async _acceptCandidate(id, { hash = null } = {}) {
    const key = `${id}@candidate`;
    const cand = this.get(key);
    if (!cand) return { ok: false, status: 404, error: 'Kandidát nenalezen' };
    if (!cand.manifest) return { ok: false, status: 400, error: cand.manifestError };
    const entry = this.candidateEntry(id);
    const want = hash || entry?.hash || null;
    if (entry && !want) return { ok: false, status: 409, error: 'Kandidát ještě neprošel kontrolou.' };
    const liveDir = path.join(this.pluginsDir, id);
    const aside = path.join(this.pluginsDir, `.accept-${id}`);
    const clean = () => rmSync(aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    clean();
    try {
      cpSync(cand.dir, aside, { recursive: true, verbatimSymlinks: true });
      if (want && treeHash(aside) !== want) throw new Error('soubory se od kontroly změnily');
    } catch (e) {
      clean();
      return { ok: false, status: 409, code: 'HASH', error: `Kandidáta nejde přijmout: ${e.message}.` };
    }
    await this.stopOne(cand, { keepEnabled: true });
    let live = this.get(id);
    if (live) await this.stopOne(live, { keepEnabled: true });
    const undo = {
      id, backup: null, snapshot: null, hadRow: !!this.row(id), hadFiles: existsSync(path.join(this.dataDir, 'plugins', id)),
      live: live ? { enabled: live.enabled, source: live.source, granted: live.granted } : null,
    };
    try {
      undo.snapshot = this.kdb.snapshot(this.backupsDir);
      if (live) undo.backup = this.keepOldVersion(live);
      this.kdb.kvSet(ACCEPTING_KEY, undo);
    } catch (e) {
      clean();
      if (live?.enabled) await this.startOne(live);
      await this.startOne(cand);
      return { ok: false, status: 500, error: `Zálohu před přijetím se nepodařilo udělat (${e.message}) — nic se nezměnilo.` };
    }
    let r;
    try {
      rmSync(liveDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      cpSync(aside, liveDir, { recursive: true });
      rmSync(path.join(liveDir, INSTALL_MARKER), { force: true }); // accepted code is 'built'
      if (!live) {
        live = this.adopt(Object.assign(this.readFolder(liveDir, false), { source: 'built' }));
        live.enabled = true;
        this.records.set(id, live);
        this.persist(live);
      }
      if (live.source === 'imported') live.source = 'built';
      r = await this._reload(id);
    } catch (e) { r = { ok: false, error: e.message }; }
    clean();
    if (!r.ok) {
      await this._undoAccept(undo);
      await this.startOne(cand);
      this.changed('candidate');
      return { ok: false, status: 500, rolledBack: true, error: r.error || 'nová verze nenaběhla', backup: undo.backup };
    }
    this.kdb.kvDelete(ACCEPTING_KEY);
    this.dropData(key, id, true);
    rmSync(cand.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.records.delete(key);
    this.setCandidateEntry(id, null);
    this.kdb.db.prepare('DELETE FROM core_plugin WHERE id = ?').run(key);
    this.changed('candidate');
    return { ok: true, error: r.error, backup: undo.backup, snapshot: undo.snapshot };
  }

  /** The previous folder, rows and core_plugin state of a plugin whose accept did not work out. */
  restoreAccept(undo) {
    const { id } = undo;
    const liveDir = path.join(this.pluginsDir, id);
    rmSync(liveDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (undo.backup) cpSync(undo.backup, liveDir, { recursive: true });
    if (undo.snapshot && existsSync(undo.snapshot)) {
      restoreNamespace(this.kdb, undo.snapshot, {
        prefix: tablePrefix(id, false), key: id, exclude: this.foreignPrefixes({ id, candidate: false }, { all: true }),
      });
    }
    if (!undo.live) {
      if (!undo.hadRow) this.kdb.db.prepare('DELETE FROM core_plugin WHERE id = ?').run(id);
      if (!undo.hadFiles) rmSync(path.join(this.dataDir, 'plugins', id), { recursive: true, force: true });
    } else {
      this.kdb.db.prepare('UPDATE core_plugin SET enabled = ?, source = ?, failures = 0, error = NULL WHERE id = ?')
        .run(undo.live.enabled ? 1 : 0, undo.live.source, id);
    }
    this.kdb.kvDelete(ACCEPTING_KEY);
  }

  async _undoAccept(undo) {
    const rec = this.get(undo.id);
    if (rec) await this.stopOne(rec, { keepEnabled: true });
    this.restoreAccept(undo);
    if (!undo.live) { this.records.delete(undo.id); return; }
    Object.assign(rec, undo.live, { failures: 0, error: null });
    this.log(`[plugins] ${undo.id}: nová verze nenaběhla — vracím předchozí`);
    await this._reload(undo.id);
  }

  /** Before discover(): the process died in the middle of an accept → the previous version comes back. */
  recoverAccept() {
    const undo = this.kdb.kvGet(ACCEPTING_KEY, null);
    if (!undo?.id) return null;
    this.log(`[plugins] přijetí ${undo.id} přerušil restart — vracím předchozí verzi`);
    rmSync(path.join(this.pluginsDir, `.accept-${undo.id}`), { recursive: true, force: true });
    this.restoreAccept(undo);
    return undo.id;
  }

  keepOldVersion(rec) {
    const dest = path.join(this.dataDir, 'plugin-versions', `${rec.id}-${rec.manifest?.version || 'x'}-${nowIso().replace(/[:.]/g, '-')}`);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(rec.dir, dest, { recursive: true });
    return dest;
  }

  // -------------------------------------------------------------------------
  // import / export / uninstall
  // -------------------------------------------------------------------------

  exportKpz(key) {
    const rec = this.get(key);
    if (!rec) return { ok: false, status: 404, error: 'Plugin nenalezen' };
    const buffer = packDir(rec.dir);
    const version = rec.manifest?.version || 'x';
    return { ok: true, buffer, filename: `${rec.id}-${version}.kpz` };
  }

  importKpz(buf, opts = {}) { return this.serial(() => this._importKpz(buf, opts)); }

  /**
   * opts.cascade: also disable running plugins that depend on the one being
   * replaced (otherwise 409 with `dependents`). A bundled (git-tracked,
   * first-party) plugin is never replaced by an import: 409.
   */
  async _importKpz(buf, { cascade = false } = {}) {
    let entries;
    try { entries = stripCommonRoot(readZip(buf)); } catch (e) {
      return { ok: false, status: 400, error: e instanceof KpzError ? e.message : `Neplatný balíček: ${e.message}` };
    }
    if (entries.some((e) => e.path.split('/').includes('node_modules'))) return { ok: false, status: 400, error: 'Balíček nesmí obsahovat node_modules.' };
    const mf = entries.find((e) => e.path === 'manifest.json');
    if (!mf) return { ok: false, status: 400, error: 'V balíčku chybí manifest.json v kořeni.' };
    let raw;
    try { raw = JSON.parse(mf.data.toString('utf8')); } catch (e) { return { ok: false, status: 400, error: `manifest.json: ${e.message}` }; }
    const v = validateManifest(raw);
    if (!v.ok) return { ok: false, status: 400, error: `Neplatný manifest: ${v.errors.join('; ')}` };
    const m = v.manifest;
    const existing = this.get(m.id);
    let upgraded = null;
    if (!existing) {
      const clash = this.namespaceClash({ id: m.id, candidate: false });
      if (clash) return { ok: false, status: 409, error: `Plugin ${m.id}: ${clashMessage(clash)}.` };
    }
    if (existing) {
      if (existing.source === 'bundled') {
        return { ok: false, status: 409, error: `Plugin ${m.id} je vestavěný — jeho kód se mění přes kandidáta nebo git, ne importem.` };
      }
      const oldAuthor = existing.manifest?.author || existing.rawManifest?.author || '';
      if (oldAuthor !== m.author) return { ok: false, status: 409, error: `Plugin ${m.id} už existuje od jiného autora (${oldAuthor || 'neznámý'}).` };
      if (existing.manifest && compareSemver(m.version, existing.manifest.version) < 0) {
        return { ok: false, status: 409, error: `Balíček má starší verzi (${m.version}) než nainstalovaná ${existing.manifest.version}.` };
      }
      upgraded = existing.manifest?.version || null;
      const dependents = this.dependentsOf(existing);
      if (dependents.length && !cascade) {
        return { ok: false, status: 409, error: `Na pluginu závisí: ${dependents.join(', ')}`, dependents };
      }
    }
    const tmp = path.join(this.pluginsDir, `.import-${process.pid}-${Date.now()}`);
    try {
      mkdirSync(tmp, { recursive: true });
      unpackTo(entries.filter((e) => e.path !== INSTALL_MARKER), tmp);
      // provenance survives a lost/reset kacey.db (adopt() reads it)
      writeFileSync(path.join(tmp, INSTALL_MARKER), JSON.stringify({ source: 'imported', importedAt: nowIso() }, null, 2));
      const dest = path.join(this.pluginsDir, m.id);
      let backup = null;
      if (existing) {
        for (const d of this.dependentsOf(existing)) await this._disable(d, { cascade: true }, 1);
        await this.stopOne(existing);
        backup = this.keepOldVersion(existing);
        rmSync(dest, { recursive: true, force: true });
      }
      renameSync(tmp, dest);
      const rec = this.readFolder(dest, false);
      rec.source = 'imported';
      rec.enabled = false;
      rec.granted = null;
      rec.status = rec.manifestError ? 'failed' : 'installed';
      rec.error = rec.manifestError;
      this.records.set(rec.key, rec);
      this.persist(rec);
      this.changed('import');
      return {
        ok: true,
        plugin: this.summary(rec),
        upgradedFrom: upgraded,
        backup,
        review: {
          capabilities: m.capabilities,
          sideEffects: m.sideEffects,
          tools: m.tools,
          routes: m.routes,
          files: entries.map((e) => ({ path: e.path, bytes: e.data.length })),
        },
      };
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      return { ok: false, status: 500, error: `Instalace selhala: ${e.message}` };
    }
  }

  uninstall(key, opts = {}) { return this.serial(() => this._uninstall(key, opts)); }

  async _uninstall(key, { deleteData = false } = {}) {
    const rec = this.get(key);
    if (!rec) return { ok: false, status: 404, error: 'Plugin nenalezen' };
    if (rec.candidate) return this._rejectCandidate(rec.id);
    if (rec.source === 'bundled') return { ok: false, status: 400, error: 'Vestavěný plugin nelze odinstalovat, jen vypnout.' };
    const dependents = this.dependentsOf(rec);
    if (dependents.length) return { ok: false, status: 409, error: `Na pluginu závisí: ${dependents.join(', ')}`, dependents };
    await this.stopOne(rec);
    rmSync(rec.dir, { recursive: true, force: true });
    this.records.delete(key);
    this.kdb.db.prepare('DELETE FROM core_plugin WHERE id = ?').run(key);
    const dropped = deleteData ? this.dropData(key, rec.id, false) : [];
    this.changed('uninstall');
    return { ok: true, dropped };
  }

  // -------------------------------------------------------------------------
  // views for routes
  // -------------------------------------------------------------------------

  summary(rec) {
    const m = rec.manifest || {};
    const raw = rec.rawManifest || {};
    return {
      id: rec.key,
      name: m.name || raw.name || rec.id,
      version: m.version || raw.version || null,
      description: m.description || raw.description || '',
      icon: m.icon || raw.icon || 'puzzle',
      author: m.author || raw.author || '',
      source: rec.source,
      enabled: !!rec.enabled,
      status: rec.status,
      error: rec.error || null,
      core: !!m.core,
      shop: rec.shop,
      needs: rec.manifest && rec.status !== 'running' ? this.needsOf(rec) : [],
      usedBy: this.dependentsOf(rec),
      candidate: !!rec.candidate,
      candidateOf: rec.candidate ? rec.id : null,
      requires: m.requires || [],
      provides: m.provides || [],
      enhances: m.enhances || [],
      capabilities: m.capabilities || [],
      granted: rec.source === 'imported' ? (rec.granted || []) : null,
      sideEffects: m.sideEffects || [],
      surfaces: m.surfaces || {},
      settings: m.settings || {},
      design: m.design || 'pending',
      warnings: rec.warnings || [],
    };
  }

  list() {
    return this.all().sort((a, b) => (a.candidate - b.candidate) || a.key.localeCompare(b.key)).map((r) => this.summary(r));
  }

  clientList() {
    return this.all()
      .filter((r) => r.manifest && r.enabled && r.status === 'running')
      .sort((a, b) => (a.candidate - b.candidate) || this.startOrder.indexOf(a.key) - this.startOrder.indexOf(b.key))
      .map((r) => ({
        id: r.key,
        base: `/plugins/${r.key}/client/`,
        entry: existsSync(path.join(r.dir, 'client', 'index.js')) ? 'index.js' : null,
        rev: r.rev,
        manifest: r.manifest,
        candidate: !!r.candidate,
        candidateOf: r.candidate ? r.id : null,
      }));
  }

  // -------------------------------------------------------------------------
  // runtime fan-outs used by the skeleton
  // -------------------------------------------------------------------------

  /** Call a plugin tool with per-call isolation; returns an MCP CallToolResult. */
  async callTool(key, name, args, turn = {}) {
    const rec = this.get(key);
    const def = rec?.reg?.tools.get(name);
    if (!rec || rec.status !== 'running' || !def) {
      return { content: [{ type: 'text', text: `Nástroj ${name} teď není k dispozici (plugin ${key} neběží).` }], isError: true };
    }
    try {
      return toToolResult(await def.handler(args, turn));
    } catch (e) {
      this.log(`[${key}] nástroj ${name} selhal:`, e?.stack || e);
      return { content: [{ type: 'text', text: `Nástroj ${name} selhal: ${e?.message || e}` }], isError: true };
    }
  }

  /** Route a client WS frame to ctx.ws.on handlers. */
  handleClientFrame(frame, conn) {
    if (!frame || typeof frame.type !== 'string') return false;
    let handled = false;
    for (const rec of this.running()) {
      if (frame.plugin ? frame.plugin !== rec.key : rec.candidate) continue;
      const list = rec.reg?.wsHandlers.get(frame.type);
      if (!list?.length) continue;
      for (const fn of list) {
        handled = true;
        try {
          const r = fn(frame, conn);
          r?.catch?.((e) => this.log(`[${rec.key}] ws ${frame.type}:`, e?.message || e));
        } catch (e) { this.log(`[${rec.key}] ws ${frame.type}:`, e?.message || e); }
      }
    }
    return handled;
  }

  /**
   * A WebSocket upgrade (v2.0 addition, core cleanup): the first running
   * plugin that registered a matching prefix (ctx.ws.upgrade) gets the socket.
   * A handler that throws gets its socket destroyed. Returns true when a
   * plugin took it; false lets the server go on (/ws, or destroy).
   */
  handleUpgrade(req, socket, head) {
    let pathname = '';
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch { return false; }
    const matches = (pre) => pathname === pre.replace(/\/$/, '') || pathname.startsWith(pre.endsWith('/') ? pre : `${pre}/`);
    for (const rec of this.running()) {
      const u = (rec.reg?.upgrades || []).find((x) => matches(x.prefix));
      if (!u) continue;
      const fail = (e) => {
        this.log(`[${rec.key}] ws upgrade ${pathname}:`, e?.message || e);
        try { socket.destroy(); } catch { /* gone */ }
      };
      try { const r = u.fn(req, socket, head); r?.catch?.(fail); } catch (e) { fail(e); }
      return true;
    }
    return false;
  }

  /**
   * The route dispatcher: one middleware on the app. /p/<key>/… goes to that
   * plugin's router (stripped); a path under a declared legacy prefix goes to
   * the owner's router unstripped. /p/<key> of a plugin that is not running
   * is a 404; a legacy prefix of a stopped plugin falls through (strangler:
   * a Kacey 1 handler may still serve it).
   */
  dispatch(req, res, next) {
    const p = req.path;
    const m = /^\/p\/([^/]+)(\/.*)?$/.exec(p);
    if (m) {
      let key;
      try { key = decodeURIComponent(m[1]); } catch { return next(); }
      const rec = this.get(key);
      if (!rec || rec.status !== 'running' || !rec.reg?.router) {
        return res.status(404).json({ ok: false, error: rec ? 'Plugin je vypnutý.' : 'Plugin nenalezen.' });
      }
      return this.runRouter(rec, req, res, next, `/p/${m[1]}`);
    }
    const owners = this.running().filter((r) => !r.candidate && r.reg?.router
      && r.manifest.routes.some((pre) => p === pre || p.startsWith(pre.endsWith('/') ? pre : `${pre}/`)));
    if (!owners.length) return next();
    let i = 0;
    const step = (err) => {
      if (err) return next(err);
      const rec = owners[i++];
      if (!rec) return next();
      this.runRouter(rec, req, res, step, '');
    };
    step();
  }

  runRouter(rec, req, res, next, strip) {
    const router = rec.reg.router;
    const origUrl = req.url, origBase = req.baseUrl;
    if (strip) {
      req.url = req.url.slice(strip.length) || '/';
      if (!req.url.startsWith('/')) req.url = `/${req.url}`;
      req.baseUrl = (origBase || '') + strip;
    }
    const done = (err) => {
      req.url = origUrl; req.baseUrl = origBase;
      if (err && err !== 'route' && err !== 'router') {
        this.log(`[${rec.key}] route ${req.method} ${origUrl} selhala:`, err?.message || err);
        if (!res.headersSent) return res.status(err.status || err.statusCode || 500).json({ ok: false, error: err.expose ? err.message : `Chyba pluginu ${rec.key}: ${err.message}` });
        return undefined;
      }
      return next();
    };
    try { router(req, res, done); } catch (e) { done(e); }
  }
}
