/* Kacey 1 -> Kacey 2: copy kacey_journal_entry from klaus.db (read-only
   handle) into p_journal_entry. Idempotent: INSERT OR IGNORE keeps any row
   already here (a re-run, or an entry written since). Skipped when there is
   no klaus.db or no such table. The legacy handle is a separate connection,
   so its table names are not subject to the namespace guard; writes go
   through ctx.db. */
export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_journal_entry'`).get();
  if (!has) return;
  const rows = legacy.prepare(
    `SELECT entry_id, title, body, tags, unfinished, sensitivity, created_at, updated_at
       FROM kacey_journal_entry ORDER BY created_at`,
  ).all();
  const T = ctx.db.t('entry');
  let n = 0;
  for (const r of rows) {
    let tags = '[]';
    try { tags = JSON.stringify(Array.isArray(JSON.parse(r.tags)) ? JSON.parse(r.tags) : []); } catch { tags = '[]'; }
    const now = new Date().toISOString();
    const res = ctx.db.run(
      `INSERT OR IGNORE INTO ${T}
         (entry_id, title, body, tags, unfinished, sensitivity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      String(r.entry_id),
      String(r.title ?? ''),
      String(r.body ?? ''),
      tags,
      r.unfinished ? 1 : 0,
      r.sensitivity === 'cloud_safe' ? 'cloud_safe' : 'local_only',
      String(r.created_at || now),
      String(r.updated_at || r.created_at || now),
    );
    n += Number(res?.changes || 0);
  }
  if (rows.length) ctx.log(`deník: převzato ${n} z ${rows.length} zápisů z Kacey 1 (kacey_journal_entry)`);
}
