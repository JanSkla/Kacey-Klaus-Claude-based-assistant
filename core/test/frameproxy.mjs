// ctx.frameProxy (core/frameproxy.js): a local app served under a path of
// Kacey's origin — HTML gets <base> + the shim, everything else passes
// through, the app being down gives the waiting page; the prefix must be the
// plugin's own or declared in manifest.routes.
// Run: node core/test/frameproxy.mjs

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { boot, workspace } from './_helpers.mjs';

const ws = workspace('frameproxy', { plugins: [] });
const app = http.createServer((req, res) => {
  if (req.url.split('?')[0] === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: 'x' });
    res.end('<!doctype html><html><head><title>K</title></head><body><img src="/a.png">new</body></html>');
  } else if (req.url === '/away') { res.writeHead(302, { location: '/login' }); res.end(); }
  else { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ path: req.url })); }
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));

const dir = path.join(ws.pluginsDir, 'framer');
mkdirSync(path.join(dir, 'server'), { recursive: true });
writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
  id: 'framer', name: 'framer', version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true, routes: ['/framed'],
}));
writeFileSync(path.join(dir, 'server', 'index.js'), `export async function start(ctx) {
  const up = ctx.frameProxy({ prefix: '/framed', target: () => 'http://127.0.0.1:${app.address().port}', waiting: 'cekam', own: ['/api/voice'] });
  ctx.routes.use('/framed', up.http);
  globalThis.__refused = [];
  for (const o of [{ prefix: '/elsewhere', target: () => '' }, { prefix: '/framedX', target: () => '' }, { prefix: '/framed' }]) {
    try { ctx.frameProxy(o); } catch (e) { globalThis.__refused.push(e.message); }
  }
  ctx.frameProxy({ prefix: '/p/framer/x/', target: () => '' });
}\n`);

const b = await boot(ws, { http: true });
try {
  assert.equal(b.skel.host.get('framer').status, 'running', b.skel.host.get('framer').error || '');
  assert.equal(globalThis.__refused.length, 3);
  assert.match(globalThis.__refused[0], /\/elsewhere/);

  const page = await fetch(`${b.url}/framed/?embed=1`);
  const html = await page.text();
  assert.match(html, /<head><base href="\/framed\/"><script>/);
  assert.match(html, /<img src="\/framed\/a\.png">new/);
  assert.equal(page.headers.get('etag'), null);

  // The shim itself: the app's addresses go under the prefix, Kacey's own and other hosts stay.
  const asked = [];
  class Sock { constructor(u) { asked.push(u); } }
  const win = { fetch: (u) => { asked.push(u); }, WebSocket: Sock, EventSource: Sock };
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  new Function('window', 'location', 'XMLHttpRequest', 'navigator', code)(win, new URL('http://k:1/framed/'), class { open() {} }, {});
  for (const u of ['/api/now', 'http://k:1/api/voice/events', 'http://k:1/api/voicemail', 'http://else/api/now']) win.fetch(u);
  new win.EventSource('http://k:1/api/voice/events');
  new win.WebSocket('ws://k:1/ws');
  assert.deepEqual(asked, ['http://k:1/framed/api/now', 'http://k:1/api/voice/events', 'http://k:1/framed/api/voicemail',
    'http://else/api/now', 'http://k:1/api/voice/events', 'ws://k:1/framed/ws']);

  assert.equal((await fetch(`${b.url}/framed/api/health?x=1`).then((r) => r.json())).path, '/api/health?x=1');
  assert.equal((await fetch(`${b.url}/framed/away`, { redirect: 'manual' })).headers.get('location'), '/framed/login');

  await new Promise((r) => { app.close(r); app.closeAllConnections(); });
  const down = await fetch(`${b.url}/framed/`);
  assert.equal(down.status, 503);
  assert.equal(await down.text(), 'cekam');
} finally {
  await b.close();
  ws.cleanup();
}
console.log('core frameproxy: ok');
