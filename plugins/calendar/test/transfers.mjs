// A transfer as a block of the lane (client/transfers.js): every state, days cut at
// 04:00, the routine's „Cesta“ giving way, where the words lie, and the coming
// changes of the world location. Times are local, as in the browser.
// Run: node plugins/calendar/test/transfers.mjs

import assert from 'node:assert/strict';

import { covers, dayShapes, dayStart, hm, minuteOf, place, shapeOf, worldChanges } from '../client/transfers.js';

const DAY = '2027-01-11', NEXT = '2027-01-12';
/** '7:30' on the 11th; '25:30' is 1:30 of the 12th. */
const iso = (t) => { const [h, m] = t.split(':').map(Number); return new Date(2027, 0, 11, h, m).toISOString(); };
const row = (o) => {
  const t = { transfer_id: 'tr_1', level: 'day', from_id: 'byt', to_id: 'skola', reached_id: null, from_name: 'Byt', to_name: 'Škola', reached_name: null,
    planned_start: null, planned_end: null, departed_at: null, arrived_at: null, world_at: null, state: 'planned', note: '', ...o };
  for (const k of ['planned_start', 'planned_end', 'departed_at', 'arrived_at']) if (t[k]) t[k] = iso(t[k]);
  return t;
};
const plan = { planned_start: '7:30', planned_end: '8:15' };
const at = (t, now, more) => shapeOf(row(t), { date: DAY, now: Date.parse(iso(now)), ...more });
const parts = (s) => s.parts.map((p) => `${p.role} ${hm(p.s)}-${hm(p.e)}`);
/** A lane from `from` to `to` hours at `px` pixels an hour. */
const lane = (px, from = 7, to = 24) => {
  const y = (m) => Math.round((Math.max(m, from * 60) - from * 60) * px / 60);
  return { px: y(to * 60), top: y, height: (a, b) => y(Math.min(b, to * 60)) - y(a) };
};

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

test('minutes count from the date, over midnight and before it', () => {
  assert.equal(minuteOf(iso('25:30'), DAY), 1530);
  assert.equal(minuteOf(iso('1:30'), NEXT), 90 - 1440);
  assert.equal(minuteOf('nesmysl', DAY), null);
  assert.equal(minuteOf(null, DAY), null);
  assert.equal(new Date(dayStart(DAY)).getHours(), 4);
  assert.equal(hm(1530), '1:30');
});

test('planned: only the plan', () => {
  const s = at(plan, '7:12');
  assert.equal(s.kind, 'plan');
  assert.deepEqual(parts(s), ['plan 7:30-8:15']);
  assert.equal(s.name, 'Byt → Škola');
  assert.equal(s.meta, '7:30 až 8:15');
  assert.equal(s.past, false);
});

test('should have left: the delay grows to now, past the plan\'s end too', () => {
  const s = at(plan, '7:42');
  assert.equal(s.kind, 'due');
  assert.deepEqual(parts(s), ['plan 7:30-8:15', 'wait 7:30-7:42']);
  assert.equal(s.meta, 'zpoždění 12 min');
  const late = at(plan, '8:45');
  assert.equal(late.e, 8 * 60 + 45);
  assert.equal(late.meta, 'zpoždění 1 h 15 min');
  assert.equal(at(plan, '7:30').kind, 'due');
});

test('nobody watches the position: a plan stays a plan, and is over with its end', () => {
  const s = at(plan, '7:42', { tracked: false });
  assert.equal(s.kind, 'plan');
  const old = at(plan, '12:00', { tracked: false });
  assert.deepEqual([old.kind, old.past], ['plan', true]);
});

test('under way: filled to now, the rest of the plan', () => {
  const s = at({ ...plan, state: 'under_way', departed_at: '7:42' }, '8:02');
  assert.equal(s.kind, 'go');
  assert.deepEqual(parts(s), ['live 7:42-8:02', 'rest 7:30-7:42', 'rest 8:02-8:15']);
  assert.equal(s.meta, 'vyrazil 7:42');
  assert.equal(s.note.text, 'plán do 8:15');
  // It moves with the now line.
  assert.deepEqual(parts(at({ ...plan, state: 'under_way', departed_at: '7:42' }, '8:03'))[0], 'live 7:42-8:03');
});

