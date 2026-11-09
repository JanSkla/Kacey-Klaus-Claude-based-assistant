/* =========================================================================
   routine — server entry (Kacey 1: routine-days.js, appstate.js routine
   section + readOverrides, server.js /api/routine/*, app-tools.js
   app_routine_*, night.js cementDue in the tick).

   - service routine.v1 (README.md): the default week, a concrete date
     (overrides + cemented history), alter(), the history;
   - the legacy app section `routine` ({ grid, notes, info, wake, sleep,
     overrides }) that store.js reads in GET /api/app and writes with
     PUT /api/app/routine (overrides are read-only there);
   - the frozen routes GET /api/routine/days and POST /api/routine/alter
     (the calendar's routine bar);
   - Kacey's tools app_routine_paint / _erase / _hours / _alter;
   - cementing: every finished logical day (04:00) is written into the
     history — on the scheduler (job "cement", 30 s, a no-op until a day
     has ended) and on clock.day; a catch-up after downtime happens on the
     first run;
   - describe() for app_read (ROUTINE + ROUTINE DAYS), health, preview seed.
   Events: routine.changed { what: 'week'|'days', origin, dates? } after a
   write; routine.cemented { dates } when days were cemented.
   ========================================================================= */

import express from 'express';

import { createRoutineStore } from './days.js';
import { defineTools, describeText, INSTRUCTIONS } from './tools.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function start(ctx) {
  const store = createRoutineStore({
    db: ctx.db,
    kv: ctx.kv,
    startHour: ctx.config.LOGICAL_DAY_START_HOUR ?? 4,
    now: () => ctx.clock.now(),
    changed(what, info = {}) {
      if (what === 'cemented') ctx.events.emit('routine.cemented', { dates: info.dates || [] });
      else ctx.events.emit('routine.changed', { what, origin: info.origin ?? null, ...(info.dates ? { dates: info.dates } : {}) });
    },
  });

  ctx.services.provide('routine.v1', {
    /** () -> 'YYYY-MM-DD' — the logical today (04:00) */
    today: () => store.today(),
    /** () -> { grid, notes, info, wake, sleep, overrides } — the default week + overrides from a week ago on */
    read: () => store.readWeek(),
    /** ({ grid, notes, info, wake, sleep }, { origin? }) -> read() — replace the default week */
    write: (value, opts) => store.writeWeek(value, opts),
    /** () -> { wake, sleep } in minutes */
    hours: () => store.hours(),
    /** (since, until?) -> [override] in routine-day.js's shape */
    overrides: (since, until) => store.readOverrides(since, until),
    /** ({ from?, to? }) -> the routine as routine-day.js dayOf() reads it (+ cemented days under `days`) */
    document: (range) => store.documentFor(range),
    /** (date) -> { date, kind: 'live'|'cemented'|'unrecorded', blocks, stale, altered, ... } */
    dayView: (date) => store.dayView(date),
    /** (from, to) -> { today, since, days: { date: dayView } } (at most 62 days) */
    days: (from, to) => store.days(from, to),
    /** (date) -> cemented day | null */
    snapshot: (date) => store.snapshot(date),
    /** (from, to) -> { date: cemented day } */
    snapshots: (from, to) => store.snapshots(from, to),
    /** () -> the first date with a history */
    historySince: () => store.historySince(),
    /** () -> [date] cemented now (idempotent) */
    cementDue: () => store.cementDue(),
    /** (op, { origin: 'user'|'kacey' }) -> { dates, summary, warnings[, id] }; throws AlterError (status 400/409) */
    alter: (op, opts) => store.alter(op, { origin: opts?.origin === 'kacey' ? 'kacey' : 'user' }),
    /** (view) -> one line for Kacey */
    describeDay: (view) => store.describeDay(view),
    /** ({ back?, ahead? }) -> the ROUTINE DAYS text */
    describeDays: (opts) => store.describeDays(opts),
    /** () -> app_read's ROUTINE + ROUTINE DAYS text */
    describeText: () => describeText(store),
  });

  /* ---- the legacy app document (SKELETON-API §4.10) ---------------------- */
  ctx.appSection('routine', {
    read: () => store.readWeek(),
    write: (value, { origin } = {}) => ({ value: store.writeWeek(value, { origin }) }),
  });

  /* ---- the frozen routes (Kacey 1 server.js) ---------------------------------
     The calendar's routine bar writes through here; Kacey's app_routine_alter
     calls the same alter(), and is the only one allowed to amend a cemented day.
     Also under the plugin's own prefix: /p/routine/days, /p/routine/alter. */
  const r = ctx.routes;
  /* Each date between from and to (at most 62), as everything should see it:
     cemented, live, or before the history began ('unrecorded'). */
  r.get(['/api/routine/days', '/days'], (req, res) => {
    const from = String(req.query.from || ''), to = String(req.query.to || req.query.from || '');
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) return res.status(400).json({ error: 'from/to musí být YYYY-MM-DD' });
    try {
      res.json(store.days(from, to));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  r.post(['/api/routine/alter', '/alter'], express.json({ limit: '16kb' }), (req, res) => {
    try {
      const out = store.alter(req.body || {}, { origin: 'user' });
      // The owner's own tap: other pages reload, nobody gets a "Kacey changed it" toast.
      ctx.frames.broadcast({ type: 'app_changed', section: 'routine_days', quiet: true });
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  /* ---- Kacey's tools ------------------------------------------------------------ */
  const wrote = (section, undo) => ctx.frames.broadcast(undo === undefined ? { type: 'app_changed', section } : { type: 'app_changed', section, undo });
  defineTools((def) => ctx.tools.define(def), store, wrote);
  ctx.tools.instructions(INSTRUCTIONS);

  /* app_read: the text carries its own ROUTINE / ROUTINE DAYS heads. */
  ctx.describe(() => ({ title: 'Rutina', text: describeText(store), raw: true }));

  /* ---- cementing (Kacey 1: night.js tick) ---------------------------------------- */
  const cement = () => {
    try {
      const done = store.cementDue();
      if (done.length) ctx.log(`zapsáno do historie: ${done.join(', ')}`);
    } catch (err) { ctx.log(`zapisování dnů selhalo: ${err.message}`); }
  };
  ctx.schedule.every(30000, cement, 'cement');
  ctx.clock.on('day', cement);
  if (!ctx.candidate) cement();          // a night the server was off: catch up now

  ctx.health(() => {
    const w = store.readWeek();
    return {
      ok: true,
      detail: `natřeno ${Object.keys(w.grid).length} čtvrthodin · změn na dny ${w.overrides.length} · historie od ${store.historySince()} · zapsáno do ${ctx.kv.get('cemented_through', '—')}`,
    };
  });

  /* A candidate / preview starts with a week to look at. */
  ctx.previewSeed(async () => {
    if (Object.keys(store.readWeek().grid).length) return;
    const grid = {}, notes = {};
    const paint = (day, from, to, cat, note) => {
      for (let s = from * 4; s < to * 4; s++) grid[`${day}-${s}`] = cat;
      if (note) notes[`${day}-${from * 4}`] = note;
    };
    for (const d of [0, 1, 2, 3, 4]) paint(d, 8, 16, 'work');
    for (const d of [1, 3]) paint(d, 18, 19, 'gym', 'Běh');
    paint(5, 10, 12, 'free', 'ukázka');
    store.writeWeek({ grid, notes, info: {}, wake: 420, sleep: 1350 });
  });
}
