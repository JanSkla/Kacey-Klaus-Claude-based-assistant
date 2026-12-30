// The rules alone (shared/engine.js): borders, leaving and arriving, plans, two hours, the evening question.
import assert from 'node:assert/strict';
import { EMPTY, distance, margin, nextAt, nextClock, onFix, onTime, placeAt, settleAt, worldProposal } from '../shared/engine.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack}`); }
}

const T0 = Date.parse('2027-01-11T06:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
// Made-up places: one degree of latitude is 111 km.
const FLAT = { place_id: 'flat', is_world: true, shape: 'point', points: [[50, 14]], radius_m: 100 };
const SCHOOL = { place_id: 'school', is_world: false, shape: 'brush', points: [[[50.05, 14], [50.052, 14]]], radius_m: 50 };
const HOME = { place_id: 'home', is_world: true, shape: 'point', points: [[50, 15.4]], radius_m: 100 };
const places = [FLAT, SCHOOL, HOME];
const IN = { flat: [50, 14], school: [50.051, 14], home: [50, 15.4], out: [50.02, 14] };

function run(steps, { transfers = [], state = EMPTY, places: known = places } = {}) {
  const log = [], list = transfers.map((t) => ({ ...t }));
  let n = 0;
  for (const [min, where, accuracy = 10] of steps) {
    const p = Array.isArray(where) ? where : IN[where];
    const r = onFix(state, { lat: p[0], lon: p[1], accuracy, at: at(min) }, { places: known, transfers: list, newId: () => `t${++n}` });
    state = r.state;
    for (const e of r.effects) {
      log.push(e);
      if (e.type === 'depart') {
        const t = list.find((x) => x.transfer_id === e.transfer_id);
        if (t) Object.assign(t, { state: 'under_way', departed_at: e.at });
        else list.push({ transfer_id: e.transfer_id, origin: 'auto', state: 'under_way', from_id: e.from, departed_at: e.at });
      }
    }
  }
  return { state, log, list, types: log.map((e) => e.type).join(' ') };
}
const PLAN = { transfer_id: 'p1', level: 'day', origin: 'user', from_id: 'flat', to_id: 'school', planned_start: at(60), planned_end: at(90), state: 'planned' };

test('borders: the circle, and the brush along its whole stroke', () => {
  assert.ok(Math.abs(distance([50, 14], [51, 14]) - 111195) < 100);
  assert.equal(placeAt([50.0008, 14], places).place_id, 'flat');      // 89 m
  assert.equal(placeAt([50.001, 14], places), null);                  // 111 m
  assert.equal(placeAt([50.0513, 14.0006], places).place_id, 'school'); // 43 m beside the middle of the line
  assert.equal(placeAt([50.0513, 14.0009], places), null);            // 64 m
  assert.equal(margin([50, 14], { place_id: 'x', shape: null }), Infinity);
});

test('borders: a brush of several strokes is each of them, not the gap between', () => {
  const two = { place_id: 'two', shape: 'brush', radius_m: 50, points: [[[50, 14], [50.002, 14]], [[50, 14.01]]] };
  assert.ok(margin([50.001, 14.0005], two) < 0);
  assert.ok(margin([50, 14.0103], two) < 0);             // the dot
  assert.ok(margin([50, 14.005], two) > 200);            // between them
});

test('when to ask again: the nearest lead or due time ahead, or the evening', () => {
  const next = (min, over = {}, o = {}) => nextAt(T0 + min * 60000, { transfers: [{ ...PLAN, ...over }], ...o });
  assert.equal(next(0), at(50));
  assert.equal(next(50), at(60));                        // never now, never the past
  assert.equal(next(0, { lead_at: at(0) }), at(60));
  assert.equal(next(0, {}, { leadMin: 0 }), at(60));
  assert.equal(next(0, { lead_at: at(0), due_at: at(0) }), null);
  assert.equal(next(61), null);
  assert.equal(next(0, { state: 'under_way' }), null);
  assert.equal(next(0, {}, { ask: T0 + 30 * 60000 }), at(30));
  assert.equal(next(55, {}, { ask: T0 + 900 * 60000 }), at(60));
  assert.equal(nextAt(T0, { transfers: [], ask: T0 }), null);
});

test('the evening on the clock: today, tomorrow once it is over or asked, and past midnight', () => {
  const d = (day, h, m = 0) => +new Date(2027, 0, day, h, m);
  assert.equal(nextClock(d(11, 8), 1320), d(11, 22));
  assert.equal(nextClock(d(11, 22), 1320), d(12, 22));
  assert.equal(nextClock(d(11, 8), 1320, (x) => x.getDate() === 11), d(12, 22));
  assert.equal(nextClock(d(11, 8), 1450), d(12, 0, 10));
  assert.equal(nextClock(d(11, 8), -10), d(11, 23, 50));
});

test('leaving takes two positions and counts from the first; arriving the same', () => {
  const r = run([[0, 'flat'], [5, 'out'], [7, 'out'], [30, 'school'], [32, 'school']]);
  assert.equal(r.types, 'located depart arrive');
  assert.equal(r.log[1].at, at(5));
  assert.equal(r.log[2].at, at(30));
  assert.deepEqual([r.state.tag, r.state.place_id, r.state.transfer_id], ['place', 'school', null]);
});

test('one stray position, a vague one and an old one change nothing', () => {
  assert.equal(run([[0, 'flat'], [5, 'out'], [7, 'flat'], [9, 'out'], [11, 'flat']]).types, 'located');
  assert.equal(run([[0, 'flat'], [5, 'out', 900], [7, 'out', 900]]).types, 'located');
  assert.equal(run([[10, 'flat'], [5, 'out'], [6, 'out']]).types, 'located');
  assert.equal(run([[0, 'flat'], [5, [50.0012, 14], 60], [7, [50.0012, 14], 60]]).types, 'located'); // 33 m outside, ±60 m
});

test('straight from one place into another', () => {
  assert.equal(run([[0, 'flat'], [40, 'school'], [42, 'school']]).types, 'located depart arrive');
});

// Two places side by side: 178 m apart, 100 m and 50 m around.
const NEXT = [50.0016, 14];
const beside = (steps, o = {}) => run(steps, { ...o, places: [...places, { place_id: 'next', shape: 'brush', points: [[NEXT, [50.0026, 14]]], radius_m: 50 }] });
const ends = (r) => r.log.filter((e) => e.type === 'depart' || e.type === 'arrive').map((e) => [e.type, e.at]);

test('a jump into a neighbouring place: left when last seen in the old one', () => {
  const r = beside([[0, 'flat'], [30, 'flat'], [58, NEXT], [60, NEXT]]);
  assert.equal(r.types, 'located depart arrive');
  assert.deepEqual(ends(r), [['depart', at(30)], ['arrive', at(58)]]);
  assert.deepEqual([r.state.place_id, r.state.since], ['next', at(58)]);
  // and back again: never before the arrival there
  assert.deepEqual(ends(beside([[90, 'flat'], [91, 'flat']], { state: r.state })), [['depart', at(60)], ['arrive', at(90)]]);
  // a stray position there neither leaves nor counts as the last one seen
  assert.equal(beside([[0, 'flat'], [30, NEXT], [35, 'flat'], [65, NEXT]]).types, 'located');
  assert.deepEqual(ends(beside([[0, 'flat'], [30, NEXT], [35, 'flat'], [65, NEXT], [66, NEXT]])), [['depart', at(35)], ['arrive', at(65)]]);
});

test('a jump after a long silence claims 45 minutes at most', () => {
  assert.deepEqual(ends(beside([[0, 'flat'], [45, NEXT], [46, NEXT]])), [['depart', at(0)], ['arrive', at(45)]]);
  assert.deepEqual(ends(beside([[0, 'flat'], [480, NEXT], [482, NEXT]])), [['depart', at(435)], ['arrive', at(480)]]);
});

test('a position outside of everything first: the departure is that one, however long the silence', () => {
  assert.deepEqual(ends(beside([[0, 'flat'], [30, 'out'], [32, NEXT], [33, NEXT]])), [['depart', at(30)], ['arrive', at(32)]]);
  assert.deepEqual(ends(beside([[0, 'flat'], [480, 'out'], [482, 'out'], [500, NEXT], [501, NEXT]])), [['depart', at(480)], ['arrive', at(500)]]);
});

test('a state stored in the middle of a jump by an older version keeps the first position outside', () => {
  const old = { ...EMPTY, tag: 'place', place_id: 'flat', since: at(0), last: { lat: NEXT[0], lon: NEXT[1], accuracy: 10, at: at(30) },
    out: { at: at(30), n: 1 }, in: { place_id: 'next', at: at(30), n: 1 } };
  assert.deepEqual(ends(beside([[32, NEXT]], { state: old })), [['depart', at(30)], ['arrive', at(30)]]);
});

test('the earlier departure changes neither the plan, nor a loop, nor the two hours', () => {
  // the plan at 60 reaches from 0: last seen at -20, first outside at 5
  const plan = beside([[-20, 'flat'], [5, NEXT], [6, NEXT]], { transfers: [PLAN] });
  assert.deepEqual([plan.log[1].transfer_id, plan.log[1].at], ['p1', at(-20)]);
  // through the neighbour, outside and home within ten minutes
  const loop = beside([[0, 'flat'], [30, NEXT], [32, 'out'], [35, 'flat'], [36, 'flat']]);
  assert.equal(loop.types, 'located depart drop');
  const walk = beside([[0, 'flat'], [30, NEXT], [32, 'out']]);
  assert.equal(walk.log[1].at, at(0));
  assert.equal(onTime(walk.state, T0 + 149 * 60000, { transfers: walk.list }).state.tag, 'on_way');
  assert.equal(onTime(walk.state, T0 + 150 * 60000, { transfers: walk.list }).state.tag, 'away');
});

test('out and back in under ten minutes is no trip; longer is', () => {
  assert.equal(run([[0, 'flat'], [5, 'out'], [6, 'out'], [9, 'flat'], [10, 'flat']]).types, 'located depart drop');
  assert.equal(run([[0, 'flat'], [5, 'out'], [6, 'out'], [40, 'flat'], [41, 'flat']]).types, 'located depart arrive');
});

test('leaving near the plan starts the plan; far from it does not', () => {
  assert.equal(run([[0, 'flat'], [70, 'out'], [71, 'out']], { transfers: [PLAN] }).state.transfer_id, 'p1');
  assert.equal(run([[0, 'flat'], [20, 'out'], [21, 'out']], { transfers: [PLAN] }).state.transfer_id, 'p1');
  assert.equal(run([[-120, 'flat'], [-100, 'out'], [-99, 'out']], { transfers: [PLAN] }).state.transfer_id, 't1');
});

test('the time: ten minutes ahead, then due, then missed; each once, and only where the plan starts', () => {
  const here = { ...EMPTY, tag: 'place', place_id: 'flat' };
  const types = (min, over = {}, s = here) => onTime(s, T0 + min * 60000, { transfers: [{ ...PLAN, ...over }] }).effects.map((e) => e.type).join(' ');
  assert.equal(types(49), '');
  assert.equal(types(50), 'lead');
  assert.equal(types(55, { lead_at: at(50) }), '');
  assert.equal(types(60, { lead_at: at(50) }), 'due');
  assert.equal(types(61, { due_at: at(60) }), '');
  assert.equal(types(60, {}, { ...here, place_id: 'school' }), '');
  assert.equal(types(151), 'missed');
});

test('na cestě turns into mimo after two hours, stopping or not; a plan holds it until its end', () => {
  const walk = run([[0, 'flat'], [5, 'out'], [7, 'out'], [60, 'out']]);
  const later = (s, min, transfers) => onTime(s, T0 + min * 60000, { transfers });
  assert.equal(later(walk.state, 124, walk.list).state.tag, 'on_way');
  const over = later(walk.state, 125, walk.list);
  assert.deepEqual([over.state.tag, over.state.transfer_id, over.effects[0].keep], ['away', null, false]);

  const long = { ...PLAN, planned_start: at(5), planned_end: at(300) };
  const trip = run([[0, 'flat'], [5, 'out'], [7, 'out']], { transfers: [long] });
  assert.equal(later(trip.state, 299, trip.list).state.tag, 'on_way');
  const late = later(trip.state, 300, trip.list);
  assert.deepEqual([late.state.tag, late.state.transfer_id], ['away', 'p1']);
  // arriving late still closes the planned trip
  const end = run([[320, 'school'], [321, 'school']], { state: late.state, transfers: trip.list });
  assert.deepEqual([end.log[0].type, end.log[0].transfer_id, end.state.tag], ['arrive', 'p1', 'place']);
});

test('the world location: a planned change comes at its end', () => {
  const w = { ...PLAN, level: 'world', to_id: 'home' };
  assert.equal(onTime(EMPTY, T0 + 89 * 60000, { transfers: [w] }).state.world_id, null);
  assert.equal(onTime(EMPTY, T0 + 90 * 60000, { transfers: [w] }).state.world_id, 'home');
});

test('the evening question: nearer to another world location, or far from everything', () => {
  const s = (where, world_id = 'flat', min = 0) => ({ ...EMPTY, world_id, last: { lat: where[0], lon: where[1], at: at(min) } });
  const ask = (st, o = {}) => worldProposal(st, T0, { places, transfers: [], farKm: 30, ...o });
  assert.equal(ask(s(IN.flat)), null);
  assert.equal(ask(s(IN.school)), null);
  assert.deepEqual(ask(s([50, 15.3])), { nearest_id: 'home' });
  assert.deepEqual(ask(s([50.7, 13.5])), { nearest_id: null });           // the mountains: still nearer to the flat
  assert.equal(ask(s([50.7, 13.5], 'flat', -200)), null);                  // the phone has been silent too long
  assert.equal(ask(s([50, 15.3]), { transfers: [{ ...PLAN, level: 'world' }] }), null);
  assert.deepEqual(ask(s([50, 14.1], null)), { nearest_id: 'flat' });
});

test('"I am here": the trip under way ends there, from another place it is a trip, already there nothing', () => {
  const o = { places, newId: () => 'n1' };
  const types = (r) => r.effects.map((e) => e.type).join(' ');
  const way = run([[0, 'flat'], [5, 'out'], [7, 'out']]).state;
  const a = settleAt(way, 'school', T0 + 10 * 60000, o);
  assert.equal(types(a), 'arrive');
  assert.deepEqual([a.effects[0].transfer_id, a.state.tag, a.state.place_id, a.state.since, a.state.transfer_id], ['t1', 'place', 'school', at(10), null]);
  const b = settleAt({ ...EMPTY, tag: 'place', place_id: 'flat' }, 'school', at(10), o);
  assert.equal(types(b), 'depart arrive');
  assert.deepEqual([b.effects[0].from, b.effects[1].transfer_id], ['flat', 'n1']);
  assert.equal(types(settleAt({ ...EMPTY, tag: 'away' }, 'school', at(10), o)), 'arrive');
  assert.equal(types(settleAt(EMPTY, 'school', at(10), o)), 'located');
  assert.equal(types(settleAt({ ...EMPTY, tag: 'place', place_id: 'gone' }, 'school', at(10), o)), 'located');
  assert.equal(types(settleAt({ ...EMPTY, tag: 'place', place_id: 'school' }, 'school', at(10), o)), '');
});

console.log(`location engine: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
