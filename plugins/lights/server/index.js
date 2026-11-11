/**
 * lights — Kacey 2 plugin (ported from KC 1.0.23).
 *
 * lightsd is its own app on the home server (a declared host service). This
 * plugin is Kacey's only door to it:
 *
 *   - the read-only listener (lightsd.js): lightsd's /ws, polling /api/status
 *     while it is down. Every status goes out on the server bus as the local
 *     event `lights.status` { status, first } — the night plugin turns
 *     consecutive statuses into sleep events with lights.v1.diff(). A change
 *     of what the room shows (lamp, sleep, sunrise, reachability) goes out as
 *     `lights.changed`, which browsers get too (the header chip repaints).
 *   - the last sunrise clock lightsd published (kv `last`), kept for the
 *     morning when lightsd is down that night (Kacey 1 kv `lightsd.last`).
 *   - routes: GET /api/lights/state (header chip), POST /api/lights/sunrise
 *     (new, the same as Kacey 1's /api/night/sunrise, which the night plugin
 *     keeps by calling lights.v1.shiftSunrise), and the frame proxy /lights/.
 *   - the service lights.v1 (README.md).
 *
 * The only write to lightsd is the sunrise shift (side effect "lights"); it is
 * simulated for candidates and in preview (ctx.dryRun('lights')).
 */

import express from 'express';

import { sentence } from '../shared/format.js';
import { diffLightsd } from './diff.js';
import { makeFrameProxy } from './frameproxy.js';
import { makeLightsdClient } from './lightsd.js';
import { chipState, readState, shiftSunrise, SunriseError, sunriseMinutes } from './state.js';

const DEFAULT_URL = 'http://127.0.0.1:8080';

/* lightsd pushes ~5 statuses a second and a sunrise ramps the brightness for
   half an hour: browsers get lights.changed at most this often (trailing). */
const CHANGED_MIN_MS = 2000;

const WAITING = '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">' +
  '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#161616;color:#9a9a9a;font:14px Consolas,monospace">' +
  'lightsd neodpovídá.</body>';

