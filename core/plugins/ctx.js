/**
 * Kacey 2 — the per-plugin server ctx (SKELETON-API.md §4).
 *
 * createCtx(host, rec) builds the object passed to start(ctx)/stop(ctx) and a
 * fresh registration record `rec.reg`. Everything registered through ctx lands
 * in rec.reg so host.dispose(rec) can release it after stop().
 *
 * Declarations are enforced here: an undeclared tool, frame, event emit,
 * service, client frame or app section is logged and skipped, not thrown.
 * Capabilities gate ctx.db/kv/files/secrets/env/schedule and the platform
 * services; without the capability the member is a proxy that throws a
 * CapabilityError on first use. A platform service that was not injected
 * (config.services) is null.
 */

import express from 'express';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { makeGuard, makePluginDb, tablePrefix } from '../db.js';
import { makeFrameProxy } from '../frameproxy.js';
import { checkSetting } from './manifest.js';

/** The most characters of JSON one ctx.kv key is meant to hold. */
export const KV_MAX = 16 * 1024;

export const CORE_FRAME_TYPES = ['toast', 'event', 'app_changed'];

export class CapabilityError extends Error {
  constructor(plugin, cap) {
    super(`Plugin ${plugin} nemá v manifestu (nebo nemá povolenou) schopnost "${cap}".`);
    this.name = 'CapabilityError';
    this.code = 'CAPABILITY';
    this.capability = cap;
  }
}

function deniedProxy(plugin, cap) {
  return new Proxy({}, {
    get(_t, p) {
      if (typeof p === 'symbol' || p === 'then' || p === 'toJSON') return undefined;
      throw new CapabilityError(plugin, cap);
    },
  });
}

export function newReg() {
  return {
    tools: new Map(),          // name -> { name, description, schema, handler }
    instructions: '',
    persona: [],               // string | () => string
    turnContext: [],           // (turn) => string
    toolObservers: [],         // (evt) => void
    historyCards: [],          // (messages) => cards[][] (v2.0 addition, web-search)
    historyTags: [],           // () => { [sessionId]: label } (v2.0 addition, self-build)
    router: null,
    wsHandlers: new Map(),     // type -> [fn]
    upgrades: [],              // [{ prefix, fn(req, socket, head) }] (ctx.ws.upgrade)
    offs: [],                  // bus / presence / misc unsubscribers
    jobs: [],                  // cancel fns
    stopFns: [],               // ctx.onStop
    health: null,
    describe: null,
    previewSeed: null,
    appSections: new Map(),    // name -> { read, write }
    settingsListeners: new Set(),
    candidateServices: new Map(),
    provided: new Set(),
    used: new Set(),
    framesSent: new Set(),
    emitted: new Set(),
    subscribed: new Set(),
  };
}

