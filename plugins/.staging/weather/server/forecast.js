/* =========================================================================
   WEATHER FOR THE MORNING — Open-Meteo, no key. (Kacey 1 weather.js, on ctx.)

   The morning's date line says it ("Středa 24. září · 11 °C, odpoledne
   přeháňky", Claude Design 1a) and the brief may mention it. One fetch per
   logical date, kept in p_weather_day; the night run asks for it and the
   morning's T−5 rewrite asks again (a newer forecast replaces the old).

   Where: the plugin's settings lat / lon / place (Prague by default; the
   Kacey 1 env KACEY_WEATHER_LAT / _LON / _PLACE are imported once by
   migration 002). Off: the `enabled` setting, KACEY_WEATHER=off in the env
   (the test runners and self-update set it), or a dry run (preview,
   candidate) — then only kept forecasts answer, never the network.
   Read at call time, not start time.

   Everything here fails quietly: no weather is a missing half-line, never
   an error in the morning.
   ========================================================================= */

import { DATE_RE, summarize } from '../shared/weather.js';

export const TIMEOUT_MS = 5000;

function finite(v, fallback) {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? n : fallback;
}

/**
 * createForecast(ctx) -> { weatherFor, weatherKept, config, enabled, kept }
 * `ctx` needs db, settings, env, dryRun, events, log.
 */
export function createForecast(ctx) {
  const T = ctx.db.t('day');

  function envOff() {
    try { return String(ctx.env('KACEY_WEATHER') || '').toLowerCase() === 'off'; } catch { return false; }
  }

  /** Is the network allowed right now? */
  function enabled() {
    if (ctx.settings.get('enabled') === false) return false;
    if (envOff()) return false;
    if (ctx.dryRun('external')) return false;
    return true;
  }

  function config() {
    const lat = finite(ctx.settings.get('lat'), 50.08);
    const lon = finite(ctx.settings.get('lon'), 14.42);
    const ok = lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
    return {
      lat: ok ? lat : null,
      lon: ok ? lon : null,
      place: String(ctx.settings.get('place') || '').trim() || 'Praha',
      enabled: enabled(),
    };
  }

  /** The kept forecast for `date`, or null. Never fetches. */
  function weatherKept(date) {
    if (!DATE_RE.test(String(date))) return null;
    const r = ctx.db.get(`SELECT temp_c, summary_day, summary_short, place, at FROM ${T} WHERE date = ?`, String(date));
    if (!r) return null;
    return { temp_c: r.temp_c ?? null, summary_day: r.summary_day, summary_short: r.summary_short, place: r.place, at: r.at };
  }

  function keep(date, w) {
    ctx.db.run(
      `INSERT INTO ${T} (date, temp_c, summary_day, summary_short, place, at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET temp_c = excluded.temp_c, summary_day = excluded.summary_day,
           summary_short = excluded.summary_short, place = excluded.place, at = excluded.at`,
      date, w.temp_c ?? null, w.summary_day, w.summary_short, w.place ?? null, w.at,
    );
  }

  /**
   * Fetch the forecast for `date` and keep it. Answers the kept one when the
   * network fails, null when there is none. `fetchImpl` is for the tests.
   */
  async function weatherFor(date, { fetchImpl = globalThis.fetch } = {}) {
    if (!DATE_RE.test(String(date))) return null;
    // Kacey 1 answered null when off; a dry run (preview, candidate) still
    // shows what is kept, so a preview morning has its date line.
    if (!enabled()) return ctx.dryRun('external') ? weatherKept(date) : null;
    const p = config();
    if (p.lat == null || typeof fetchImpl !== 'function') return weatherKept(date);
    const url = 'https://api.open-meteo.com/v1/forecast'
      + `?latitude=${p.lat}&longitude=${p.lon}&hourly=temperature_2m,weather_code`
      + `&timezone=auto&start_date=${date}&end_date=${date}`;
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const w = summarize((await res.json()).hourly, date);
      if (!w) return weatherKept(date);
      const out = { ...w, place: p.place, at: new Date().toISOString() };
      keep(date, out);
      try { ctx.events.emit('weather.changed', { date, weather: out }); } catch { /* never the morning's problem */ }
      return out;
    } catch {
      return weatherKept(date);
    }
  }

  function count() {
    return ctx.db.get(`SELECT COUNT(*) AS n FROM ${T}`).n;
  }

  return { weatherFor, weatherKept, keep, config, enabled, count };
}
