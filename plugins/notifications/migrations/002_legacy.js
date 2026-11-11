/* Kacey 1 -> Kacey 2: copy kacey_notification rows from klaus.db (read-only
   legacy handle) into p_notifications_item, every column as it was (read
   state, removals, sensitivity included). Idempotent (INSERT OR IGNORE on
   notif_id / dedupe_key); nothing to do without a legacy database or table.
   The cached summaries (kacey_kv notify.summary.*) are not copied: they are
   rebuilt by the first summary request. */
const COLS = ['notif_id', 'dedupe_key', 'device', 'package', 'app_label', 'channel', 'category', 'android_key',
  'kind', 'conversation', 'is_group', 'sender', 'title', 'body', 'sub_text', 'posted_at', 'received_at',
  'read_at', 'removed_at', 'removed_reason', 'sensitivity', 'created_at', 'updated_at'];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_notification'`).get();
  if (!has) return;
  const rows = legacy.prepare(`SELECT ${COLS.join(', ')} FROM kacey_notification`).all();
  const T = ctx.db.t('item');
  const sql = `INSERT OR IGNORE INTO ${T} (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`;
  let n = 0;
  for (const r of rows) {
    if (!r.notif_id || !r.dedupe_key || !r.posted_at) continue;
    const v = { ...r };
    if (v.kind !== 'message') v.kind = 'notification';
    if (v.sensitivity !== 'local_only') v.sensitivity = 'cloud_safe';
    v.is_group = v.is_group ? 1 : 0;
    n += ctx.db.run(sql, ...COLS.map((c) => (v[c] === undefined ? null : v[c]))).changes;
  }
  if (rows.length) ctx.log(`notifications: z Kacey 1 převzato ${n} z ${rows.length} řádků kacey_notification`);
}
