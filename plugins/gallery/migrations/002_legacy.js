/* Kacey 1 -> Kacey 2: copy kacey_photo from klaus.db (read-only handle) into
   p_gallery_photo, column for column. Idempotent: INSERT OR IGNORE on the
   photo_id primary key, so a row already here (or imported before) wins.
   Skipped when there is no legacy database or no kacey_photo table.

   The image FILES are not copied: the plugin keeps serving Kacey 1's folder
   (KACEY_GALLERY_DIR, else <repo>/data/gallery) when it exists — see
   server/dirs.js and the plugin's health(). */

const COLS = ['photo_id', 'file', 'thumb', 'media_type', 'bytes', 'width', 'height', 'name', 'source', 'status',
  'error', 'title', 'caption', 'tags', 'keywords', 'embedding', 'embed_model', 'taken_at', 'created_at', 'updated_at'];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_photo'`).get();
  if (!has) return;
  const present = new Set(legacy.prepare(`PRAGMA table_info(kacey_photo)`).all().map((c) => c.name));
  const cols = COLS.filter((c) => present.has(c));
  if (!cols.includes('photo_id') || !cols.includes('file')) return;
  const rows = legacy.prepare(`SELECT ${cols.join(', ')} FROM kacey_photo`).all();
  const T = ctx.db.t('photo');
  const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${T} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  let n = 0;
  for (const r of rows) {
    const vals = cols.map((c) => {
      const v = r[c];
      if (c === 'source') return v === 'chat' ? 'chat' : 'gallery';
      if (c === 'status') return ['describing', 'ready', 'failed'].includes(v) ? v : 'failed';
      if (c === 'media_type') return v || 'image/jpeg';
      if ((c === 'created_at' || c === 'updated_at') && !v) return new Date().toISOString();
      return v === undefined ? null : v;
    });
    if (ins.run(...vals).changes) n++;
  }
  if (n) ctx.log(`Kacey 1: převzato ${n} fotek z kacey_photo`);
}
