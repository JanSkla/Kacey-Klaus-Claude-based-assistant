/* =========================================================================
   notifications — server entry (Kacey 1: notifications.js, server.js
   /api/notify + /api/notifications*, app-tools.js app_notifications).

   - POST /api/notify — FROZEN (SKELETON-API §0): the Android relay posts a
     copy of the phone's notification shade here; same body, same answers;
   - GET /api/notifications, /apps, /threads, /thread; POST /read, /summary —
     the same paths, queries and JSON as Kacey 1;
   - frame `notifications` { fresh, removed, unread } (no sensitive text);
   - tool app_notifications (same name, schema, texts);
   - hlídač zpráv (watch.js, Kacey 1.0.24): GET/POST /api/watchers, PATCH/DELETE
     /api/watchers/:id, frames `watchers`, `watch_hit`, `watch_ask`, tool app_watch;
     POST /api/notify answers `alerts` for the phone to ring (Android Watch.kt);
   - service notifications.v1 (README.md);
   - event notifications.changed { fresh, removed, unread, origin }.

   local_only rows (login codes, secret notifications) never reach a model:
   describe() blanks them for the tool and the summary prompt.
   ========================================================================= */

import express from 'express';

import { makeStore, describe, INSTAGRAM } from './store.js';
import { defineTool, defineWatchTool, INSTRUCTIONS } from './tool.js';
import { appChoices, makeWatchers, resolveApp } from './watch.js';

