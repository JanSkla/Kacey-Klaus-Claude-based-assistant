// Every named import between client modules exists: one missing export stops a
// whole plugin's client in the browser, and nothing on the server notices.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'vendor') continue;
    if (e.isDirectory()) walk(path.join(dir, e.name)); else if (e.name.endsWith('.js')) files.push(path.join(dir, e.name));
  }
};
walk(path.join(ROOT, 'public', 'js'));
for (const p of readdirSync(path.join(ROOT, 'plugins'))) for (const d of ['client', 'shared']) {
  if (!p.startsWith('.') && existsSync(path.join(ROOT, 'plugins', p, d))) walk(path.join(ROOT, 'plugins', p, d));
}
const code = (f) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const names = (list) => list.split(',').map((s) => s.trim()).filter(Boolean);
const cache = new Map();
function exportsOf(f) {
  if (cache.has(f)) return cache.get(f);
  const s = code(f), out = new Set();
  cache.set(f, out);
  for (const m of s.matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|let)\s+([\w$]+)/g)) out.add(m[1]);
  for (const m of s.matchAll(/export\s+var\s+([^;]+)/g)) for (const v of m[1].matchAll(/(?:^|,)\s*([\w$]+)\s*(?==|,|$)/g)) out.add(v[1]);
  if (/export\s+default/.test(s)) out.add('default');
  for (const m of s.matchAll(/export\s*\{([^}]*)\}/g)) for (const n of names(m[1])) out.add(n.split(/\s+as\s+/).pop());
  for (const m of s.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) { const t = target(f, m[1]); if (t) exportsOf(t).forEach((n) => out.add(n)); }
  return out;
}
function target(from, spec) {
  spec = spec.split('?')[0];
  if (spec.startsWith('.')) return path.resolve(path.dirname(from), spec);
  const plug = spec.match(/^\/plugins\/([^/]+)\/(.*)$/);
  return plug ? path.join(ROOT, 'plugins', plug[1], plug[2]) : spec.startsWith('/') ? path.join(ROOT, 'public', spec) : null;
}

let n = 0;
const bad = [];
for (const f of files) {
  for (const m of code(f).matchAll(/import\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const t = target(f, m[2]);
    if (!t) continue;
    if (!existsSync(t)) { bad.push(`${path.relative(ROOT, f)}: ${m[2]} neexistuje`); continue; }
    for (const name of names(m[1])) { n++; if (!exportsOf(t).has(name.split(/\s+as\s+/)[0])) bad.push(`${path.relative(ROOT, f)}: ${m[2]} neexportuje ${name}`); }
  }
}
assert.deepEqual(bad, []);
assert.ok(n > 200, `jen ${n} importů`);
console.log(`client-imports: ${n} named imports ok`);
