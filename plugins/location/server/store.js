/* location — what is kept: places, transfers, reminders, events' places, phones (tables), the state now,
   tonight's proposal and the alerts waiting for the phone (kv, each overwritten). */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { MAX_POINTS, MAX_STROKES } from '../shared/geo.js';

export const POINT_M = 100;
export const BRUSH_M = 50;
/** A calendar event's id (klaus_memory's); a repeating event has one per occurrence. */
export const EVENT_ID = /^ev_[A-Za-z0-9_-]{4,64}$/;

const id = (p) => `${p}_${randomUUID().slice(0, 13)}`;
const isoTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'není čas').transform((v) => new Date(v).toISOString());
const latLon = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]);

const Place = z.object({
  name: z.string().trim().min(1, 'lokace potřebuje název').max(60),
  is_world: z.boolean().default(false),
  city: z.string().trim().max(60).nullable().default(null),
  parent_id: z.string().nullable().default(null),
  shape: z.enum(['point', 'brush']).nullable().default(null),
  points: z.array(z.union([latLon, z.array(latLon).min(1)])).max(MAX_STROKES, 'moc tahů štětcem').nullable().default(null),
  radius_m: z.number().int().min(20).max(5000).nullable().default(null),
  until: isoTime.nullable().default(null),
}).superRefine((p, c) => {
  const strokes = (p.points || []).filter((x) => Array.isArray(x[0]));
  if (p.shape === 'point' && (p.points?.length !== 1 || strokes.length)) c.addIssue({ code: 'custom', message: 'bod má mít právě jednu polohu' });
  if (p.shape === 'brush') {
    if (!p.points?.length) c.addIssue({ code: 'custom', message: 'štětec nic nenakreslil' });
    else if (strokes.length !== p.points.length) c.addIssue({ code: 'custom', message: 'štětec má mít seznam tahů' });
    else if (strokes.reduce((n, s) => n + s.length, 0) > MAX_POINTS) c.addIssue({ code: 'custom', message: 'nakreslená hranice je moc složitá' });
  }
});

const Transfer = z.object({
  level: z.enum(['day', 'world']).default('day'),
  from_id: z.string().nullable().default(null),
  to_id: z.string(),
  planned_start: isoTime,
  planned_end: isoTime,
  note: z.string().trim().max(200).default(''),
}).refine((t) => t.planned_end > t.planned_start, 'konec přesunu musí být po začátku')
  .refine((t) => t.from_id !== t.to_id, 'přesun končí tam, kde začíná');

const Reminder = z.object({
  place_id: z.string(), moment: z.enum(['leave', 'arrive']), text: z.string().trim().max(200).default(''), repeats: z.boolean().default(false),
  task_id: z.string().min(1).max(100).nullable().default(null),
}).refine((r) => r.text || r.task_id, 'upozornění potřebuje text nebo úkol');

