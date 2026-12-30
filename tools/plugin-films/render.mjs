/* node render.mjs <film> [sheet|video] [day|evening|both]
   sheet: out/<film>-<theme>-sheet.png, 12 moments + the poster at tile size (fast, for looking). video: out/<film>-<theme>.mp4 + .webp + -poster.png */
import { spawn, execFileSync } from 'node:child_process'; import { createServer } from 'node:http'; import { readFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'; import { createRequire } from 'node:module'; import path from 'node:path'; import os from 'node:os';
const D = path.dirname(new URL(import.meta.url).pathname.slice(1)); const WebSocket = createRequire(import.meta.url)('ws');
const [name, mode = 'sheet', which = 'day'] = process.argv.slice(2); const FPS = 25;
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
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  mkdirSync(`${D}/out`, { recursive: true });
  for (const theme of which === 'both' ? ['day', 'evening'] : [which]) {
    await cdp('Page.navigate', { url: `${B}/film.html?film=${name}&theme=${theme}` });
    for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 100)); if (errs.length) throw new Error(errs.join('\n')); if (await ev('window.ready===true').catch(() => 0)) break; }
    const { seconds, poster } = await ev('window.film'); const o = `${D}/out/${name}-${theme}`;
    if (mode === 'sheet') {
      for (let i = 0; i < 12; i++) writeFileSync(`${tmp}/s${String(i).padStart(2, '0')}.png`, await snap(i * seconds / 12)); writeFileSync(`${tmp}/p.png`, await snap(poster));
      ff('-i', `${tmp}/s%02d.png`, '-i', `${tmp}/p.png`, '-filter_complex', '[0]format=rgb24,scale=300:300,tile=4x3:padding=8:color=0x444444[a];[1]format=rgb24,scale=180:180:flags=area,pad=200:916:10:10:color=0x444444[b];[a][b]hstack', '-frames:v', '1', `${o}-sheet.png`); console.log(`${o}-sheet.png`, seconds + ' s');
    } else {
      const N = Math.round(seconds * FPS); for (let i = 0; i < N; i++) writeFileSync(`${tmp}/f${String(i).padStart(4, '0')}.png`, await snap(i / FPS)); writeFileSync(`${o}-poster.png`, await snap(poster));
      ff('-framerate', String(FPS), '-i', `${tmp}/f%04d.png`, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${o}.mp4`);
      ff('-framerate', String(FPS), '-i', `${tmp}/f%04d.png`, '-vf', 'fps=15,scale=480:480:flags=lanczos', '-c:v', 'libwebp_anim', '-quality', '72', '-compression_level', '5', '-loop', '0', `${o}.webp`); console.log(`${o}.mp4/.webp`, N + ' frames');
    }
    if (errs.length) throw new Error(errs.join('\n'));
  }
  await cdp('Browser.close'); ws.close();
} catch (e) { console.error('FAILED', e.message); code = 1; } finally { edge.kill(); srv.close(); await new Promise((r) => setTimeout(r, 600)); try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} process.exit(code); }
