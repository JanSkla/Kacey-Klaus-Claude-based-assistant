/**
 * self-build, plugin lane — where the coding agent may read and write.
 *
 * The agent has no file tools of its own (pluginlane.js gives the SDK an empty
 * list of built-ins): every read and write it makes is one of the functions
 * below, called by the host. A path is refused unless it is allowed:
 *
 *   write   only inside plugins/.candidates/<id>/, only known file kinds
 *   read    that folder, the other plugins' sources, the kit and the shell's
 *           client modules, the contract, DESIGN.md, plugins/README.md
 *
 * A path is judged segment by segment (no '..', no dot names, no drive, stream
 * or device names), then every folder on the way is lstat-ed: a symlink or a
 * junction anywhere is refused, so a path cannot lead out by its spelling, its
 * case or a link. Pure functions over a small config, no state: the attack
 * tests (test/guard.mjs) call exactly what the agent calls.
 */

import {
  closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';

export class GuardError extends Error {
  constructor(message) { super(message); this.name = 'GuardError'; }
}
const refuse = (message) => { throw new GuardError(message); };

const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const DEVICE_RE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const SECRET_RE = /(^|[._-])(env|secrets?|credentials?|tokens?|passwords?|id_rsa|id_ed25519)([._-]|$)|\.(db|db-.*|sqlite3?|pem|key|p12|pfx)$/i;
const TEXT_RE = /\.(js|mjs|json|md|css|html|svg|sql|txt)$/i;

/* What a plugin is made of (plugins/README.md): the only files the agent may write. */
const WRITABLE = [
  /^(manifest\.json|persona\.md|README\.md|CHANGELOG\.md|PORTED\.md)$/,
  /^(server|shared)\/(?:[^/]+\/)*[^/]+\.(js|json)$/,
  /^client\/(?:[^/]+\/)*[^/]+\.(js|json|css|html|svg)$/,
  /^migrations\/\d{3,}_[A-Za-z0-9_-]+\.(sql|js)$/,
  /^test\/(?:[^/]+\/)*[^/]+\.(mjs|js|json)$/,
];

/* Repo files outside plugins/ the agent may read: exact files, or folders ending in '/'. */
export const READABLE = [
  'DESIGN.md', 'docs/redesign/SKELETON-API.md', 'plugins/README.md',
  'public/js/', 'public/css/', 'public/styles.css', 'core/test/_helpers.mjs', 'core/plugins/manifest.js',
];

export const LIMITS = { fileBytes: 256 * 1024, files: 150, readChars: 60000, hits: 60 };

function segments(rel) {
  const parts = rel.split('/').filter((s) => s !== '' && s !== '.');
  for (const s of parts) {
    if (s === '..') refuse('Cesta nesmí obsahovat „..“.');
    if (!SEGMENT_RE.test(s) || s.endsWith('.') || DEVICE_RE.test(s)) refuse(`Nepovolené jméno v cestě: ${s}`);
    if (SECRET_RE.test(s)) refuse(`Tohle nejde číst ani psát: ${s}`);
  }
  return parts;
}

/** Walk from a trusted base; every existing step must be a real folder/file with exactly that spelling. */
function walk(base, parts, writing = false) {
  let at = base;
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(at, parts[i]);
    let st = null;
    try { st = lstatSync(next); } catch { /* does not exist yet */ }
    if (!st) {
      // Linux tells INDEX.js from index.js; Windows and macOS do not: refused everywhere.
      let names = [];
      try { names = readdirSync(at); } catch { /* the base itself does not exist yet */ }
      if (names.some((n) => n.toLowerCase() === parts[i].toLowerCase())) refuse(`${parts[i]}: soubor existuje s jinou velikostí písmen.`);
      return path.join(at, ...parts.slice(i));
    }
    if (st.isSymbolicLink()) refuse(`${parts.slice(0, i + 1).join('/')} je odkaz.`);
    if (!readdirSync(at).includes(parts[i])) refuse(`${parts[i]}: soubor existuje s jinou velikostí písmen.`);
    if (i < parts.length - 1 && !st.isDirectory()) refuse(`${parts.slice(0, i + 1).join('/')} není složka.`);
    if (writing && st.isFile() && st.nlink > 1) refuse(`${parts.join('/')} je pevný odkaz.`);
    at = next;
  }
  return at;
}