export function makeStore({ db, kv, now }) {
  const T = { place: db.t('place'), transfer: db.t('transfer'), reminder: db.t('reminder'), device: db.t('device'), event: db.t('event_place') };
  const stamp = () => new Date(now()).toISOString();
  const outPlace = (r) => r && { ...r, is_world: !!r.is_world, points: r.points ? JSON.parse(r.points) : null };

  const places = () => db.all(`SELECT * FROM ${T.place} ORDER BY is_world DESC, name`).map(outPlace);
  const place = (pid) => outPlace(db.get(`SELECT * FROM ${T.place} WHERE place_id = ?`, pid)) || null;
  const mustPlace = (pid) => { const p = place(pid); if (!p) throw new Error(`lokace „${pid}“ neexistuje`); return p; };

  function savePlace(raw, pid = null) {
    const p = Place.parse({ ...(pid ? mustPlace(pid) : {}), ...raw });
    if (p.parent_id && (p.is_world || p.parent_id === pid || !mustPlace(p.parent_id).is_world)) throw new Error('nadřazená může být jen světová lokace');
    if (!p.shape) p.points = p.radius_m = null;
    else p.radius_m = p.radius_m || (p.shape === 'brush' ? BRUSH_M : POINT_M);
    const row = [p.name, p.is_world ? 1 : 0, p.city, p.parent_id, p.shape, p.points && JSON.stringify(p.points), p.radius_m, p.until, stamp()];
    if (pid) db.run(`UPDATE ${T.place} SET name=?, is_world=?, city=?, parent_id=?, shape=?, points=?, radius_m=?, until=?, updated_at=? WHERE place_id=?`, ...row, pid);
    else {
      pid = id('pl');
      db.run(`INSERT INTO ${T.place} (name, is_world, city, parent_id, shape, points, radius_m, until, updated_at, place_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, ...row, pid, stamp());
    }
    return place(pid);
  }

  const transfer = (tid) => db.get(`SELECT * FROM ${T.transfer} WHERE transfer_id = ?`, tid) || null;
  /** Everything the rules still have to look at. */
  const open = () => db.all(`SELECT * FROM ${T.transfer} WHERE state IN ('planned','under_way') OR (level = 'world' AND state = 'done' AND world_at IS NULL) ORDER BY planned_start`);
  /** Transfers touching [from, to), planned or real; one still under way reaches up to now. */
  const transfers = (from, to) => db.all(
    `SELECT * FROM ${T.transfer} WHERE MIN(COALESCE(planned_start, departed_at, arrived_at), COALESCE(departed_at, planned_start, arrived_at)) < ?
       AND (state = 'under_way' OR MAX(COALESCE(planned_end, ''), COALESCE(arrived_at, ''), COALESCE(departed_at, '')) >= ?)
     ORDER BY COALESCE(planned_start, departed_at, arrived_at)`, to, from);

  function plan(raw, { origin = 'user', transfer_id = null } = {}) {
    const old = transfer_id ? transfer(transfer_id) : null;
    if (transfer_id && !old) throw new Error('přesun neexistuje');
    if (old && old.state !== 'planned') throw new Error('přesun už začal nebo skončil, plán se nedá změnit');
    const t = Transfer.parse({ ...(old || {}), ...raw });
    if (t.from_id) mustPlace(t.from_id);
    const to = mustPlace(t.to_id);
    if (t.level === 'world' && !to.is_world) throw new Error(`„${to.name}“ není světová lokace`);
    const row = [t.level, t.from_id, t.to_id, t.planned_start, t.planned_end, t.note, stamp()];
    if (old) db.run(`UPDATE ${T.transfer} SET level=?, from_id=?, to_id=?, planned_start=?, planned_end=?, note=?, updated_at=?, lead_at=NULL, due_at=NULL WHERE transfer_id=?`, ...row, transfer_id);
    else {
      transfer_id = id('tr');
      db.run(`INSERT INTO ${T.transfer} (level, from_id, to_id, planned_start, planned_end, note, updated_at, transfer_id, state, origin, created_at) VALUES (?,?,?,?,?,?,?,?, 'planned', ?, ?)`, ...row, transfer_id, origin, stamp());
    }
    return transfer(transfer_id);
  }

  /** Column names come from this plugin's own code only. */
  const patch = (tid, f) => {
    const k = Object.keys(f);
    db.run(`UPDATE ${T.transfer} SET ${k.map((x) => `${x}=?`).join(', ')}, updated_at=? WHERE transfer_id=?`, ...k.map((x) => f[x]), stamp(), tid);
  };
  /** What happened without a plan. */
  const record = (f) => db.run(
    `INSERT INTO ${T.transfer} (transfer_id, level, from_id, reached_id, departed_at, arrived_at, world_at, state, origin, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?, 'auto', ?, ?)`,
    f.transfer_id || id('tr'), f.level || 'day', f.from_id ?? null, f.reached_id ?? null, f.departed_at ?? null, f.arrived_at ?? null, f.world_at ?? null, f.state, stamp(), stamp());

  /** The first phone seen is the primary one; the owner can change it. */
  function device(did, name) {
    const first = !db.get(`SELECT 1 AS x FROM ${T.device} WHERE is_primary = 1`);
    db.run(`INSERT INTO ${T.device} (device_id, name, is_primary, seen_at) VALUES (?,?,?,?)
      ON CONFLICT(device_id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at`, did, name, first ? 1 : 0, stamp());
    return !!db.get(`SELECT is_primary FROM ${T.device} WHERE device_id = ?`, did).is_primary;
  }

  const reminders = () => db.all(`SELECT * FROM ${T.reminder} ORDER BY created_at`).map((r) => ({ ...r, repeats: !!r.repeats }));
  /** `labelOf(task_id)`: what the task is called; throws for one that does not exist. */
  function addReminder(raw, labelOf = () => null) {
    const r = Reminder.parse(raw), rid = id('rm');
    mustPlace(r.place_id);
    db.run(`INSERT INTO ${T.reminder} (reminder_id, place_id, moment, text, repeats, task_id, task_label, created_at) VALUES (?,?,?,?,?,?,?,?)`,
      rid, r.place_id, r.moment, r.text, r.repeats ? 1 : 0, r.task_id, r.task_id && labelOf(r.task_id), stamp());
    return reminders().find((x) => x.reminder_id === rid);
  }
  /** The reminders for this moment; a one-time one is used up. */
  function fire(place_id, moment) {
    const due = db.all(`SELECT * FROM ${T.reminder} WHERE place_id = ? AND moment = ? AND (repeats = 1 OR fired_at IS NULL)`, place_id, moment);
    for (const r of due) db.run(`UPDATE ${T.reminder} SET fired_at = ? WHERE reminder_id = ?`, stamp(), r.reminder_id);
    return due;
  }

  const eventPlaces = (ids = null) => db.all(`SELECT event_id, place_id FROM ${T.event}`).filter((r) => !ids || ids.includes(r.event_id));
  function setEventPlace(eid, pid) {
    if (!EVENT_ID.test(String(eid))) throw new Error('neplatné event_id');
    mustPlace(pid);
    db.run(`INSERT INTO ${T.event} (event_id, place_id, updated_at) VALUES (?,?,?)
      ON CONFLICT(event_id) DO UPDATE SET place_id = excluded.place_id, updated_at = excluded.updated_at`, eid, pid, stamp());
  }

  return {
    places, place, savePlace,
    /** Its reminders and events' places go with it, and so do plans to get there: they would lead nowhere. What happened stays. */
    removePlace(pid) {
      mustPlace(pid);
      db.transaction(() => {
        db.run(`DELETE FROM ${T.transfer} WHERE to_id = ? AND state = 'planned'`, pid);
        db.run(`DELETE FROM ${T.place} WHERE place_id = ?`, pid);
      });
    },
    transfer, open, transfers, plan, patch, record, newId: () => id('tr'),
    removeTransfer: (tid) => db.run(`DELETE FROM ${T.transfer} WHERE transfer_id = ?`, tid).changes > 0,
    reminders, addReminder, fire,
    eventPlaces, setEventPlace,
    removeEventPlace: (eid) => db.run(`DELETE FROM ${T.event} WHERE event_id = ?`, eid).changes > 0,
    removeReminder: (rid) => db.run(`DELETE FROM ${T.reminder} WHERE reminder_id = ?`, rid).changes > 0,
    device,
    devices: () => db.all(`SELECT * FROM ${T.device} ORDER BY name`).map((d) => ({ ...d, is_primary: !!d.is_primary })),
    setPrimary(did) {
      if (!db.get(`SELECT 1 AS x FROM ${T.device} WHERE device_id = ?`, did)) throw new Error('telefon neznám');
      db.run(`UPDATE ${T.device} SET is_primary = (device_id = ?)`, did);
    },
    state: () => kv.get('state', null), setState: (s) => kv.set('state', s),
    proposal: () => kv.get('proposal', null), setProposal: (p) => kv.set('proposal', p),
    alerts: () => kv.get('alerts', []), setAlerts: (a) => kv.set('alerts', a),
  };
}