export function createCtx(host, rec) {
  const { id, key, candidate, manifest } = rec;
  const reg = (rec.reg = newReg());
  const k = host.kdb;
  const log = (...a) => host.log(`[${key}]`, ...a);
  const caps = new Set(host.effectiveCapabilities(rec));
  const can = (c) => caps.has(c);
  /* A candidate asking for a capability the owner has not ticked yet runs
     without it: it answers "nothing there" (host.loadCandidate, §8). */
  const withheld = (c) => !!candidate && (host.candidateEntry(id)?.withhold || []).includes(c);
  const svc = host.platform || {};
  const isolate = (what, fn) => (...a) => {
    try {
      const r = fn(...a);
      if (r && typeof r.then === 'function') return r.catch((e) => { log(`${what} selhalo:`, e?.message || e); });
      return r;
    } catch (e) {
      log(`${what} selhalo:`, e?.message || e);
      return undefined;
    }
  };
  const declared = (list, name, what) => {
    if (list.includes(name)) return true;
    log(`nedeklarované ${what} "${name}" v manifestu — přeskočeno`);
    return false;
  };
  /* Candidate events live in their own namespace so live subscribers never
     react to them: tasks.changed -> tasks@candidate.changed. */
  const evName = (name) => (candidate && name.startsWith(`${id}.`) ? `${key}.${name.slice(id.length + 1)}` : name);

  const ctx = {
    id,
    key,
    version: manifest.version,
    manifest,
    dir: rec.dir,
    candidate: !!candidate,
    config: host.publicConfig,
    log,
    env(name) {
      if (!can('secrets')) throw new CapabilityError(key, 'secrets');
      return withheld('secrets') ? undefined : process.env[name];
    },
    onStop(fn) { if (typeof fn === 'function') reg.stopFns.push(fn); },
    restartRequired(reason) { host.addRestartRequired(key, String(reason || 'změna vyžaduje restart')); },
    health(fn) { reg.health = typeof fn === 'function' ? fn : null; },
    dryRun(effect) {
      if (candidate) return true;
      if (host.config.PREVIEW) return true;
      return false;
    },
  };

  // ---- data ---------------------------------------------------------------
  const prefix = tablePrefix(id, candidate);
  if (can('db')) {
    const guard = makeGuard(prefix, () => host.foreignPrefixes(rec), key);
    ctx.db = makePluginDb(k, { prefix, guard, who: key });
  } else ctx.db = deniedProxy(key, 'db');

  const kvPrefix = `${key}:`;
  /* kv is for small state; records belong in the plugin's tables (SKELETON-API
     §4.0). A candidate over the limit fails, so it is fixed before the owner
     sees it; a running plugin only gets a line in the log, once per key. */
  const kvBig = new Set();
  const kvFits = (name, value) => {
    const n = value === undefined ? 0 : JSON.stringify(value)?.length || 0;
    if (n <= KV_MAX || kvBig.has(name)) return;
    const say = `ctx.kv '${name}' má ${n} znaků (nejvýš ${KV_MAX}): záznamy patří do tabulky pluginu`;
    if (candidate) throw new Error(say);
    kvBig.add(name);
    host.log(`[${key}] ${say}`);
  };
  ctx.kv = can('kv') ? {
    get: (name, fallback = null) => k.kvGet(kvPrefix + name, fallback),
    set: (name, value) => { kvFits(name, value); k.kvSet(kvPrefix + name, value); },
    delete: (name) => k.kvDelete(kvPrefix + name),
    keys: (pre = '') => k.kvKeys(kvPrefix + pre).map((r) => r.key.slice(kvPrefix.length)),
  } : deniedProxy(key, 'kv');

  const schema = manifest.settings || {};
  const settingsKey = `settings:${key}`;
  const stored = () => k.kvGet(settingsKey, {}) || {};
  ctx.settings = {
    get(name) {
      const s = stored();
      if (Object.prototype.hasOwnProperty.call(s, name)) return s[name];
      return schema[name]?.default;
    },
    all() {
      const s = stored(), out = {};
      for (const [n, def] of Object.entries(schema)) if (def.scope !== 'device') out[n] = Object.prototype.hasOwnProperty.call(s, n) ? s[n] : def.default;
      return out;
    },
    set(name, value) { return host.setSettings(rec, { [name]: value }); },
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      reg.settingsListeners.add(fn);
      return () => reg.settingsListeners.delete(fn);
    },
  };

  const filesDir = path.join(host.dataDir, 'plugins', key);
  const ensureDir = () => { mkdirSync(filesDir, { recursive: true }); return filesDir; };
  ctx.files = can('files') ? {
    get dir() { return ensureDir(); },
    path(...rel) {
      const base = ensureDir();
      const abs = path.resolve(base, ...rel.map(String));
      if (abs !== base && !abs.startsWith(base + path.sep)) throw new Error(`cesta mimo složku pluginu: ${rel.join('/')}`);
      return abs;
    },
    exists: (...rel) => existsSync(ctx.files.path(...rel)),
  } : deniedProxy(key, 'files');

  ctx.secrets = can('secrets') ? {
    get(name) {
      if (withheld('secrets')) return undefined;
      const row = k.db.prepare('SELECT value FROM core_secret WHERE plugin = ? AND name = ?').get(id, String(name));
      if (row) return row.value;
      return host.isFirstParty(rec) ? process.env[name] : undefined;
    },
  } : deniedProxy(key, 'secrets');

  // ---- events ---------------------------------------------------------------
  ctx.events = {
    emit(name, payload, opts = {}) {
      name = String(name);
      if (!name.startsWith(`${id}.`)) { log(`událost "${name}" musí začínat "${id}." — přeskočeno`); return false; }
      if (!declared(manifest.events.emits, name, 'events.emits')) return false;
      const n = evName(name);
      reg.emitted.add(name);
      host.bus.emit(n, payload, { local: !!opts.local });
      return true;
    },
    on(name, fn) {
      if (typeof fn !== 'function') return () => {};
      const n = evName(String(name));
      reg.subscribed.add(String(name));
      const off = host.bus.on(n, isolate(`handler ${name}`, fn));
      reg.offs.push(off);
      return off;
    },
  };

  // ---- services ---------------------------------------------------------
  ctx.services = {
    provide(name, impl) {
      if (!declared(manifest.provides, name, 'provides')) return false;
      reg.provided.add(name);
      if (candidate) { reg.candidateServices.set(name, impl); return true; }
      const withdraw = host.services.provide(name, impl, key);
      reg.offs.push(withdraw);
      return true;
    },
    use(name) {
      reg.used.add(name);
      if (candidate && reg.candidateServices.has(name)) return reg.candidateServices.get(name);
      return host.services.use(name);
    },
    has(name) {
      if (candidate && reg.candidateServices.has(name)) return true;
      return host.services.has(name);
    },
  };

  // ---- LLM side -------------------------------------------------------------
  ctx.tools = {
    define({ name, description = '', schema: shape = {}, handler, annotations } = {}) {
      if (!name || typeof handler !== 'function') { log('tools.define: chybí name nebo handler'); return false; }
      if (!declared(manifest.tools, name, 'tools')) return false;
      const rawShape = shape && typeof shape === 'object' && shape.shape && typeof shape.safeParse === 'function' ? shape.shape : (shape || {});
      reg.tools.set(name, { name, description: String(description), schema: rawShape, handler, annotations });
      return true;
    },
    instructions(text) { reg.instructions = String(text || ''); },
    /* v2.0 addition (web-search): switch off some of this plugin's OWN tools
       (manifest.tools / builtinTools) on the host's deny list — only ever
       narrows what the chat gets. For carrying over a Kacey 1 switch in a
       legacy import. Not for a candidate. */
    deny(names) {
      if (candidate) return false;
      const own = new Set([...(manifest.tools || []), ...(manifest.builtinTools || [])]);
      const list = [].concat(names || []).filter((n) => own.has(n));
      if (!list.length) return false;
      const cur = host.deniedTools()[key] || [];
      return host.setDeniedTools(key, [...new Set([...cur, ...list])]).ok === true;
    },
  };
  ctx.persona = {
    fragment(textOrFn) { if (textOrFn) reg.persona.push(textOrFn); },
    /* v2.0 addition (plugin night-and-morning): Kacey's whole system prompt
       (core persona + the enabled plugins' fragments) rendered as if it were
       `at` — for text written in her voice outside a chat (the morning brief,
       written at night for 07:00). null when the core gave no renderer. */
    render(at = new Date()) {
      const p = svc.persona;
      if (!p || typeof p.render !== 'function') return null;
      try { return p.render(at instanceof Date ? at : new Date(at)); } catch (e) { log('persona.render selhalo:', e?.message || e); return null; }
    },
  };
  ctx.turn = {
    context(fn) { if (typeof fn === 'function') reg.turnContext.push(fn); },
    onToolResult(fn) { if (typeof fn === 'function') reg.toolObservers.push(fn); },
  };
  /* v2.0 addition (web-search): decorate a reopened conversation. fn(messages)
     gets the SDK's stored session and returns, per turn (index = the turn's
     place among the owner's own messages, core/session.js isTurnStart), the
     chat-card frames to show after that turn's answer: [[], [{ type, ... }], ...].
     Frame types must be in manifest.frames or surfaces.chatCards. */
  ctx.history = {
    cards(fn) { if (typeof fn === 'function') reg.historyCards.push(fn); },
    /* v2.0 addition (self-build): a tag beside a conversation in Historie
       konverzací. fn() returns { [sessionId]: 'label' } (Kacey 1: the chats
       that asked for an app improvement were marked "vylepšení"). */
    tags(fn) { if (typeof fn === 'function') reg.historyTags.push(fn); },
  };

  /* v2.0 addition (self-build): read-only registry facts. views() = the
     routable views now ([{ id, title, plugin }], core + running plugins). */
  ctx.registry = {
    views: () => host.viewRegistry(),
  };

  /* v2.0 addition (self-build): restart the whole process the way POST
     /api/system/restart does (core/restart.js) — the core lane's switch
     after it merged a new version. Capability "system.restart"; a candidate
     only logs it (dry run). */
  ctx.system = can('system.restart') ? {
    restart(reason = '') {
      if (candidate || !host.restartFn) { log(`[dry-run] system.restart ${reason}`); return { how: 'none' }; }
      return host.restartFn(String(reason || key));
    },
  } : deniedProxy(key, 'system.restart');

  /* v2.0 addition (self-build plugin lane, §8): candidates — hold, load after
     the gate, accept, reject, run a job once. Capability "plugins.manage",
     and only for a plugin that came with Kacey: never a candidate, an imported
     plugin or one the lane itself built. */
  ctx.plugins = can('plugins.manage') && !candidate && rec.source === 'bundled' ? host.managerApi(rec) : deniedProxy(key, 'plugins.manage');

  // ---- HTTP / WS --------------------------------------------------------------
  Object.defineProperty(ctx, 'routes', {
    enumerable: true,
    get() {
      if (!reg.router) reg.router = express.Router();
      return reg.router;
    },
  });
  const frameOk = (frame) => {
    if (!frame || typeof frame !== 'object' || !frame.type) { log('frame bez type — přeskočeno'); return false; }
    if (CORE_FRAME_TYPES.includes(frame.type)) return true;
    return declared(manifest.frames, frame.type, 'frames');
  };
  const stamp = (frame) => (candidate ? { ...frame, candidate: key } : frame);
  ctx.frames = {
    broadcast(frame) {
      if (!frameOk(frame)) return false;
      reg.framesSent.add(frame.type);
      host.broadcast(stamp(frame));
      return true;
    },
    send(sessionId, frame) {
      if (!frameOk(frame)) return false;
      reg.framesSent.add(frame.type);
      host.sendTo(sessionId, stamp(frame));
      return true;
    },
  };
  ctx.ws = {
    on(type, fn) {
      if (typeof fn !== 'function') return () => {};
      if (!declared(manifest.clientFrames, type, 'clientFrames')) return () => {};
      if (!reg.wsHandlers.has(type)) reg.wsHandlers.set(type, []);
      reg.wsHandlers.get(type).push(fn);
      return () => { const l = reg.wsHandlers.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
    },
    /* v2.0 addition (core cleanup): take WebSocket upgrades under a path
       prefix — fn(req, socket, head) owns the socket (a proxy's upgrade, or
       its own ws server's handleUpgrade). The prefix must lie under the
       plugin's /p/<id>/ or under a declared legacy route prefix
       (manifest.routes; not for a candidate). Released on stop. */
    upgrade(prefix, fn) {
      prefix = String(prefix || '');
      if (typeof fn !== 'function' || !prefix.startsWith('/')) { log('ws.upgrade: čekám prefix "/…" a funkci'); return () => {}; }
      const under = (pre) => prefix === pre || prefix.startsWith(pre.endsWith('/') ? pre : `${pre}/`);
      const own = `/p/${key}/`;
      if (!under(own) && (candidate || !manifest.routes.some(under))) {
        log(`ws.upgrade "${prefix}" není pod /p/${key}/ ani pod cestou z manifest.routes — přeskočeno`);
        return () => {};
      }
      const entry = { prefix, fn };
      reg.upgrades.push(entry);
      return () => { const i = reg.upgrades.indexOf(entry); if (i >= 0) reg.upgrades.splice(i, 1); };
    },
  };

  /* v2.0 addition: a local app on its own port, served under a path of
     Kacey's origin — { http, upgrade } for ctx.routes.use(prefix, …) and
     ctx.ws.upgrade(prefix + '/', …). The prefix follows the same rule as
     ws.upgrade: under /p/<id>/ or a declared manifest.routes prefix. */
  ctx.frameProxy = ({ prefix, target, waiting = '', headers, own } = {}) => {
    const at = String(prefix || '').replace(/\/+$/, '');
    if (!at.startsWith('/') || typeof target !== 'function') throw new Error('frameProxy: čekám prefix "/…" a funkci target()');
    const under = (pre) => at === pre.replace(/\/+$/, '') || at.startsWith(pre.endsWith('/') ? pre : `${pre}/`);
    const declared = manifest.routes.some(under);
    // The declared path is the live plugin's: a candidate gets a proxy that only says it is waiting.
    if (candidate && declared) return { http: (_req, res) => res.status(503).type('html').send(waiting), upgrade: (_req, socket) => socket.destroy() };
    if (!under(`/p/${key}/`) && !declared) {
      throw new Error(`frameProxy "${at}" není pod /p/${key}/ ani pod cestou z manifest.routes`);
    }
    return makeFrameProxy({ prefix: at, target, waiting, headers, own });
  };

  ctx.appSection = (name, def) => {
    if (!def || typeof def.read !== 'function') { log(`appSection ${name}: chybí read()`); return false; }
    if (!declared(manifest.appSections, name, 'appSections')) return false;
    if (candidate) return false; // the legacy document stays the live plugin's
    reg.appSections.set(name, def);
    return true;
  };

  // ---- platform ---------------------------------------------------------------
  const sched = host.scheduler;
  const jobOpts = { owner: key, paused: !!candidate };
  ctx.schedule = can('schedule') ? {
    every(ms, fn, name = 'every') { const c = sched.every(ms, fn, name, jobOpts); reg.jobs.push(c); return c; },
    daily(hhmm, fn, name = 'daily') { const c = sched.daily(hhmm, fn, name, jobOpts); reg.jobs.push(c); return c; },
    onTick(fn) {
      if (candidate) return () => {};
      const c = sched.onTick(fn, { owner: key });
      reg.jobs.push(c);
      return c;
    },
  } : deniedProxy(key, 'schedule');

  ctx.clock = {
    now: () => host.clock.now(),
    logicalDay: (date) => host.clock.logicalDay(date),
    on(event, fn) {
      const off = host.clock.on(event, isolate(`clock.${event}`, fn));
      reg.offs.push(off);
      return off;
    },
  };

  const gate = (cap, value) => (can(cap) ? (value ?? null) : deniedProxy(key, cap));
  const dryStub = (name, obj) => (obj ? new Proxy(obj, {
    get(t, p) {
      const v = t[p];
      if (typeof v !== 'function') return v;
      return (...a) => { log(`[dry-run] ${name}.${String(p)}`, ...a.slice(0, 2)); return null; };
    },
  }) : null);
  ctx.llm = gate('llm', svc.llm);
  ctx.tts = gate('audio.speak', svc.tts);
  ctx.stt = gate('audio.mic', svc.stt);
  /* ctx.screen: hold/release/isLocked/onLockChange, and (v2.0 addition, plugin
     night-and-morning) on(reason) / off(reason, { release }) / wake(reason) /
     status() / readLid() / setIdleMinutes(fn) — whatever the core injected. */
  ctx.screen = can('device.screen') ? (candidate ? dryStub('screen', svc.screen) : (svc.screen ?? null)) : deniedProxy(key, 'device.screen');
  ctx.memoryDb = withheld('memory.read') ? null : gate('memory.read', svc.memoryDb !== undefined ? svc.memoryDb : host.legacy);
  ctx.voice = candidate ? dryStub('voice', svc.voice) : (svc.voice ?? null);
  ctx.presence = svc.presence ? {
    get: (...a) => svc.presence.get?.(...a),
    on(fn) {
      const off = svc.presence.on?.(isolate('presence', fn));
      if (typeof off === 'function') reg.offs.push(off);
      return off;
    },
  } : null;
  ctx.hostServices = {
    url(name) {
      if (!manifest.hostServices.includes(name) && !caps.has(`host:${name}`)) {
        log(`hostService "${name}" není v manifestu`);
        return null;
      }
      return host.hostServiceUrl(name);
    },
  };

  /* v2.0 addition (core cleanup): the core settings, read only (core/settings.js:
     sources, memory, deniedTools) — Kacey 1's Controller document that is no
     plugin's. onChange(fn({ keys, values })) is released on stop. */
  const core = host.coreSettings || null;
  ctx.coreSettings = {
    get: (name) => (core ? core.get(name) : undefined),
    all: () => (core ? core.all() : {}),
    onChange(fn) {
      if (!core || typeof fn !== 'function') return () => {};
      const off = core.onChange(isolate('coreSettings.onChange', fn));
      reg.offs.push(off);
      return off;
    },
  };

  ctx.describe = (fn) => { reg.describe = typeof fn === 'function' ? fn : null; };
  ctx.previewSeed = (fn) => { reg.previewSeed = typeof fn === 'function' ? fn : null; };
  ctx.ui = {
    toast(text, { sessionId, ...rest } = {}) {
      const frame = { type: 'toast', text: String(text), plugin: key, ...rest };
      if (sessionId) host.sendTo(sessionId, frame); else host.broadcast(frame);
    },
  };

  return ctx;
}

/** Normalise a tool handler's return into an MCP CallToolResult. */
export function toToolResult(r) {
  if (r && typeof r === 'object' && Array.isArray(r.content)) return r;
  if (typeof r === 'string') return { content: [{ type: 'text', text: r }] };
  if (r === undefined || r === null) return { content: [{ type: 'text', text: 'ok' }] };
  return { content: [{ type: 'text', text: JSON.stringify(r) }] };
}

export { checkSetting };
