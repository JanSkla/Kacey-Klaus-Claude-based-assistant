// The logical day (04:00) and the scheduler tick.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createBus } from '../bus.js';
import { createClock, LOGICAL_DAY_START_HOUR } from '../clock.js';
import { createScheduler } from '../scheduler.js';

const at = (s) => new Date(s); // local time strings, no zone

test('logical day starts at 04:00', () => {
  assert.equal(LOGICAL_DAY_START_HOUR, 4);
  const clock = createClock({ now: () => at('2026-11-08T12:00:00') });
  assert.equal(clock.logicalDay(), '2026-11-08');
  assert.equal(clock.logicalDay(at('2026-11-09T03:59:00')), '2026-11-08');
  assert.equal(clock.logicalDay(at('2026-11-09T04:00:00')), '2026-11-09');
});

test('clock.day fires once on rollover, through the bus', () => {
  const bus = createBus();
  const days = [];
  let t = at('2026-11-08T23:00:00');
  const clock = createClock({ bus, now: () => t });
  clock.on('day', (p) => days.push(p));
  assert.throws(() => clock.on('night', () => {}));
  assert.equal(clock.check(), false);
  t = at('2026-11-09T03:59:30');
  assert.equal(clock.check(), false);
  t = at('2026-11-09T04:00:10');
  assert.equal(clock.check(), true);
  assert.equal(clock.check(), false);
  assert.deepEqual(days, [{ day: '2026-11-09', previous: '2026-11-08' }]);
});

test('scheduler: tick emits clock.tick (local), runs daily once, onTick, paused + runJob', async () => {
  const forwarded = [];
  const bus = createBus({ forward: (f) => forwarded.push(f) });
  let t = at('2026-11-09T02:00:00');
  const now = () => t;
  const clock = createClock({ bus, now });
  const s = createScheduler({ bus, clock, now, tickMs: 100000, log: () => {} });
  const ticks = [], daily = [], pausedRuns = [];
  bus.on('clock.tick', (p) => ticks.push(p.now));
  const dayEvents = [];
  bus.on('clock.day', (p) => dayEvents.push(p.day));
  s.daily('03:00', () => daily.push(t.toISOString()), 'night', { owner: 'x' });
  s.daily('01:00', () => daily.push('early'), 'early', { owner: 'x' });   // already past today: not retroactive
  s.daily('03:00', () => pausedRuns.push(1), 'cand', { owner: 'x@candidate', paused: true });
  const offTick = s.onTick(() => ticks.push('fn'));
  assert.throws(() => s.daily('25:00', () => {}));

  s.start();
  s.tick();                                   // 02:00 — nothing due
  assert.equal(daily.length, 0);
  t = at('2026-11-09T03:00:20');
  s.tick();
  t = at('2026-11-09T03:30:00');
  s.tick();
  assert.equal(daily.length, 1, 'daily runs once per day');
  t = at('2026-11-09T04:00:30');
  s.tick();
  assert.deepEqual(dayEvents, ['2026-11-09']);
  t = at('2026-11-10T03:00:00');
  s.tick();
  assert.equal(daily.length, 3, 'next day: night + early');
  assert.ok(daily.includes('early'));
  assert.equal(pausedRuns.length, 0, 'paused job does not run on its own');
  assert.equal(s.runJob('x@candidate', 'cand'), true);
  assert.equal(pausedRuns.length, 1);
  assert.equal(s.runJob('x', 'nope'), false);
  assert.ok(ticks.includes('fn'));
  assert.equal(forwarded.filter((f) => f.name === 'clock.tick').length, 0, 'clock.tick stays on the server');
  assert.ok(forwarded.some((f) => f.name === 'clock.day'), 'clock.day reaches browsers');
  offTick();
  assert.deepEqual(s.list('x').map((j) => j.name).sort(), ['early', 'night']);

  // every(): real timers, error-isolated
  let n = 0;
  const cancel = s.every(15, () => { n++; if (n === 1) throw new Error('first run fails'); }, 'fast', { owner: 'y' });
  await new Promise((r) => setTimeout(r, 80));
  cancel();
  const after = n;
  assert.ok(after >= 2, `every ran ${after}×`);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(n, after, 'cancelled');
  s.stop();
});