test('under way longer than planned: the plan\'s end is a line inside', () => {
  const s = at({ ...plan, state: 'under_way', departed_at: '7:42' }, '8:40');
  assert.equal(s.line, 8 * 60 + 15);
  assert.deepEqual(parts(s), ['live 7:42-8:40', 'rest 7:30-7:42']);
});

test('under way, nobody planned it', () => {
  const s = at({ state: 'under_way', to_id: null, to_name: null, departed_at: '14:05' }, '14:20');
  assert.equal(s.name, 'Byt → …');
  assert.deepEqual(parts(s), ['live 14:05-14:20']);
});

test('arrived early: the rest of the plan stays, and is over with the plan', () => {
  const t = { ...plan, state: 'done', reached_id: 'skola', reached_name: 'Škola', departed_at: '7:35', arrived_at: '8:02' };
  const s = at(t, '8:05');
  assert.deepEqual(parts(s), ['real 7:35-8:02', 'rest 8:02-8:15']);
  assert.equal(s.past, false);
  assert.equal(at(t, '8:40').past, true);
});

test('arrived late: the plan\'s end inside the trip', () => {
  const s = at({ ...plan, state: 'done', reached_id: 'skola', reached_name: 'Škola', departed_at: '7:42', arrived_at: '8:35' }, '8:50');
  assert.deepEqual(parts(s), ['real 7:42-8:35']);
  assert.equal(s.line, 8 * 60 + 15);
  assert.equal(s.note.text, 'plán do 8:15');
});

test('unplanned, and a plan kept to the minute, say only the real times', () => {
  const s = at({ state: 'done', to_id: null, to_name: null, reached_id: 'skola', reached_name: 'Škola', departed_at: '14:05', arrived_at: '14:45' }, '16:00');
  assert.deepEqual([s.name, s.meta, s.note, s.line], ['Byt → Škola', '14:05 až 14:45', null, null]);
  const exact = at({ ...plan, state: 'done', reached_id: 'skola', reached_name: 'Škola', departed_at: '7:30', arrived_at: '8:14' }, '9:00');
  assert.deepEqual([exact.note, exact.line, exact.parts.length], [null, null, 1]);
});

test('missed: also before the server has said so', () => {
  for (const s of [at({ ...plan, state: 'missed' }, '12:00'), at(plan, '9:16')]) {
    assert.deepEqual([s.kind, s.meta, s.strike], ['missed', 'neproběhl', true]);
    assert.deepEqual(parts(s), ['rest 7:30-8:15']);
  }
  assert.equal(at({ ...plan, state: 'missed', level: 'world', world_at: iso('8:15') }, '12:00').sub, 'Světová lokace se změnila');
});

test('ended elsewhere: the name says where it really ended', () => {
  const s = at({ ...plan, state: 'done', reached_id: 'gym', reached_name: 'Gym', departed_at: '7:35', arrived_at: '8:15' }, '9:00');
  assert.equal(s.name, 'Byt → Gym');
  assert.equal(s.sub, 'Plán byl Škola');
});

test('left and never arrived: an open tail of two hours at most, or to the next known thing', () => {
  const lost = row({ state: 'done', to_id: null, to_name: null, departed_at: '14:05' });
  const s = shapeOf(lost, { date: DAY, now: Date.parse(iso('20:00')) });
  assert.deepEqual([s.kind, s.name, s.tone, s.e, s.rail.open], ['lost', 'Byt → mimo', 'mimo', 14 * 60 + 5 + 120, true]);
  const back = row({ transfer_id: 'tr_2', state: 'done', to_id: null, to_name: null, reached_id: 'byt', reached_name: 'Byt', arrived_at: '15:00' });
  const day = dayShapes([back, lost], { date: DAY, now: Date.parse(iso('20:00')) });
  assert.deepEqual(day.map((x) => [x.kind, x.e]), [['lost', 900], ['mark', 901]]);
  assert.equal(day[1].name, 'mimo → Byt');
  // Switched off after twenty minutes: nothing is known after now.
  assert.equal(shapeOf(lost, { date: DAY, now: Date.parse(iso('14:25')) }).e, 14 * 60 + 25);
  // A planned one that never came back ends the same way.
  assert.equal(at({ ...plan, state: 'under_way', departed_at: '7:42' }, '15:00').kind, 'lost');
});

