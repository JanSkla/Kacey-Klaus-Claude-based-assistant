/* node posters.mjs <film…>: the still picture of each film for its tile, without the caption, day and evening */
import { spawn, execFileSync } from 'node:child_process'; import { createServer } from 'node:http'; import { readFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'; import { createRequire } from 'node:module'; import path from 'node:path'; import os from 'node:os';
const D = path.dirname(new URL(import.meta.url).pathname.slice(1)); const WebSocket = createRequire(import.meta.url)('ws');
const names = process.argv.slice(2); const name = 'posters';
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };
const srv = createServer((q, r) => { const u = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = u.endsWith('.ttf') ? path.join(D, '../../public/fonts', path.basename(u)) : path.join(D, u); if (!existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const B = `http://127.0.0.1:${srv.address().port}`;
const tmp = path.join(D, 'tmp', name + '-' + process.pid); mkdirSync(tmp, { recursive: true });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${tmp}/edge`, '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });
let code = 0;
try {
  let port; for (let i = 0; i < 100 && !port; i++) { await new Promise((r) => setTimeout(r, 100)); try { port = readFileSync(`${tmp}/edge/DevToolsActivePort`, 'utf8').split('\n')[0]; } catch {} }
  const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let n = 0; const w = new Map(), errs = []; ws.on('message', (m) => { m = JSON.parse(m); if (m.id) { w.get(m.id)?.(m); w.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; w.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (e) => { const r = await cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Emulation.setDeviceMetricsOverride', { width: 640, height: 640, deviceScaleFactor: 1, mobile: false });
  const snap = async (at) => { await ev(`seek(${at}); new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`); return Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'); };
  for (const id of names) for (const theme of ['day', 'evening']) {
    await cdp('Page.navigate', { url: `${B}/film.html?film=${id}&theme=${theme}` });
    for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 100)); if (await ev(`window.ready===true&&location.search.includes('film=${id}&theme=${theme}')`).catch(() => 0)) break; }
    await ev(`document.head.insertAdjacentHTML('beforeend','<style>.cap{display:none!important}</style>')`);
    writeFileSync(`${D}/out/${id}-${theme}-poster.png`, await snap((await ev('window.film')).poster));
  }
  console.log(names.length * 2, 'posters');
  await cdp('Browser.close'); ws.close();
} catch (e) { console.error('FAILED', e.message); code = 1; } finally { edge.kill(); srv.close(); await new Promise((r) => setTimeout(r, 600)); try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} process.exit(code); }
