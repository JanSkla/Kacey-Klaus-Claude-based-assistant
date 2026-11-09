/* Kacey 1 -> Kacey 2.
   1. Kept forecasts: kacey_kv rows 'weather.<YYYY-MM-DD>' (JSON) in klaus.db
      (read-only handle) -> p_weather_day. Existing rows win (idempotent).
   2. Location: Kacey 1 read KACEY_WEATHER_LAT / _LON / _PLACE from the env;
      when set, they become the plugin's settings once (only for settings the
      owner has not stored yet — a migration runs once, before any).
      KACEY_WEATHER=off stays an env kill switch, read at call time. */

const DATE_KEY = /^weather\.(\d{4}-\d{2}-\d{2})$/;

export async function up(ctx, { legacy }) {
  if (legacy) {
    const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
    if (has) {
      const rows = legacy.prepare(`SELECT key, value FROM kacey_kv WHERE key LIKE 'weather.%'`).all();
      const T = ctx.db.t('day');
      for (const r of rows) {
        const m = DATE_KEY.exec(r.key);
        if (!m) continue;
        let w;
        try { w = JSON.parse(r.value); } catch { continue; }
        if (!w || typeof w !== 'object' || !w.summary_day) continue;
        ctx.db.run(
          `INSERT OR IGNORE INTO ${T} (date, temp_c, summary_day, summary_short, place, at) VALUES (?, ?, ?, ?, ?, ?)`,
          m[1],
          typeof w.temp_c === 'number' ? Math.round(w.temp_c) : null,
          String(w.summary_day),
          String(w.summary_short || w.summary_day),
          w.place ? String(w.place) : null,
          w.at ? String(w.at) : new Date().toISOString(),
        );
      }
    }
  }

  // A migration runs once, before the owner could store any setting.
  const env = (name) => { try { return ctx.env(name); } catch { return undefined; } };   // no 'secrets': nothing to import
  const patch = {};
  const num = (name, lo, hi) => {
    const raw = env(name);
    if (raw == null || raw === '') return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
  };
  const lat = num('KACEY_WEATHER_LAT', -90, 90);
  const lon = num('KACEY_WEATHER_LON', -180, 180);
  const place = env('KACEY_WEATHER_PLACE');
  if (lat !== undefined) patch.lat = lat;
  if (lon !== undefined) patch.lon = lon;
  if (place && String(place).trim()) patch.place = String(place).trim();
  for (const [k, v] of Object.entries(patch)) ctx.settings.set(k, v);
}
