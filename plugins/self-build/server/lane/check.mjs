/**
 * self-build, plugin lane — the static check of a candidate's files.
 *
 *   node --expose-internals check.mjs <root> <candidateDir> [<liveDir>]
 *   → one JSON line { ok, problems: [text], kept: [text], manifest }
 *
 * Runs in its own process (gate.js). It parses every module with Node's own
 * bundled acorn (that is what --expose-internals is for; no new dependency) and
 * walks the whole tree, so comments, strings and odd formatting hide nothing.
 *
 * WHAT IT IS NOT: a sandbox. A candidate runs inside Kacey's process and
 * JavaScript can always reach something by a name built at run time. This
 * catches what a coding agent would write by mistake or by a bad instruction;
 * a determined attacker needs a separate process.
 *
 * A finding the live version already has (same file, rule and detail, as many
 * times) is `kept`, not a problem: a change may keep an exception, not add one.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_PACKAGES = new Set(['express', 'zod', 'ws']);
const ALLOWED_NODE = new Set(['path', 'url', 'crypto', 'events', 'stream', 'stream/promises', 'util', 'buffer', 'querystring',
  'string_decoder', 'timers', 'timers/promises', 'zlib', 'assert']);
const CLIENT_ABSOLUTE = new Set(['/js/sdk/kit.js', '/js/sdk/ui.js']);
const PROCESS_OK = new Set(['platform', 'arch', 'uptime', 'hrtime', 'nextTick', 'memoryUsage', 'version', 'versions']);
const REFUSED_NAMES = new Set(['eval', 'Function', 'require', 'WebAssembly', 'importScripts']);
const NETWORK = new Set(['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']);
const GLOBALS = new Set(['globalThis', 'global', 'window', 'self', 'top', 'parent', 'frames']);
const REFUSED_MEMBERS = new Set(['constructor', '__proto__', 'mainModule', 'getBuiltinModule', 'binding', '_linkedBinding', 'dlopen', 'createRequire']);
const FILE_MEMBERS = new Set(['sendFile', 'sendfile', 'download', 'static']);
const BUILTINS = new Set(['Object', 'Array', 'String', 'Number', 'Boolean', 'Function', 'Promise', 'Map', 'Set', 'WeakMap', 'JSON', 'Math',
  'Date', 'RegExp', 'Error', 'Symbol', 'Reflect', 'Proxy', 'Buffer', 'URL', 'Response', 'Request', 'console']);
const SHELL_PATHS = /\/api\/(plugins|system|upgrade)\b|\/p\/self-build\b|plugins\.manage/;
/* Capabilities no candidate may add: they steer the skeleton itself. */
const NEVER_ADD = ['plugins.manage', 'system.restart', 'process.spawn'];
const FILE_KINDS = [
  /^(manifest\.json|persona\.md|README\.md|CHANGELOG\.md|PORTED\.md)$/,
  /^(server|shared)\/.+\.(js|mjs|json)$/, /^client\/.+\.(js|json|css|html|svg|png|jpg|webp|woff2)$/,
  /^migrations\/\d+_[\w.-]+\.(sql|js|mjs)$/, /^test\/.+$/,
  /^shop\/(day|evening)\.(mp4|png|webp)$/,
];

const norm = (name) => name.replace(/^node:/, '');

function listFiles(dir, rel = '', out = [], bad = []) {
  for (const n of readdirSync(dir).sort()) {
    const r = rel ? `${rel}/${n}` : n;
    const st = lstatSync(path.join(dir, n));
    if (st.isDirectory()) { if (n === 'node_modules' || n.startsWith('.')) bad.push(r); else listFiles(path.join(dir, n), r, out, bad); }
    else if (st.isFile()) out.push(r);
    else bad.push(r);
  }
  return { files: out, bad };
}

/** A constant string built only of literals, or null. */
function fold(n) {
  if (!n) return null;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked;
  if (n.type === 'TemplateLiteral') {
    let s = '';
    for (let i = 0; i < n.quasis.length; i++) {
      s += n.quasis[i].value.cooked;
      if (i < n.expressions.length) { const v = fold(n.expressions[i]); if (v == null) return null; s += v; }
    }
    return s;
  }
  if (n.type === 'BinaryExpression' && n.operator === '+') { const a = fold(n.left), b = fold(n.right); return a != null && b != null ? a + b : null; }
  return null;
}

