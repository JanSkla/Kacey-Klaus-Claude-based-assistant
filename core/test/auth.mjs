// The sign-in (core/auth.js, core/auth-store.js, tools/auth.mjs): what is open
// without it, the password, the display's PIN, the phone's relay key, wrong
// tries (they wait, they never lock for good), the file gone or broken, signing
// a device out closes what it has open, and the way back over the command line.
// Run: node core/test/auth.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';

import { REPO, workspace } from './_helpers.mjs';
import { createAuth, createThrottle, readCookie, withoutSession } from '../auth.js';
import { createAuthStore, makeHash } from '../auth-store.js';
import { makeFrameProxy } from '../frameproxy.js';

let passed = 0;
async function test(name, fn) {
  const t0 = performance.now();
  try { await fn(); passed++; if (process.env.DEBUG) console.log(`${Math.round(performance.now() - t0)} ms  ${name}`); } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`, err.cause || ''); }
}

const ws = workspace('auth', { plugins: [] });
const file = path.join(ws.dataDir, 'auth.json');
const PASSWORD = 'správné heslo kočka', PIN = '482913';
let clock = Date.parse('2026-12-29T10:00:00Z');
let marked = false, woke = 0;
let around = { mains: true, gateway: 'aa:aa:aa:aa:aa:aa' };
const store = createAuthStore(file, { wasSet: () => marked });
const auth = createAuth({
  store, pages: { login: path.join(REPO, 'public', 'login.html') }, wake: () => { woke++; },
  now: () => clock, sleep: async () => {}, surroundings: () => ({ ...around }),
});
const app = express();
app.use(auth.gate);
app.use(auth.router());
app.get('/api/health', (_q, r) => r.json({ ok: true }));
app.get('/api/app', (_q, r) => r.json({ secret: 1 }));
app.post('/api/app', (_q, r) => r.json({ ok: true }));
app.post(['/api/notify', '/api/location'], (_q, r) => r.json({ ok: true, alerts: [] }));
app.get('/api/stream', (_q, r) => { r.setHeader('Content-Type', 'text/event-stream'); r.flushHeaders(); r.write('data: 1\n\n'); });
app.get('/', (_q, r) => r.send('KACEY'));
const server = http.createServer(app);
server.on('upgrade', (req, socket) => { if (auth.gateUpgrade(req, socket)) socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port, base = `http://127.0.0.1:${port}`;

/* `via`: as tailscale serve brings it — not this machine's own any more. */
function call(url, { method = 'GET', body, cookie, via = '100.64.0.7', headers = {} } = {}) {
  return fetch(base + url, {
    method, redirect: 'manual',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie: `kacey_s=${cookie}` } : {}),
      ...(via ? { 'x-forwarded-for': via } : {}), ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const cookieOf = (res) => readCookie(res.headers.get('set-cookie')?.split(',')[0]);
async function signIn(opts = {}, body = {}) {
  const res = await call('/api/auth/login', { method: 'POST', body: { password: PASSWORD, name: 'Test', ...body }, ...opts });
  assert.equal(res.status, 200, await res.clone().text());
  return { cookie: cookieOf(res), body: await res.json(), raw: res.headers.get('set-cookie') };
}
/** The raw answer's status line to a WebSocket request, and the socket. */
function upgrade({ cookie, origin, via = '100.64.0.7' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/ws', headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', ...(cookie ? { Cookie: `kacey_s=${cookie}` } : {}), ...(origin ? { Origin: origin } : {}), ...(via ? { 'X-Forwarded-For': via } : {}),
    } });
    req.on('upgrade', (res, socket) => resolve({ status: 101, socket }));
    req.on('response', (res) => { res.resume(); resolve({ status: res.statusCode }); });
    req.on('error', reject);
    req.end();
  });
}
const closed = (socket) => new Promise((r) => { if (socket.destroyed) r(true); socket.on('close', () => r(true)); socket.on('error', () => {}); setTimeout(() => r(false), 1500).unref(); });
function cli(args, input = '') {
  const t0 = performance.now();
  try { return spawnSync(process.execPath, ['--no-warnings', path.join(REPO, 'tools', 'auth.mjs'), ...args], { input, encoding: 'utf8', env: { ...process.env, KACEY_AUTH_FILE: file } }); } finally { if (process.env.DEBUG) console.log('  cli', args[0], Math.round(performance.now() - t0)); }
}

