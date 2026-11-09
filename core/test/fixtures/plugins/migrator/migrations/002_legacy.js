/* Kacey 1 -> Kacey 2: copy kacey_thing from klaus.db (read-only) when it exists.
   The legacy handle is a separate connection, so its table names are not
   subject to the namespace guard; writes go through ctx.db. */
export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_thing'`).get();
  if (!has) return;
  const rows = legacy.prepare('SELECT thing_id, label FROM kacey_thing').all();
  for (const r of rows) ctx.db.run(`INSERT INTO ${ctx.db.t('thing')} (thing_id, label) VALUES (?, ?)`, r.thing_id, r.label);
}
