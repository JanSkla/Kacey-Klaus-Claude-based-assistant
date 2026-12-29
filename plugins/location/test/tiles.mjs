// The tile cache (server/tiles.js) against a local stand-in for the map supplier. Nothing here reaches the internet.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { SOURCE, USER_AGENT, expiry, makeTiles, tileOf } from '../server/tiles.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(HERE, '.tmp', `tiles-${process.pid}`);
mkdirSync(root, { recursive: true });
const DAY = 864e5;
const PNG = (n = 100) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(n - 4, 7)]);

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack}`); }
}

const seen = [];
let answer = (req, res) => res.writeHead(200, { 'content-type': 'image/png', etag: '"a"' }).end(PNG());
const server = http.createServer((req, res) => { seen.push({ url: req.url, headers: req.headers }); answer(req, res); });
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const source = `http://127.0.0.1:${server.address().port}/{z}/{x}/{y}.png`;

const sql = new DatabaseSync(':memory:');
sql.exec(/CREATE TABLE \{\{t:tile\}\}[\s\S]*?\);/.exec(readFileSync(path.join(HERE, '..', 'migrations', '001_init.sql'), 'utf8'))[0].replace('{{t:tile}}', 'tile'));
const db = { t: (n) => n, get: (q, ...p) => sql.prepare(q).get(...p), all: (q, ...p) => sql.prepare(q).all(...p), run: (q, ...p) => sql.prepare(q).run(...p) };
let now = Date.parse('2027-01-11T08:00:00Z');
const make = (o = {}) => makeTiles({ db, dir: () => root, source, now: () => now, ...o });
const status = (p) => p.then(() => 200, (e) => e.status);
const ok = answer;

await test('only tiles that exist; the real address is OpenStreetMap over https', () => {
  assert.deepEqual(tileOf('12', '2207', '1387'), { z: 12, x: 2207, y: 1387 });
  for (const bad of [['20', '0', '0'], ['3', '8', '0'], ['3', '0', '8'], ['-1', '0', '0'], ['3', '1.5', '0'], ['3', '..', '0'], ['3', '', '0']]) assert.equal(tileOf(...bad), null, bad.join());
  assert.equal(SOURCE, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
});

await test('kept at least 7 days, longer when the supplier says so', () => {
  const e = (h) => (expiry(new Headers(h), now) - now) / DAY;
  assert.equal(e({}), 7);
  assert.equal(e({ 'cache-control': 'max-age=60' }), 7);
  assert.equal(e({ 'cache-control': 'public, max-age=864000', age: '86400' }), 9);
  assert.equal(e({ expires: new Date(now + 20 * DAY).toUTCString() }), 20);
  assert.equal(e({ 'cache-control': 'max-age=99999999999' }), 365);
});

const tiles = make();
await test('one fetch for many askers, then from the disk; the request names Kacey and nobody else', async () => {
  const all = await Promise.all([1, 2, 3, 4].map(() => tiles.get('5', '1', '1')));
  assert.ok(all.every((t) => t.body.equals(PNG())));
  await tiles.get('5', '1', '1');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers['user-agent'], USER_AGENT);
  assert.equal(seen[0].headers.referer, undefined);
  assert.equal(all[0].maxAge, 7 * 86400);
  assert.ok(existsSync(path.join(root, '5', '1', '1.png')));
});

await test('an old one is asked about with its etag; 304 keeps the file', async () => {
  now += 8 * DAY;
  answer = (req, res) => res.writeHead(req.headers['if-none-match'] === '"a"' ? 304 : 500).end();
  const t = await tiles.get('5', '1', '1');
  assert.deepEqual([t.stale, t.body.length, seen.length], [false, 100, 2]);
  await tiles.get('5', '1', '1');
  assert.equal(seen.length, 2);
});

await test('at most two at a time', async () => {
  let open = 0, most = 0;
  answer = (req, res) => { most = Math.max(most, ++open); setTimeout(() => { open--; ok(req, res); }, 30); };
  await Promise.all([0, 1, 2, 3, 4, 5].map((x) => tiles.get('6', x, '1')));
  assert.equal(most, 2);
});

await test('a tile the page no longer waits for is not fetched', async () => {
  answer = (req, res) => setTimeout(() => ok(req, res), 40);
  const before = seen.length, gone = new AbortController();
  const first = [0, 1].map((x) => tiles.get('7', x, '1'));
  const left = status(tiles.get('7', '2', '1', { signal: gone.signal }));
  gone.abort();
  assert.equal(await left, 499);
  await Promise.all(first);
  await tiles.get('7', '3', '1');
  assert.deepEqual(seen.slice(before).map((s) => s.url).sort(), ['/7/0/1.png', '/7/1/1.png', '/7/3/1.png']);
});

await test('the supplier fails: the old tile stays, a new one is 502, and it gets a pause', async () => {
  now += 8 * DAY;
  answer = (req, res) => res.writeHead(503, { 'retry-after': '120' }).end();
  const before = seen.length;
  const t = await tiles.get('5', '1', '1');
  assert.deepEqual([t.stale, t.maxAge, t.body.length], [true, 300, 100]);
  assert.equal(await status(tiles.get('8', '1', '1')), 502);
  assert.equal(seen.length, before + 1);
  answer = ok;
  now += 60000;
  assert.equal(await status(tiles.get('8', '1', '1')), 502);
  now += 61000;
  assert.equal(await status(tiles.get('8', '1', '1')), 200);
});

await test('404, something that is no picture, silence, nobody there', async () => {
  assert.equal(await status(tiles.get('3', '9', '0')), 404);
  answer = (req, res) => res.writeHead(404).end();
  assert.equal(await status(tiles.get('9', '1', '1')), 404);
  answer = (req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html>blocked</html>');
  assert.equal(await status(tiles.get('9', '1', '1')), 502);
  answer = () => {};
  const slow = make({ timeoutMs: 80 });
  assert.equal(await status(slow.get('9', '1', '1')), 502);
  server.closeAllConnections();
  const nobody = make({ source: 'http://127.0.0.1:1/{z}/{x}/{y}.png' });
  assert.equal(await status(nobody.get('9', '1', '1')), 502);
  assert.ok(!existsSync(path.join(root, '9')));
});

await test('over the limit the longest unseen go', async () => {
  answer = ok;
  now += 2 * DAY;
  await tiles.get('5', '1', '1');            // seen today
  const small = make({ maxBytes: tiles.bytes() });
  await small.get('10', '1', '1');
  const left = db.all('SELECT tile, bytes FROM tile').map((r) => r.tile);
  assert.ok(small.bytes() <= tiles.bytes() * 0.9 + 1);
  assert.equal(small.bytes(), left.length * 100);
  assert.ok(left.includes('5/1/1') && left.includes('10/1/1') && !left.includes('6/0/1'));
  assert.ok(!existsSync(path.join(root, '6', '0', '1.png')));
});

await test('stopping lets go of what is on its way', async () => {
  answer = () => {};
  const t = make(), waiting = [1, 2, 3].map((x) => status(t.get('11', x, '1')));
  await new Promise((r) => { setTimeout(r, 30); });
  t.close();
  assert.deepEqual(await Promise.all(waiting), [502, 502, 502]);
});

server.closeAllConnections();
server.close();
try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows may still hold it */ }
console.log(`location tiles: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
