/* =========================================================================
   location — server entry. docs/redesign/LOKACE-NAVRH.md is the brief.

   - POST /api/location: the phone's positions, with the same key as its
     notifications; the answer carries `alerts` to ring, `next_at` (when to ask
     again although nobody moved) and nothing about places;
   - /p/location/*: the state, places, transfers, reminders, events' places,
     phones and the map's tiles (the pages);
   - every 30 s the time alone: "za 10 minut vyraz", "měl bys vyrazit", na cestě ->
     mimo známou lokaci, the evening proposal; at 04:00 an unanswered one = unknown;
   - location.v1, event location.changed and frame location_seen (the phone has
     reported, an open map reads the state again) never carry coordinates.
   ========================================================================= */

import express from 'express';
import { z } from 'zod';

import { EMPTY, margin, nextAt, nextClock, onFix, onTime, settleAt, worldProposal } from '../shared/engine.js';
import { STALE_MS } from '../shared/words.js';
import { EVENT_ID, POINT_M, makeStore } from './store.js';
import { SOURCE, makeTiles } from './tiles.js';
import { defineTools } from './tools.js';

const ALERT_KEEP_MS = 60 * 60000;   // an alert the phone has not fetched by then is stale
const ASK_FOR_MIN = 180;            // the evening question is asked within this long
const Report = z.object({
  device: z.string().min(1).max(80),
  name: z.string().max(80).default('Telefon'),
  fixes: z.array(z.object({
    lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), accuracy: z.number().min(0), at: z.union([z.string(), z.number()]),
  })).max(500).default([]),
  got: z.array(z.string()).max(100).default([]),   // alerts already rung
});