try {
  await test('no password yet: everything open, as before', async () => {
    assert.equal(auth.state(), 'off');
    assert.equal((await call('/api/app')).status, 200);
    assert.equal((await call('/login')).headers.get('location'), '/');
    const s = await upgrade();
    assert.equal(s.status, 101);
    s.socket.destroy();
  });

  await test('the command line sets the password and the PIN; short ones refused; the file holds no secret', () => {
    assert.equal(cli(['pin'], `${PIN}\n${PIN}\n`).status, 1);
    assert.equal(cli(['password'], 'krátké\nkrátké\n').status, 1);
    assert.equal(cli(['password'], `${PASSWORD}\njiné heslo úplně\n`).status, 1);
    assert.equal(existsSync(file), false);
    const out = cli(['password'], `${PASSWORD}\n${PASSWORD}\n`);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(cli(['pin'], '1234\n1234\n').status, 1);
    assert.equal(cli(['pin'], `${PIN}\n${PIN}\n`).status, 0);
    assert.equal(auth.state(), 'on');
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes(PASSWORD) && !text.includes(PIN));
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(ws.dataDir), ['auth.json']);
  });

  await test('without signing in: a page goes to /login, the rest is refused; only what the page needs is open', async () => {
    const page = await call('/?kiosk=1', { headers: { accept: 'text/html' } });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), `/login?next=${encodeURIComponent('/?kiosk=1')}`);
    for (const [m, u] of [['GET', '/api/app'], ['POST', '/api/app'], ['POST', '/api/notify'], ['GET', '/'], ['GET', '/js/app.js'], ['GET', '/api/auth/devices'], ['POST', '/api/auth/display'],
      ['GET', '/fonts/..%2f..%2fserver.js'], ['GET', '/icons/%2e%2e/index.html'], ['GET', '/LOGIN/../api/app'], ['GET', '/api/auth/state/../../app']]) {
      assert.equal((await call(u, { method: m })).status, 401, `${m} ${u}`);
    }
    assert.equal((await call('/api/health')).status, 200);
    assert.equal((await call('/login')).status, 200);
    assert.deepEqual((({ state, signedIn, local, pin }) => ({ state, signedIn, local, pin }))(await (await call('/api/auth/state')).json()), { state: 'on', signedIn: false, local: false, pin: false });
    assert.equal((await upgrade()).status, 401);
    assert.equal((await upgrade({ cookie: 'nonsense' })).status, 401);
  });

  await test('the password lets in; the cookie is out of reach of scripts, and Secure behind https', async () => {
    const a = await signIn({ headers: { 'x-forwarded-proto': 'https' } });
    assert.match(a.raw, /HttpOnly; SameSite=Lax; Secure; Max-Age=/);
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 200);
    assert.ok(!readFileSync(file, 'utf8').includes(a.cookie));
    assert.equal((await upgrade({ cookie: a.cookie, origin: 'https://example.com' })).status, 403);
    assert.equal((await call('/api/app', { method: 'POST', cookie: a.cookie, headers: { origin: 'https://example.com' } })).status, 403);
    assert.equal((await call('/api/app', { method: 'POST', cookie: a.cookie, headers: { origin: base } })).status, 200);
    const s = await upgrade({ cookie: a.cookie, origin: base });
    assert.equal(s.status, 101);
    s.socket.destroy();
  });

  await test('fifty wrong tries in a row: only waiting, at most 5 minutes; the right password then works; others never notice', async () => {
    const other = await signIn({ via: '100.64.0.8' });
    let longest = 0, refused = 0;
    for (let i = 0; i < 50; i++) {
      const res = await call('/api/auth/login', { method: 'POST', body: { password: `špatně ${i}` }, via: '100.64.0.66' });
      const b = await res.json();
      assert.ok([401, 429].includes(res.status));
      if (b.wait) {
        longest = Math.max(longest, b.wait);
        const early = await call('/api/auth/login', { method: 'POST', body: { password: PASSWORD }, via: '100.64.0.66' });
        assert.equal(early.status, 429);          // even the right one waits
        refused++;
        clock += b.wait * 1000;
      }
    }
    assert.equal(longest, 300);
    assert.equal(refused, 46);
    assert.equal((await call('/api/app', { cookie: other.cookie })).status, 200);
    await signIn({ via: '100.64.0.8' });           // another device is not held up
    await signIn({ via: '100.64.0.66' });          // and neither is this one, once it waited
    assert.equal(store.get().password != null, true);
  });

  await test('many tries at once are still one at a time', async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => call('/api/auth/login', { method: 'POST', body: { password: `x${i}` }, via: '100.64.0.67' })));
    const evaluated = all.filter((r) => r.status === 401).length;
    assert.ok(evaluated <= 5, `${evaluated} tries were checked`);
  });

  await test('the throttle: five free, 30 s, 1, 2, 5, 5 minutes; an hour forgets', () => {
    let t = 0;
    const th = createThrottle({ now: () => t });
    const waits = [];
    for (let i = 0; i < 9; i++) { const w = th.miss('a'); waits.push(w); t += w * 1000; }
    assert.deepEqual(waits, [0, 0, 0, 0, 30, 60, 120, 300, 300]);
    t += 3_700_000;
    assert.equal(th.miss('a'), 0);
  });

  await test('the phone: its relay key passes notifications on and does nothing else', async () => {
    const p = await signIn({}, { kind: 'phone', name: 'Telefon' });
    const bearer = { authorization: `Bearer ${p.body.relay}` };
    assert.equal((await call('/api/notify', { method: 'POST', body: {}, headers: bearer })).status, 200);
    assert.equal((await call('/api/location', { method: 'POST', body: {}, headers: bearer })).status, 200);
    assert.equal((await call('/p/location/state', { headers: bearer })).status, 403);
    assert.equal((await call('/api/app', { headers: bearer })).status, 403);
    assert.equal((await call('/api/notify', { method: 'POST', body: {}, headers: { authorization: 'Bearer nic' } })).status, 401);
    const list = await (await call('/api/auth/devices', { cookie: p.cookie })).json();
    const me = list.devices.find((d) => d.me);
    assert.deepEqual([me.name, me.kind], ['Telefon', 'phone']);
    assert.ok(!JSON.stringify(list).includes('hash'));
    const pc = await signIn();
    assert.equal((await call('/api/auth/devices/remove', { method: 'POST', body: { id: me.id }, cookie: pc.cookie })).status, 200);
    assert.equal((await call('/api/app', { cookie: p.cookie })).status, 401);
    assert.equal((await call('/api/notify', { method: 'POST', body: {}, headers: bearer })).status, 401);
  });

  await test('signing a device out closes its socket and its stream', async () => {
    const a = await signIn(), b = await signIn();
    const s = await upgrade({ cookie: b.cookie });
    const stream = await call('/api/stream', { cookie: b.cookie });
    const reader = stream.body.getReader();
    await reader.read();
    const id = (await (await call('/api/auth/devices', { cookie: b.cookie })).json()).devices.find((d) => d.me).id;
    await call('/api/auth/devices/remove', { method: 'POST', body: { id }, cookie: a.cookie });
    assert.equal(await closed(s.socket), true);
    await assert.rejects(async () => { for (;;) if ((await reader.read()).done) throw new Error('done'); });
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 200);
  });

  await test('the display: the PIN works only on this machine, opens it, and does not reach the devices', async () => {
    assert.equal((await call('/api/auth/pin', { method: 'POST', body: { pin: PIN } })).status, 403);
    const local = { via: null };
    assert.equal((await (await call('/api/auth/state', local)).json()).pin, true);
    assert.equal((await call('/api/auth/pin', { method: 'POST', body: { pin: '000000' }, ...local })).status, 401);
    const res = await call('/api/auth/pin', { method: 'POST', body: { pin: PIN }, ...local });
    assert.equal(res.status, 200);
    assert.ok(!/Max-Age/.test(res.headers.get('set-cookie')));
    const k = cookieOf(res);
    assert.equal((await call('/api/app', { cookie: k, ...local })).status, 200);
    assert.equal((await call('/api/app', { cookie: k })).status, 401);          // the same cookie from elsewhere
    assert.equal((await call('/api/auth/devices', { cookie: k, ...local })).status, 403);
    const s = await upgrade({ cookie: k, via: null });
    const phone = await signIn();
    assert.equal((await call('/api/auth/display', { method: 'POST', body: { open: false }, cookie: phone.cookie })).status, 200);
    assert.equal(await closed(s.socket), true);
    assert.equal((await call('/api/app', { cookie: k, ...local })).status, 401);
  });

  await test('a phone unlocks the display that asks; one that does not ask stays locked', async () => {
    const phone = await signIn();
    clock += 60_000;
    assert.equal((await call('/api/auth/display', { method: 'POST', body: { open: true }, cookie: phone.cookie })).status, 409);
    assert.equal((await call('/api/auth/wait?id=abc')).status, 403);
    assert.equal((await (await call('/api/auth/wait?id=abc', { via: null })).json()).open, false);
    assert.equal((await call('/api/auth/display', { method: 'POST', body: { open: true }, cookie: phone.cookie })).status, 200);
    const res = await call('/api/auth/wait?id=abc', { via: null });
    assert.equal((await res.json()).open, true);
    assert.equal((await call('/api/app', { cookie: cookieOf(res), via: null })).status, 200);
    assert.equal(auth.kioskOpen(), true);
    assert.equal((await (await call('/api/auth/wait?id=abc', { via: null })).json()).open, false);   // once
  });

  await test('the locked display: a chime when the morning starts, a touch wakes the panel', async () => {
    auth.chime();
    assert.equal((await (await call('/api/auth/wait?id=z', { via: null })).json()).chime, 0);       // it is open: the page itself speaks
    auth.lockKiosk('test');
    auth.chime();
    const b = await (await call('/api/auth/wait?id=z', { via: null })).json();
    assert.equal(b.chime, clock);
    clock += 61_000;
    assert.equal((await (await call('/api/auth/wait?id=z', { via: null })).json()).chime, 0);
    await call('/api/auth/touch', { method: 'POST' });
    assert.equal(woke, 0);
    await call('/api/auth/touch', { method: 'POST', via: null });
    assert.equal(woke, 1);
  });

  await test('changing the password and the PIN needs the present password', async () => {
    const a = await signIn();
    const put = (url, body) => call(url, { method: 'POST', body, cookie: a.cookie });
    assert.equal((await put('/api/auth/password', { password: 'ne', next: 'úplně nové heslo' })).status, 401);
    assert.equal((await put('/api/auth/password', { password: PASSWORD, next: 'málo' })).status, 400);
    assert.equal((await put('/api/auth/password', { password: PASSWORD, next: 'úplně nové heslo' })).status, 200);
    assert.equal((await put('/api/auth/password', { password: 'úplně nové heslo', next: PASSWORD })).status, 200);
    assert.equal((await put('/api/auth/pin/set', { password: PASSWORD, pin: '12ab56' })).status, 400);
    assert.equal((await put('/api/auth/pin/set', { password: PASSWORD, pin: '654321' })).status, 200);
    assert.equal((await call('/api/auth/pin', { method: 'POST', body: { pin: '654321' }, via: null })).status, 200);
  });

  await test('lock everything: only the device that asked stays', async () => {
    const a = await signIn(), b = await signIn();
    assert.equal((await call('/api/auth/lock-all', { method: 'POST', cookie: a.cookie })).status, 200);
    assert.equal((await call('/api/app', { cookie: b.cookie })).status, 401);
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 200);
    assert.equal(auth.kioskOpen(), false);
    await call('/api/auth/logout', { method: 'POST', cookie: a.cookie });
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 401);
  });

  await test('tools on this machine: the local key from the file, and only from here', async () => {
    const key = { 'x-kacey-local': store.get().localKey };
    assert.equal((await call('/api/app', { via: null, headers: key })).status, 200);
    assert.equal((await call('/api/app', { headers: key })).status, 401);
    assert.equal((await call('/api/app', { via: null, headers: { 'x-kacey-local': 'x' } })).status, 401);
  });

  await test('a forgotten password: set again over the command line, without a restart; devices stay', async () => {
    const a = await signIn();
    assert.equal(cli(['password'], 'nové heslo po zapomenutí\nnové heslo po zapomenutí\n').status, 0);
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 200);
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { password: PASSWORD } })).status, 401);
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { password: 'nové heslo po zapomenutí' } })).status, 200);
    assert.equal(cli(['off']).status, 0);
    assert.equal((await call('/api/app')).status, 200);
    assert.equal(cli(['on']).status, 0);
    assert.equal((await call('/api/app')).status, 401);
    assert.equal(cli(['signout']).status, 0);
    assert.equal((await call('/api/app', { cookie: a.cookie })).status, 401);
    assert.match(cli(['status']).stdout, /zapnuté/);
  });

  await test('a broken file closes Kacey, says what to do, and the command line mends it', async () => {
    const good = readFileSync(file);
    for (const bad of ['', '{', '{"v":1}', good.toString().replace(/"hash": "[0-9a-f]{8}/, '"hash": "')]) {
      writeFileSync(file, bad);
      assert.equal(auth.state(), 'broken', JSON.stringify(bad.slice(0, 20)));
      assert.equal((await call('/api/app')).status, 401);
      assert.equal((await (await call('/api/auth/state')).json()).state, 'broken');
      assert.equal((await upgrade()).status, 401);
    }
    assert.equal(cli(['password'], `${PASSWORD}\n${PASSWORD}\n`).status, 0);
    assert.equal(auth.state(), 'on');
    await signIn();
    assert.equal(readdirSync(ws.dataDir).filter((f) => f.startsWith('auth.json.broken-')).length, 1);
  });

  await test('a file that is gone: closed when a password had been set, open on a new install', async () => {
    rmSync(file);
    assert.equal(auth.state(), 'off');
    marked = true;
    assert.equal(auth.state(), 'broken');
    assert.equal((await call('/api/app')).status, 401);
    assert.equal(cli(['password'], `${PASSWORD}\n${PASSWORD}\n`).status, 0);
    assert.equal(auth.state(), 'on');
    marked = false;
  });

  await test('a restart locks the display and keeps the devices', async () => {
    const a = await signIn();
    const again = createAuth({ store: createAuthStore(file), pages: {}, now: () => clock });
    const req = { headers: { cookie: `kacey_s=${a.cookie}` }, socket: { localAddress: '100.1.1.1', remoteAddress: '100.1.1.2' } };
    assert.equal(again.identify(req).kind, 'device');
    assert.equal(again.kioskOpen(), false);
    again.stop();
  });

  await test('another app behind the proxy never sees the session; the preview answers only to Kacey', async () => {
    assert.equal(withoutSession('a=1; kacey_s=tajné; b=2'), 'a=1; b=2');
    const seen = [];
    const target = http.createServer((q, r) => { seen.push(q.headers); r.setHeader('content-type', 'text/plain'); r.end('x'); });
    await new Promise((r) => target.listen(0, '127.0.0.1', r));
    const px = express();
    px.use('/preview', makeFrameProxy({ prefix: '/preview', target: () => `http://127.0.0.1:${target.address().port}`, waiting: '', headers: () => ({ 'x-kacey-preview': 'k' }) }).http);
    const front = px.listen(0, '127.0.0.1');
    await new Promise((r) => front.on('listening', r));
    await (await fetch(`http://127.0.0.1:${front.address().port}/preview/a`, { headers: { cookie: 'kacey_s=tajné; z=1', authorization: 'Bearer x' } })).text();
    assert.equal(seen[0].cookie, 'z=1');
    assert.equal(seen[0].authorization, undefined);
    assert.equal(seen[0]['x-kacey-preview'], 'k');
    front.close(); target.close();

    const pre = createAuth({ store, preview: { on: true, key: 'k' } });
    const ask = (p, headers = {}) => { let code = 200; pre.gate({ path: p, method: 'GET', headers }, { status(c) { code = c; return this; }, json() {} }, () => {}); return code; };
    assert.equal(ask('/api/app'), 403);
    assert.equal(ask('/api/health'), 200);
    assert.equal(ask('/api/app', { 'x-kacey-preview': 'k' }), 200);
    pre.stop();
  });

  await test('the notebook carried away: off the charger, another network', async () => {
    const real = global.setInterval;
    const ticks = [];
    global.setInterval = (fn, ms) => { if (ms === 5000) { ticks.push(fn); return { unref() {} }; } return real(fn, ms); };
    try {
      const hash = await makeHash(PIN);
      store.update((s) => { s.pin = hash; });
      const open = async () => { ticks.length = 0; around = { mains: true, gateway: 'aa:aa:aa:aa:aa:aa' }; assert.equal((await call('/api/auth/pin', { method: 'POST', body: { pin: PIN }, via: null })).status, 200); };
      const tick = (s) => { clock += s * 1000; ticks.forEach((f) => f()); };
      await open();
      around.mains = false; tick(5); tick(20); assert.equal(auth.kioskOpen(), true);
      around.mains = true; tick(5); around.mains = false; tick(5); tick(29); assert.equal(auth.kioskOpen(), true);   // a short blackout
      tick(5); assert.equal(auth.kioskOpen(), false);
      await open();
      around.gateway = '?'; tick(600); assert.equal(auth.kioskOpen(), true);
      around.gateway = 'bb:bb:bb:bb:bb:bb'; tick(5); assert.equal(auth.kioskOpen(), false);
      await open();
      around.gateway = null; tick(5); tick(200); assert.equal(auth.kioskOpen(), true);
      tick(100); assert.equal(auth.kioskOpen(), false);
    } finally { global.setInterval = real; }
  });
} finally {
  auth.stop();
  server.closeAllConnections();
  server.close();
  ws.cleanup();
}
console.log(`auth: ${passed} passed`);
