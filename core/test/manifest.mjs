// Manifest schema, normalisation and the engines (caret semver) check.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { satisfies, validateManifest, compareSemver, checkSetting, API_VERSION } from '../plugins/manifest.js';

const base = { id: 'tasks', name: 'Úkoly', version: '1.0.0', engines: { kacey: '^2.0.0' } };

test('semver ranges', () => {
  assert.equal(API_VERSION, '2.0.0');
  assert.ok(satisfies('2.0.0', '^2.0.0'));
  assert.ok(satisfies('2.5.1', '^2.0.0'));
  assert.ok(!satisfies('3.0.0', '^2.0.0'));
  assert.ok(!satisfies('2.0.0', '^2.1.0'));
  assert.ok(!satisfies('1.9.9', '^2.0.0'));
  assert.ok(satisfies('0.2.5', '^0.2.1'));
  assert.ok(!satisfies('0.3.0', '^0.2.1'));
  assert.ok(satisfies('2.0.0', '2.0.0'));
  assert.ok(satisfies('2.0.3', '~2.0.0'));
  assert.ok(!satisfies('2.1.0', '~2.0.0'));
  assert.ok(satisfies('9.0.0', '>=2.0.0'));
  assert.ok(satisfies('2.0.0', '*'));
  assert.ok(satisfies('2.0.0', '^1.0.0 || ^2.0.0'));
  assert.ok(!satisfies('2.0.0', 'banana'));
  assert.equal(compareSemver('1.2.3', '1.10.0'), -1);
  assert.equal(compareSemver('1.0.0-beta', '1.0.0'), -1);
});

test('a minimal manifest validates and is normalised', () => {
  const v = validateManifest(base, { expectedId: 'tasks' });
  assert.equal(v.ok, true, v.errors.join());
  const m = v.manifest;
  assert.deepEqual(m.tools, []);
  assert.deepEqual(m.events, { emits: [], subscribes: [] });
  assert.deepEqual(m.surfaces.views, []);
  assert.deepEqual(m.devices, ['phone', 'desktop', 'kiosk', 'bubble']);
  assert.equal(m.enabledByDefault, true);
  assert.equal(m.design, 'pending');
});

test('manifest errors', () => {
  const bad = (patch, re, opts) => {
    const v = validateManifest({ ...base, ...patch }, opts);
    assert.equal(v.ok, false, JSON.stringify(patch));
    assert.match(v.errors.join(' | '), re);
  };
  bad({ id: 'Tasks' }, /id/);
  bad({ id: 'x' }, /id/);
  bad({ version: '1.0' }, /semver/);
  bad({ engines: { kacey: '^3.0.0' } }, /nesplňuje/);
  bad({ engines: { kacey: '^1.0.0' } }, /nesplňuje/);
  bad({}, /neodpovídá složce/, { expectedId: 'other' });
  bad({ id: 'settings' }, /rezervované/);
  bad({ events: { emits: ['other.changed'] } }, /musí začínat/);
  bad({ routes: ['/api/plugins/x'] }, /vyhrazená/);
  bad({ routes: ['/p/x'] }, /vyhrazená/);
  bad({ routes: ['api/no-slash'] }, /route/);
  bad({ tools: ['bad name'] }, /nástroje/);
  bad({ provides: ['tasks'] }, /jmeno\.v1/);
  bad({ settings: { k: { type: 'enum' } } }, /options/);
  assert.equal(validateManifest(null).ok, false);
  assert.equal(validateManifest([]).ok, false);
  const w = validateManifest({ ...base, capabilities: ['db', 'host:lightsd', 'teleport'] });
  assert.equal(w.ok, true);
  assert.deepEqual(w.warnings, ['neznámá schopnost "teleport"']);
  assert.equal(validateManifest({ ...base, routes: ['/api/tasks'] }).ok, true);
  assert.equal(validateManifest({ ...base, routes: ['/api/plugins-x'] }).ok, true);
});

test('settings values are checked against their type', () => {
  assert.equal(checkSetting({ type: 'boolean' }, true).ok, true);
  assert.equal(checkSetting({ type: 'boolean' }, 'yes').ok, false);
  assert.equal(checkSetting({ type: 'integer', min: 1, max: 5 }, 3).ok, true);
  assert.equal(checkSetting({ type: 'integer', min: 1, max: 5 }, 9).ok, false);
  assert.equal(checkSetting({ type: 'integer' }, 1.5).ok, false);
  assert.equal(checkSetting({ type: 'enum', options: ['a', { value: 'b', label: 'B' }] }, 'b').ok, true);
  assert.equal(checkSetting({ type: 'enum', options: ['a'] }, 'c').ok, false);
  assert.equal(checkSetting(undefined, 1).ok, false);
});

test('shop: the words of the page Pluginy', () => {
  const shop = { line: 'Řekneš to a je z toho úkol', category: 'day', does: ['Jedna', 'Dvě', 'Tři'], order: 1 };
  assert.deepEqual(validateManifest({ ...base, shop }).manifest.shop, shop);
  for (const bad of [{ ...shop, line: '' }, { ...shop, category: 'jinde' }, { ...shop, does: ['1', '2', '3', '4'] }, { does: [] }, { ...shop, line: 'x'.repeat(91) }]) {
    assert.equal(validateManifest({ ...base, shop: bad }).ok, false, JSON.stringify(bad));
  }
});
