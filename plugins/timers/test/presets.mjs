// Kacey 1's timer presets, now shared/presets.js: defaults, cleaning, labels.
import assert from 'node:assert/strict';
import { DEFAULT_PRESETS, QUICK, normalizePresets, quickLabel } from '../shared/presets.js';

assert.equal(DEFAULT_PRESETS.length, 5);
assert.deepEqual(DEFAULT_PRESETS[0], { label: 'Pomodoro', secs: 1500 });
assert.equal(QUICK.length, 12);
assert.deepEqual(normalizePresets(null), []);
assert.deepEqual(normalizePresets([
  { label: ' Těstoviny ', secs: 540.4 }, { label: 'Těstoviny', secs: 60 }, { label: '', secs: 60 },
  { label: 'nula', secs: 0 }, null, { label: 'moc', secs: 999999 }, { label: 'Čaj', secs: '180' },
]), [{ label: 'Těstoviny', secs: 540 }, { label: 'Čaj', secs: 180 }]);
assert.equal(quickLabel(300), '5 min');
assert.equal(quickLabel(3600), '1 h');
assert.equal(quickLabel(5400), '1 h 30');
assert.equal(quickLabel(14400), '4 h');
console.log('timers presets: ok');