export async function start(ctx) {
  let client = null;
  const base = () => String(ctx.hostServices.url('lightsd') || ctx.config?.LIGHTSD_URL || DEFAULT_URL).replace(/\/+$/, '');

  /* ---- the last sunrise clock (Kacey 1 night.js rememberLightsd) ------- */
  let lastSeen = ctx.kv.get('last', null);
  function rememberLightsd(status) {
    const seen = { wake_at: status.wake_at ?? null, morning_peak_at: status.morning_peak_at ?? null };
    if (lastSeen && lastSeen.wake_at === seen.wake_at && lastSeen.morning_peak_at === seen.morning_peak_at) return;
    lastSeen = { ...seen, at: new Date().toISOString() };
    ctx.kv.set('last', lastSeen);
  }

  /* ---- lights.changed: only when what the room shows changes ---------- */
  let lastKey = null;
  let current = null;           // the last lights.changed payload
  function snapshot() {
    const st = client ? client.status() : { mode: 'down', sleeping: false, wake_at: null, morning_peak_at: null, seen_at: null };
    const raw = client ? client.last() : null;
    const state = st.mode === 'down' ? { ok: false, known: false, on: false } : chipState(raw);
    return { mode: st.mode, state, sleeping: st.sleeping, wake_at: st.wake_at, morning_peak_at: st.morning_peak_at };
  }
  let emittedAt = 0;
  let trailing = null;
  let stopped = false;
  function maybeChanged() {
    if (stopped) return;
    const snap = snapshot();
    const key = JSON.stringify(snap);
    if (key === lastKey) return;
    current = { ...snap, at: new Date().toISOString() };
    const wait = emittedAt + CHANGED_MIN_MS - Date.now();
    if (wait > 0) {
      if (!trailing) {
        trailing = setTimeout(() => { trailing = null; maybeChanged(); }, wait);
        trailing.unref?.();
      }
      return;
    }
    lastKey = key;
    emittedAt = Date.now();
    ctx.events.emit('lights.changed', current);
  }
  ctx.onStop(() => { stopped = true; clearTimeout(trailing); trailing = null; });

  /* ---- the listener ----------------------------------------------------- */
  client = makeLightsdClient({
    url: base(),
    log: (m) => ctx.log(m),
    every: (ms, fn) => ctx.schedule.every(ms, fn, 'lightsd-poll'),
    onStatus(status, first) {
      rememberLightsd(status);
      ctx.events.emit('lights.status', { status, first, at: new Date().toISOString() }, { local: true });
      maybeChanged();
    },
    onMode() { maybeChanged(); },
  });
  client.start();
  ctx.log(`lightsd at ${base()}`);
  ctx.onStop(() => { client?.stop(); client = null; });

  /* ---- service ------------------------------------------------------------ */
  const sunrise = async (minutes) => {
    const m = sunriseMinutes(minutes);
    if (ctx.dryRun('lights')) {
      ctx.log(`[dry-run] sunrise ${m > 0 ? '+' : ''}${m} min`);
      return { ok: true, moved: 0, dryRun: true, wake_at: lastSeen?.wake_at ?? null, morning_peak_at: lastSeen?.morning_peak_at ?? null };
    }
    return shiftSunrise(base(), m, { log: (msg) => ctx.log(msg) });
  };

  ctx.services.provide('lights.v1', {
    /** Listener state: { mode: 'ws'|'poll'|'down', seen_at, sleeping, wake_at, morning_peak_at } (Kacey 1 nightState().lightsd). */
    status: () => (client ? client.status() : { mode: 'down', seen_at: null, sleeping: false, wake_at: null, morning_peak_at: null }),
    /** The last raw lightsd status, or null. */
    last: () => (client ? client.last() : null),
    /** The last clock lightsd published, persisted: { wake_at, morning_peak_at, at } or null (Kacey 1 kv lightsd.last). */
    lastSeen: () => (lastSeen ? { ...lastSeen } : null),
    /** The room lamp right now, asked from lightsd: the GET /api/lights/state body. Never throws. */
    state: async () => {
      try { return await readState(base()); } catch (err) { return { ok: false, error: `lightsd neodpovídá (${err.message})` }; }
    },
    /** The last lights.changed payload (no network). */
    current: () => current || { ...snapshot(), at: null },
    /** Move lightsd's "morning" routine on every lamp by ±1…180 min. Throws an Error with .status 400/409/502. */
    shiftSunrise: sunrise,
    /** Pure: lightsd statuses -> sleep events [{ type: 'sleep_start', since } | { type: 'awake_early' } | { type: 'sunrise' }]. */
    diff: (prev, next, c) => diffLightsd(prev, next, c),
    /** lightsd's base URL (loopback). */
    url: () => base(),
    /** The /lights/ WebSocket proxy — for the server's upgrade handler until the skeleton routes upgrades (PORTING.md). */
    proxyUpgrade: (req, socket, head) => proxy.upgrade(req, socket, head),
  });

  /* ---- routes ------------------------------------------------------------ */
  const r = ctx.routes;

  /* The header's lights chip: what the room light shows right now, read from
     lightsd's status. Read only — the chip opens the Lights view to change it. */
  const stateRoute = async (_req, res) => {
    try {
      res.json(await readState(base()));
    } catch (err) {
      res.status(502).json({ ok: false, error: `lightsd neodpovídá (${err.message})` });
    }
  };
  r.get('/api/lights/state', stateRoute);
  r.get('/state', stateRoute);                          // /p/lights/state

  /* The same −15 / +15 as Kacey 1's POST /api/night/sunrise (which stays the
     night plugin's URL and calls lights.v1.shiftSunrise). */
  const sunriseRoute = async (req, res) => {
    try {
      res.json(await sunrise(req.body?.minutes));
    } catch (err) {
      if (err instanceof SunriseError) return res.status(err.status).json({ error: err.message });
      res.status(502).json({ error: `lightsd neodpovídá (${err.message})` });
    }
  };
  r.post('/api/lights/sunrise', express.json({ limit: '1kb' }), sunriseRoute);
  r.post('/sunrise', express.json({ limit: '1kb' }), sunriseRoute);

  /* Listener state for the client (the Světlo block, the view). */
  const statusRoute = (_req, res) => res.json({ ok: true, ...(current || { ...snapshot(), at: null }), lastSeen });
  r.get('/api/lights/status', statusRoute);
  r.get('/status', statusRoute);

  /* lightsd, framed in the Lights view and opened on its own at /lights/ — on
     this origin, so a phone or a laptop on the https address reaches it too
     (frameproxy.js). lightsd itself is only ever reached at its loopback URL. */
  const proxy = makeFrameProxy({ prefix: '/lights', target: base, waiting: WAITING });
  // Express matches /lights and /lights/ alike; only the bare one is redirected.
  r.use('/lights', (req, res) => {
    if (req.originalUrl === '/lights' || req.originalUrl.startsWith('/lights?')) {
      res.redirect(302, '/lights/' + req.originalUrl.slice('/lights'.length));
      return;
    }
    proxy.http(req, res);
  });
  /* Forward-compatible: when the skeleton grows WebSocket upgrades for plugin
     route prefixes (skeletonGaps), the /lights/ socket registers here. */
  if (typeof ctx.upgrade === 'function') ctx.upgrade('/lights/', proxy.upgrade);

  /* The "Světla v místnosti" switch: every page hears a change (client/show.js). */
  ctx.settings.onChange(() => ctx.events.emit('lights.settings', { show: ctx.settings.get('show') !== false }));

  /* ---- app_read, Inspect ------------------------------------------------ */
  ctx.describe(() => {
    const snap = current || snapshot();
    const parts = [snap.mode === 'down' ? 'lightsd nedostupné' : sentence(snap.state)];
    const wake = snap.wake_at || lastSeen?.wake_at;
    if (wake) parts.push(`svítání ${wake}`);
    if (snap.sleeping) parts.push('režim spánku');
    return { title: 'Světla', text: parts.join(' · ') };
  });
  ctx.health(() => {
    const st = client ? client.status() : { mode: 'down' };
    return { ok: st.mode !== 'down', detail: `lightsd ${base()} · ${st.mode}${st.seen_at ? ` · naposledy ${st.seen_at}` : ''}` };
  });

  maybeChanged();
}
