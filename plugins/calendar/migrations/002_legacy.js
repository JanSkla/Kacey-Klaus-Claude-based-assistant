/* Kacey 1 -> Kacey 2, from klaus.db (read-only `legacy` handle):

   1. kacey_event_flag      -> p_calendar_event_flag      (unsure events)
   2. kacey_event_response  -> p_calendar_event_response  (invitation answers)
   3. kacey_kv 'calendar.sync'   -> ctx.kv 'sync'   (the last sync run)
   4. kacey_kv 'settings' .calOn -> ctx.kv 'calOn'  (Zdroje in the calendar view; app section calOn)

   settings.sources (the Controller's calendar switches the night run reads)
   stays in the core settings section with lights / music / mail.

   Idempotent: INSERT OR IGNORE, kv/settings only when not stored yet.
   Every step is skipped when its legacy table or key is absent. */

const EVENT_ID_RE = /^ev_[A-Za-z0-9_-]{4,64}$/;
const STATUSES = ['needsAction', 'tentative', 'accepted', 'declined'];

function hasTable(db, name) {
  try { return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name); } catch { return false; }
}

function kvValue(db, key) {
  try {
    const row = db.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : undefined;
  } catch { return undefined; }
}

export async function up(ctx, { legacy }) {
  if (!legacy) return;

  if (hasTable(legacy, 'kacey_event_flag')) {
    const T = ctx.db.t('event_flag');
    for (const r of legacy.prepare('SELECT event_id, tentative, note, updated_at FROM kacey_event_flag').all()) {
      if (!EVENT_ID_RE.test(String(r.event_id)) || Number(r.tentative) !== 1) continue;
      ctx.db.run(`INSERT OR IGNORE INTO ${T} (event_id, tentative, note, updated_at) VALUES (?, 1, ?, ?)`,
        r.event_id, String(r.note || '').slice(0, 300), String(r.updated_at || new Date().toISOString()));
    }
  }

  if (hasTable(legacy, 'kacey_event_response')) {
    const T = ctx.db.t('event_response');
    for (const r of legacy.prepare('SELECT event_id, status, synced_at FROM kacey_event_response').all()) {
      if (!EVENT_ID_RE.test(String(r.event_id)) || !STATUSES.includes(r.status)) continue;
      ctx.db.run(`INSERT OR IGNORE INTO ${T} (event_id, status, synced_at) VALUES (?, ?, ?)`,
        r.event_id, r.status, String(r.synced_at || new Date().toISOString()));
    }
  }

  if (!hasTable(legacy, 'kacey_kv')) return;

  const sync = kvValue(legacy, 'calendar.sync');
  if (sync && typeof sync === 'object' && ctx.kv.get('sync', null) == null) ctx.kv.set('sync', sync);

  const settings = kvValue(legacy, 'settings');
  if (settings && typeof settings === 'object' && settings.calOn && typeof settings.calOn === 'object'
      && !Array.isArray(settings.calOn) && ctx.kv.get('calOn', null) == null) {
    const calOn = {};
    for (const [k, v] of Object.entries(settings.calOn)) if (typeof v === 'boolean') calOn[k] = v;
    ctx.kv.set('calOn', calOn);
  }
}
