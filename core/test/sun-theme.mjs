// The day / evening look: public/js/core/sun.js (the sum and the switch) and GET /api/place.
process.env.TZ = 'Europe/Prague';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { daylight, sunTimes, themeAt } from '../../public/js/core/sun.js';
import { boot, j, workspace } from './_helpers.mjs';

const PRAHA = { lat: 50.08, lon: 14.42 };
const at = (s) => new Date(s).getTime();
const near = (ms, iso, min = 3) => assert.ok(Math.abs(ms - at(iso)) <= min * 60000, `${new Date(ms).toISOString()} != ${iso}`);
const look = (iso, mode = 'auto', place = PRAHA) => themeAt(at(iso), mode, place).theme;

test('sunrise and sunset in Prague, winter and summer', () => {
  const w = sunTimes(2026, 12, 22, PRAHA.lat, PRAHA.lon);
  near(w.rise, '2026-12-22T07:59:00+01:00'); near(w.set, '2026-12-22T16:02:00+01:00');
  const s = sunTimes(2026, 6, 21, PRAHA.lat, PRAHA.lon);
  near(s.rise, '2026-06-21T04:51:00+02:00'); near(s.set, '2026-06-21T21:16:00+02:00');
});

test('before and after sunset, and the time of the next switch', () => {
  assert.equal(look('2026-12-22T15:50:00+01:00'), 'day');
  assert.equal(look('2026-12-22T16:10:00+01:00'), 'evening');
  near(themeAt(at('2026-12-22T12:00:00+01:00'), 'auto', PRAHA).next, '2026-12-22T16:02:00+01:00');
  const set = sunTimes(2026, 12, 22, PRAHA.lat, PRAHA.lon).set;
  assert.equal(themeAt(set - 1, 'auto', PRAHA).theme, 'day');
  assert.equal(themeAt(set, 'auto', PRAHA).theme, 'evening');
});

test('after midnight it stays evening until sunrise', () => {
  assert.equal(look('2026-12-23T00:05:00+01:00'), 'evening');
  assert.equal(look('2026-12-23T07:30:00+01:00'), 'evening');
  assert.equal(look('2026-12-23T08:10:00+01:00'), 'day');
  near(themeAt(at('2026-12-23T00:05:00+01:00'), 'auto', PRAHA).next, '2026-12-23T08:00:00+01:00');
});

test('the clocks change: the switch is an instant, not an hour on the wall', () => {
  // 29 March 2026 02:00 -> 03:00, 25 October 2026 03:00 -> 02:00
  near(themeAt(at('2026-03-29T01:30:00+01:00'), 'auto', PRAHA).next, '2026-03-29T06:46:00+02:00');
  near(themeAt(at('2026-03-29T12:00:00+02:00'), 'auto', PRAHA).next, '2026-03-29T19:29:00+02:00');
  near(themeAt(at('2026-10-25T12:00:00+01:00'), 'auto', PRAHA).next, '2026-10-25T16:52:00+01:00');
  assert.equal(look('2026-10-25T17:00:00+01:00'), 'evening');
});

test('a manual choice wins over the sun', () => {
  assert.equal(look('2026-12-22T23:00:00+01:00', 'day'), 'day');
  assert.equal(look('2026-12-22T12:00:00+01:00', 'evening'), 'evening');
  assert.equal(themeAt(at('2026-12-22T12:00:00+01:00'), 'evening', null).next, null);
});

test('no place, a broken place, polar day and night: day', () => {
  for (const p of [null, undefined, {}, { lat: 'x', lon: 14 }, { lat: 95, lon: 14 }, { lat: NaN, lon: 1 }]) {
    assert.deepEqual(daylight(at('2026-12-22T23:00:00+01:00'), p), { day: true, next: null, ok: false });
  }
  assert.equal(look('2026-12-22T12:00:00+01:00', 'auto', { lat: 78.2, lon: 15.6 }), 'day');
  assert.equal(look('2026-06-22T00:30:00+02:00', 'auto', { lat: 78.2, lon: 15.6 }), 'day');
});

test('a device in another time zone than the place', () => {
  const tokyo = { lat: 35.68, lon: 139.69 };            // 12:00 in Prague = 20:00 in Tokyo
  assert.equal(look('2026-12-22T12:00:00+01:00', 'auto', tokyo), 'evening');
  assert.equal(look('2026-12-22T01:00:00+01:00', 'auto', tokyo), 'day');
});

test('GET /api/place: the weather setting, the defaults without it', async () => {
  const b = await boot(workspace('place'), { http: true });
  try {
    assert.deepEqual((await j(`${b.url}/api/place`)).body, { ok: true, name: 'Praha', lat: 50.08, lon: 14.42 });
    b.skel.db.kvSet('settings:weather', { place: 'Brno', lat: 49.2, lon: 16.6, enabled: false });
    assert.deepEqual((await j(`${b.url}/api/place`)).body, { ok: true, name: 'Brno', lat: 49.2, lon: 16.6 });
  } finally { await b.close(); }
});
