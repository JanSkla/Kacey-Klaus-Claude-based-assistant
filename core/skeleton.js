/**
 * Kacey 2 — the server skeleton, assembled (SKELETON-API.md, DECISIONS D1/D2).
 *
 *   const skeleton = await createSkeleton({ app, broadcast, sendTo, config, log });
 *   await skeleton.start();      // kacey.db, core migrations, plugins
 *   ...
 *   await skeleton.stop();
 *
 * createSkeleton mounts its routes on `app` immediately (they answer even
 * before start(), with an empty plugin list): /api/plugins*, /api/system*,
 * /api/layouts/*, /api/settings (the core settings), /api/app (the legacy
 * application document, every section a plugin's), /api/chat/sessions* (the
 * conversation history), the static /plugins/<id>/{client,shared}/* and the
 * plugin route dispatcher (/p/<id>/… and declared legacy prefixes).
 * WebSocket upgrades a plugin registered (ctx.ws.upgrade) are routed by
 * skeleton.handleUpgrade(req, socket, head), called from the server's
 * 'upgrade' handler.
 *
 * config (all optional):
 *   KACEY_DB, KLAUS_DB, KACEY_DATA_DIR, pluginsDir, LOGICAL_DAY_START_HOUR,
 *   PREVIEW, VERSION, KACEY_RESTART_CMD, tickMs, now() (tests),
 *   shutdown(reason) (graceful exit for /api/system/restart),
 *   coreTools (full names of the core chat tools, for the Nastavení switches),
 *   refusedTools (built-ins refused by configuration, shown read-only),
 *   services: { llm, tts, stt, screen, presence, voice, memoryDb, hostServices }
 *   plus any plain values (MODEL, EFFORT, PORT, HOST, LIGHTSD_URL, …) exposed
 *   read-only as ctx.config.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createBus } from './bus.js';
import { createChats, chatsRouter } from './chats.js';
import { createClock, LOGICAL_DAY_START_HOUR } from './clock.js';
import { openKaceyDb, openLegacy } from './db.js';
import { createCoreSettings } from './settings.js';
import { createScheduler } from './scheduler.js';
import { createServices } from './services.js';
import { PluginHost } from './plugins/host.js';
import { buildLlm } from './plugins/llm.js';
import { API_VERSION } from './plugins/manifest.js';
import { appRouter } from './routes/app.js';
import { assetsMiddleware } from './routes/assets.js';
import { layoutsRouter } from './routes/layouts.js';
import { pluginsRouter } from './routes/plugins.js';
import { settingsRouter } from './routes/settings.js';
import { systemRouter } from './routes/system.js';
import { restartProcess } from './restart.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function packageVersion() {
  try { return JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')).version; } catch { return '0.0.0'; }
}

async function defaultKlausDb() {
  if (process.env.KLAUS_DB) return process.env.KLAUS_DB;
  try { return (await import('../config.js')).KLAUS_DB; } catch { return null; }
}

export async function createSkeleton({ app = null, broadcast = () => {}, sendTo = () => {}, config = {}, log = console.log } = {}) {
  const cfg = { ...config };
  cfg.VERSION = cfg.VERSION || packageVersion();
  cfg.LOGICAL_DAY_START_HOUR = cfg.LOGICAL_DAY_START_HOUR ?? LOGICAL_DAY_START_HOUR;
  cfg.KLAUS_DB = cfg.KLAUS_DB ?? (await defaultKlausDb());
  cfg.KACEY_DB = cfg.KACEY_DB || process.env.KACEY_DB
    || (cfg.KLAUS_DB ? path.join(path.dirname(cfg.KLAUS_DB), 'kacey.db') : path.join(REPO, 'data', 'kacey.db'));
  const dataDir = cfg.KACEY_DATA_DIR || process.env.KACEY_DATA_DIR
    || (cfg.KACEY_DB === ':memory:' ? path.join(REPO, 'data') : path.dirname(path.resolve(cfg.KACEY_DB)));
  cfg.KACEY_DATA_DIR = dataDir;
  const pluginsDir = path.resolve(cfg.pluginsDir || process.env.KACEY_PLUGINS_DIR || path.join(REPO, 'plugins'));
  const now = typeof cfg.now === 'function' ? cfg.now : () => new Date();
  const services = cfg.services || {};
  const plainConfig = Object.fromEntries(Object.entries(cfg).filter(([k]) => !['services', 'now', 'shutdown', 'getSessionMessages'].includes(k)));

  const safeBroadcast = (frame) => { try { broadcast(frame); } catch (e) { log('[skeleton] broadcast failed:', e?.message || e); } };
  const safeSendTo = (sid, frame) => { try { sendTo(sid, frame); } catch (e) { log('[skeleton] sendTo failed:', e?.message || e); } };

  const bus = createBus({ forward: safeBroadcast, log });
  const clock = createClock({ bus, startHour: cfg.LOGICAL_DAY_START_HOUR, now });
  const scheduler = createScheduler({ bus, clock, tickMs: cfg.tickMs || 30000, now, log });
  const serviceRegistry = createServices({ log });

  // the db handle object is stable; .db / kv functions are filled by start()
  const dbFacade = {
    db: null,
    kvGet: (key, fallback = null) => (kdb ? kdb.kvGet(key, fallback) : fallback),
    kvSet: (key, value) => { if (!kdb) throw new Error('skeleton not started'); kdb.kvSet(key, value); },
  };
  let kdb = null;
  let legacy = null;
  let startedOnce = false;

  // The host exists from the beginning (empty until start()), so routes and
  // host.on('changed') work before start(); start() hands it the database.
  const host = new PluginHost({
    kdb: null, bus, services: serviceRegistry, scheduler, clock, config: plainConfig,
    platform: services, broadcast: safeBroadcast, sendTo: safeSendTo, log, pluginsDir, dataDir, legacy: null,
    restart: (reason) => restartProcess({ config: cfg, log, reason }),
  });
  const skeleton = {
    config: cfg,
    log,
    bus: { on: bus.on, emit: (name, payload, opts) => bus.emit(name, payload, opts) },
    db: dbFacade,
    /** The core settings (core/settings.js): get/all/set/toolAllowed/onChange. */
    settings: createCoreSettings({ kv: dbFacade, bus, log }),
    /** The conversation history list (core/chats.js): list/touch/has. */
    chats: createChats(dbFacade),
    clock,
    scheduler,
    services: serviceRegistry,
    host,

    async start() {
      if (startedOnce) return;
      startedOnce = true;
      legacy = openLegacy(cfg.KLAUS_DB);
      kdb = openKaceyDb(cfg.KACEY_DB, { legacy });
      dbFacade.db = kdb.db;
      host.kdb = kdb;
      host.legacy = legacy;
      host.recoverAccept();
      host.noteFirstRun();
      host.discover();
      await host.startAll();
      scheduler.start();
      log(`[skeleton] kacey.db ${cfg.KACEY_DB}; pluginy: ${host.running().map((r) => r.key).join(', ') || '(žádné)'}`);
    },

    async stop() {
      scheduler.stop();
      if (kdb) await host.stopAll();
      host.records.clear();
      host.startOrder = [];
      if (legacy) { try { legacy.close(); } catch { /* closed */ } legacy = null; host.legacy = null; }
      if (kdb) { kdb.close(); kdb = null; dbFacade.db = null; host.kdb = null; }
      startedOnce = false;
    },

    llm({ turn } = {}) {
      return buildLlm(host, { turn });
    },

    /**
     * v2.0 addition (web-search): the plugins' chat cards for a stored
     * conversation (ctx.history.cards) — per turn (isTurnStart order) a list
     * of card frames, merged over the live plugins. Never throws.
     */
    historyCards(messages) {
      const out = [];
      for (const rec of host.running()) {
        if (rec.candidate || !rec.reg) continue;
        const types = new Set([...(rec.manifest.frames || []), ...(rec.manifest.surfaces?.chatCards || [])]);
        for (const fn of rec.reg.historyCards || []) {
          let per;
          try { per = fn(messages || []); } catch (e) { log(`[${rec.key}] history.cards:`, e.message); continue; }
          if (!Array.isArray(per)) continue;
          per.forEach((cards, i) => {
            for (const c of [].concat(cards || [])) {
              if (!c || typeof c.type !== 'string' || !types.has(c.type)) continue;
              (out[i] || (out[i] = [])).push(c);
            }
          });
        }
      }
      return out;
    },

    /**
     * v2.0 addition (self-build): the plugins' conversation tags
     * (ctx.history.tags) merged: { [sessionId]: ['label', ...] }. Never throws.
     */
    historyTags() {
      const out = {};
      for (const rec of host.running()) {
        if (rec.candidate || !rec.reg) continue;
        for (const fn of rec.reg.historyTags || []) {
          let map;
          try { map = fn(); } catch (e) { log(`[${rec.key}] history.tags:`, e.message); continue; }
          if (!map || typeof map !== 'object') continue;
          for (const [sid, label] of Object.entries(map)) {
            if (!label) continue;
            const list = out[sid] || (out[sid] = []);
            const text = String(label).slice(0, 40);
            if (!list.includes(text)) list.push(text);
          }
        }
      }
      return out;
    },

    onChange(fn) {
      host.on('changed', fn);
      return () => host.off('changed', fn);
    },

    handleClientFrame(frame, conn) {
      return host.handleClientFrame(frame, conn);
    },

    /** A WebSocket upgrade a running plugin registered (ctx.ws.upgrade): true when it took the socket. */
    handleUpgrade(req, socket, head) {
      return host.handleUpgrade(req, socket, head);
    },

    appSections: {
      owner(name) {
        return host.running().find((r) => !r.candidate && r.reg?.appSections.has(name)) || null;
      },
      has(name) { return !!skeleton.appSections.owner(name); },
      read() {
        const out = {};
        for (const rec of host.running()) {
          if (rec.candidate || !rec.reg) continue;
          for (const [name, def] of rec.reg.appSections) {
            try { out[name] = def.read(); } catch (e) { log(`[${rec.key}] appSection ${name}.read:`, e.message); }
          }
        }
        return out;
      },
      /** Dispatches to the owner, then broadcasts app_changed { section, origin }. Errors propagate (err.code 'CONFLICT' -> 409). */
      write(name, value, { origin = null, rev } = {}) {
        const rec = skeleton.appSections.owner(name);
        if (!rec) { const e = new Error(`neznámá sekce "${name}"`); e.code = 'UNKNOWN_SECTION'; throw e; }
        const def = rec.reg.appSections.get(name);
        if (typeof def.write !== 'function') { const e = new Error(`sekce "${name}" je jen pro čtení`); e.code = 'READ_ONLY'; throw e; }
        const after = (result) => {
          safeBroadcast({ type: 'app_changed', section: name, origin });
          bus.emit('app.changed', { section: name, origin }, { local: true });
          return result;
        };
        const r = def.write(value, { origin, rev });
        return r && typeof r.then === 'function' ? r.then(after) : after(r);
      },
    },

    restartRequired() { return [...host.restartList]; },

    /**
     * Attribute an error that escaped the request boundary (unhandled
     * rejection, throw in a timer) to a plugin by its stack: the first frame
     * inside <pluginsDir>/<id>/ or <pluginsDir>/.candidates/<id>/. On a match
     * the plugin is stopped and marked failed (host.fault) and its key is
     * returned; otherwise null.
     */
    pluginOfError(err) {
      const stack = String(err?.stack || '');
      if (!stack) return null;
      const norm = stack.replace(/\\/g, '/').replace(/%20/g, ' ');
      const root = pluginsDir.replace(/\\/g, '/').replace(/\/+$/, '');
      const esc = root.replace(/[.*+?^${}()|[\]]/g, '\\$&');
      const m = new RegExp(`${esc}/(\\.candidates/)?([a-z][a-z0-9-]+)/`, 'i').exec(norm);
      if (!m) return null;
      const key = m[1] ? `${m[2]}@candidate` : m[2];
      return host.get(key) ? key : null;
    },

    fault(err) {
      const key = skeleton.pluginOfError(err);
      if (!key) return null;
      host.fault(key, err).catch((e) => log('[skeleton] fault handling failed:', e?.message || e));
      return key;
    },

    /** [{ plugin, title, text, raw? }] — raw (v2.0 addition): the text carries its own heads (app_read prints it as is). */
    describe() {
      const out = [];
      for (const rec of host.running()) {
        if (rec.candidate || !rec.reg?.describe) continue;
        try {
          const d = rec.reg.describe();
          if (d && typeof d.then === 'function') { log(`[${rec.key}] describe() vrátil Promise — ignoruji`); continue; }
          const list = Array.isArray(d) ? d : d ? [d] : [];
          for (const item of list) if (item && (item.title || item.text)) out.push({ plugin: rec.key, title: String(item.title || rec.manifest.name), text: String(item.text || ''), ...(item.raw ? { raw: true } : {}) });
        } catch (e) { log(`[${rec.key}] describe():`, e.message); }
      }
      return out;
    },

    systemInfo() {
      return { version: cfg.VERSION, api: API_VERSION, restartRequired: skeleton.restartRequired(), firstChoice: host.firstChoice };
    },
  };

  // ctx.coreSettings reads them (core/plugins/ctx.js).
  host.coreSettings = skeleton.settings;

  // Before start() only the plain lists answer; anything touching kacey.db waits.
  const notReady = (req, res, next) => {
    if (kdb) return next();
    if (req.path === '/api/plugins' || req.path === '/api/plugins/client' || req.path === '/api/system') return next();
    if (/^\/api\/(plugins|layouts)\//.test(req.path)
      || (req.method !== 'GET' && (req.path === '/api/settings' || req.path.startsWith('/api/app/')))) {
      return res.status(503).json({ ok: false, error: 'Skeleton ještě startuje.' });
    }
    return next();
  };

  if (app) {
    app.use(notReady);
    app.use(pluginsRouter(skeleton));
    app.use(systemRouter(skeleton));
    app.use(layoutsRouter(skeleton));
    app.use(settingsRouter(skeleton));
    app.use(appRouter(skeleton));
    app.use(chatsRouter(skeleton, { getSessionMessages: cfg.getSessionMessages }));
    app.use(assetsMiddleware(skeleton));
    app.use((req, res, next) => host.dispatch(req, res, next));
  }

  return skeleton;
}
