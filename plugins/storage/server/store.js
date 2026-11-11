/**
 * storage plugin — Úložiště, quick storage between the owner's devices.
 * (Ported from Kacey 1 storage.js, KC 1.0.23; behaviour unchanged.)
 *
 * Any file goes up from the computer or the phone (the Úložiště view,
 * client/view.js) and comes down on any other. Nothing is read, described or
 * converted: the bytes stay as they came, under the name they came with,
 * until the owner deletes them. Files do not expire. A picture, video, sound,
 * PDF or text can also be opened in the page (viewable()).
 *
 * The bytes sit in `dir` under the file's id (no extension, so nothing there
 * is ever served as what its name says); the name, type, size and the device
 * it came from are a row in p_storage_file. An upload streams straight to
 * disk — a 2 GB video never sits in memory. A deleted file keeps its row and
 * bytes for a day, which is what Vrátit restores.
 *
 * Every change is reported through `emit(ev)`; server/index.js broadcasts it
 * as a `storage` frame (and the local `storage.changed` event), so a list
 * open on the other device fills in at once.
 *
 * createStore({ db, dir, readDirs, emit }):
 *   db        ctx.db (t() table names)
 *   dir       where new bytes are written (and purged from)
 *   readDirs  extra folders bytes may be READ from (a candidate reads the
 *             live plugin's files, never writes or purges them)
 *   emit      (ev) => void
 */

import { randomBytes } from 'node:crypto';
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { viewOf } from '../shared/filekind.js';

/** One file at most this big. The disk is the real limit; this keeps a mistake from filling it. */
export const MAX_FILE_BYTES = 4 * 1024 ** 3;
export const KEEP_DELETED_MS = 24 * 3600 * 1000;
const DEVICES = new Set(['desktop', 'phone', 'kacey']);

export function now() { return new Date().toISOString(); }

function fileId() { return 'f' + Date.now().toString(36) + randomBytes(5).toString('hex'); }

/** A name that is safe on every system it might be saved to, and still the owner's. */
export function cleanName(v) {
  const s = String(v || '').replace(/[\u0000-\u001f/\\]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 200);
  return s && s !== '.' && s !== '..' ? s : 'soubor';
}

function shape(r) {
  if (!r) return null;
  return { id: r.file_id, name: r.name, type: r.media_type, bytes: r.bytes, device: r.device, created_at: r.created_at };
}

