// location — what the screens say about each state.
import assert from 'node:assert/strict';
import {
  STALE_MS, ago, at, chip, deleteWarning, groups, homeOption, lastTook, lineOf, placeMeta, plate, reminderMeta, span, transferFacts, when,
} from '../shared/words.js';

const T = (h, m = 0, d = 11) => new Date(2027, 0, d, h, m).toISOString();
const now = +new Date(2027, 0, 11, 8, 30);
const flat = { place_id: 'a', name: 'Byt', city: 'Praha', is_world: true, shape: 'point', points: [[50, 14]], radius_m: 100 };
const school = { place_id: 'b', name: 'Škola', parent_id: 'a', shape: 'brush', points: [[[50.1, 14.1], [50.1, 14.2]]], radius_m: 50 };
const trip = { place_id: 'c', name: 'Hory', is_world: true, shape: null, until: T(23, 59, 14) };
const places = [flat, trip, school];
const base = { enabled: true, tag: 'place', since: T(8, 22), place: { place_id: 'b', name: 'Škola' }, world: { place_id: 'a', name: 'Byt' }, transfer: null, seen_at: T(8, 25), proposal: null };
const say = (over, opts = {}) => plate({ ...base, ...over }, { places, now, ...opts });
const both = (p) => [p.kind, p.tone, p.big, p.sub];

// times
assert.equal(when(T(7, 5), now), '7:05');
assert.equal(when(T(22, 10, 10), now), 'včera 22:10');
assert.equal(at(T(22, 10, 10), now), 'včera ve 22:10');
assert.equal(at(T(7, 42), now), 'v 7:42');
assert.deepEqual([40, 60, 80, 120, 1, 3].map((m) => span(m * 60000)), ['40 minut', '1 hodinu', '1 h 20 min', '2 hodiny', '1 minutu', '3 minuty']);
assert.deepEqual([0, 1, 50, 60, 125].map((m) => ago(m * 60000)), ['teď', 'před minutou', 'před 50 minutami', 'před hodinou', 'před 2 hodinami']);

// every state of the plate
assert.deepEqual(both(say({})), ['place', 'ink', 'Škola', 'od 8:22, bydlíš teď: Praha']);
const go = { tag: 'on_way', place: null, transfer: { from_id: 'a', to_id: 'b', departed_at: T(7, 42) } };
assert.deepEqual(both(say(go)), ['way', 'way', 'Na cestě', 'Byt → Škola, odchod v 7:42']);
assert.equal(say(go).loud, true);
assert.equal(say({ ...go, transfer: { ...go.transfer, to_id: null } }).sub, 'Odkud: Byt, odchod v 7:42');
assert.deepEqual(both(say({ tag: 'away', place: null })), ['away', 'mimo', 'Mimo známou lokaci', 'od 8:22']);
assert.deepEqual(both(say({ enabled: false })).slice(0, 3), ['off', 'none', 'Sledování vypnuto']);
assert.deepEqual(both(say({ seen_at: null, tag: 'unknown', place: null })).slice(0, 3), ['waiting', 'none', 'Poloha neznámá']);
assert.deepEqual(both(say({ tag: 'away', place: null }, { places: [] })).slice(0, 3), ['nowhere', 'mimo', 'Neznámé místo']);
const old = plate({ ...base }, { places, now: Date.parse(base.seen_at) + 2 * 3600e3 });
assert.deepEqual([old.tone, old.sub, old.notes[0].id], ['none', 'naposledy v 8:25, před 2 hodinami', 'stale']);
assert.equal(plate(base, { places, now: Date.parse(base.seen_at) + STALE_MS }).notes.length, 0);
assert.deepEqual(say({ proposal: { at: T(8), nearest: null } }, { tilesFailed: true }).notes.map((n) => n.id), ['ask', 'tiles']);
assert.equal(plate(null, {}).kind, 'loading');
// somewhere new: one tap saves it, but not from an old position
assert.deepEqual(say({ tag: 'away', place: null }).notes.map((n) => [n.id, n.button]), [['here', 'Uložit jako lokaci']]);
assert.deepEqual(say({ tag: 'away', place: null }, { places: [] }).notes.map((n) => n.id), ['here']);
assert.deepEqual(plate({ ...base, tag: 'away', place: null }, { places, now: Date.parse(base.seen_at) + 2 * 3600e3 }).notes.map((n) => n.id), ['stale']);
assert.equal(say({}).notes.length, 0);

// the tag in the header
assert.equal(chip({ ...base, enabled: false }, now), null);
assert.deepEqual([base, { ...base, ...go }, { ...base, tag: 'away' }, { ...base, seen_at: null }].map((s) => chip(s, now).tone), ['ink', 'way', 'mimo', 'unknown']);
assert.match(chip(base, now + 3 * 3600e3).aria, /naposledy/);

// the line needs both ends drawn
assert.deepEqual(lineOf({ ...base, ...go }, places)[0], [50, 14]);
assert.equal(lineOf({ ...base, ...go }, [flat]), null);
assert.equal(lineOf(base, places), null);

// lists
assert.deepEqual(groups([...places, { place_id: 'd', name: 'Gym' }]).map((g) => g.items.map((p) => p.name)), [['Byt', 'Škola'], ['Hory'], ['Gym']]);
assert.deepEqual(places.map(placeMeta), ['přespávám · bod 100 m', 'přespávám · do 14. 1. · bez hranic', 'štětec 50 m']);
assert.deepEqual(places.slice(0, 2).map(homeOption), ['Praha (Byt)', 'Hory']);
assert.match(deleteWarning(flat, { reminders: 1, plans: 2, events: 5, children: 1 }), /1 připomenutí, 2 naplánované přesuny sem, místa u 5 událostí/);
assert.doesNotMatch(deleteWarning(flat, {}), /Zmizí/);
assert.equal(reminderMeta({ moment: 'leave', place_name: 'Škola', active: true, repeats: true }), 'až odejdu: Škola · pokaždé');

// transfers
const done = { state: 'done', from_id: 'a', to_id: 'b', reached_id: 'b', from_name: 'Byt', to_name: 'Škola', reached_name: 'Škola', planned_start: T(7, 30), planned_end: T(8, 15), departed_at: T(7, 42), arrived_at: T(8, 22) };
assert.equal(lastTook([done], 'a', 'b'), 40 * 60000);
assert.equal(lastTook([done], 'b', 'a'), null);
const f = transferFacts(done, now);
assert.deepEqual([f.title, ...f.rows.map((r) => `${r.label} ${r.value} ${r.meta}`)],
  ['Byt → Škola', 'Odchod 7:42 plán 7:30, o 12 minut později', 'Příchod 8:22 plán 8:15, o 7 minut později', 'Cesta trvala 40 minut ']);
assert.equal(transferFacts({ ...done, state: 'missed', reached_name: null, departed_at: null, arrived_at: null }, now).state, 'Neproběhl');
assert.equal(transferFacts({ state: 'done', level: 'world', reached_name: null }, now).title, 'Bydliště: neznámé');
console.log('words: ok');
