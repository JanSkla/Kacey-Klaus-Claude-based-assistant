/* Kacey 1 -> Kacey 2: the routine's rows and kv keys from klaus.db (read-only).

   Copies, when the legacy tables exist:
     kacey_routine_block     -> p_routine_block     (older tables lack room/who/kind)
     kacey_routine_override  -> p_routine_override  (ids kept: Kacey's "#n" and group ids stay valid)
     kacey_routine_day       -> p_routine_day
     kacey_kv routine.hours / routine.history_since / routine.cemented_through
                             -> ctx.kv hours / history_since / cemented_through

   Idempotent: INSERT OR IGNORE on the primary keys, kv only when not set yet.
   Nothing to do (fresh install, no klaus.db) is not an error. The legacy
   handle is a separate connection, so its table names are not subject to the
   namespace guard; every write goes through ctx.db / ctx.kv. */

function hasTable(legacy, name) {
  return !!legacy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function columns(legacy, name) {
  return legacy.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
}

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const t = (n) => ctx.db.t(n);
  let blocks = 0, overrides = 0, days = 0;

  if (hasTable(legacy, 'kacey_routine_block')) {
    const cols = columns(legacy, 'kacey_routine_block');
    const pick = (c) => (cols.includes(c) ? c : `NULL AS ${c}`);
    const rows = legacy.prepare(
      `SELECT day, slot, category, note, ${pick('room')}, ${pick('who')}, ${pick('kind')} FROM kacey_routine_block`,
    ).all();
    const ins = ctx.db.prepare(
      `INSERT OR IGNORE INTO ${t('block')} (day, slot, category, note, room, who, kind) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      if (!Number.isInteger(r.day) || !Number.isInteger(r.slot) || r.day < 0 || r.day > 6 || r.slot < 0 || r.slot > 95) continue;
      blocks += Number(ins.run(r.day, r.slot, String(r.category), r.note ?? null, r.room ?? null, r.who ?? null, r.kind ?? null).changes);
    }
  }

  if (hasTable(legacy, 'kacey_routine_override')) {
    const rows = legacy.prepare('SELECT * FROM kacey_routine_override ORDER BY id').all();
    const ins = ctx.db.prepare(
      `INSERT OR IGNORE INTO ${t('override')}
         (id, date, kind, slot_from, slot_to, category, note, room, who, reason, group_id, group_kind, overlap, origin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      overrides += Number(ins.run(
        r.id, r.date, r.kind, r.slot_from, r.slot_to, r.category ?? null, r.note ?? null, r.room ?? null, r.who ?? null,
        r.reason ?? null, r.group_id ?? null, r.group_kind ?? null, r.overlap ?? null, r.origin || 'user', r.created_at,
      ).changes);
    }
  }

  if (hasTable(legacy, 'kacey_routine_day')) {
    const rows = legacy.prepare('SELECT * FROM kacey_routine_day ORDER BY date').all();
    const ins = ctx.db.prepare(
      `INSERT OR IGNORE INTO ${t('day')} (date, blocks, altered, cemented_at, source, amended_at, prev_blocks)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      days += Number(ins.run(
        r.date, r.blocks, r.altered ? 1 : 0, r.cemented_at, r.source === 'catchup' ? 'catchup' : 'rollover',
        r.amended_at ?? null, r.prev_blocks ?? null,
      ).changes);
    }
  }

  if (hasTable(legacy, 'kacey_kv')) {
    const kv = (key) => {
      const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
      if (!row) return undefined;
      try { return JSON.parse(row.value); } catch { return undefined; }
    };
    for (const [from, to] of [
      ['routine.hours', 'hours'],
      ['routine.history_since', 'history_since'],
      ['routine.cemented_through', 'cemented_through'],
    ]) {
      const v = kv(from);
      if (v !== undefined && v !== null && ctx.kv.get(to, null) === null) ctx.kv.set(to, v);
    }
  }

  if (blocks || overrides || days) ctx.log(`Kacey 1 import: ${blocks} bloků, ${overrides} změn na dny, ${days} zapsaných dnů`);
}
