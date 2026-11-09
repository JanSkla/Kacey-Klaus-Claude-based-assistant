/* =========================================================================
   calendar — server entry (Kacey 1: server.js GET /api/calendar,
   /api/calendar/sources, /api/calendar/:id/update|delete|tentative,
   /api/calendar/sync + calendarWrite(); calsync.js; eventflags.js;
   app-tools.js app_calendar_tentative / app_calendar_sync; settings.calOn).

   - service calendar.v1 (README.md): a month, a day, a range, the next
     timed event, unsure events, invitations, the sync, event writes;
   - the frozen routes under /api/calendar (also under /p/calendar/);
   - Kacey's tools app_calendar_tentative / app_calendar_sync;
   - the legacy app section `calOn` (which sources the calendar view draws);
   - the `calendar_sync` frame when a sync starts / ends; events
     calendar.synced { last } and calendar.changed { what, event_id, … };
   - the month carries the routine's cemented days through routine.v1
     (enhances: without the routine plugin the lane has no routine).
   klaus_memory's calendar is read through ctx.memoryDb (read only); writes
   and the sync spawn klaus_memory's Python (capability calendar.write,
   process.spawn), dry-run for a candidate or a preview.
   ========================================================================= */

import express from 'express';
import { existsSync } from 'node:fs';

import { createCalendarStore } from './store.js';
import { runPython } from './python.js';
import { defineTools, INSTRUCTIONS } from './tools.js';
import { EVENT_ID_RE } from './month.js';

