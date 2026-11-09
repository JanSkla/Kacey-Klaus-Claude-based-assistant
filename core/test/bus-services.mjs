// The event bus and the service registry.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createBus } from '../bus.js';
import { createServices, ServiceUnavailable } from '../services.js';

test('bus: on/off, wildcard, isolation, forwarding unless local', async () => {
  const forwarded = [], logs = [];
  const bus = createBus({ forward: (f) => forwarded.push(f), log: (...a) => logs.push(a.join(' ')) });
  const got = [];
  const off = bus.on('a.x', (p) => got.push(['a', p]));
  bus.on('a.x', () => { throw new Error('bad handler'); });
  bus.on('a.x', async () => { throw new Error('bad async'); });
  bus.on('*', (p, name) => got.push(['*', name]));
  bus.emit('a.x', 1);
  assert.deepEqual(got, [['a', 1], ['*', 'a.x']]);
  assert.deepEqual(forwarded, [{ type: 'event', name: 'a.x', payload: 1 }]);
  bus.emit('a.x', 2, { local: true });
  assert.equal(forwarded.length, 1);
  off();
  bus.emit('a.x', 3, { local: true });
  assert.deepEqual(got.filter((g) => g[0] === 'a').length, 2);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(logs.some((l) => l.includes('bad handler')));
  assert.ok(logs.some((l) => l.includes('bad async')));
});

test('services: proxy follows the provider, ServiceUnavailable when gone', async () => {
  const s = createServices();
  const demo = s.use('demo.v1');
  assert.equal(s.has('demo.v1'), false);
  assert.equal(demo.__available, false);
  assert.throws(() => demo.list(), ServiceUnavailable);
  assert.equal(demo.then, undefined, 'a proxy must not look like a thenable');

  const withdraw = s.provide('demo.v1', { list: () => [1], async later() { return this.list(); }, name: 'first' }, 'p1');
  assert.deepEqual(demo.list(), [1]);
  assert.deepEqual(await demo.later(), [1]);
  assert.equal(demo.name, 'first');
  assert.equal(s.providerOf('demo.v1'), 'p1');
  assert.throws(() => s.provide('demo.v1', {}, 'p2'), /už poskytována/);

  const held = demo.list;          // a method grabbed earlier
  withdraw();
  assert.throws(() => held(), (e) => e instanceof ServiceUnavailable && e.code === 'SERVICE_UNAVAILABLE');
  assert.throws(() => demo.list(), ServiceUnavailable);

  s.provide('demo.v1', { list: () => [2] }, 'p2');      // reload with a new impl
  assert.deepEqual(held(), [2]);
  assert.deepEqual(Object.keys(demo), ['list']);
  s.withdrawAll('p2');
  assert.equal(s.has('demo.v1'), false);
  assert.deepEqual(s.list(), []);
});
