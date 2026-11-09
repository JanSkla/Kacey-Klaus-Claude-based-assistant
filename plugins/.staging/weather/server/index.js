/* =========================================================================
   weather — server entry. Provides weather.v1 (the night run's brief input,
   the morning's date line) and the block's two small routes.

     GET  /p/weather/day?date=YYYY-MM-DD   kept forecast (fetched once when none is kept)
     POST /p/weather/refresh {date?}       fetch now (the block's ↻)
   ========================================================================= */

import express from 'express';

import { DATE_RE, summarize, weatherLine } from '../shared/weather.js';
import { createForecast } from './forecast.js';

/* A failed fetch with nothing kept is not retried by GET /day sooner than this. */
const RETRY_MS = 10 * 60 * 1000;

export async function start(ctx) {
  const fc = createForecast(ctx);
  const today = () => ctx.clock.logicalDay();
  const lastTry = new Map();   // date -> ms of the last fetch attempt from GET /day

  ctx.services.provide('weather.v1', {
    /** async (date 'YYYY-MM-DD', { fetchImpl }?) -> weather | null. Fetches and keeps; the kept one when the network fails. */
    weatherFor: (date, opts) => fc.weatherFor(date, opts),
    /** (date) -> weather | null. Never fetches. */
    weatherKept: (date) => fc.weatherKept(date),
    /** (weather) -> "11 °C, odpoledne přeháňky" ('' for null). */
    weatherLine: (w) => weatherLine(w),
    /** (hourly, date) -> { temp_c, summary_day, summary_short } | null. Pure. */
    summarize: (hourly, date) => summarize(hourly, date),
    /** async () -> weather | null for the logical today (04:00). */
    today: () => fc.weatherFor(today()),
    /** () -> { lat, lon, place, enabled } */
    config: () => fc.config(),
  });

  const json = express.json({ limit: '4kb' });

  ctx.routes.get('/day', async (req, res) => {
    const date = req.query.date ? String(req.query.date) : today();
    if (!DATE_RE.test(date)) return res.status(400).json({ ok: false, error: 'datum ve tvaru RRRR-MM-DD' });
    let weather = fc.weatherKept(date);
    const cfg = fc.config();
    if (!weather && cfg.enabled) {
      const last = lastTry.get(date) || 0;
      if (Date.now() - last >= RETRY_MS) {
        lastTry.set(date, Date.now());
        weather = await fc.weatherFor(date);
      }
    }
    res.json({ ok: true, date, weather, line: weatherLine(weather), place: weather?.place || cfg.place, enabled: cfg.enabled });
  });

  ctx.routes.post('/refresh', json, async (req, res) => {
    const date = req.body?.date ? String(req.body.date) : today();
    if (!DATE_RE.test(date)) return res.status(400).json({ ok: false, error: 'datum ve tvaru RRRR-MM-DD' });
    const cfg = fc.config();
    if (!cfg.enabled) return res.status(409).json({ ok: false, error: 'Předpověď je vypnutá.', weather: fc.weatherKept(date) });
    const before = fc.weatherKept(date);
    const weather = await fc.weatherFor(date);
    const fresh = !!weather && (!before || weather.at !== before.at);
    res.json({ ok: true, date, weather, line: weatherLine(weather), place: weather?.place || cfg.place, fresh });
  });

  ctx.describe(() => {
    const w = fc.weatherKept(today());
    if (!w) return null;
    return { title: 'Počasí', text: `Dnes (${w.place || fc.config().place}): ${weatherLine(w)}` };
  });

  ctx.health(() => {
    const c = fc.config();
    return {
      ok: true,
      detail: `${c.place} (${c.lat}, ${c.lon}) · ${c.enabled ? 'stahuje' : 'vypnuto'} · uložených dnů ${fc.count()}`,
    };
  });

  /* A candidate / preview has no network: give it today's line to show. */
  ctx.previewSeed(async () => {
    fc.keep(today(), { temp_c: 11, summary_day: 'odpoledne přeháňky', summary_short: 'přeháňky', place: fc.config().place, at: new Date().toISOString() });
  });
}
