// The past nights and mornings in tables (1.0.8).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { createHistory } from '../server/history.js';
import { up } from '../migrations/004_history_from_kv.js';

const raw = new DatabaseSync(':memory:');
const t = (n) => 'x_' + n;
raw.exec(readFileSync(new URL('../migrations/003_history.sql', import.meta.url), 'utf8').replace(/\{\{t:(\w+)\}\}/g, (_m, n) => t(n)));
const db = {
  t, prepare: (q) => raw.prepare(q), all: (q, ...p) => raw.prepare(q).all(...p), get: (q, ...p) => raw.prepare(q).get(...p),
  run: (q, ...p) => raw.prepare(q).run(...p), transaction: (fn) => fn(),
};
const entry = (over) => ({
  done: ['dress', 'teeth'], total: 3, labels: { dress: 'Obléct se', shower: 'Sprcha', teeth: 'Zuby' }, brief_secs: 41.5, brief_trigger: 'refresh',
  delivered: true, why: null, end_reason: 'done', started_at: '2026-12-01T07:00:00.000Z', completed_at: '2026-12-01T07:20:00.000Z', minutes: 20, ...over,
});

const history = { '2026-12-01': entry(), '2026-12-02': entry({ done: ['teeth'], labels: {}, total: 6, brief_secs: null, delivered: false }) };
const log = { '2026-12-01': { winding_at: 'a', asleep_at: 'b' }, '2026-12-02': { sunrise_at: 'c' } };
await up({ db, kv: { get: (k) => ({ 'morning.history': history, 'night.log': log })[k] } });
const h = createHistory(db);
assert.deepEqual(h.mornings(), history, 'kv -> tables, nothing lost');
assert.equal(h.nightLog('2026-12-01').asleep_at, 'b');
assert.deepEqual(h.nightLog('1999-01-01'), {});

h.logNight('2026-12-01', { asleep_at: null, cancelled_by: 'klepnutí' });
assert.deepEqual({ ...h.nightLog('2026-12-01') }, { winding_at: 'a', asleep_at: null, cancelled_at: null, cancelled_by: 'klepnutí', sunrise_at: null });

h.saveMorning('2026-12-03', entry(), 2);
assert.deepEqual(Object.keys(h.mornings()), ['2026-12-02', '2026-12-03'], 'only the last ones stay');
assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM x_morning_item WHERE logical_date = ?').get('2026-12-01').n, 0);
h.logNight('2026-12-03', { sunrise_at: 'd' }, 2);
assert.deepEqual(h.nightLog('2026-12-01'), {});
console.log('night history: passed');
