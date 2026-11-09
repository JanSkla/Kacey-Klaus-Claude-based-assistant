// A routine block's room, teacher and class type — the routine plugin's
// default week (server/days.js readWeek / writeWeek), and the Kacey 1 import
// of a table from before rooms and teachers (migrations/002_legacy.js).
// Kacey 1: test/routine-info.mjs. Run: node plugins/routine/test/routine-info.mjs

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStandalone } from '../server/standalone.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const repoUrl = (...rel) => pathToFileURL(path.join(REPO, ...rel)).href;

const { up } = await import('../migrations/002_legacy.js');
const sa = openStandalone();
const { templateBlocks } = await import(repoUrl('public', 'js', 'core', 'routine-day.js'));
const appstate = { get: () => ({ routine: sa.store.readWeek() }), setSection: (_n, v) => sa.store.writeWeek(v) };

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

/* The routine table as it was before rooms and teachers, imported read-only. */
const old = new DatabaseSync(':memory:');
old.exec(`CREATE TABLE kacey_routine_block (
  day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 6), slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 95),
  category TEXT NOT NULL, note TEXT, PRIMARY KEY (day, slot))`);
old.prepare("INSERT INTO kacey_routine_block VALUES (0, 37, 'study', 'Stará hodina')").run();
await up({ db: sa.db, kv: sa.kv, log: () => {} }, { legacy: old });
old.close();

test('an older table is imported and keeps its rows', () => {
  const r = appstate.get().routine;
  assert.equal(r.grid['0-37'], 'study');
  assert.equal(r.notes['0-37'], 'Stará hodina');
  assert.deepEqual(r.info, {});
});

test('room and teacher round-trip, on the block\'s first slot', () => {
  const grid = { '1-37': 'study', '1-38': 'study', '1-39': 'study', '1-40': 'study', '1-41': 'study', '1-42': 'study' };
  appstate.setSection('routine', {
    grid, notes: { '1-37': 'Návrh vestavných systémů' },
    info: { '1-37': { room: 'T2:C2-85', who: 'Fischer J.' } }, wake: 420, sleep: 1350,
  });
  const r = appstate.get().routine;
  assert.deepEqual(r.info, { '1-37': { room: 'T2:C2-85', who: 'Fischer J.' } });
  assert.equal(r.notes['1-37'], 'Návrh vestavných systémů');
});

test('one of the two alone, blanks and junk dropped', () => {
  appstate.setSection('routine', {
    grid: { '2-37': 'study', '3-37': 'study', '4-37': 'study' }, notes: {},
    info: { '2-37': { room: '  KN:E-107 ' }, '3-37': { room: '', who: '   ' }, '4-37': { room: 42, who: { x: 1 } } },
    wake: 420, sleep: 1350,
  });
  assert.deepEqual(appstate.get().routine.info, { '2-37': { room: 'KN:E-107' } });
});

test('a class type round-trips; anything but pr / cv / lab is dropped', () => {
  appstate.setSection('routine', {
    grid: { '0-32': 'study', '1-32': 'study', '2-32': 'study' }, notes: {},
    info: { '0-32': { room: 'T1:B1-12', kind: 'pr' }, '1-32': { kind: 'lab' }, '2-32': { kind: 'seminář' } },
    wake: 420, sleep: 1350,
  });
  assert.deepEqual(appstate.get().routine.info, { '0-32': { room: 'T1:B1-12', kind: 'pr' }, '1-32': { kind: 'lab' } });
});

test('the class type reaches the resolved day', () => {
  const b = templateBlocks(appstate.get().routine, 1)[0];
  assert.equal(b.kind, 'lab');
});

test('info for a slot nobody painted is not stored', () => {
  appstate.setSection('routine', { grid: {}, notes: {}, info: { '5-40': { room: 'X' } }, wake: 420, sleep: 1350 });
  assert.deepEqual(appstate.get().routine.info, {});
});

sa.close();
console.log(`routine-info: ${passed} passed`);
