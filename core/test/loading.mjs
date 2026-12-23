/* The opening animation (public/js/loading.js) covers the page on every load,
   a reload and the Android bubble too, until app.js says the plugins are in; and
   the plugins' clients are fetched together (public/js/core/plugins.js), with
   app.js waiting for all of it. loading.js is a classic script: it runs here on
   a stand-in page with its own clock. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const SRC = read('public/js/loading.js');

function page({ search = '', framed = false, native = null, reduce = false, plays = true } = {}) {
  let now = 1000, seq = 0; const timers = new Map(), keys = new Set(), attrs = new Map(), kids = [];
  const every = (fn, ms, again) => { timers.set(++seq, { fn, at: now + ms, ms: again ? ms : 0 }); return seq; };
  const clear = (id) => timers.delete(id);
  const node = (tag) => ({ tagName: tag.toUpperCase(), style: {}, setAttribute() {}, currentTime: tag === 'video' ? 0 : undefined, ended: false, pause() {}, play: () => (plays ? Promise.resolve() : { catch: (f) => f(new Error('refused')) }) });
  let skip; const dots = [1, 2, 3, 4, 5].map(() => ({ style: {} }));
  const box = {
    hidden: true, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), querySelectorAll: () => dots,
    querySelector: () => ({ addEventListener: (_t, f) => { skip = f; } }), get firstChild() { return kids[0] || null; },
    insertBefore: (n) => { kids.unshift(n); n.parentNode = box; }, removeChild: (n) => { kids.splice(kids.indexOf(n), 1); n.parentNode = null; },
  };
  const window = { KaceyNative: native }; window.self = window; window.top = framed ? {} : window;
  vm.runInNewContext(SRC, {
    window, location: { search }, matchMedia: () => ({ matches: reduce }), Image: function () { return node('img'); }, Date: { now: () => now },
    sessionStorage: { getItem: () => '1', setItem() {} },            // "already started once" must not matter
    document: { getElementById: () => box, createElement: node, addEventListener: (_t, f) => keys.add(f), removeEventListener: (_t, f) => keys.delete(f) },
    setTimeout: (f, ms) => every(f, ms, false), clearTimeout: clear, setInterval: (f, ms) => every(f, ms, true), clearInterval: clear,
  });
  const run = (ms, film = true) => {                                  // time passes; the film with it
    for (const end = now + ms; now < end;) {
      now += 20;
      if (film && kids[0]?.tagName === 'VIDEO') { kids[0].currentTime += 0.02; kids[0].ontimeupdate(); }
      for (const [id, t] of [...timers]) if (timers.has(id) && t.at <= now) { if (t.ms) t.at += t.ms; else timers.delete(id); t.fn(); }
    }
  };
  return { box, run, done: () => window.kaceyLoading.done(), play: () => window.kaceyLoading.play(), skip: () => skip(), key: (key) => keys.forEach((f) => f({ key })), squares: () => attrs.has('data-bar'), film: () => kids[0]?.tagName, timers };
}

test('it covers every load, the reload and the bubble too, but not a framed copy or the mock', () => {
  assert.equal(page().box.hidden, false);
  assert.equal(page({ search: '?bubble=1', native: { isBubble: () => true } }).box.hidden, false);
  assert.equal(page({ framed: true }).box.hidden, true);
  assert.equal(page({ search: '?mock=1' }).box.hidden, true);
  assert.equal(page({ search: '?embed=1' }).box.hidden, true);
});

test('it stays until the plugins are in, with the squares under the finished logo', () => {
  const p = page();
  p.run(2000); assert.equal(p.squares(), false);
  p.run(6000); assert.equal(p.box.hidden, false); assert.equal(p.squares(), true);
  p.done(); assert.equal(p.box.hidden, true); assert.equal(p.timers.size, 0, 'nothing keeps ticking');
});

test('a fast load lets the logo finish, a stalled film does not hold the app', () => {
  const fast = page(); fast.run(400); fast.done();
  assert.equal(fast.box.hidden, false);
  fast.run(1700); assert.equal(fast.box.hidden, false);
  fast.run(300); assert.equal(fast.box.hidden, true);
  const stalled = page(); stalled.run(400); stalled.done();
  stalled.run(2800, false); assert.equal(stalled.box.hidden, false);
  stalled.run(500, false); assert.equal(stalled.box.hidden, true);
});

test('a late film shows the squares, a refused one the finished logo', () => {
  const late = page(); late.run(1400, false); assert.equal(late.squares(), false);
  late.run(200, false); assert.equal(late.squares(), true);
  assert.equal(page({ plays: false }).film(), 'IMG');
  assert.equal(page({ reduce: true }).film(), 'IMG');
});

test('a tap or a key skips it, and it never stays for good', () => {
  const tap = page(); tap.skip(); assert.equal(tap.box.hidden, true);
  const key = page(); key.key('Shift'); assert.equal(key.box.hidden, false); key.key('a'); assert.equal(key.box.hidden, true);
  const never = page(); never.run(29900); assert.equal(never.box.hidden, false); never.run(200); assert.equal(never.box.hidden, true);
  const again = page(); again.skip(); again.play(); assert.equal(again.box.hidden, false); again.run(2400); assert.equal(again.box.hidden, true);
});

test('app.js waits for the plugins, their styles and the data; the clients are fetched together', () => {
  assert.match(read('public/app.js'), /Promise\.allSettled\(\[pluginsIn, store\.load\(\)\]\)\.then\(pluginsShown\)[\s\S]{0,120}kaceyLoading\.done\(\)/);
  const src = read('public/js/core/plugins.js');
  assert.match(src, /var clients = fresh\.map\([^\n]*fetchClient\(p, bust\)[^\n]*\n\s*for \([^\n]*\) await loadOne\(fresh\[i\], clients\[i\]\);/, 'all imports start before the first register');
  assert.equal(src.match(/import\(url\)/g).length, 1);
});
