// The music plugin's ducker (moved from test/voicebridge.mjs, KC 1.0.23) — pure, fake clock.
import assert from 'node:assert/strict';
import { createDucker } from '../server/ducker.js';

let passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
  });
}

/* ---- ducking ---------------------------------------------------------------- */

function fakeNowplaying(initial) {
  const state = { playing: true, volume_percent: initial };
  const posts = [];
  const fetchImpl = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      posts.push(body.percent);
      state.volume_percent = body.percent;
    }
    return { ok: true, json: async () => ({ ...state }) };
  };
  return { state, posts, fetchImpl };
}

function manualTimers() {
  const timers = [];
  return {
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: (id) => { timers[id - 1] = null; },
    fire: async () => { const fns = timers.splice(0); for (const fn of fns) if (fn) fn(); },
  };
}

test('listening ducks to 20 %, and the volume comes back after the answer', async () => {
  const np = fakeNowplaying(64);
  const clock = manualTimers();
  const d = createDucker({ url: 'http://np', fetchImpl: np.fetchImpl, ...clock });
  await d.update({ listening: true });
  assert.deepEqual(np.posts, [20]);
  await d.update({ listening: false, speaking: true });   // she answers: stays down
  await clock.fire();
  assert.deepEqual(np.posts, [20]);
  await d.update({ speaking: false });
  await clock.fire();
  await d.update({});                                      // let the queue drain
  assert.deepEqual(np.posts, [20, 64]);
});

test('a volume changed by hand while ducked is left alone', async () => {
  const np = fakeNowplaying(70);
  const clock = manualTimers();
  const d = createDucker({ url: 'http://np', fetchImpl: np.fetchImpl, ...clock });
  await d.update({ listening: true });
  np.state.volume_percent = 45;                            // someone pressed +/−
  await d.update({ listening: false });
  await clock.fire();
  await d.update({});
  assert.deepEqual(np.posts, [20]);
});

test('nothing playing, or already quiet: no ducking at all', async () => {
  const quiet = fakeNowplaying(15);
  const d1 = createDucker({ url: 'http://np', fetchImpl: quiet.fetchImpl, ...manualTimers() });
  await d1.update({ listening: true });
  assert.deepEqual(quiet.posts, []);
  const paused = fakeNowplaying(60);
  paused.state.playing = false;
  const d2 = createDucker({ url: 'http://np', fetchImpl: paused.fetchImpl, ...manualTimers() });
  await d2.update({ listening: true });
  assert.deepEqual(paused.posts, []);
});

test('nowplayingd being down is logged, never thrown', async () => {
  const logs = [];
  const d = createDucker({ url: 'http://np', log: (m) => logs.push(m), ...manualTimers(),
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  await d.update({ listening: true });
  assert.match(logs[0], /ECONNREFUSED/);
  assert.equal(d.ducked, false);
});


test('duck(reason) holds the music down until every holder lets go (music.v1)', async () => {
  const np = fakeNowplaying(80);
  const clock = manualTimers();
  const changes = [];
  const d = createDucker({ url: () => 'http://np', level: () => 30, fetchImpl: np.fetchImpl, onChange: (x) => changes.push(x), ...clock });
  await d.duck('alarm');
  await d.duck('call');
  assert.deepEqual(np.posts, [30]);
  assert.deepEqual(d.holders, ['alarm', 'call']);
  await d.unduck('alarm');
  await clock.fire();
  assert.deepEqual(np.posts, [30]);
  await d.unduck('call');
  await clock.fire();
  await d.update({});
  assert.deepEqual(np.posts, [30, 80]);
  assert.deepEqual(changes, [true, false]);
});

test('dispose brings the music back at once', async () => {
  const np = fakeNowplaying(55);
  const d = createDucker({ url: 'http://np', fetchImpl: np.fetchImpl, ...manualTimers() });
  await d.update({ listening: true });
  await d.dispose();
  assert.deepEqual(np.posts, [20, 55]);
});

for (const run of pending) await run();
console.log(`music ducker: ${passed} passed`);
