// The page Pluginy: a plugin's film, picture and words, what turns on with it, the first choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { boot, j, REPO, workspace } from './_helpers.mjs';

const post = (u, json = {}) => j(u, { method: 'POST', json });

test('film, picture, needs, usedBy; only the shop files are served', async () => {
  const ws = workspace('shop');
  const dir = path.join(ws.pluginsDir, 'provider', 'shop');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'day.mp4'), Buffer.alloc(1000, 7));
  writeFileSync(path.join(dir, 'day.png'), 'png');
  writeFileSync(path.join(dir, 'evening.png'), 'png');
  writeFileSync(path.join(dir, 'page.html'), '<script>1</script>');
  const b = await boot(ws, { http: true });
  const list = async () => Object.fromEntries((await j(`${b.url}/api/plugins`)).body.plugins.map((p) => [p.id, p]));
  try {
    let all = await list();
    assert.deepEqual(all.provider.shop, {
      line: '', category: null, does: [], order: null,
      film: { day: '/plugins/provider/shop/day.mp4', evening: '/plugins/provider/shop/day.mp4' },
      picture: { day: '/plugins/provider/shop/day.png', evening: '/plugins/provider/shop/evening.png' },
    });
    assert.equal(all.consumer.shop.film, null);
    assert.deepEqual(all.provider.usedBy, ['consumer']);

    const part = await fetch(b.url + all.provider.shop.film.day, { headers: { range: 'bytes=0-99' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    for (const p of ['shop/page.html', 'shop/', 'shop/../manifest.json', 'shop/sub/day.png']) assert.equal((await fetch(`${b.url}/plugins/provider/${p}`)).status, 404, p);

    // off together, on together
    await post(`${b.url}/api/plugins/provider/disable`, { cascade: true });
    all = await list();
    assert.deepEqual(all.consumer.needs, ['provider']);
    assert.deepEqual(all.provider.needs, []);
    const r = await post(`${b.url}/api/plugins/consumer/enable`, { cascade: true });
    assert.deepEqual([...r.body.affected].sort(), ['consumer', 'provider']);
    assert.deepEqual((await list()).consumer.needs, []);
  } finally { await b.close(); ws.cleanup(); }
});

test('the first choice: once, only on a new installation, never the base', async () => {
  const ws = workspace('first');
  const mf = path.join(ws.pluginsDir, 'migrator', 'manifest.json');
  writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, 'utf8')), core: true }));
  let b = await boot(ws, { http: true });
  const first = async () => (await j(`${b.url}/api/system`)).body.firstChoice;
  const status = (id) => b.skel.host.get(id).status;
  try {
    assert.equal(await first(), true);
    let r = await post(`${b.url}/api/plugins/choose`, { on: [], off: ['provider', 'consumer', 'migrator', 'nobody'] });
    assert.deepEqual(r.body, { ok: true, failed: [] });
    assert.deepEqual([status('provider'), status('consumer'), status('migrator')], ['installed', 'installed', 'running']);
    assert.equal(await first(), false);
    r = await post(`${b.url}/api/plugins/choose`, { on: ['consumer'] });
    assert.equal(r.status, 409);
    await b.close();
    b = await boot(ws, { http: true });            // the choice outlives a restart
    assert.equal(await first(), false);
    assert.deepEqual([status('provider'), status('consumer')], ['installed', 'installed']);
  } finally { await b.close(); ws.cleanup(); }
});

test('the first choice turns on what the chosen ones need, even when it is in off', async () => {
  const ws = workspace('first2');
  const b = await boot(ws, { http: true });
  try {
    const r = await post(`${b.url}/api/plugins/choose`, { on: ['consumer'], off: ['provider', 'migrator'] });
    assert.deepEqual(r.body, { ok: true, failed: [] });
    assert.deepEqual(['consumer', 'provider', 'migrator'].map((id) => b.skel.host.get(id).status), ['running', 'running', 'installed']);
  } finally { await b.close(); ws.cleanup(); }
});

test('every plugin in git has its words, two films and two pictures', () => {
  const root = path.join(REPO, 'plugins');
  for (const id of readdirSync(root)) {
    const mf = path.join(root, id, 'manifest.json');
    if (id.startsWith('.') || !existsSync(mf) || existsSync(path.join(root, id, '.kacey-install.json'))) continue;
    const m = JSON.parse(readFileSync(mf, 'utf8'));
    if (!m.shop) { assert.equal(existsSync(path.join(root, id, 'shop')), false, id); continue; }   // built by Kacey: its icon stands there
    assert.equal(m.shop.does.length, 3, id);
    for (const f of ['day.mp4', 'evening.mp4', 'day.png', 'evening.png']) {
      const size = statSync(path.join(root, id, 'shop', f)).size;
      assert.ok(size > 1000 && size < 700 * 1024, `${id}/shop/${f}: ${size}`);
    }
  }
});
