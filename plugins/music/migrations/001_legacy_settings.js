/* Kacey 1 -> Kacey 2: the music plugin has no tables. What Kacey 1 kept for it:
 *
 * - the Controller's Zdroje → "Hudba — Spotify" switch: kacey_kv 'settings'
 *   → .sources.music (false = no mini player, no feed) → setting showPlayer;
 * - KACEY_DUCK_PERCENT (config.js DUCK_PERCENT, default 20) → setting duckPercent.
 *
 * Skipped when klaus.db or the row is absent; runs once (core_migration). */
export async function up(ctx, { legacy }) {
  const env = Number(process.env.KACEY_DUCK_PERCENT);
  if (Number.isInteger(env) && env > 0 && env <= 100 && env !== 20) ctx.settings.set('duckPercent', env);

  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;
  const row = legacy.prepare(`SELECT value FROM kacey_kv WHERE key = 'settings'`).get();
  if (!row) return;
  let settings;
  try { settings = JSON.parse(row.value); } catch { return; }
  const music = settings && settings.sources && settings.sources.music;
  if (music === false) ctx.settings.set('showPlayer', false);
}
