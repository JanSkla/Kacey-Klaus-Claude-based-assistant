/* =========================================================================
   WHERE THE OWNER IS — the rules, and nothing else. No database, no clock, no
   network: what comes in is a position or a time, what goes out is the new
   state and what happened. docs/redesign/LOKACE-NAVRH.md says who decided what.
   ========================================================================= */

export const MIN = 60000;
export const MAX_ACCURACY_M = 200;   // a worse position says nothing about a 100 m circle
export const CONFIRM = 2;            // one stray position neither leaves nor arrives
export const LOOP_MIN = 10;          // out and back within this is not a trip
export const EARLY_MIN = 60;         // leaving this much before the plan still is the plan
export const LATE_MIN = 60;          // and this long after its end; then it did not happen

export const EMPTY = { tag: 'unknown', place_id: null, since: null, world_id: null, transfer_id: null, out: null, in: null, last: null };

const ms = (v) => (v ? Date.parse(v) : NaN);
const iso = (t) => new Date(t).toISOString();

/** Metres between two [lat, lon]. */
export function distance(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b[0] - a[0]) * r) / 2) ** 2
    + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Metres from `p` to the nearest part of a stroke; flat maths are exact enough at this size. */
function toStroke(p, pts) {
  let best = Infinity;
  const kx = Math.cos((p[0] * Math.PI) / 180) * 111320, ky = 110540;
  const xy = pts.map((q) => [(q[1] - p[1]) * kx, (q[0] - p[0]) * ky]);
  if (xy.length === 1) return distance(p, pts[0]);
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1], dx = xy[i][0] - ax, dy = xy[i][1] - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** How far outside a place's border (negative = inside); Infinity for a place without borders. */
export function margin(p, place) {
  if (!place || !place.shape || !place.points || !place.points.length) return Infinity;
  return toStroke(p, place.points) - place.radius_m;
}

/** The place `p` lies in; where two overlap, the one it is deeper in. */
export function placeAt(p, places) {
  let best = null, m = 0;
  for (const pl of places) {
    const d = margin(p, pl);
    if (d <= 0 && (!best || d < m)) { best = pl; m = d; }
  }
  return best;
}

function planFor(transfers, from, at) {
  return transfers
    .filter((t) => t.state === 'planned' && t.planned_start && (t.from_id === from || !t.from_id)
      && at >= ms(t.planned_start) - EARLY_MIN * MIN && at <= ms(t.planned_end || t.planned_start) + LATE_MIN * MIN)
    .sort((a, b) => Math.abs(ms(a.planned_start) - at) - Math.abs(ms(b.planned_start) - at))[0] || null;
}

/**
 * One position. fix = { lat, lon, accuracy, at }. Effects: `depart`
 * { transfer_id | null, from, at }, `arrive` { transfer_id | null, to, at },
 * `drop` { transfer_id } (out and straight back), `located` { to, at } (the first time).
 * `newId()` names a transfer nobody planned.
 */
export function onFix(prev, fix, { places, transfers, newId }) {
  const at = ms(fix.at);
  const s = { ...EMPTY, ...prev };
  if (!Number.isFinite(at) || !(fix.accuracy <= MAX_ACCURACY_M) || (s.last && at <= ms(s.last.at))) return { state: prev, effects: [] };
  const effects = [];
  const p = [fix.lat, fix.lon];
  s.last = { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, at: iso(at) };
  const here = placeAt(p, places);
  const cur = s.tag === 'place' ? places.find((x) => x.place_id === s.place_id) || null : null;

  if (s.tag === 'unknown' || (s.tag === 'place' && !cur)) {
    // Nothing known to leave: take what is seen. Outside of everything it is not a trip from anywhere.
    s.out = s.in = s.transfer_id = null;
    s.since = iso(at);
    s.tag = here ? 'place' : 'away';
    s.place_id = here ? here.place_id : null;
    if (here) effects.push({ type: 'located', to: here.place_id, at: iso(at) });
    return { state: s, effects };
  }

  if (cur) {
    const other = here && here.place_id !== cur.place_id && margin(p, cur) > 0;
    const outside = other || margin(p, cur) > Math.min(fix.accuracy || 0, 100);
    if (!outside) { s.out = s.in = null; return { state: s, effects }; }
    s.out = s.out ? { at: s.out.at, n: s.out.n + 1 } : { at: iso(at), n: 1 };
    if (s.out.n >= CONFIRM) {
      const plan = planFor(transfers, cur.place_id, ms(s.out.at));
      s.transfer_id = plan ? plan.transfer_id : newId();
      effects.push({ type: 'depart', transfer_id: s.transfer_id, planned: !!plan, from: cur.place_id, at: s.out.at });
      s.tag = 'on_way'; s.place_id = null; s.since = s.out.at; s.out = null;
    }
  }

  if (here && (!cur || here.place_id !== cur.place_id)) {
    s.in = s.in && s.in.place_id === here.place_id ? { ...s.in, n: s.in.n + 1 } : { place_id: here.place_id, at: iso(at), n: 1 };
    if (s.tag !== 'place' && s.in.n >= CONFIRM) {
      const t = transfers.find((x) => x.transfer_id === s.transfer_id);
      const loop = s.tag === 'on_way' && t && t.origin === 'auto' && t.from_id === here.place_id && ms(s.in.at) - ms(t.departed_at) < LOOP_MIN * MIN;
      effects.push(loop ? { type: 'drop', transfer_id: s.transfer_id, to: here.place_id }
        : { type: 'arrive', transfer_id: s.transfer_id, to: here.place_id, at: s.in.at });
      s.tag = 'place'; s.place_id = here.place_id; s.since = s.in.at; s.transfer_id = null; s.in = null;
    }
  } else s.in = null;
  return { state: s, effects };
}

