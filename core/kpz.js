/**
 * Kacey 2 — .kpz packages (SKELETON-API.md §7): a plain zip, no deps.
 *
 * writeZip(entries) / readZip(buffer) speak the ZIP format directly: local
 * headers, central directory, end record; methods 0 (store) and 8 (deflate,
 * node:zlib raw). No zip64 — a package is at most 20 MB anyway.
 *
 * readZip refuses: '..' segments, absolute paths (/x, C:x, \\x), NUL bytes,
 * symlinks (unix mode in the external attributes), encrypted entries,
 * unknown methods, CRC mismatches, and anything over the size limits
 * (compressed input and total uncompressed — a zip bomb guard).
 */

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const MAX_KPZ_BYTES = 20 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git']);
/** Provenance marker the host writes into an imported folder; never exported. */
export const INSTALL_MARKER = '.kacey-install.json';

export class KpzError extends Error {
  constructor(msg) { super(msg); this.name = 'KpzError'; this.code = 'KPZ'; }
}

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** Normalise and check one entry path. Returns the clean 'a/b/c' form. */
export function safeEntryPath(name) {
  const raw = String(name);
  if (!raw || raw.includes('\0')) throw new KpzError(`neplatná cesta v balíčku: ${JSON.stringify(raw)}`);
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) throw new KpzError(`absolutní cesta v balíčku: ${raw}`);
  const parts = p.split('/').filter((s) => s !== '' && s !== '.');
  if (parts.some((s) => s === '..')) throw new KpzError(`cesta s '..' v balíčku: ${raw}`);
  if (!parts.length) throw new KpzError(`prázdná cesta v balíčku: ${raw}`);
  // Windows-unsafe names: ADS (':'), reserved characters, trailing '.'/' '
  // (silently stripped by NTFS) and reserved device names.
  for (const s of parts) {
    if (/[:<>"|?*\x00-\x1f]/.test(s) || /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) {
      throw new KpzError(`nepovolené jméno souboru v balíčku: ${raw}`);
    }
  }
  return parts.join('/');
}

/**
 * entries: [{ path, data: Buffer|string, mtime?: Date }] -> Buffer (zip).
 * Deflates when it helps, stores otherwise.
 */
export function writeZip(entries, { level = 6 } = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(safeEntryPath(e.path), 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data ?? ''), 'utf8');
    const crc = crc32(data) >>> 0;
    let method = 0, body = data;
    if (data.length > 64) {
      const def = deflateRawSync(data, { level });
      if (def.length < data.length) { method = 8; body = def; }
    }
    const { time, date } = dosTime(e.mtime || new Date());
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE((3 << 8) | 20, 4); // made by unix, so the mode below is meaningful
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(((0o100644 << 16) >>> 0), 38); // regular file rw-r--r--
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, end]);
}

/** Buffer (zip) -> [{ path, data }] (directories omitted). Throws KpzError. */
export function readZip(buf, { maxBytes = MAX_KPZ_BYTES, maxTotal = MAX_KPZ_BYTES } = {}) {
  if (!Buffer.isBuffer(buf)) throw new KpzError('balíček není binární data');
  if (buf.length > maxBytes) throw new KpzError(`balíček je větší než ${Math.round(maxBytes / 1048576)} MB`);
  if (buf.length < 22) throw new KpzError('to není zip');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new KpzError('to není zip (chybí konec centrálního adresáře)');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  if (p + cdSize > buf.length) throw new KpzError('poškozený zip');
  const out = [];
  const seen = new Set();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new KpzError('poškozený centrální adresář');
    const madeBy = buf.readUInt16LE(p + 4);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const ext = buf.readUInt32LE(p + 38);
    const lho = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;

    if (rawName.endsWith('/') || rawName.endsWith('\\')) { safeEntryPath(rawName.slice(0, -1) || 'x'); continue; }
    const name = safeEntryPath(rawName);
    const host = madeBy >> 8;
    const mode = (ext >>> 16) & 0o170000;
    if (host === 3 && mode === 0o120000) throw new KpzError(`symbolický odkaz v balíčku: ${rawName}`);
    if (flags & 0x1) throw new KpzError(`šifrovaný soubor v balíčku: ${rawName}`);
    if (method !== 0 && method !== 8) throw new KpzError(`nepodporovaná komprese (${method}): ${rawName}`);
    total += usize;
    if (total > maxTotal) throw new KpzError(`rozbalený balíček je větší než ${Math.round(maxTotal / 1048576)} MB`);
    if (seen.has(name.toLowerCase())) throw new KpzError(`soubor je v balíčku dvakrát: ${name}`);
    seen.add(name.toLowerCase());

    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new KpzError(`poškozená hlavička: ${rawName}`);
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (start + csize > buf.length) throw new KpzError(`useknutý soubor: ${rawName}`);
    const body = buf.subarray(start, start + csize);
    let data;
    try {
      data = method === 0 ? Buffer.from(body) : inflateRawSync(body, { maxOutputLength: Math.max(1, usize) });
    } catch (e) {
      throw new KpzError(`nelze rozbalit ${rawName}: ${e.message}`);
    }
    if (data.length !== usize) throw new KpzError(`nesedí velikost: ${rawName}`);
    if ((crc32(data) >>> 0) !== crc) throw new KpzError(`nesedí CRC: ${rawName}`);
    out.push({ path: name, data });
  }
  return out;
}

/**
 * A plugin folder -> entries. Skips node_modules/.git; refuses symlinks.
 * Paths are relative with forward slashes.
 */
export function collectDir(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs).sort()) {
      if (SKIP_DIRS.has(name) || (!rel && name === INSTALL_MARKER)) continue;
      const a = path.join(abs, name), r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(a);
      if (st.isSymbolicLink()) throw new KpzError(`symbolický odkaz v pluginu: ${r}`);
      if (st.isDirectory()) walk(a, r);
      else if (st.isFile()) out.push({ path: r, data: readFileSync(a), mtime: st.mtime });
    }
  };
  walk(dir, '');
  return out;
}

export function packDir(dir) {
  const entries = collectDir(dir);
  const total = entries.reduce((s, e) => s + e.data.length, 0);
  if (total > MAX_KPZ_BYTES) throw new KpzError('plugin je větší než 20 MB');
  return writeZip(entries);
}

/**
 * When every entry sits under one top folder and there is no root
 * manifest.json, strip that folder (zips made by "compress folder").
 */
export function stripCommonRoot(entries) {
  if (entries.some((e) => e.path === 'manifest.json')) return entries;
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  if (tops.size !== 1) return entries;
  const [top] = tops;
  if (!entries.some((e) => e.path === `${top}/manifest.json`)) return entries;
  return entries.map((e) => ({ ...e, path: e.path.slice(top.length + 1) })).filter((e) => e.path);
}

/** Write entries under dir (already validated paths). */
export function unpackTo(entries, dir) {
  const root = path.resolve(dir);
  for (const e of entries) {
    const abs = path.resolve(root, ...safeEntryPath(e.path).split('/'));
    if (!abs.startsWith(root + path.sep)) throw new KpzError(`cesta mimo cíl: ${e.path}`);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, e.data);
  }
}