test('the world location: a planned change, and one without a trip', () => {
  const s = at({ ...plan, level: 'world', to_name: 'Doma' }, '6:00');
  assert.deepEqual([s.kind, s.sub], ['plan', 'Mění světovou lokaci']);
  const none = at({ level: 'world', state: 'done', to_id: null, to_name: null, arrived_at: '4:00' }, '9:00');
  assert.deepEqual([none.kind, none.s, none.name, none.tone], ['mark', 240, 'Světová lokace: neznámá', 'mimo']);
  const known = at({ level: 'world', state: 'done', reached_id: 'doma', reached_name: 'Doma', arrived_at: '22:10' }, '23:00');
  assert.deepEqual([known.name, known.tone], ['Světová lokace: Doma', 'way']);
  // The evening's answer does not end a trip.
  const day = dayShapes([row({ state: 'done', departed_at: '21:30' }), row({ level: 'world', state: 'done', arrived_at: '22:10' })], { date: DAY, now: Date.parse(iso('26:00')) });
  assert.equal(day[0].e, 23 * 60 + 30);
});

test('over midnight it is one block of the evening\'s day', () => {
  const t = { planned_start: '23:30', planned_end: '24:40' };
  const s = at(t, '20:00');
  assert.deepEqual([s.s, s.e, s.cutTop, s.cutBottom], [1410, 1480, false, false]);
  assert.equal(shapeOf(row(t), { date: NEXT, now: Date.parse(iso('20:00')) }), null);
});

test('over 04:00 it is cut: the end of one day, the start of the next, with the real times', () => {
  const t = { state: 'done', reached_id: 'skola', reached_name: 'Škola', departed_at: '27:20', arrived_at: '28:50' };
  const now = Date.parse(iso('33:00'));
  const a = shapeOf(row(t), { date: DAY, now }), b = shapeOf(row(t), { date: NEXT, now });
  assert.deepEqual([a.s, a.e, a.cutTop, a.cutBottom], [1640, 1680, false, true]);
  assert.deepEqual([b.s, b.e, b.cutTop, b.cutBottom], [240, 290, true, false]);
  assert.equal(b.meta, '3:20 až 4:50');
  assert.equal(at({ state: 'done', reached_id: 'x', reached_name: 'X', departed_at: '2:00', arrived_at: '4:00' }, '9:00'), null);
});

test('a row that makes no sense is not drawn', () => {
  assert.equal(at({}, '9:00'), null);
  assert.equal(at({ planned_start: null, state: 'under_way' }, '9:00'), null);
  assert.deepEqual(dayShapes(null, { date: DAY, now: 0 }), []);
});

test('the routine\'s „Cesta“ gives way to a transfer over at least half of it', () => {
  const day = (t) => dayShapes([row(t)], { date: DAY, now: Date.parse(iso('6:00')) });
  const cesta = { s: 450, e: 510 };                                    // 7:30 – 8:30
  assert.equal(covers(day(plan), cesta), true);
  assert.equal(covers(day({ planned_start: '8:10', planned_end: '8:40' }), cesta), false);
  assert.equal(covers(day({ planned_start: '14:00', planned_end: '15:00' }), cesta), false);
  assert.equal(covers([], cesta), false);
  assert.equal(covers(day({ level: 'world', state: 'done', arrived_at: '7:40' }), cesta), false);
  // Two short ones count together, the same minutes only once.
  assert.equal(covers([{ s: 450, e: 465 }, { s: 455, e: 465 }], cesta), false);
  assert.equal(covers([{ s: 450, e: 465 }, { s: 490, e: 510 }], cesta), true);
});

test('ten minutes: one line high, one part, readable', () => {
  const s = at({ planned_start: '16:00', planned_end: '16:10' }, '7:00');
  const p = place(s, lane(36));
  assert.deepEqual([p.h, p.parts.length, p.text.h, p.text.middle, p.rail.end], [16, 1, 16, true, false]);
  assert.equal(p.over, false);
  // Even at the very end of the lane it stays inside.
  const last = place(at({ planned_start: '23:55', planned_end: '24:00' }, '7:00'), lane(36));
  assert.equal(last.top + last.h, lane(36).px);
});