export async function start(ctx) {
  const store = makeStore({
    db: ctx.db,
    kv: ctx.kv,
    keepDays: () => Math.max(1, Number(ctx.settings.get('keepDays')) || 30),
  });

  const watchers = makeWatchers({ db: ctx.db, onChange: (list) => ctx.frames.broadcast({ type: 'watchers', watchers: list }) });

  const announce = ({ fresh = [], removed = 0, origin = null } = {}) => {
    const unread = store.unreadCounts();
    /* Only what a page needs to decide whether to say something; it fetches
       the rows themselves. Sensitive text stays out of the frame. */
    const frameFresh = fresh.map((n) => ({
      id: n.notif_id, package: n.package, app: n.app_label, kind: n.kind,
      conversation: n.conversation, sender: n.sender, posted_at: n.posted_at,
      sensitive: n.sensitivity === 'local_only',
    }));
    ctx.frames.broadcast({ type: 'notifications', fresh: frameFresh, removed, unread });
    ctx.events.emit('notifications.changed', { fresh: frameFresh, removed, unread, origin }, { local: true });
    return unread;
  };

  const ingest = (body) => {
    const out = store.ingest(body);
    if (out.fresh.length || out.removed) announce(out);
    if (out.fresh.length) ctx.log(`notify: ${out.fresh.length} new (${[...new Set(out.fresh.map((n) => n.app_label))].join(', ')})`);
    /* Hlídač zpráv: a watcher that fired goes back to the phone in the answer
       (the relay rings for it), and to every open page as a flash. */
    let alerts = [];
    try { alerts = watchers.check(out.fresh); } catch (err) { ctx.log(`watchers: ${err.message}`); }
    for (const a of alerts) {
      ctx.frames.broadcast({ type: 'watch_hit', watcher: a.watcher });
      ctx.log(`watch: ${a.id} (${a.watcher.app}) fired`);
    }
    return { ...out, alerts };
  };

  const markRead = (sel = {}, { origin = null } = {}) => {
    const changed = store.markRead(sel);
    // Every other open page clears the same badges.
    if (changed) announce({ origin });
    return changed;
  };

  /* A model-written summary (ctx.llm.run, no tools). One call per distinct
     set of unread rows (cached in kv); two pages asking at once share it. */
  const runner = async ({ system, prompt }) => {
    let llm;
    try { llm = ctx.llm; } catch { llm = null; }
    if (!llm || typeof llm.run !== 'function') throw new Error('model teď není k dispozici');
    if (ctx.candidate) throw new Error('náhled pluginu: shrnutí modelem je vypnuté');
    const r = await llm.run({ system, prompt, mcp: 'none', timeoutMs: 120000 });
    return r && r.text;
  };
  const inFlight = new Map();
  const summary = ({ scope = 'all', force = false, runner: run = runner } = {}) => {
    scope = scope === 'dm' ? 'dm' : 'all';
    if (!inFlight.has(scope)) {
      inFlight.set(scope, store.summarize({ scope, force, runner: run }).finally(() => inFlight.delete(scope)));
    }
    return inFlight.get(scope);
  };

  ctx.services.provide('notifications.v1', {
    INSTAGRAM,
    ingest: (body) => ingest(body),
    list: (q) => store.list(q),
    apps: (q) => store.apps(q),
    threads: (pkg, q) => store.threads(pkg, q),
    thread: (pkg, conversation, q) => store.thread(pkg, conversation, q),
    unreadCounts: () => store.unreadCounts(),
    markRead: (sel, opts) => markRead(sel, opts),
    summary: (opts) => summary(opts),
    describe: (row) => describe(row),
    purgeOld: (at) => store.purgeOld(at),
  });

  /* ---- HTTP (Kacey 1 paths) ------------------------------------------------ */
  const r = ctx.routes;
  r.post('/api/notify', express.json({ limit: '1mb' }), (req, res) => {
    let out;
    try {
      out = ingest(req.body);
    } catch (err) {
      const msg = err?.issues ? err.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : err.message;
      return res.status(400).json({ ok: false, error: msg });
    }
    res.json({
      ok: true, stored: out.fresh.length, duplicate: out.duplicate, removed: out.removed,
      alerts: out.alerts.map(({ id, title, text }) => ({ id, title, text })),
    });
  });

  const isoOrNull = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

  r.get('/api/notifications', (req, res) => {
    res.json({
      notifications: store.list({
        package: typeof req.query.package === 'string' ? req.query.package : undefined,
        kind: ['message', 'notification'].includes(req.query.kind) ? req.query.kind : undefined,
        unread: req.query.unread === '1' || req.query.unread === 'true',
        since: isoOrNull(req.query.since),
        before: isoOrNull(req.query.before),
        limit: Number(req.query.limit) || 100,
      }),
      unread: store.unreadCounts(),
    });
  });

  r.get('/api/notifications/apps', (req, res) => {
    res.json({ apps: store.apps({ since: isoOrNull(req.query.since) }), unread: store.unreadCounts() });
  });

  /* The Instagram DM window: threads, then one thread. `package` is there so
     another messaging app can get the same window later. */
  r.get('/api/notifications/threads', (req, res) => {
    const pkg = typeof req.query.package === 'string' ? req.query.package : INSTAGRAM;
    res.json({ package: pkg, threads: store.threads(pkg, { limit: Number(req.query.limit) || 60 }) });
  });

  r.get('/api/notifications/thread', (req, res) => {
    const pkg = typeof req.query.package === 'string' ? req.query.package : INSTAGRAM;
    const conversation = typeof req.query.conversation === 'string' ? req.query.conversation : '';
    if (!conversation) return res.status(400).json({ error: 'chybí conversation' });
    res.json({ package: pkg, conversation, messages: store.thread(pkg, conversation, { limit: Number(req.query.limit) || 200 }) });
  });

  r.post('/api/notifications/read', express.json({ limit: '64kb' }), (req, res) => {
    const b = req.body || {};
    const changed = markRead({
      ids: Array.isArray(b.ids) ? b.ids : undefined,
      package: typeof b.package === 'string' ? b.package : undefined,
      conversation: typeof b.conversation === 'string' ? b.conversation : undefined,
      all: b.all === true,
    }, { origin: typeof b.origin === 'string' ? b.origin : null });
    res.json({ ok: true, changed, unread: store.unreadCounts() });
  });

  r.post('/api/notifications/summary', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      res.json({ ok: true, ...(await summary({ scope: req.body?.scope, force: req.body?.force === true })) });
    } catch (err) {
      ctx.log(`notification summary failed: ${err?.message || err}`);
      res.status(502).json({ ok: false, error: err?.message || 'shrnutí se nepovedlo' });
    }
  });

  /* ---- hlídač zpráv: the list on its own screen and the dialog that starts one ---- */
  const watchRoute = (status, fn) => (req, res) => {
    try { res.json({ ok: true, ...fn(req), watchers: watchers.list() }); }
    catch (err) { res.status(status).json({ ok: false, error: err.message }); }
  };
  r.get('/api/watchers', watchRoute(500, () => ({ apps: appChoices(store.apps()) })));
  r.post('/api/watchers', express.json({ limit: '4kb' }), watchRoute(400, (req) => {
    const b = req.body || {};
    const target = resolveApp(typeof b.app === 'string' ? b.app : '', store.apps());
    if (!target) throw new Error(`Aplikaci „${b.app}“ z telefonu neznám.`);
    return { watcher: watchers.add({ who: b.who, ...target, origin: 'page' }) };
  }));
  r.patch('/api/watchers/:id', express.json({ limit: '1kb' }), watchRoute(404, (req) => ({ watcher: watchers.setActive(req.params.id, req.body?.active === true) })));
  r.delete('/api/watchers/:id', watchRoute(404, (req) => { watchers.remove(req.params.id); return {}; }));

  /* ---- Kacey's tools ------------------------------------------------------- */
  defineTool(ctx, { store, markRead });
  defineWatchTool(ctx, { store, watchers });
  ctx.tools.instructions(INSTRUCTIONS);

  ctx.health(() => {
    const u = store.unreadCounts();
    return { ok: true, detail: `nepřečtených ${u.all} (Instagram ${u.dm})` };
  });
}
