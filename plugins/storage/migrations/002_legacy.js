/* Kacey 1 -> Kacey 2: copy kacey_file rows from klaus.db (read-only legacy
   handle) into p_storage_file — live AND deleted-within-the-day rows, so a
   Vrátit toast that was open across the port still works. Idempotent
   (INSERT OR IGNORE on file_id); nothing to do without a legacy database or
   without the table.

   The bytes are NOT copied: server.js passes Kacey 1's STORAGE_DIR into the
   skeleton config (PORTING.md), and the plugin keeps serving that folder.
   health() reports rows whose bytes it cannot find. */
export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_file'`).get();
  if (!has) return;
  const rows = legacy.prepare('SELECT file_id, name, media_type, bytes, device, deleted_at, created_at FROM kacey_file').all();
  const T = ctx.db.t('file');
  const okDevice = new Set(['desktop', 'phone', 'kacey']);
  for (const r of rows) {
    if (!r.file_id || !r.created_at) continue;
    ctx.db.run(
      `INSERT OR IGNORE INTO ${T} (file_id, name, media_type, bytes, device, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      String(r.file_id), String(r.name || 'soubor'), String(r.media_type || ''), Number(r.bytes) || 0,
      okDevice.has(r.device) ? r.device : 'desktop', r.deleted_at || null, String(r.created_at),
    );
  }
  if (rows.length) ctx.log(`storage: z Kacey 1 převzato ${rows.length} řádků kacey_file`);
}