test('the words stay clear of the now line', () => {
  const b = lane(150);
  const due = place(at(plan, '7:42'), b);
  assert.equal(due.text.top, 0);
  assert.equal(due.ask, 30 + 7);
  const just = place(at(plan, '7:33'), b);                             // no room above the now line yet
  assert.equal(just.text.top, 8);
  assert.equal(just.sub, 'Měl bys vyrazit');
  const left = place(at({ ...plan, state: 'under_way', departed_at: '7:30' }, '7:34'), b);
  assert.equal(left.text.top, 10);
  assert.equal(left.note, null);                                       // the words are where "plán do" would be
  const go = { ...plan, state: 'under_way', departed_at: '7:35' };
  const mid = place(at(go, '7:52'), lane(36));                         // 25 px, ten of them filled: over the end of the fill
  assert.deepEqual([mid.over, mid.tight, mid.text.top, mid.text.h], [true, false, 7, 16]);
  assert.deepEqual([place(at(go, '7:45'), lane(28)).tight, place(at(go, '7:45'), lane(28)).parts.length], [true, 1]);
  const low = place(at({ planned_start: '7:30', planned_end: '7:40' }, '7:34'), lane(40));
  assert.deepEqual([low.over, low.h], [true, 18]);                     // nowhere to go: it lies over the line
});

test('a late arrival says the plan beside its line, or in its times when there is no room', () => {
  const s = at({ ...plan, state: 'done', reached_id: 'skola', reached_name: 'Škola', departed_at: '7:42', arrived_at: '8:35' }, '8:50');
  const big = place(s, lane(150));
  assert.equal(big.note.text, 'plán do 8:15');
  assert.equal(big.meta, '7:42 až 8:35');
  const low = place(s, lane(40));
  assert.equal(low.note, null);
  assert.equal(low.meta, '7:42 až 8:35, plán do 8:15');
});

test('ended elsewhere and a move say so even on one line', () => {
  const s = at({ ...plan, state: 'done', reached_id: 'gym', reached_name: 'Gym', departed_at: '7:35', arrived_at: '8:15' }, '9:00');
  assert.equal(place(s, lane(40)).meta, 'plán byl Škola, 7:35 až 8:15');
  assert.equal(place(s, lane(150)).sub, 'Plán byl Škola');
});

test('every state fits its block at every scale', () => {
  const rows = [plan, { ...plan, state: 'under_way', departed_at: '7:42' }, { ...plan, state: 'missed' }, { state: 'done', departed_at: '7:42' },
    { ...plan, state: 'done', reached_id: 'gym', reached_name: 'Gym', departed_at: '7:42', arrived_at: '8:35' }, { planned_start: '7:05', planned_end: '7:15' }, { planned_start: '7:30', planned_end: '12:30' }];
  for (const t of rows) for (let m = 0; m < 180; m += 7) for (const px of [26, 40, 56, 150]) {
    const s = at(t, `${7 + Math.floor(m / 60)}:${m % 60}`);
    const p = place(s, lane(px));
    for (const x of [...p.parts, p.text, p.rail]) assert.ok(x.top >= 0 && x.h >= 0 && x.top + x.h <= p.h + 4, `${s.kind} ${m} ${px}: ${JSON.stringify(p)}`);
    assert.ok(p.text.h >= 16, `${s.kind} at ${px}px/h, ${m}: room for a line`);
  }
});

test('the coming changes of the world location, in words', () => {
  const now = Date.parse(iso('9:00'));                                 // Monday 11 January
  const w = (id, end, more) => ({ ...row({ transfer_id: id, level: 'world', planned_start: '7:00', to_name: 'Doma', ...more }), planned_end: end });
  const d = (day, h) => new Date(2027, 0, day, h).toISOString();
  const out = worldChanges([w('b', d(17, 19), { to_name: 'Byt' }), w('a', d(15, 17)), w('c', d(25, 8)), w('past', d(10, 8)), w('off', d(16, 8), { state: 'missed' }), { ...w('day', d(13, 8)), level: 'day' }], now);
  assert.deepEqual(out.map((x) => [x.id, x.until, x.from]), [
    ['a', 'Do pátku', 'Od pátku 17:00'], ['b', 'Do neděle', 'Od neděle 19:00'], ['c', 'Do 25. 1.', 'Od 25. 1. 8:00']]);
  assert.deepEqual(worldChanges([w('a', d(11, 17))], now).map((x) => [x.until, x.from]), [['Do 17:00', 'Dnes od 17:00']]);
  assert.deepEqual(worldChanges([w('a', d(12, 17))], now).map((x) => [x.until, x.from]), [['Do zítřka', 'Zítra od 17:00']]);
});

console.log(`transfers: ${passed} passed`);