/**
 * The time alone. Effects: `lead` / `due` { transfer_id }, `missed` { transfer_id },
 * `world` { transfer_id, to } (a planned change of the world location is due), `away` { transfer_id, keep }.
 */
export function onTime(prev, now, { transfers, leadMin = 10, awayAfterMin = 120 }) {
  const s = { ...EMPTY, ...prev };
  const effects = [];
  for (const t of transfers) {
    const start = ms(t.planned_start), end = ms(t.planned_end || t.planned_start);
    if (t.level === 'world' && t.to_id && !t.world_at && t.state !== 'missed' && end <= now) {
      effects.push({ type: 'world', transfer_id: t.transfer_id, to: t.to_id });
      s.world_id = t.to_id;
    }
    if (t.state !== 'planned' || !Number.isFinite(start)) continue;
    if (now > end + LATE_MIN * MIN) { effects.push({ type: 'missed', transfer_id: t.transfer_id }); continue; }
    if (s.tag !== 'place' || (t.from_id && t.from_id !== s.place_id) || s.out) continue;
    if (now >= start) { if (!t.due_at && now <= end) effects.push({ type: 'due', transfer_id: t.transfer_id }); }
    else if (leadMin > 0 && !t.lead_at && now >= start - leadMin * MIN) effects.push({ type: 'lead', transfer_id: t.transfer_id });
  }
  if (s.tag === 'on_way') {
    const t = transfers.find((x) => x.transfer_id === s.transfer_id);
    const limit = Math.max(ms(s.since) + awayAfterMin * MIN, t && t.planned_end ? ms(t.planned_end) : 0);
    if (now >= limit) {
      // A late planned trip still ends its plan on arrival; an unplanned one is over here.
      const keep = !!(t && t.planned_end);
      effects.push({ type: 'away', transfer_id: s.transfer_id, keep });
      s.tag = 'away'; s.since = iso(now);
      if (!keep) s.transfer_id = null;
    }
  }
  return { state: s, effects };
}

/**
 * The evening question: does the owner sleep somewhere else tonight? null, or
 * { nearest_id | null } — another world location is nearer than the current one,
 * or the current one is further than `farKm`.
 */
export function worldProposal(state, now, { places, transfers, farKm = 30 }) {
  const last = state && state.last;
  if (!last || now - ms(last.at) > 3 * 60 * MIN) return null;
  if (transfers.some((t) => t.level === 'world' && !t.world_at && (t.state === 'planned' || t.state === 'under_way') && ms(t.planned_start) - now < 12 * 60 * MIN)) return null;
  const p = [last.lat, last.lon];
  const far = (pl) => Math.max(0, margin(p, pl));
  const mine = places.find((x) => x.place_id === state.world_id);
  const dMine = mine ? far(mine) : Infinity;
  if (dMine === 0) return null;
  let near = null, d = Infinity;
  for (const pl of places) if (pl.is_world && pl !== mine && far(pl) < d) { near = pl; d = far(pl); }
  if (near && d < dMine && (mine || d <= farKm * 1000)) return { nearest_id: near.place_id };
  return mine && Number.isFinite(dMine) && dMine > farKm * 1000 ? { nearest_id: null } : null;
}
