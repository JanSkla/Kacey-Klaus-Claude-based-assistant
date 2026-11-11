/* Kacey 1 -> Kacey 2: copy kacey_whiteboard from klaus.db (read-only handle)
   into p_whiteboards_board, column for column — deleted boards too, so a
   board deleted just before the upgrade can still be put back. Idempotent:
   INSERT OR IGNORE on the board_id primary key. Skipped when there is no
   legacy database or no kacey_whiteboard table.

   The dropped FILES are not copied: the plugin keeps serving Kacey 1's folder
   (KACEY_WHITEBOARD_DIR, else <repo>/data/whiteboard) when it exists — see
   server/index.js fileDirs() and the plugin's health(). */

const COLS = ['board_id', 'name', 'doc', 'rev', 'deleted_at', 'created_at', 'updated_at'];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_whiteboard'`).get();
  if (!has) return;
  const present = new Set(legacy.prepare(`PRAGMA table_info(kacey_whiteboard)`).all().map((c) => c.name));
  const cols = COLS.filter((c) => present.has(c));
  if (!cols.includes('board_id') || !cols.includes('name')) return;
  const rows = legacy.prepare(`SELECT ${cols.join(', ')} FROM kacey_whiteboard`).all();
  const T = ctx.db.t('board');
  const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${T} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const stamp = new Date().toISOString();
  let n = 0;
  for (const r of rows) {
    const vals = cols.map((c) => {
      const v = r[c];
      if (c === 'doc') return typeof v === 'string' && v ? v : '{}';
      if (c === 'rev') return Number.isInteger(v) && v > 0 ? v : 1;
      if ((c === 'created_at' || c === 'updated_at') && !v) return stamp;
      return v === undefined ? null : v;
    });
    if (ins.run(...vals).changes) n++;
  }
  if (n) ctx.log(`Kacey 1: převzato ${n} whiteboardů z kacey_whiteboard`);
}