/** Is `file` really inside `base` (links resolved, nearest existing parent)? */
function reallyInside(base, file) {
  let at = file;
  while (!existsSync(at)) at = path.dirname(at);
  const rel = path.relative(realpathSync.native(base), realpathSync.native(at));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The agent's file access for one candidate.
 * cfg: { root (the skeleton's folder), pluginsDir, candidatesDir, id }
 */
export function createGuard({ root, pluginsDir, candidatesDir, id }) {
  const own = path.join(candidatesDir, id);
  const ownPrefix = `plugins/.candidates/${id}/`;

  /** Any spelling of a path -> repo-relative with '/', or relative to the candidate. */
  function normal(p) {
    const raw = String(p ?? '');
    if (raw.includes('\0')) refuse('Neplatná cesta.');
    if (path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || /^[\\/]/.test(raw)) {
      const inOwn = path.relative(own, path.resolve(raw));
      if (inOwn && !inOwn.startsWith('..') && !path.isAbsolute(inOwn)) return { own: true, rel: inOwn.replace(/\\/g, '/') };
      refuse('Absolutní cesta mimo složku pluginu.');
    }
    const s = raw.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    if (s === ownPrefix.slice(0, -1) || s.startsWith(ownPrefix)) return { own: true, rel: s.slice(ownPrefix.length) };
    if (/^(plugins|docs|public|core)(\/|$)/.test(s) || s === 'DESIGN.md') return { own: false, rel: s };
    return { own: true, rel: s };
  }

  function writePath(p) {
    const n = normal(p);
    if (!n.own) refuse(`Psát jde jen do složky pluginu (${ownPrefix}).`);
    const parts = segments(n.rel);
    const rel = parts.join('/');
    if (!WRITABLE.some((re) => re.test(rel))) refuse(`Takový soubor do pluginu nepatří: ${rel || '(prázdná cesta)'}`);
    if (lstatSync(own).isSymbolicLink()) refuse('Složka pluginu je odkaz.');
    const abs = walk(own, parts, true);
    if (!reallyInside(own, abs)) refuse('Cesta vede mimo složku pluginu.');
    return { abs, rel };
  }

  function readPath(p) {
    const n = normal(p);
    if (n.own) {
      const abs = walk(own, segments(n.rel));
      if (!reallyInside(own, abs)) refuse('Cesta vede mimo složku pluginu.');
      return { abs, rel: n.rel };
    }
    const parts = segments(n.rel);
    const rel = parts.join('/');
    const plugin = parts[0] === 'plugins';
    const listed = READABLE.some((r) => (r.endsWith('/') ? `${rel}/`.startsWith(r) : r === rel));
    // plugins/<id>/… as sources: not its data, whatever it is called there
    const source = plugin && (parts.length === 1 || (/^[a-z][a-z0-9-]*$/.test(parts[1]) && !parts.includes('data') && !parts.includes('node_modules')));
    if (!listed && !source) refuse(`Číst tohle nejde: ${rel}`);
    const base = plugin ? pluginsDir : root;
    const abs = walk(base, plugin ? parts.slice(1) : parts);
    if (!reallyInside(base, abs)) refuse('Cesta vede mimo projekt.');
    return { abs, rel };
  }

  function files(dir = own, rel = '') {
    const out = [];
    if (!existsSync(dir)) return out;
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink() || e.name.startsWith('.') || SECRET_RE.test(e.name) || e.name === 'node_modules' || (rel && e.name === 'data')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...files(path.join(dir, e.name), r)); else if (e.isFile()) out.push(r);
    }
    return out;
  }

  return {
    dir: own,
    writePath,
    readPath,

    list(p = '') {
      const { abs, rel } = readPath(p);
      if (!existsSync(abs)) refuse(`Složka neexistuje: ${rel || '.'}`);
      if (!lstatSync(abs).isDirectory()) return [rel];
      return files(abs, rel).slice(0, 500);
    },

    read(p, { offset = 0, limit = LIMITS.readChars } = {}) {
      const { abs, rel } = readPath(p);
      if (!existsSync(abs) || !lstatSync(abs).isFile()) refuse(`Soubor neexistuje: ${rel}`);
      if (!TEXT_RE.test(abs)) refuse(`Číst jdou jen textové soubory: ${rel}`);
      const text = readFileSync(abs, 'utf8');
      const from = Math.max(0, Number(offset) || 0);
      const part = text.slice(from, from + Math.min(LIMITS.readChars, Math.max(1, Number(limit) || LIMITS.readChars)));
      return { text: part, offset: from, total: text.length };
    },

    /** Plain-text search (no regular expressions: they would run in the live process). */
    search(needle, p = '') {
      const want = String(needle || '').toLowerCase();
      if (want.length < 2) refuse('Hledaný text je moc krátký.');
      const { abs, rel } = readPath(p);
      if (!existsSync(abs)) refuse(`Cesta neexistuje: ${rel}`);
      const list = lstatSync(abs).isDirectory() ? files(abs, '').map((f) => [path.join(abs, f), rel ? `${rel}/${f}` : f]) : [[abs, rel]];
      const hits = [];
      for (const [file, name] of list) {
        if (!TEXT_RE.test(file) || lstatSync(file).size > 2 << 20) continue;
        const lines = readFileSync(file, 'utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].toLowerCase().includes(want)) continue;
          hits.push(`${name}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
          if (hits.length >= LIMITS.hits) return hits;
        }
      }
      return hits;
    },

    write(p, content) {
      const { abs, rel } = writePath(p);
      const text = String(content ?? '');
      if (Buffer.byteLength(text) > LIMITS.fileBytes) refuse(`${rel} je moc velký (nejvýš ${LIMITS.fileBytes / 1024} kB).`);
      if (!existsSync(abs) && files().length >= LIMITS.files) refuse(`Plugin má už ${LIMITS.files} souborů.`);
      mkdirSync(path.dirname(abs), { recursive: true });
      const fd = openSync(abs, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0), 0o644);
      try { writeFileSync(fd, text); } finally { closeSync(fd); }
      return rel;
    },

    edit(p, oldText, newText, all = false) {
      const { abs, rel } = writePath(p);
      if (!existsSync(abs)) refuse(`Soubor neexistuje: ${rel}`);
      const text = readFileSync(abs, 'utf8');
      const old = String(oldText ?? '');
      const n = old ? text.split(old).length - 1 : 0;
      if (!n) refuse(`Hledaný text v ${rel} není.`);
      if (n > 1 && !all) refuse(`Hledaný text je v ${rel} ${n}×; přidej okolí, nebo all: true.`);
      return this.write(p, text.split(old).join(String(newText ?? '')));
    },

    remove(p) {
      const { abs, rel } = writePath(p);
      if (!existsSync(abs) || !lstatSync(abs).isFile()) refuse(`Soubor neexistuje: ${rel}`);
      rmSync(abs);
      return rel;
    },

    files: () => files(),
  };
}
