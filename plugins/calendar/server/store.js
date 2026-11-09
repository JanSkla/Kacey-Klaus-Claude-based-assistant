/* =========================================================================
   calendar — the store (Kacey 1: eventflags.js, calsync.js, server.js
   /api/calendar*).

   The calendar is klaus_memory's: table calendar_event in klaus.db, read
   here through the read-only handle `memory()` (ctx.memoryDb) and written
   only through klaus_memory itself (server/python.js). Kacey's own
   knowledge about an event lives in this plugin's tables:
     - p_calendar_event_flag      an unsure event ("?" on a poster). Confirming
                                  deletes the row: absent = settled.
     - p_calendar_event_response  the owner's answer to an invitation, read
                                  from Google at each sync (needsAction ·
                                  tentative · accepted · declined).
   The two databases cannot be joined in SQL any more, so a flag or an
   answer is joined to its event here, in JS; one whose event has gone is
   ignored, exactly like Kacey 1's JOIN dropped it.

   The last sync (when, by whom, how it went) is kv `sync`; while one runs
   the store says so, and a second caller joins it rather than starting
   another. `onSync(state)` is told when one starts and ends (the
   calendar_sync frame).

   deps: { db (ctx.db), kv (ctx.kv), memory: () => DatabaseSync|null,
           preview: bool (sample invitations, a pretend sync),
           runTool: () => Promise<{ ok, events?, responses?, error? }>,
           write: (payload) => Promise<{ ok, ... }>,
           onSync(state), log, now: () => Date }
   ========================================================================= */

import { buildMonth, eventsOn, sampleRows, decorate, STATUSES, OPEN_ANSWERS, EVENT_ID_RE } from './month.js';
import { days as cd } from './corelib.js';

/** The owner's words for a failed sync, like night.js humanError. */
export function humanError(e) {
  const s = String(e || '');
  if (/timed out|timeout|ETIMEDOUT|killed|SIGTERM/i.test(s)) return 'Google neodpověděl včas';
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ECONNRESET|getaddrinfo|urlopen error|network|connection|síť/i.test(s)) return 'bez sítě';
  if (/invalid_grant|unauthori[sz]ed|auth|token|credential|\b401\b|\b403\b/i.test(s)) return 'Google chce znovu přihlásit';
  if (/calendars\.json/i.test(s)) return 'kalendáře nejsou nastavené';
  if (/No module named|nelze spustit python|ENOENT/i.test(s)) return 'chybí klaus_memory nebo python';
  return 'kalendář neodpověděl';
}

/* The preview never reaches Google: a short pause, then no answers. */
function pretend() {
  return new Promise((resolve) => setTimeout(() => resolve({ ok: true, events: 214, responses: {} }), 1600));
}

const COLS = 'event_id, title, starts_at, ends_at, origin, sync_state, sensitivity, sync_error, source, source_meta, updated_at';