export async function start(ctx) {
  const clock = () => +ctx.clock.now();
  const nowIso = () => new Date(clock()).toISOString();
  const store = makeStore({ db: ctx.db, kv: ctx.kv, now: clock });
  const on = () => ctx.settings.get('enabled') === true;
  const nameOf = (pid) => (pid && store.place(pid)?.name) || null;
  const state = () => ({ ...EMPTY, ...store.state() });

  const freshAlerts = () => store.alerts().filter((a) => clock() - Date.parse(a.at) < ALERT_KEEP_MS);
  function alert(id, title, text) {
    store.setAlerts([...freshAlerts().filter((a) => a.id !== id), { id, title, text, at: nowIso() }].slice(-20));
    ctx.frames.broadcast({ type: 'location_alert', id, title, text });
  }

  /** The task a reminder points at: null = deleted, undefined = the tasks plugin is off. */
  function taskOf(tid) {
    if (!ctx.services.has('tasks.v1')) return undefined;
    try { return ctx.services.use('tasks.v1').get(tid) || null; } catch { return undefined; }
  }
  const labelOf = (tid) => {
    const t = taskOf(tid);
    if (t === null) throw new Error('takový úkol není');
    return t ? t.label : null;
  };
  /** A finished task needs no reminder, and a deleted one takes its reminder along. */
  function remind(pid, moment, title) {
    for (const r of store.fire(pid, moment)) {
      const t = r.task_id ? taskOf(r.task_id) : undefined;
      if (t === null) { store.removeReminder(r.reminder_id); continue; }
      if (t && t.done) continue;
      const label = t ? t.label : r.task_label;
      alert(r.reminder_id, title, [...new Set([label, r.text])].filter(Boolean).join(': ') || 'Máš tu úkol.');
    }
  }

  /** What a page or a tool may know: names, not coordinates. */
  function view() {
    const s = state(), p = store.proposal();
    const ref = (pid) => (pid && nameOf(pid) ? { place_id: pid, name: nameOf(pid) } : null);
    return {
      enabled: on(), tag: s.tag, since: s.since, place: ref(s.place_id), world: ref(s.world_id),
      transfer: s.transfer_id ? store.transfer(s.transfer_id) : null, seen_at: s.last?.at || null,
      proposal: p && p.open ? { at: p.at, nearest: ref(p.nearest_id) } : null,
    };
  }
  const changed = (origin) => {
    const v = view();
    ctx.events.emit('location.changed', { tag: v.tag, place: v.place, world: v.world, proposal: v.proposal, origin });
  };

  /** `write`: nothing planned it, so the change gets its own record for the calendar. */
  function setWorld(pid, { write = false } = {}) {
    const was = state().world_id;
    store.setState({ ...state(), world_id: pid });
    if (write && was !== pid) store.record({ level: 'world', from_id: was && store.place(was) ? was : null, reached_id: pid, arrived_at: nowIso(), world_at: nowIso(), state: 'done' });
    const p = store.proposal();
    if (p && p.open) store.setProposal({ ...p, open: false });
  }

  function apply(effects) {
    for (const e of effects) {
      const t = e.transfer_id ? store.transfer(e.transfer_id) : null;
      const way = t && `${nameOf(t.from_id) ? `${nameOf(t.from_id)} → ` : ''}${nameOf(t.to_id) || '?'}`;
      if (e.type === 'depart') {
        if (t) store.patch(t.transfer_id, { departed_at: e.at, state: 'under_way', from_id: e.from });
        else store.record({ transfer_id: e.transfer_id, from_id: e.from, departed_at: e.at, state: 'under_way' });
        remind(e.from, 'leave', `Odcházíš: ${nameOf(e.from)}`);
      } else if (e.type === 'arrive') {
        if (t) store.patch(t.transfer_id, { arrived_at: e.at, reached_id: e.to, state: 'done' });
        else store.record({ reached_id: e.to, arrived_at: e.at, state: 'done' });
        if (t && t.level === 'world' && t.to_id === e.to && !t.world_at) { store.patch(t.transfer_id, { world_at: nowIso() }); setWorld(e.to); }
        remind(e.to, 'arrive', `Jsi tu: ${nameOf(e.to)}`);
      } else if (e.type === 'drop') store.removeTransfer(e.transfer_id);
      else if (e.type === 'away') { if (t && !e.keep) store.patch(t.transfer_id, { state: 'done' }); }
      else if (e.type === 'missed') store.patch(e.transfer_id, { state: 'missed' });
      else if (e.type === 'world') { store.patch(e.transfer_id, { world_at: nowIso() }); setWorld(e.to); }
      else if (e.type === 'lead') {
        store.patch(e.transfer_id, { lead_at: nowIso() });
        alert(`${e.transfer_id}:lead`, way, `Za ${Math.max(1, Math.round((Date.parse(t.planned_start) - clock()) / 60000))} min vyraz.`);
      } else if (e.type === 'due') { store.patch(e.transfer_id, { due_at: nowIso() }); alert(`${e.transfer_id}:due`, way, 'Měl bys vyrazit.'); }
    }
  }

  function report(body) {
    const b = Report.parse(body);
    const known = store.devices().length, primary = store.device(b.device, b.name);
    if (store.devices().length !== known) changed('phone');
    if (b.got.length) store.setAlerts(store.alerts().filter((a) => !b.got.includes(a.id)));
    if (!on() || !primary) return { track: false, next_at: null, alerts: [] };
    let moved = false;
    const fixes = b.fixes.map((f) => ({ ...f, at: new Date(f.at) }))
      .filter((f) => !Number.isNaN(+f.at) && +f.at <= clock() + 5 * 60000).sort((x, y) => x.at - y.at);
    for (const f of fixes) {
      const r = onFix(state(), { ...f, at: f.at.toISOString() }, { places: store.places(), transfers: store.open(), newId: store.newId });
      ctx.db.transaction(() => { store.setState(r.state); apply(r.effects); });
      moved = moved || r.effects.length > 0;
    }
    if (moved) changed('phone');
    // The phone lies still between answers: whatever the time alone brings has to be in this one.
    tick();
    ctx.frames.broadcast({ type: 'location_seen', at: nowIso() });
    return { track: true, next_at: next(), alerts: freshAlerts().map(({ id, title, text }) => ({ id, title, text })) };
  }

  /** Minutes after midnight the owner goes to sleep: the routine's own value. */
  const sleepMin = () => {
    try { return (ctx.services.has('routine.v1') && Number(ctx.services.use('routine.v1').hours().sleep)) || 1350; } catch { return 1350; }
  };

  const askMin = () => sleepMin() - ctx.settings.get('suggestBeforeSleepMin');
  function next() {
    const asked = store.proposal()?.day;
    return nextAt(clock(), {
      transfers: store.open(), leadMin: ctx.settings.get('leadMin'),
      ask: nextClock(clock(), askMin(), (d) => ctx.clock.logicalDay(d) === asked),
    });
  }

  function tick() {
    if (!on()) return;
    const now = clock(), d = new Date(now);
    const r = onTime(state(), now, { transfers: store.open(), leadMin: ctx.settings.get('leadMin'), awayAfterMin: ctx.settings.get('awayAfterMin') });
    let did = r.effects.length > 0;
    if (did) ctx.db.transaction(() => { store.setState(r.state); apply(r.effects); });

    const s = state(), asked = store.proposal(), day = ctx.clock.logicalDay(d);
    // Asked on the train, home by midnight after all: nothing left to ask.
    if (asked && asked.open && s.world_id && s.place_id === s.world_id) { store.setProposal({ ...asked, open: false }); did = true; }
    const since = d.getHours() * 60 + d.getMinutes() - askMin();
    if (((since % 1440) + 1440) % 1440 < ASK_FOR_MIN && asked?.day !== day) {
      const p = worldProposal(s, now, { places: store.places(), transfers: store.open(), farKm: ctx.settings.get('farKm') });
      if (p) {
        store.setProposal({ day, at: nowIso(), open: true, ...p });
        alert(`world:${day}`, 'Kde dnes spíš?', p.nearest_id ? `Vypadá to na: ${nameOf(p.nearest_id)}. Potvrď změnu světové lokace.` : 'Jsi daleko od své světové lokace. Potvrď změnu.');
        did = true;
      }
    }
    if (did) changed('time');
  }

  /** place_id, or null = unknown, or temporary { name, until? } around where the phone is now. */
  function chooseWorld({ place_id = null, temporary = null } = {}) {
    let pid = place_id;
    if (temporary) {
      const last = on() && store.state()?.last;
      pid = store.savePlace({ name: temporary.name, until: temporary.until ?? null, is_world: true, ...(last ? { shape: 'point', points: [[last.lat, last.lon]] } : {}) }).place_id;
    } else if (pid && !store.place(pid)?.is_world) throw new Error('to není světová lokace');
    setWorld(pid, { write: true });
    changed('user');
    return view();
  }

  /* ---- known places by name, and "I am here now" -------------------------------- */

  const low = (v) => String(v || '').trim().toLocaleLowerCase('cs');
  const byName = (name) => store.places().find((p) => low(p.name) === low(name)) || null;
  const freeName = (name, pid = null) => {
    const o = byName(name);
    if (o && o.place_id !== pid) throw new Error(`lokace „${o.name}“ už existuje`);
  };
  const bare = (p) => { const { points, ...rest } = p; return rest; };
  /** A new day place belongs under the world location the owner lives in now. */
  const parentFor = (world) => {
    const w = state().world_id;
    return !world && w && store.place(w)?.is_world ? w : null;
  };
  /** The phone's last position, when it can be trusted for "here"; otherwise it says why. */
  function lastFix() {
    if (!on()) throw new Error('sledování polohy je vypnuté, takže nevím, kde jsi. Zapni ho na obrazovce Lokace');
    const l = store.state()?.last;
    if (!l) throw new Error('telefon mi zatím žádnou polohu neposlal');
    const age = clock() - Date.parse(l.at);
    if (age > STALE_MS) throw new Error(`poslední poloha z telefonu je ${Math.round(age / 60000)} minut stará, nechci zapsat špatné místo. Otevři Kacey v telefonu a zkus to znovu`);
    return l;
  }
  const pointAt = (l) => ({ shape: 'point', points: [[l.lat, l.lon]], radius_m: Math.min(500, Math.max(POINT_M, Math.ceil((l.accuracy || 0) / 10) * 10)) });

  /** The owner is in `pid` now: the state follows at once, a trip under way ends there. */
  function settle(pid) {
    const r = settleAt(state(), pid, clock(), { places: store.places(), newId: store.newId });
    if (!r.effects.length) return false;
    ctx.db.transaction(() => { store.setState(r.state); apply(r.effects); });
    return true;
  }
  /** A place just drawn around where the phone is: no need to wait for two more positions. */
  function settleIfHere(p) {
    const s = state(), l = on() && s.last;
    if (!l || !p || !p.shape || clock() - Date.parse(l.at) > STALE_MS) return;
    if (s.tag === 'place' && s.place_id && store.place(s.place_id)) return;
    if (margin([l.lat, l.lon], p) <= 0) settle(p.place_id);
  }
  function savePlace(raw, pid = null) {
    const p = store.savePlace(raw, pid);
    settleIfHere(p);
    return after(p);
  }

  /**
   * "Zapiš, že tohle je Práce": the place by its name, made around the phone's position when
   * it does not exist, given borders here when it has none; `move` moves borders that are elsewhere.
   */
  function placeHere(name, { move = false, world = false, origin = 'kacey' } = {}) {
    if (!String(name || '').trim()) throw new Error('chybí název lokace');
    const l = lastFix();
    let p = byName(name), made = false, moved = false;
    if (!p) {
      p = store.savePlace({ name, is_world: world, parent_id: parentFor(world), ...pointAt(l) });
      made = true;
    } else if (margin([l.lat, l.lon], p) > 0) {
      if (p.shape && !move) throw new Error(`„${p.name}“ už má hranice jinde (${Math.round(margin([l.lat, l.lon], p))} m odsud). Má se přesunout sem? Pak zavolej znovu s move`);
      p = store.savePlace(pointAt(l), p.place_id);
      moved = true;
    }
    const settled = settle(p.place_id);
    if (made || moved || settled) changed(origin);
    return { place: bare(p), made, moved, settled };
  }
  function addPlace({ name, world = false }, { origin = 'kacey' } = {}) {
    freeName(name);
    return after(bare(store.savePlace({ name, is_world: world, parent_id: parentFor(world) })), origin);
  }
  function renamePlace(pid, name, { origin = 'kacey' } = {}) {
    freeName(name, pid);
    return after(bare(store.savePlace({ name }, pid)), origin);
  }
  /** What went along: the reminders that could still ring and the plans to get there. */
  function removePlace(pid, { origin = 'user' } = {}) {
    const p = store.place(pid);
    if (!p) throw new Error('taková lokace není');
    const gone = {
      reminders: api.reminders().filter((r) => r.place_id === pid && r.active).length,
      plans: store.open().filter((t) => t.state === 'planned' && t.to_id === pid).length,
    };
    store.removePlace(pid);
    return after({ name: p.name, ...gone }, origin);
  }

  ctx.events.on('clock.tick', tick);
  ctx.events.on('clock.day', () => {
    if (store.proposal()?.open) { setWorld(null, { write: true }); changed('time'); }
  });

  /* An event deleted in the calendar takes its place along: at once when it was
     deleted here, after the next sync when it was deleted elsewhere. */
  ctx.events.on('calendar.changed', (e) => { if (e?.what === 'delete' && e.event_id) store.removeEventPlace(e.event_id); });
  ctx.events.on('calendar.synced', (e) => {
    const kept = store.eventPlaces();
    if (!e?.last?.ok || !kept.length || !ctx.services.has('calendar.v1')) return;
    const there = new Set(events('0000', '9999').map((x) => x.event_id));
    // An empty calendar is more likely one that cannot be read.
    if (there.size) for (const k of kept) if (!there.has(k.event_id)) store.removeEventPlace(k.event_id);
  });
  const events = (from, to) => ctx.services.use('calendar.v1').range(from, to);

  const named = (t) => ({ ...t, from_name: nameOf(t.from_id), to_name: nameOf(t.to_id), reached_name: nameOf(t.reached_id) });
  const after = (v, origin = 'user') => { changed(origin); return v; };
  const api = {
    view, chooseWorld, placeHere, addPlace, renamePlace, removePlace,
    places: () => store.places().map(bare),
    transfers: (from, to) => store.transfers(from, to).map(named),
    plan: (raw, opts) => after(store.plan(raw, opts), opts?.origin),
    cancel: (tid) => {
      if (store.transfer(tid)?.state === 'under_way') throw new Error('přesun právě probíhá');
      return after(store.removeTransfer(tid));
    },
    /** `task`: { id, label, done } or null (none, or deleted); `active`: it may still ring. */
    reminders: () => store.reminders().map(({ task_id, task_label, ...r }) => {
      const t = task_id ? taskOf(task_id) : null;
      const task = !task_id || t === null ? null : { id: task_id, label: t ? t.label : task_label, done: !!t?.done };
      return { ...r, task_id, task, place_name: nameOf(r.place_id), active: (r.repeats || !r.fired_at) && (!task_id || (!!task && !task.done)) };
    }),
    addReminder: (raw) => { const { reminder_id } = store.addReminder(raw, labelOf); return after(api.reminders().find((r) => r.reminder_id === reminder_id)); },
    removeReminder: (rid) => after(store.removeReminder(rid)),
    /** (ids?) → { [event_id]: { place_id, name } } */
    eventPlaces: (ids) => Object.fromEntries(store.eventPlaces(ids).map((r) => [r.event_id, { place_id: r.place_id, name: nameOf(r.place_id) }])),
    setEventPlace: (eid, pid, { origin } = {}) => { store.setEventPlace(eid, pid); return after({ place_id: pid, name: nameOf(pid) }, origin); },
    removeEventPlace: (eid, { origin } = {}) => after(store.removeEventPlace(eid), origin),
  };
  ctx.services.provide('location.v1', api);

  const r = ctx.routes, json = express.json({ limit: '256kb' });
  const send = (fn) => (req, res) => {
    try { res.json({ ok: true, ...fn(req) }); }
    catch (err) { res.status(400).json({ ok: false, error: err?.issues ? err.issues.map((i) => i.message).slice(0, 3).join('; ') : err.message }); }
  };
  r.post('/api/location', json, send((q) => report(q.body)));
  r.get('/state', send(() => ({ ...view(), last: on() ? store.state()?.last || null : null })));
  r.get('/places', send(() => ({ places: store.places() })));
  r.post('/places', json, send((q) => ({ place: savePlace(q.body) })));
  r.post('/places/here', json, send((q) => placeHere(q.body?.name, { move: q.body?.move === true, world: q.body?.is_world === true, origin: 'user' })));
  r.patch('/places/:id', json, send((q) => ({ place: savePlace(q.body, q.params.id) })));
  r.delete('/places/:id', send((q) => ({ removed: removePlace(q.params.id) })));
  r.get('/transfers', send((q) => {
    if (Number.isNaN(Date.parse(q.query.from)) || Number.isNaN(Date.parse(q.query.to))) throw new Error('chybí from a to');
    return { transfers: api.transfers(new Date(q.query.from).toISOString(), new Date(q.query.to).toISOString()) };
  }));
  r.get('/transfers/:id', send((q) => {
    const t = store.transfer(q.params.id);
    if (!t) throw new Error('přesun neexistuje');
    return { transfer: named(t) };
  }));
  r.post('/transfers', json, send((q) => ({ transfer: api.plan(q.body) })));
  r.patch('/transfers/:id', json, send((q) => ({ transfer: api.plan(q.body, { transfer_id: q.params.id }) })));
  r.delete('/transfers/:id', send((q) => ({ removed: api.cancel(q.params.id) })));
  r.get('/reminders', send(() => ({ reminders: api.reminders() })));
  r.post('/reminders', json, send((q) => ({ reminder: api.addReminder(q.body) })));
  r.delete('/reminders/:id', send((q) => ({ removed: api.removeReminder(q.params.id) })));
  r.get('/event-places', send((q) => ({ places: api.eventPlaces(q.query.ids == null ? null : String(q.query.ids).split(',').filter((x) => EVENT_ID.test(x))) })));
  r.put('/event-places/:eventId', json, send((q) => ({ event_id: q.params.eventId, place: api.setEventPlace(q.params.eventId, String(q.body?.place_id || '')) })));
  r.delete('/event-places/:eventId', send((q) => ({ removed: api.removeEventPlace(q.params.eventId) })));
  r.post('/world', json, send((q) => chooseWorld(q.body || {})));
  r.get('/devices', send(() => ({ devices: store.devices() })));
  r.post('/devices/:id/primary', send((q) => { store.setPrimary(q.params.id); return after({ devices: store.devices() }); }));

  const tiles = makeTiles({ db: ctx.db, dir: () => ctx.files.path('tiles'), source: ctx.config.LOCATION_TILE_URL || SOURCE, now: clock, log: ctx.log });
  ctx.onStop(() => tiles.close());
  r.get('/tiles/:z/:x/:file', async (req, res) => {
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    try {
      const png = /^(\d+)\.png$/.exec(req.params.file);
      const t = await tiles.get(req.params.z, req.params.x, png ? png[1] : '', { signal: gone.signal });
      if (!res.destroyed) res.type('png').set('Cache-Control', `private, max-age=${t.maxAge}`).send(t.body);
    } catch (err) {
      if (!err.status) ctx.log(`mapa: ${err.message}`);
      if (!res.destroyed) res.status(err.status === 404 ? 404 : 502).set('Cache-Control', 'no-store').json({ ok: false, error: err.status ? err.message : 'mapa teď není dostupná' });
    }
  });

  defineTools(ctx, api, clock, { events: (from, to) => (ctx.services.has('calendar.v1') ? events(from, to) : null) });
  // Switched off: the position goes at once and a trip under way ends unfinished.
  ctx.settings.onChange((name) => {
    if (name !== 'enabled') return;
    const s = store.state();
    if (!on() && s && (s.last || s.tag !== 'unknown')) {
      if (s.transfer_id && store.transfer(s.transfer_id)) store.patch(s.transfer_id, { state: 'done' });
      store.setState({ ...EMPTY, world_id: s.world_id });
    }
    changed('user');
  });
  ctx.health(() => ({ ok: true, detail: on() ? `stav: ${view().tag}` : 'sledování je vypnuté' }));
}
