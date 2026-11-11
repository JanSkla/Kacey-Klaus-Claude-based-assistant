// The second monitor with a fake spawn: unavailable reasons, start/stop,
// screen hold, early-exit error, Qt Critical kills, quit on the host.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createMonitor } from '../server/monitor.js';

function fakeSpawn() {
  const calls = [];
  const fn = (cmd, args) => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.killed = [];
    p.kill = (sig) => { p.killed.push(sig); setImmediate(() => p.emit('exit', null, sig)); };
    calls.push({ cmd, args, p });
    return p;
  };
  fn.calls = calls;
  return fn;
}
const holds = [];
const screen = { hold: (r) => holds.push(['hold', r]), release: (r) => holds.push(['release', r]) };
const base = { host: 'pc', cmd: 'flatpak run moon', args: ['--x'], platform: 'linux', runtimeDir: '/run/user/1', exists: () => true, screen };

let m = createMonitor({ ...base, platform: 'win32' });
assert.equal(m.status().available, false);
assert.match(m.status().why, /Linux/);
m = createMonitor({ ...base, host: '' });
assert.match(m.status().why, /KACEY_MONITOR_HOST/);
m = createMonitor({ ...base, exists: () => false });
assert.match(m.status().why, /Kiosk neběží/);
m = createMonitor({ ...base, dryRun: true });
assert.equal(m.start().state, 'off');

const spawn = fakeSpawn();
m = createMonitor({ ...base, spawn });
const seen = [];
m.onChange((s) => seen.push(s.state));
let s = m.start('test');
assert.equal(s.state, 'on');
assert.deepEqual(spawn.calls[0].args, ['run', 'moon', 'stream', 'pc', 'Virtual Display', '--x']);
assert.equal(spawn.calls[0].cmd, 'flatpak');
assert.deepEqual(holds.at(-1), ['hold', 'monitor']);
m.stop('test');
await new Promise((r) => setTimeout(r, 20));
assert.equal(m.status().state, 'off');
assert.equal(m.status().error, null, 'a stop is not an error');
assert.deepEqual(holds.at(-1), ['release', 'monitor']);
assert.equal(spawn.calls[1].args.join(' '), 'run moon quit pc', 'quits the app on the PC');
assert.deepEqual(seen, ['on', 'off']);

// Qt Critical: killed, reported, no quit.
m.start();
const p = spawn.calls.at(-1).p;
p.stderr.emit('data', 'Qt Critical: Computer has not been paired\n');
await new Promise((r) => setTimeout(r, 20));
assert.equal(m.status().state, 'off');
assert.match(m.status().error, /not been paired/);
assert.equal(spawn.calls.length, 3);

// ENOENT
const bad = (cmd) => { const q = new EventEmitter(); q.stdout = new EventEmitter(); q.stderr = new EventEmitter(); q.kill = () => {}; setImmediate(() => q.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }))); return q; };
m = createMonitor({ ...base, spawn: bad });
m.start();
await new Promise((r) => setTimeout(r, 20));
assert.match(m.status().error, /není nainstalovaný/);
console.log('bedside-kiosk monitor: ok');
