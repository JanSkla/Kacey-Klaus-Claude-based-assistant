/* =========================================================================
   calendar — the month payload (Kacey 1: server.js GET /api/calendar, and
   calsync.js responseOf / sampleRows).

   Pure: rows from klaus_memory's calendar_event in, what the calendar view
   draws out. Day boundaries follow the logical day (04:00): an event at
   01:30 belongs to the previous date. An event is resolved once to the
   range of days it covers, so a two-week holiday shows on every day of it.
   ========================================================================= */

import { days as cd } from './corelib.js';

export const STATUSES = ['needsAction', 'tentative', 'accepted', 'declined'];
/** Answers that leave the event open — drawn with a "?". */
export const OPEN_ANSWERS = ['needsAction', 'tentative'];
export const EVENT_ID_RE = /^ev_[A-Za-z0-9_-]{4,64}$/;

/** Every 'YYYY-MM' from a to b inclusive. Capped: a corrupt far-future row
    must not turn into an unbounded loop. */
export function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [ey, em] = b.split('-').map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/* source_meta is free-form JSON written by whatever produced the event, so it
   is parsed defensively and only sent when it actually holds something. */
export function parseSourceMeta(raw) {
  if (!raw) return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.keys(value).length ? value : null;
}

/* Google's own field, if klaus_memory kept it in source_meta: the attendee
   marked `self`, or a flat response_status. */
function fromMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const flat = meta.response_status || meta.responseStatus;
  if (STATUSES.includes(flat)) return flat;
  const self = Array.isArray(meta.attendees) ? meta.attendees.find((a) => a && a.self) : null;
  return self && STATUSES.includes(self.responseStatus) ? self.responseStatus : null;
}

/** The owner's answer to this event, or null when it is not an invitation. */
export function responseOf(eventId, meta, map) {
  return (map && map.get(eventId)) || fromMeta(meta) || null;
}

/** One row as the calendar draws it on `date` (span = which slice of a multi-day event). */
export function decorate(row, { unsure = new Map(), answers = new Map(), range = null, date = null } = {}) {
  const meta = parseSourceMeta(row.source_meta);
  const out = {
    ...row,
    source_meta: meta,
    // needsAction · tentative · accepted · declined, or null: not an invitation.
    response: row.response || responseOf(row.event_id, meta, answers),
    tentative: unsure.has(row.event_id),
    tentative_note: unsure.get(row.event_id) || '',
  };
  if (range && date) {
    const count = cd.dayIndex(range.last) - cd.dayIndex(range.first) + 1;
    const index = cd.dayIndex(date) - cd.dayIndex(range.first) + 1;
    out.all_day = range.allDay;
    // Which slice of the event this day is, so the row can say so.
    out.span = { index, count, first: index === 1, last: index === count };
  }
  return out;
}

/**
 * The month payload. rows: calendar_event rows sorted by starts_at;
 * unsure: Map event_id -> note; answers: Map event_id -> status.
 * → { today, month, monthEvents, total, monthsWithEvents, days: [{ date, events }] }
 */
export function buildMonth({ rows, month, today, unsure = new Map(), answers = new Map() }) {
  const spans = [];
  const byMonth = new Map();
  for (const r of rows) {
    const range = cd.dayRangeOf(r);
    if (!range) continue;
    spans.push({ row: r, range });
    // A spanning event counts once in every month it touches.
    for (const m of monthsBetween(range.first.slice(0, 7), range.last.slice(0, 7))) byMonth.set(m, (byMonth.get(m) || 0) + 1);
  }

  // Every day of the requested month, so the view reads as a month even where nothing is booked.
  const [y, mo] = month.split('-').map(Number);
  const dayCount = new Date(y, mo, 0).getDate();
  const days = [];
  for (let d = 1; d <= dayCount; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const events = [];
    for (const s of spans) {
      // 'YYYY-MM-DD' compares lexicographically the same as chronologically.
      if (date < s.range.first || date > s.range.last) continue;
      events.push(decorate(s.row, { unsure, answers, range: s.range, date }));
    }
    days.push({ date, events });
  }

  // Which months hold anything — the UI jumps straight to a populated month.
  const monthsWithEvents = [...byMonth.entries()]
    .map(([m, count]) => ({ month: m, count }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));

  return { today, month, monthEvents: byMonth.get(month) || 0, total: rows.length, monthsWithEvents, days };
}

/** The events of one logical date, decorated like the month's. */
export function eventsOn(rows, date, { unsure, answers } = {}) {
  const out = [];
  for (const r of rows) {
    const range = cd.dayRangeOf(r);
    if (!range || date < range.first || date > range.last) continue;
    out.push(decorate(r, { unsure, answers, range, date }));
  }
  return out;
}

/* ---- the preview's sample invitations ----------------------------------- */

function iso(date, hm) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi).toISOString();
}

/**
 * Work-calendar rows for a preview, like the owner's: the morning "PU4
 * Testing" every weekday, still unanswered; "PU4 - UiTesting sync" on Tuesday
 * and Thursday, accepted; one "Retro Q4" answered Možná. Each carries its
 * `response` directly. Only a preview (config.PREVIEW) ever shows them.
 */
export function sampleRows(month, at = new Date().toISOString()) {
  const [y, mo] = month.split('-').map(Number);
  const count = new Date(y, mo, 0).getDate();
  const rows = [];
  const base = { origin: 'sync', sync_state: 'synced', sensitivity: null, sync_error: null, source: 'práce', source_meta: null, updated_at: at };
  let retro = false;
  for (let d = 1; d <= count; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const dow = new Date(y, mo - 1, d).getDay();
    if (dow === 0 || dow === 6) continue;
    rows.push({ ...base, event_id: `ev_sample_pu4t_${d}`, title: 'PU4 Testing', starts_at: iso(date, '08:30'), ends_at: iso(date, '09:00'), response: 'needsAction' });
    if (dow === 2 || dow === 4) {
      rows.push({ ...base, event_id: `ev_sample_pu4s_${d}`, title: 'PU4 - UiTesting sync', starts_at: iso(date, '10:00'), ends_at: iso(date, '10:30'), response: 'accepted' });
    }
    if (dow === 3 && !retro && d >= 15) {
      retro = true;
      rows.push({ ...base, event_id: `ev_sample_retro_${d}`, title: 'Retro Q4', starts_at: iso(date, '14:00'), ends_at: iso(date, '15:00'), response: 'tentative' });
    }
  }
  return rows;
}
