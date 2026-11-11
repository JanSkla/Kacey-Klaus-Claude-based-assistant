/* Kacey 1 -> Kacey 2 for lights. The plugin has no tables: what it keeps is
   two small values in Kacey 1's kacey_kv (klaus.db, read-only here):

     lightsd.last              { wake_at, morning_peak_at, at } -> ctx.kv 'last'
     settings.sources.lights   the Controller's "Světla v místnosti" switch
                               -> setting 'show' (only an explicit false moves;
                                  the default is on)

   Idempotent: a value already present in kacey.db is never overwritten, and
   a missing kacey_kv (fresh install) or a missing key is skipped. */

function kvOf(legacy, key) {
  try {
    const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : undefined;
  } catch {
    return undefined;
  }
}

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;

  const last = kvOf(legacy, 'lightsd.last');
  if (last && typeof last === 'object' && ctx.kv.get('last', null) === null) {
    ctx.kv.set('last', {
      wake_at: last.wake_at ?? null,
      morning_peak_at: last.morning_peak_at ?? null,
      at: last.at ?? null,
    });
  }

  const settings = kvOf(legacy, 'settings');
  const off = settings && settings.sources && settings.sources.lights === false;
  const stored = ctx.kv.get('migrated.show', null);
  if (off && stored === null) ctx.settings.set('show', false);
  ctx.kv.set('migrated.show', true);
}