function fold(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

/* By id, by the exact name, or by words of the name ("tu fakturu z října") —
   the newest that has them all. */
function match(rows, ref) {
  const want = String(ref || '').trim();
  if (!want) return null;
  const byId = rows.find((r) => r.file_id === want);
  if (byId) return byId;
  const exact = rows.find((r) => fold(r.name) === fold(want));
  if (exact) return exact;
  const words = fold(want).split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  if (!words.length) return null;
  return rows.find((r) => { const n = fold(r.name); return words.every((w) => n.includes(w)); }) || null;
}

/** Every word of `words` (folded, 2+ letters) in the file name — app_storage list's filter. */
export function matchesWords(fileName, words) {
  const n = fold(fileName);
  return fold(words).split(/[^a-z0-9]+/).filter((w) => w.length > 1).every((w) => n.includes(w));
}

const FROM = { desktop: 'z počítače', phone: 'z telefonu', kacey: 'od Kacey' };

export function sizeText(b) {
  if (b < 1024) return `${b} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let v = b, u = -1;
  do { v /= 1024; u++; } while (v >= 1024 && u < units.length - 1);
  return `${(v >= 100 || u === 0 ? Math.round(v) : v.toFixed(1)).toString().replace('.', ',')} ${units[u]}`;
}

/** One line per file for Kacey: id, name, size, when and from where. */
export function describe(files) {
  return files.map((f) => `- (${f.id}) „${f.name}“ · ${sizeText(f.bytes)} · ${f.created_at.slice(0, 16).replace('T', ' ')} · ${FROM[f.device] || f.device}`).join('\n');
}

export function createStore({ db, dir, readDirs = [], emit = () => {} }) {
  const T = db.t('file');
  const safeEmit = (ev) => { try { emit(ev); } catch { /* a page went away */ } };
  const ensureDir = () => { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); };
  const idPart = (id) => String(id).replace(/[^a-z0-9]/g, '');

  /** Where the bytes of `id` are written (always this plugin's own folder). */
  function ownPath(id) { return path.join(dir, idPart(id)); }

  /** Where the bytes of `id` are read from: own folder, else a read-only one (candidate). */
  function pathOf(id) {
    const own = ownPath(id);
    if (!readDirs.length || existsSync(own)) return own;
    for (const d of readDirs) {
      const p = path.join(d, idPart(id));
      if (existsSync(p)) return p;
    }
    return own;
  }

  function row(id) {
    return db.get(`SELECT * FROM ${T} WHERE file_id = ? AND deleted_at IS NULL`, String(id || ''));
  }

  function get(id) { return shape(row(id)); }

  function startsWith(file, magic) {
    let fd = null;
    try {
      fd = openSync(file, 'r');
      const buf = Buffer.alloc(magic.length);
      return readSync(fd, buf, 0, magic.length, 0) === magic.length && buf.toString('latin1') === magic;
    } catch { return false; } finally { if (fd != null) closeSync(fd); }
  }

  /**
   * The file as the náhled may show it — { file, kind, type, ext }, or null when
   * its name is not a kind it shows (shared/filekind.js). A PDF must also start
   * like one: it is the only kind served without the sandbox, as a browser will
   * not draw a PDF in a sandboxed page.
   */
  function viewable(id) {
    const f = get(id);
    const v = f && viewOf(f.name);
    if (!v) return null;
    if (v.kind === 'pdf' && !startsWith(pathOf(f.id), '%PDF-')) return null;
    return { file: f, ...v };
  }

  /* Deleted more than a day ago: the bytes go for good. So does a .part a
     server stopped mid-upload left behind. Only ever in the own folder. */
  function purge() {
    const before = new Date(Date.now() - KEEP_DELETED_MS).toISOString();
    const gone = db.all(`SELECT file_id FROM ${T} WHERE deleted_at IS NOT NULL AND deleted_at < ?`, before);
    for (const g of gone) { try { rmSync(ownPath(g.file_id), { force: true }); } catch { /* already gone */ } }
    if (gone.length) db.run(`DELETE FROM ${T} WHERE deleted_at IS NOT NULL AND deleted_at < ?`, before);
    try {
      for (const n of readdirSync(dir)) {
        if (!n.endsWith('.part')) continue;
        const p = path.join(dir, n);
        if (Date.now() - statSync(p).mtimeMs > KEEP_DELETED_MS) rmSync(p, { force: true });
      }
    } catch { /* no folder yet */ }
  }

  /** How much the disk under the folder has left, in bytes (null when it cannot say). */
  function freeBytes() {
    try { ensureDir(); const s = statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
  }

  /** Every file, newest first, with the totals the screen shows. */
  function list() {
    purge();
    const files = db.all(`SELECT * FROM ${T} WHERE deleted_at IS NULL ORDER BY created_at DESC, file_id DESC`).map(shape);
    return { files, total_bytes: files.reduce((s, f) => s + f.bytes, 0), free_bytes: freeBytes(), max_file_bytes: MAX_FILE_BYTES };
  }

  /** Count and bytes without the purge or the disk call (blocks, describe). */
  function totals() {
    const r = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM ${T} WHERE deleted_at IS NULL`);
    return { count: Number(r.n), total_bytes: Number(r.b) };
  }

  function insert(id, name, type, bytes, device, fallbackDevice) {
    db.run(`INSERT INTO ${T} (file_id, name, media_type, bytes, device, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      id, cleanName(name), String(type || '').slice(0, 120), bytes, DEVICES.has(device) ? device : fallbackDevice, now());
  }

  /**
   * Take one upload off the wire. `stream` is the request itself; it is written
   * to a .part file and renamed only when complete, so a cut connection never
   * leaves half a file in the list.
   */
  function receive(stream, { name, type, device, expected, origin = '' } = {}) {
    return new Promise((resolve, reject) => {
      if (expected != null && expected > MAX_FILE_BYTES) { reject(new Error('Soubor je větší než 4 GB.')); return; }
      ensureDir();
      const id = fileId();
      const part = ownPath(id) + '.part';
      const out = createWriteStream(part);
      let bytes = 0, done = false;
      const fail = (msg) => {
        if (done) return;
        done = true;
        out.destroy();
        try { rmSync(part, { force: true }); } catch { /* nothing written */ }
        reject(new Error(msg));
      };
      stream.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_FILE_BYTES) { stream.unpipe(out); stream.resume(); fail('Soubor je větší než 4 GB.'); }
      });
      stream.on('aborted', () => fail('Nahrávání se přerušilo.'));
      stream.on('close', () => { if (stream.complete === false) fail('Nahrávání se přerušilo.'); });
      stream.on('error', () => fail('Nahrávání se přerušilo.'));
      out.on('error', (err) => fail(err.code === 'ENOSPC' ? 'Na disku došlo místo.' : 'Soubor se nepodařilo uložit.'));
      out.on('finish', () => {
        if (done) return;
        if (expected != null && bytes !== expected) { fail('Soubor nedorazil celý.'); return; }
        done = true;
        try {
          renameSync(part, ownPath(id));
          insert(id, name, type, bytes, device, 'desktop');
          const file = get(id);
          safeEmit({ event: 'added', file, origin });
          resolve(file);
        } catch {
          try { rmSync(part, { force: true }); rmSync(ownPath(id), { force: true }); } catch { /* nothing to clean */ }
          reject(new Error('Soubor se nepodařilo uložit.'));
        }
      });
      stream.pipe(out);
    });
  }

  /** Delete one or more files (kept a day for Vrátit). The files as they were. */
  function remove(ids, { origin = '' } = {}) {
    const gone = [];
    const t = now();
    for (const id of [].concat(ids || []).slice(0, 500)) {
      const f = get(id);
      if (!f) continue;
      db.run(`UPDATE ${T} SET deleted_at = ? WHERE file_id = ?`, t, f.id);
      gone.push(f);
    }
    if (gone.length) safeEmit({ event: 'removed', ids: gone.map((f) => f.id), origin });
    return gone;
  }

  /** Vrátit: files deleted within the day come back as they were. */
  function restore(ids, { origin = '' } = {}) {
    const back = [];
    for (const id of [].concat(ids || []).slice(0, 500)) {
      const r = db.get(`SELECT * FROM ${T} WHERE file_id = ? AND deleted_at IS NOT NULL`, String(id || ''));
      if (!r || !existsSync(pathOf(r.file_id))) continue;
      db.run(`UPDATE ${T} SET deleted_at = NULL WHERE file_id = ?`, r.file_id);
      back.push(get(r.file_id));
    }
    if (!back.length) throw new Error('Ty soubory už vrátit nejde.');
    safeEmit({ event: 'restored', files: back, origin });
    return back;
  }

  /**
   * A file made whole in memory — what Kacey writes (app_storage: a text, a
   * photo from the chat). Same row, same `added` event as an upload.
   */
  function write({ name, type = '', data, device = 'kacey', origin = '' } = {}) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), 'utf8');
    if (buf.length > MAX_FILE_BYTES) throw new Error('Soubor je větší než 4 GB.');
    ensureDir();
    const id = fileId();
    const part = ownPath(id) + '.part';
    try {
      writeFileSync(part, buf);
      renameSync(part, ownPath(id));
      insert(id, name, type, buf.length, device, 'kacey');
    } catch (err) {
      try { rmSync(part, { force: true }); rmSync(ownPath(id), { force: true }); } catch { /* nothing to clean */ }
      throw new Error(err.code === 'ENOSPC' ? 'Na disku došlo místo.' : 'Soubor se nepodařilo uložit.');
    }
    const file = get(id);
    safeEmit({ event: 'added', file, origin });
    return file;
  }

  /** One file in the list by id or by its name's words, or null. */
  function find(ref) {
    return shape(match(db.all(`SELECT * FROM ${T} WHERE deleted_at IS NULL ORDER BY created_at DESC, file_id DESC`), ref));
  }

  /** One file deleted within the day (Vrátit), by id or name, or null. */
  function findDeleted(ref) {
    return shape(match(db.all(`SELECT * FROM ${T} WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, file_id DESC`), ref));
  }

  /** Rows whose bytes are not on disk (health: a wrongly configured folder after the port). */
  function missingBytes() {
    return db.all(`SELECT file_id FROM ${T} WHERE deleted_at IS NULL`).filter((r) => !existsSync(pathOf(r.file_id))).length;
  }

  /** The preview / a candidate: a few small files, so the list has something to show.
      Only into a table that has never had one. */
  function seedSamples() {
    if (db.get(`SELECT COUNT(*) AS n FROM ${T}`).n) return 0;
    ensureDir();
    const hour = 3600 * 1000;
    const samples = [
      { name: 'Nákupní seznam.txt', type: 'text/plain', device: 'phone', ago: 0.4 * hour,
        body: 'mléko\nvejce\nchleba\nrajčata\nkáva — ta dobrá\n' },
      { name: 'rozpočet-říjen.csv', type: 'text/csv', device: 'desktop', ago: 5 * hour,
        body: 'položka;částka\nnájem;14500\nenergie;2300\njídlo;6800\nposilovna;890\n'.repeat(40) },
      { name: 'Poznámky z porady.md', type: 'text/markdown', device: 'desktop', ago: 27 * hour,
        body: '# Porada týmu\n\n- report do pátku\n- nový termín pro demo: 4. 11.\n- Petr připraví podklady\n'.repeat(12) },
      { name: 'kacey-znacka.svg', type: 'image/svg+xml', device: 'desktop', ago: 3 * 24 * hour,
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#161616"/><rect x="20" y="20" width="24" height="24" fill="#5ed6f2"/></svg>\n' },
      { name: 'nastaveni-zalohy.json', type: 'application/json', device: 'phone', ago: 9 * 24 * hour,
        body: JSON.stringify({ zaloha: { kdy: '03:00', kam: 'kaceybody', ponechat: 14 } }, null, 2).repeat(30) },
    ];
    samples.forEach((s, i) => {
      const id = fileId() + i;
      const buf = Buffer.from(s.body, 'utf8');
      writeFileSync(ownPath(id), buf);
      db.run(`INSERT INTO ${T} (file_id, name, media_type, bytes, device, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        id, s.name, s.type, buf.length, s.device, new Date(Date.now() - s.ago).toISOString());
    });
    return samples.length;
  }

  return {
    dir, MAX_FILE_BYTES, pathOf, ownPath, get, viewable, purge, freeBytes, list, totals, receive, remove, restore,
    write, find, findDeleted, describe, missingBytes, seedSamples, cleanName,
  };
}
