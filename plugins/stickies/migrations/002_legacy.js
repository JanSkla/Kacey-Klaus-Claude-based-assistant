/* Kacey 1 -> Kacey 2: copy kacey_sticky from klaus.db (read-only handle) into
   p_stickies_sticky, column for column — deleted notes too (kept a day for
   Vrátit). Then the oldest draft's notes: settings.stickies in kacey_kv
   'settings' (Kacey 1 stickies.importFromSettings) — taken in once, only as
   many as fit under MAX. The settings themselves are not rewritten (klaus.db
   is read-only for plugins); the legacy settings save drops `stickies`.
   Idempotent: INSERT OR IGNORE on sticky_id. Skipped without a legacy DB. */

import { MAX, SIZE, POS_MAX, cleanText, int } from '../shared/stickies.js';

const COLS = ['sticky_id', 'text', 'x', 'y', 'w', 'h', 'origin', 'deleted_at', 'created_at', 'updated_at'];

const hasTable = (db, name) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const T = ctx.db.t('sticky');
  const stamp = new Date().toISOString();
  let n = 0;

  if (hasTable(legacy, 'kacey_sticky')) {
    const present = new Set(legacy.prepare(`PRAGMA table_info(kacey_sticky)`).all().map((c) => c.name));
    const cols = COLS.filter((c) => present.has(c));
    if (cols.includes('sticky_id')) {
      const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${T} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const r of legacy.prepare(`SELECT ${cols.join(', ')} FROM kacey_sticky`).all()) {
        const vals = cols.map((c) => {
          const v = r[c];
          if (c === 'text') return typeof v === 'string' ? v : '';
          if (c === 'w') return Number.isInteger(v) ? v : SIZE.w;
          if (c === 'h') return Number.isInteger(v) ? v : SIZE.h;
          if (c === 'origin') return v === 'kacey' ? 'kacey' : 'user';
          if ((c === 'created_at' || c === 'updated_at') && !v) return stamp;
          return v === undefined ? null : v;
        });
        if (ins.run(...vals).changes) n++;
      }
    }
  }

  if (hasTable(legacy, 'kacey_kv')) {
    let s = null;
    try { s = JSON.parse(legacy.prepare(`SELECT value FROM kacey_kv WHERE key = 'settings'`).get()?.value || 'null'); } catch { s = null; }
    if (s && Array.isArray(s.stickies)) {
      const live = () => ctx.db.get(`SELECT COUNT(*) AS n FROM ${T} WHERE deleted_at IS NULL`).n;
      const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${T} (sticky_id, text, x, y, w, h, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const note of s.stickies.slice(0, MAX)) {
        if (!note || !note.id || live() >= MAX) continue;
        if (ins.run(String(note.id).slice(0, 40), cleanText(note.text), int(note.x, 0, POS_MAX), int(note.y, 0, POS_MAX),
          int(note.w, SIZE.minW, SIZE.max) ?? SIZE.w, int(note.h, SIZE.minH, SIZE.max) ?? SIZE.h, stamp, stamp).changes) n++;
      }
    }
  }
  if (n) ctx.log(`Kacey 1: převzato ${n} lístečků`);
}