/** Every finding of one plugin folder: [{ file, rule, detail, line }]. */
export function scan(acorn, dir, manifest) {
  const { files, bad } = listFiles(dir);
  const out = [];
  const caps = new Set(manifest?.capabilities || []);
  for (const f of bad) out.push({ file: f, rule: 'soubor', detail: 'odkaz, skrytá složka nebo node_modules' });
  for (const f of files) {
    if (!FILE_KINDS.some((re) => re.test(f)) || f.split('/').some((s) => s.startsWith('.'))) out.push({ file: f, rule: 'soubor', detail: 'do pluginu nepatří' });
    if (f.startsWith('test/')) continue;           // tests only ever run in the gate's own process
    const zone = f.startsWith('client/') ? 'client' : f.startsWith('shared/') ? 'shared' : 'server';
    if (/\.m?js$/.test(f)) scanModule(acorn, dir, f, zone, caps, out);
    else if (/\.(html|svg)$/.test(f)) scanMarkup(readFileSync(path.join(dir, f), 'utf8'), f, out);
    else if (/\.css$/.test(f)) {
      const css = readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      if (/@import|url\(\s*['"]?\s*(https?:)?\/\//i.test(css)) out.push({ file: f, rule: 'cizí zdroj', detail: '@import nebo vzdálené url()' });
    }
  }
  return out;
}

function scanMarkup(text, file, out) {
  if (/<script\b/i.test(text)) out.push({ file, rule: 'skript', detail: '<script> v šabloně' });
  if (/\son[a-z]+\s*=/i.test(text)) out.push({ file, rule: 'skript', detail: 'on…= v šabloně' });
  if (/javascript:/i.test(text)) out.push({ file, rule: 'skript', detail: 'javascript: v šabloně' });
  if (/<(iframe|link|object|embed|base)\b/i.test(text)) out.push({ file, rule: 'cizí zdroj', detail: '<iframe>, <link>, <object>, <embed> nebo <base>' });
}

function scanModule(acorn, dir, file, zone, caps, out) {
  const src = readFileSync(path.join(dir, file), 'utf8');
  const add = (rule, detail, node) => out.push({ file, rule, detail: String(detail).replace(/\s+/g, ' ').slice(0, 160), line: node?.loc?.start?.line });
  let ast;
  try { ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true }); }
  catch (e) { add('syntaxe', e.message, { loc: { start: e.loc || {} } }); return; }

  const checkImport = (spec, node) => {
    if (/^\.{1,2}\//.test(spec)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec.replace(/[?#].*$/, '')));
      const inside = !rel.startsWith('..') && !spec.includes('\\') && !/%/.test(spec);
      if (!inside) return add('import mimo plugin', spec, node);
      if (zone === 'client' && !/^(client|shared)\//.test(rel)) return add('import mimo client/ a shared/', spec, node);
      if (zone === 'shared' && !rel.startsWith('shared/')) return add('import mimo shared/', spec, node);
      if (zone === 'server' && !/^(server|shared|migrations)\//.test(rel) && rel !== 'manifest.json') return add('import mimo server/ a shared/', spec, node);
      if (!existsSync(path.join(dir, rel))) add('import', `${spec} neexistuje`, node);
      return undefined;
    }
    if (zone === 'client') return CLIENT_ABSOLUTE.has(spec) ? undefined : add('import', spec, node);
    if (zone === 'shared') return add('import', spec, node);     // runs on both sides
    if (ALLOWED_PACKAGES.has(spec)) return undefined;
    if ((spec.startsWith('node:') || builtinModules.includes(spec)) && ALLOWED_NODE.has(norm(spec))) return undefined;
    return add('import', norm(spec), node);
  };
  const text = (n) => src.slice(n.start, n.end);
  const member = (n) => (n.computed ? fold(n.property) : n.property.name);
  const rootName = (n) => { let x = n; while (x.type === 'MemberExpression' || x.type === 'ChainExpression') x = x.object || x.expression; return x.type === 'Identifier' ? x.name : null; };

  const above = [];                         // the ancestors of the node being visited
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== 'string') return;
    switch (n.type) {
      case 'ImportDeclaration': case 'ExportAllDeclaration': checkImport(n.source.value, n); break;
      case 'ExportNamedDeclaration': if (n.source) checkImport(n.source.value, n); break;
      case 'ImportExpression':
        if (n.source.type === 'Literal' && typeof n.source.value === 'string') checkImport(n.source.value, n);
        else add('dynamický import', text(n.source), n);
        break;
      case 'MetaProperty': return;
      case 'Identifier': {
        const isName = (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed)
          || (['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent?.type) && key === 'key' && !parent.computed && !parent.shorthand)
          || ['ImportSpecifier', 'ExportSpecifier', 'LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent?.type);
        if (isName) break;
        if (REFUSED_NAMES.has(n.name)) add('zakázané volání', n.name, n);
        else if (zone !== 'client' && n.name === 'process') {
          const m = parent?.type === 'MemberExpression' && key === 'object' ? member(parent) : null;
          if (!m || !PROCESS_OK.has(m)) {
            const outer = above[above.length - 2];
            add('process', m === 'env' && outer?.type === 'MemberExpression' ? text(outer) : m ? `process.${m}` : 'process', n);
          }
        } else if (zone !== 'client' && NETWORK.has(n.name) && !caps.has('net')) add('síť bez schopnosti net', n.name, n);
        else if (zone !== 'client' && GLOBALS.has(n.name) && ['globalThis', 'global'].includes(n.name) && !(parent?.type === 'MemberExpression' && key === 'object' && member(parent))) add('globální objekt', text(parent || n), n);
        break;
      }
      case 'MemberExpression': {
        const m = member(n);
        if (m == null) break;
        if (REFUSED_MEMBERS.has(m)) add('zakázaný přístup', `.${m}`, n);
        if (zone !== 'client' && FILE_MEMBERS.has(m)) add('soubory mimo plugin', `.${m}`, n);
        if (n.object.type === 'Identifier' && GLOBALS.has(n.object.name)) {
          if (REFUSED_NAMES.has(m)) add('zakázané volání', m, n);
          if (zone !== 'client' && m === 'process') add('process', 'process', n);
          if (zone !== 'client' && NETWORK.has(m) && !caps.has('net')) add('síť bez schopnosti net', m, n);
        }
        break;
      }
      case 'ObjectPattern':
        for (const p of n.properties) {
          const k = p.type === 'Property' && (p.computed ? fold(p.key) : p.key.name ?? p.key.value);
          if (REFUSED_MEMBERS.has(k)) add('zakázaný přístup', `{ ${k} }`, p);
        }
        break;
      case 'AssignmentExpression':
        if (n.left.type === 'MemberExpression' && (BUILTINS.has(rootName(n.left)) || (GLOBALS.has(rootName(n.left)) && zone !== 'client'))) add('změna vestavěného objektu', text(n.left), n);
        break;
      case 'CallExpression': case 'NewExpression': {
        const first = fold(n.arguments[0]);
        const name = n.callee.type === 'Identifier' ? n.callee.name : n.callee.type === 'MemberExpression' ? member(n.callee) : '';
        if (zone === 'client' || zone === 'shared') {
          if (['el', 'createElement', 'createElementNS'].includes(name) && [first, fold(n.arguments[1])].some((s) => s != null && /^script\b/i.test(s))) add('skript', text(n).slice(0, 80), n);
          if (first != null && /^\s*(https?:|wss?:)?\/\//i.test(first) && (NETWORK.has(name) || name === 'Worker')) add('cizí zdroj', first, n);
          if (['write', 'writeln'].includes(name) && n.callee.object?.name === 'document') add('skript', 'document.write', n);
        }
        if (name === 'defineProperty' && BUILTINS.has(n.arguments[0] && rootName(n.arguments[0]))) add('změna vestavěného objektu', text(n.arguments[0]), n);
        break;
      }
      case 'Literal': case 'TemplateElement': {
        const s = n.type === 'Literal' ? n.value : n.value.cooked;
        if (typeof s !== 'string') break;
        if (REFUSED_MEMBERS.has(s) && s !== 'binding') add('zakázaný přístup', `'${s}'`, n);
        if (SHELL_PATHS.test(s)) add('řízení skeletonu', s, n);
        if (zone !== 'server' && /<script\b/i.test(s)) add('skript', '<script> v textu', n);
        break;
      }
      default:
    }
    above.push(n);
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'type') continue;
      const v = n[k];
      if (Array.isArray(v)) for (const c of v) visit(c, n, k);
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v, n, k);
    }
    above.pop();
  };
  visit(ast, null, null);
}

/** problems = what is not covered by the live version's own findings. */
export function compare(found, live) {
  const keyOf = (f) => `${f.file}|${f.rule}|${f.detail}`;
  const have = new Map();
  for (const f of live) have.set(keyOf(f), (have.get(keyOf(f)) || 0) + 1);
  const problems = [], kept = [];
  for (const f of found) {
    const n = have.get(keyOf(f)) || 0;
    if (n > 0) { have.set(keyOf(f), n - 1); kept.push(f); } else problems.push(f);
  }
  return { problems, kept };
}

const say = (f) => `${f.file}${f.line ? `:${f.line}` : ''} — ${f.rule}: ${f.detail}`;

/** Node's own acorn; throws without --expose-internals. */
export const loadAcorn = () => createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');

/** The whole check of one candidate folder (liveDir: the version it changes, or empty). */
export async function checkFolder(acorn, root, dir, liveDir) {
  const { validateManifest, compareSemver } = await import(pathToFileURL(path.join(root, 'core', 'plugins', 'manifest.js')).href);
  const load = (d) => validateManifest(JSON.parse(readFileSync(path.join(d, 'manifest.json'), 'utf8')), { expectedId: path.basename(dir) });
  let v;
  try { v = load(dir); } catch (e) { return { ok: false, problems: [`manifest.json: ${e.message}`], kept: [] }; }
  if (!v.ok) return { ok: false, problems: v.errors.map((e) => `manifest.json — ${e}`), kept: [] };
  const m = v.manifest;
  const live = liveDir ? load(liveDir).manifest : null;
  const extra = [];
  const oldCaps = new Set(live?.capabilities || []);
  for (const c of NEVER_ADD) if (m.capabilities.includes(c) && !oldCaps.has(c)) extra.push(`manifest.json — schopnost ${c} si plugin přidat nesmí`);
  if (m.core && !live?.core) extra.push('manifest.json — core: true si plugin dát nesmí');
  if (live && !(compareSemver(m.version, live.version) > 0)) extra.push(`manifest.json — verze musí být vyšší než ${live.version}`);
  if (liveDir) {
    const mig = path.join(liveDir, 'migrations');
    for (const f of existsSync(mig) ? readdirSync(mig) : []) {
      const mine = path.join(dir, 'migrations', f);
      if (!existsSync(mine)) extra.push(`migrations/${f} — hotová migrace se nesmí smazat`);
      else if (!readFileSync(mine).equals(readFileSync(path.join(mig, f)))) extra.push(`migrations/${f} — hotová migrace se nesmí měnit, přidej další`);
    }
  }
  const r = compare(scan(acorn, dir, m), liveDir ? scan(acorn, liveDir, live) : []);
  const problems = [...extra, ...r.problems.map(say)];
  return { ok: !problems.length, problems, kept: r.kept.map(say), manifest: m };
}

async function main() {
  const [root, dir, liveDir] = process.argv.slice(2);
  let r;
  try { r = await checkFolder(loadAcorn(), root, dir, liveDir); }
  catch (e) { r = { ok: false, problems: [`Kontrolu kódu tu nejde spustit (Node ${process.version}): ${e.message}`], kept: [] }; }
  process.stdout.write(`${JSON.stringify(r)}\n`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