export function createCalendarStore({
  db, kv, memory = () => null, preview = false,
  runTool = pretend, write = async () => ({ ok: false, error: 'zápis do kalendáře není zapojený' }),
  onSync = () => {}, log = () => {}, now = () => new Date(), startHour = 4,
} = {}) {
  const FLAG = db.t('event_flag');
  const RESP = db.t('event_response');
  const stamp = () => now().toISOString();

  function mem() {
    const m = memory();
    if (!m) throw new Error('Kalendář nelze otevřít: klaus.db není k dispozici');
    return m;
  }

  /* ---- klaus_memory's events (read only) --------------------------------- */

  /** Every event, soonest first (the month needs them all for spans and the months list). */
  function allRows() {
    return mem().prepare(`SELECT ${COLS} FROM calendar_event ORDER BY starts_at`).all();
  }

  /** Events that touch [from, to) — ISO strings or Dates. */
  function rangeRows(from, to) {
    const f = from instanceof Date ? from.toISOString() : String(from);
    const t = to instanceof Date ? to.toISOString() : String(to);
    return mem().prepare(
      `SELECT ${COLS}, external_uid FROM calendar_event
        WHERE starts_at < ? AND COALESCE(ends_at, starts_at) >= ?
        ORDER BY starts_at`,
    ).all(t, f);
  }

  function rowsById(ids) {
    const out = new Map();
    if (!ids.length) return out;
    const m = mem();
    const st = m.prepare('SELECT event_id, title, starts_at, ends_at, source FROM calendar_event WHERE event_id = ?');
    for (const id of ids) { const r = st.get(id); if (r) out.set(id, r); }
    return out;
  }

  /** The calendar event itself (read only), or null. */
  function eventById(id) {
    if (!EVENT_ID_RE.test(String(id || ''))) return null;
    return mem().prepare('SELECT event_id, title, starts_at, ends_at, source FROM calendar_event WHERE event_id = ?').get(id) || null;
  }

  /** How many events each source holds, all time — "osobní · 41". */
  function sources() {
    return mem().prepare('SELECT source, COUNT(*) AS n FROM calendar_event GROUP BY source').all()
      .map((r) => ({ source: r.source, count: Number(r.n) || 0 }));
  }

  /* ---- unsure events (Kacey 1: eventflags.js) ----------------------------- */

  /** event_id -> note for every unsure event. Cheap: a handful of rows. */
  function tentativeMap() {
    const out = new Map();
    for (const r of db.all(`SELECT event_id, note FROM ${FLAG} WHERE tentative = 1`)) out.set(r.event_id, r.note || '');
    return out;
  }

  /** Mark an event unsure (with an optional note) or settle it. Throws on an unknown id. */
  function setTentative(id, tentative, note = '') {
    const ev = eventById(id);
    if (!ev) throw new Error(`událost "${id}" v kalendáři není`);
    if (tentative) {
      db.run(
        `INSERT INTO ${FLAG} (event_id, tentative, note, updated_at) VALUES (?, 1, ?, ?)
           ON CONFLICT(event_id) DO UPDATE SET tentative = 1, note = excluded.note, updated_at = excluded.updated_at`,
        id, String(note || '').slice(0, 300), stamp(),
      );
    } else {
      db.run(`DELETE FROM ${FLAG} WHERE event_id = ?`, id);
    }
    return ev;
  }

  /** Forget a flag — the event was deleted. Never throws. */
  function dropFlag(id) {
    try { db.run(`DELETE FROM ${FLAG} WHERE event_id = ?`, String(id)); } catch { /* nothing to drop */ }
  }

  /** Every unsure event that still exists, soonest first. */
  function listTentative() {
    const flags = db.all(`SELECT event_id, note FROM ${FLAG} WHERE tentative = 1`);
    const evs = rowsById(flags.map((f) => f.event_id));
    return flags.filter((f) => evs.has(f.event_id))
      .map((f) => ({ ...evs.get(f.event_id), note: f.note }))
      .sort((a, b) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : 0));
  }

  /* ---- invitation answers (Kacey 1: calsync.js) --------------------------- */

  /** event_id -> status, from the last sync. */
  function responseMap() {
    const out = new Map();
    for (const r of db.all(`SELECT event_id, status FROM ${RESP}`)) out.set(r.event_id, r.status);
    return out;
  }

  /**
   * Replace the answers with what this sync saw. `responses` null or not an
   * object means the tool could not read them at all: the old answers stay
   * rather than every "?" vanishing on a hiccup. Returns how many were
   * stored, or null when nothing changed.
   */
  function storeResponses(responses) {
    if (!responses || typeof responses !== 'object' || Array.isArray(responses)) return null;
    const at = stamp();
    return db.transaction(() => {
      db.run(`DELETE FROM ${RESP}`);
      const ins = db.prepare(`INSERT INTO ${RESP} (event_id, status, synced_at) VALUES (?, ?, ?)`);
      let n = 0;
      for (const [id, status] of Object.entries(responses)) {
        if (EVENT_ID_RE.test(id) && STATUSES.includes(status)) { ins.run(id, status, at); n++; }
      }
      return n;
    });
  }

  /** Forget an answer — the event was deleted. Never throws. */
  function dropResponse(id) {
    try { db.run(`DELETE FROM ${RESP} WHERE event_id = ?`, String(id)); } catch { /* nothing to drop */ }
  }

  /**
   * Open invitations that have not ended yet, soonest first — what "2
   * pozvánky čekají na odpověď" counts and what Kacey reads out. An event
   * deleted in Google drops out (no row in klaus_memory any more).
   */
  function listOpen({ at = now(), limit = 50 } = {}) {
    const from = at.toISOString();
    if (preview) {
      return sampleRows(from.slice(0, 7), stamp())
        .filter((r) => OPEN_ANSWERS.includes(r.response) && (r.ends_at || r.starts_at) >= from)
        .slice(0, limit)
        .map((r) => ({ event_id: r.event_id, title: r.title, starts_at: r.starts_at, ends_at: r.ends_at, source: r.source, status: r.response }));
    }
    const open = db.all(`SELECT event_id, status FROM ${RESP} WHERE status IN ('needsAction','tentative')`);
    const evs = rowsById(open.map((r) => r.event_id));
    return open
      .filter((r) => evs.has(r.event_id) && (evs.get(r.event_id).ends_at || evs.get(r.event_id).starts_at) >= from)
      .map((r) => ({ ...evs.get(r.event_id), status: r.status }))
      .sort((a, b) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : 0))
      .slice(0, limit);
  }

  /* ---- the sync ------------------------------------------------------------- */

  let running = null;        // { by, started_at, promise } while a sync runs

  /** The last run, and whether one is going: what the calendar page shows. */
  function syncState() {
    return {
      last: kv.get('sync', null),
      running: running ? { by: running.by, started_at: running.started_at } : null,
    };
  }

  function push() {
    try { onSync(syncState()); } catch (err) { log(`calendar_sync nešlo rozeslat: ${err.message}`); }
  }

  /**
   * Sync every calendar now. `by` is 'night' or 'user'. One at a time: a
   * press while the night's sync runs joins it rather than starting a
   * second. `opts.tool` stands in for the Python process (the tests).
   */
  function runSync(by = 'user', opts = {}) {
    if (running) return running.promise;
    const started = stamp();
    const tool = opts.tool || (preview ? pretend : runTool);
    const promise = Promise.resolve().then(tool).catch((err) => ({ ok: false, error: err.message })).then((r) => {
      const ok = !!(r && r.ok);
      if (ok && !preview) {
        try {
          const n = storeResponses(r.responses);
          if (n === null) log('synchronizace nepřečetla odpovědi na pozvánky; platí předchozí');
          else if (n === 0) log('v této synchronizaci žádné odpovědi na pozvánky (předává klaus_memory responseStatus?)');
        } catch (err) { log(`odpovědi neuloženy: ${err.message}`); }
      }
      let invites = 0;
      try { invites = listOpen({ limit: 1000 }).length; } catch (err) { log(`otevřené pozvánky nespočítány: ${err.message}`); }
      // After a failure the page says which sync the calendar still shows.
      const prev = kv.get('sync', null);
      const at = stamp();
      const last = {
        at, started_at: started, by, ok,
        last_ok_at: ok ? at : (prev ? (prev.ok ? prev.at : prev.last_ok_at) : null) || null,
        events: ok && Number.isFinite(r.events) ? r.events : null,
        invites,
        error: ok ? null : String((r && r.error) || '').slice(0, 300),
        error_cs: ok ? null : humanError(r && r.error),
      };
      kv.set('sync', last);
      log(`${by}: ${ok ? `ok${last.events != null ? `, ${last.events} událostí` : ''}, ${invites} pozvánek bez odpovědi` : 'SELHALO ' + last.error}`);
      return last;
    }).finally(() => { running = null; push(); });
    running = { by, started_at: started, promise };
    push();
    return promise;
  }

  /** A preview starts as if last night's sync had run at 03:12. */
  function seedPreview() {
    if (!preview || kv.get('sync', null)) return false;
    const at = now();
    if (at.getHours() < 4) at.setDate(at.getDate() - 1);
    at.setHours(3, 12, 0, 0);
    let invites = 0;
    try { invites = listOpen({ limit: 1000 }).length; } catch { /* none */ }
    kv.set('sync', {
      at: at.toISOString(), started_at: new Date(at.getTime() - 9000).toISOString(), by: 'night', ok: true,
      events: 214, invites, error: null, error_cs: null,
    });
    return true;
  }

  /* ---- what the calendar draws ------------------------------------------------ */

  const today = () => cd.logicalDayOf(now().toISOString());

  function safe(what, fn, fallback) {
    try { return fn(); } catch (err) { log(`${what}: ${err.message}`); return fallback; }
  }

  /** The month payload of GET /api/calendar (without routine and sync). */
  function month(m) {
    const t = today();
    const want = /^\d{4}-\d{2}$/.test(String(m || '')) ? String(m) : t.slice(0, 7);
    const rows = allRows();
    // A preview shows sample invitations; the real app never has these.
    if (preview) {
      rows.push(...sampleRows(want, stamp()));
      rows.sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
    }
    return buildMonth({
      rows, month: want, today: t,
      unsure: safe('nejisté události nečitelné', tentativeMap, new Map()),
      answers: safe('odpovědi na pozvánky nečitelné', responseMap, new Map()),
    });
  }

  /** One logical date's events, decorated like the month's. */
  function day(date) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : today();
    // Two days either side: an event's first logical day can be the day before its start.
    const [y, mo, dd] = d.split('-').map(Number);
    const from = new Date(y, mo - 1, dd - 2), to = new Date(y, mo - 1, dd + 3);
    const rows = rangeRows(from, to);
    if (preview) rows.push(...sampleRows(d.slice(0, 7), stamp()).filter((r) => r.starts_at.slice(0, 10) >= from.toISOString().slice(0, 10)));
    return eventsOn(rows, d, { unsure: safe('nejisté', tentativeMap, new Map()), answers: safe('odpovědi', responseMap, new Map()) })
      .sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
  }

  /** Events touching [from, to), each with tentative / response. */
  function range(from, to) {
    const unsure = safe('nejisté', tentativeMap, new Map());
    const answers = safe('odpovědi', responseMap, new Map());
    return rangeRows(from, to).map((r) => decorate(r, { unsure, answers }));
  }

  /** The next timed (not all-day) event from `at` on, within `horizonDays`. */
  function nextUp({ at = now(), horizonDays = 2 } = {}) {
    const limit = at.getTime() + horizonDays * 86400000;
    for (const e of range(at, new Date(limit))) {
      if (!e.starts_at || cd.isAllDay(e.starts_at, e.ends_at)) continue;
      const t = new Date(e.starts_at);
      if (isNaN(t) || t < at || t.getTime() > limit) continue;
      return { at: t.toISOString(), title: e.title || '(bez názvu)', event_id: e.event_id, source: e.source, tentative: e.tentative, response: e.response };
    }
    return null;
  }

  /* ---- writes through klaus_memory -------------------------------------------- */

  /** fields: { title?, starts_at?, ends_at? (null clears), sensitivity? } → { ok, ... } */
  async function update(id, fields = {}) {
    if (!EVENT_ID_RE.test(String(id || ''))) return { ok: false, status: 400, error: 'neplatné event_id' };
    const payload = { action: 'update', event_id: id };
    for (const key of ['title', 'starts_at', 'sensitivity']) {
      if (typeof fields[key] === 'string' && fields[key].trim()) payload[key] = fields[key].trim();
    }
    // ends_at is tri-state: absent = keep, null = clear the end time.
    if ('ends_at' in fields) payload.ends_at = fields.ends_at === null ? null : String(fields.ends_at);
    if (Object.keys(payload).length <= 2) return { ok: false, status: 400, error: 'nic ke změně' };
    const r = await write(payload);
    log(`úprava ${id}: ${r.ok ? 'ok' : 'SELHALO ' + r.error}`);
    return r;
  }

  async function remove(id) {
    if (!EVENT_ID_RE.test(String(id || ''))) return { ok: false, status: 400, error: 'neplatné event_id' };
    const r = await write({ action: 'delete', event_id: id });
    log(`smazání ${id}: ${r.ok ? 'ok' : 'SELHALO ' + r.error}`);
    if (r.ok) { dropFlag(id); dropResponse(id); }
    return r;
  }

  return {
    today, allRows, rangeRows, eventById, sources,
    tentativeMap, setTentative, dropFlag, listTentative,
    responseMap, storeResponses, dropResponse, listOpen,
    syncState, runSync, seedPreview,
    month, day, range, nextUp,
    update, remove,
  };
}
