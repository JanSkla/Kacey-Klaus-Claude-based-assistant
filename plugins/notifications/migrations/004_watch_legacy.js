/* Kacey 1 -> Kacey 2: copy the watchers (kacey_watcher, KC 1.0.24) from klaus.db.
   Idempotent (INSERT OR IGNORE on watcher_id); nothing to do without a legacy
   database or on a Kacey 1 older than 1.0.24, which has no such table. */
const COLS = ['watcher_id', 'who', 'package', 'app_label', 'origin', 'active', 'fired_at', 'hit_who', 'hit_app',
  'hit_text', 'hit_notif_id', 'hit_posted_at', 'created_at', 'updated_at'];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  if (!legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_watcher'`).get()) return;
  const rows = legacy.prepare(`SELECT ${COLS.join(', ')} FROM kacey_watcher`).all();
  const sql = `INSERT OR IGNORE INTO ${ctx.db.t('watcher')} (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`;
  let n = 0;
  for (const r of rows) n += ctx.db.run(sql, ...COLS.map((c) => r[c])).changes;
  if (rows.length) ctx.log(`notifications: z Kacey 1 převzato ${n} z ${rows.length} hlídačů zpráv`);
}