export async function start(ctx) {
  const cfg = ctx.config;
  const dry = ctx.dryRun('calendar.write');
  const memory = () => (ctx.memoryDb && typeof ctx.memoryDb.prepare === 'function' ? ctx.memoryDb : null);

  const store = createCalendarStore({
    db: ctx.db,
    kv: ctx.kv,
    memory,
    preview: !!cfg.PREVIEW || !!ctx.candidate,
    runTool: () => runPython('calendar_sync.py', cfg, { timeoutMs: 120000, fallback: 'synchronizace selhala' }),
    write: (payload) => (dry
      ? Promise.resolve({ ok: false, error: 'Náhled do kalendáře nezapisuje.' })
      : runPython('calendar_write.py', cfg, { payload, timeoutMs: 30000 })),
    onSync(state) {
      ctx.frames.broadcast({ type: 'calendar_sync', ...state });
      if (!state.running && state.last) ctx.events.emit('calendar.synced', { last: state.last });
    },
    log: (...a) => ctx.log(...a),
    now: () => ctx.clock.now(),
  });

  const changed = (info) => ctx.events.emit('calendar.changed', info);

  /* The routine plugin's cemented days for the month (enhances routine.v1). */
  function routineHistory(from, to) {
    if (!ctx.services.has('routine.v1')) return { since: null, days: {} };
    const r = ctx.services.use('routine.v1');
    r.cementDue();
    return { since: r.historySince(), days: r.snapshots(from, to) };
  }

  function monthPayload(m) {
    const body = store.month(m);
    try { body.routine = routineHistory(`${body.month}-01`, `${body.month}-31`); } catch (err) {
      ctx.log(`rutina nečitelná (${err.message})`);
      body.routine = { since: null, days: {} };
    }
    try { body.sync = store.syncState(); } catch { body.sync = null; }
    return body;
  }

  ctx.services.provide('calendar.v1', {
    /** () -> 'YYYY-MM-DD' — the logical today (04:00) */
    today: () => store.today(),
    /** (month? 'YYYY-MM') -> the GET /api/calendar payload */
    month: (m) => monthPayload(m),
    /** (date 'YYYY-MM-DD') -> [event] of that logical date (all_day, span, tentative, response) */
    day: (date) => store.day(date),
    /** (from, to: ISO|Date) -> [event] touching [from, to) (tentative, response) */
    range: (from, to) => store.range(from, to),
    /** ({ at?, horizonDays? }) -> { at, title, event_id, source, tentative, response } | null — the next timed event */
    nextUp: (opts) => store.nextUp(opts),
    /** () -> [{ event_id, title, starts_at, ends_at, source, note }] — the unsure events */
    tentative: () => store.listTentative(),
    /** (id, on, note?) -> event; throws on an unknown id */
    setTentative: (id, on, note) => {
      const ev = store.setTentative(id, on !== false, note || '');
      changed({ what: 'tentative', event_id: id, tentative: on !== false, origin: 'service' });
      return ev;
    },
    /** ({ at?, limit? }) -> [invitation still waiting for an answer] */
    openInvites: (opts) => store.listOpen(opts),
    /** () -> { last, running } */
    syncState: () => store.syncState(),
    /** (by 'night'|'user') -> Promise<last> — one at a time; a second caller joins */
    sync: (by) => store.runSync(by === 'night' ? 'night' : 'user'),
    /** () -> [{ source, count }] */
    sources: () => store.sources(),
    /** (id, { title?, starts_at?, ends_at?, sensitivity? }) -> Promise<{ ok, error? }> through klaus_memory */
    update: async (id, fields) => { const r = await store.update(id, fields); if (r.ok) changed({ what: 'update', event_id: id }); return r; },
    /** (id) -> Promise<{ ok, error? }> through klaus_memory; drops the flag and the answer */
    remove: async (id) => { const r = await store.remove(id); if (r.ok) changed({ what: 'delete', event_id: id }); return r; },
  });

  /* ---- the legacy app document: which sources the view draws -------------- */
  const cleanOn = (v) => {
    const out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, b] of Object.entries(v)) if (typeof b === 'boolean' && k.length <= 80) out[k] = b;
    }
    return out;
  };
  ctx.appSection('calOn', {
    read: () => cleanOn(ctx.kv.get('calOn', {})),
    write: (value) => { const v = cleanOn(value); ctx.kv.set('calOn', v); return { value: v }; },
  });

  /* ---- the frozen routes (Kacey 1 server.js) -------------------------------- */
  const r = ctx.routes;
  const unavailable = (res, err) => res.status(503).json({ error: err.message.startsWith('Kalendář') ? err.message : `Kalendář nelze otevřít: ${err.message}` });

  // month=YYYY-MM shows one calendar month; omitted means the current one.
  r.get(['/api/calendar', '/', '/month'], (req, res) => {
    if (!memory()) return unavailable(res, new Error('Kalendář nelze otevřít: klaus.db není k dispozici'));
    try {
      res.json(monthPayload(req.query.month));
    } catch (err) {
      ctx.log(`čtení kalendáře selhalo: ${err.message}`);
      res.status(500).json({ error: err.message });
    }
  });

  /* How many events each source holds, all time — the Controller's
     "čte se z klaus_memory · 41 událostí". */
  r.get(['/api/calendar/sources', '/sources'], (_req, res) => {
    try { res.json({ sources: store.sources() }); } catch (err) { unavailable(res, err); }
  });

  /* The last sync, and Synchronizovat. The night run does the same at its
     start (calendar.v1 sync('night')). The POST answers when the sync is
     over; the calendar_sync frame tells every other open page. */
  r.get(['/api/calendar/sync', '/sync'], (_req, res) => {
    try { res.json(store.syncState()); } catch (err) { res.status(500).json({ error: err.message }); }
  });
  r.post(['/api/calendar/sync', '/sync'], async (_req, res) => {
    try {
      const last = await store.runSync('user');
      res.status(last.ok ? 200 : 502).json({ ok: last.ok, last });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  r.post(['/api/calendar/:id/update', '/:id/update'], express.json({ limit: '32kb' }), async (req, res) => {
    const id = String(req.params.id || '');
    if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });
    const out = await store.update(id, req.body || {});
    if (out.ok) changed({ what: 'update', event_id: id, origin: 'user' });
    const { status, ...body } = out;
    res.status(out.ok ? 200 : 400).json(body);
  });

  r.post(['/api/calendar/:id/delete', '/:id/delete'], express.json({ limit: '4kb' }), async (req, res) => {
    const id = String(req.params.id || '');
    if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });
    const out = await store.remove(id);
    if (out.ok) changed({ what: 'delete', event_id: id, origin: 'user' });
    const { status, ...body } = out;
    res.status(out.ok ? 200 : 400).json(body);
  });

  /* Unsure or settled. Kacey's own flag, so no klaus_memory process: the
     event in Google and TimeTree does not change. */
  r.post(['/api/calendar/:id/tentative', '/:id/tentative'], express.json({ limit: '4kb' }), (req, res) => {
    const id = String(req.params.id || '');
    if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });
    try {
      const on = req.body?.tentative !== false;
      store.setTentative(id, on, typeof req.body?.note === 'string' ? req.body.note : '');
      ctx.log(`${id}: ${on ? 'nejisté' : 'potvrzené'}`);
      changed({ what: 'tentative', event_id: id, tentative: on, origin: 'user' });
      res.json({ ok: true, tentative: on });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  /* ---- Kacey's tools ------------------------------------------------------------ */
  defineTools((def) => ctx.tools.define(def), store, changed);
  ctx.tools.instructions(INSTRUCTIONS);

  /* ---- startup diagnostics (Kacey 1 server.js) ------------------------------------
     Say plainly whether the external calendars are wired up: reads come from
     the mirror in SQLite and look healthy, and only a write says "neznámý
     kalendářní zdroj". */
  const calendars = cfg.KLAUS_CALENDARS;
  const wired = !!(calendars && existsSync(calendars));
  if (!ctx.candidate) {
    if (wired) {
      ctx.log(`kalendáře=${calendars}` + (cfg.KLAUS_ENV_FILE && existsSync(cfg.KLAUS_ENV_FILE) ? ` env=${cfg.KLAUS_ENV_FILE}` : ' (bez .env — Google není autorizovaný)'));
    } else {
      ctx.log(`POZOR: ${calendars || 'KLAUS_CALENDARS'} nenalezeno — kalendář běží jen v paměti. Čtení funguje (ze zrcadla), ` +
        'ale úprava nebo smazání události z Googlu či TimeTree selže. Nastav KLAUS_CALENDARS.');
    }
  }

  ctx.health(() => {
    const s = store.syncState();
    const last = s.last;
    const mem = !!memory();
    return {
      ok: mem,
      detail: `klaus.db ${mem ? 'otevřená' : 'NENÍ k dispozici'} · calendars.json ${wired ? 'ano' : 'ne'}` +
        ` · synchronizace ${s.running ? 'běží' : last ? `${last.ok ? 'ok' : 'selhala'} ${last.at}` : 'zatím nebyla'}`,
    };
  });

  /* A preview / candidate starts as if last night's sync had run. */
  ctx.previewSeed(async () => { store.seedPreview(); });
  if (cfg.PREVIEW) store.seedPreview();
}
