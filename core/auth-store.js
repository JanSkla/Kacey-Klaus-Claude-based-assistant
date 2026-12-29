/**
 * Kacey — who may in: the file with the password, the display's PIN and the
 * signed-in devices (docs/redesign/ZABEZPECENI-NAVRH.md, part A).
 *
 * <data>/auth.json, mode 600. A file and not a table on purpose: a copy of
 * kacey.db (a backup, a preview of a new version) then carries no keys, and
 * the way back in (tools/auth.mjs over SSH) works with a broken database too.
 * Only hashes are kept: scrypt for the password and the PIN, SHA-256 for the
 * devices' random 256-bit tokens.
 *
 * The state is one of
 *   off     nobody has set a password yet, or tools/auth.mjs off was run
 *   on      a password is needed
 *   broken  the file cannot be read, or it is gone although a password had
 *           been set: nobody gets in until tools/auth.mjs mends it
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const PASSWORD_MIN = 10;
export const PIN_RE = /^\d{6,12}$/;
export const DEVICE_MAX = 40;

const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };

/** Where the file is: beside kacey.db (the same rule as core/skeleton.js). */
export function authFile({ KLAUS_DB = null, env = process.env } = {}) {
  if (env.KACEY_AUTH_FILE) return path.resolve(env.KACEY_AUTH_FILE);
  const db = env.KACEY_DB || (KLAUS_DB ? path.join(path.dirname(KLAUS_DB), 'kacey.db') : path.join('data', 'kacey.db'));
  return path.join(env.KACEY_DATA_DIR || path.dirname(path.resolve(db)), 'auth.json');
}

export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex');

const derive = (secret, salt) => new Promise((resolve, reject) => {
  scrypt(String(secret).normalize('NFKC'), salt, 32, COST, (err, key) => (err ? reject(err) : resolve(key)));
});

export async function makeHash(secret) {
  const salt = randomBytes(16);
  return { salt: salt.toString('hex'), hash: (await derive(secret, salt)).toString('hex') };
}

export async function checkHash(secret, rec) {
  if (!rec?.salt || !rec?.hash) return false;
  const want = Buffer.from(rec.hash, 'hex');
  const got = await derive(secret, Buffer.from(rec.salt, 'hex'));
  return want.length === got.length && timingSafeEqual(want, got);
}

const isHash = (h) => h && typeof h.salt === 'string' && /^[0-9a-f]{64}$/.test(h.hash);
const fresh = () => ({ v: 1, enabled: false, password: null, pin: null, localKey: newToken(), devices: [] });

function valid(s) {
  return s && s.v === 1 && typeof s.enabled === 'boolean' && Array.isArray(s.devices)
    && (!s.enabled || isHash(s.password)) && (!s.pin || isHash(s.pin));
}

/**
 * @param {string} file
 * @param {() => boolean} [o.wasSet]  a password had been set before (kept in kacey.db): a missing file is then a fault
 */
export function createAuthStore(file, { wasSet = () => false } = {}) {
  let seen = '';        // mtime and size of what is in `data`
  let data = null;      // null = no file
  let fault = null;

  function load() {
    let stamp;
    try { const st = statSync(file); stamp = `${st.mtimeMs}:${st.size}:${st.ino}`; }
    catch (err) {
      if (err.code === 'ENOENT') { data = null; fault = null; seen = ''; return; }
      data = null; fault = err.message; seen = ''; return;
    }
    if (stamp === seen) return;
    try {
      const s = JSON.parse(readFileSync(file, 'utf8'));
      if (!valid(s)) throw new Error('neplatný obsah');
      data = s; fault = null; seen = stamp;
    } catch (err) { data = null; fault = err.message; seen = ''; }
  }

  function state() {
    load();
    if (fault) return 'broken';
    if (!data) return wasSet() ? 'broken' : 'off';
    return data.enabled ? 'on' : 'off';
  }

  /** Change the file: read again, change, write beside it and rename (never half a file). */
  function update(change, { repair = false } = {}) {
    load();
    if (fault && !repair) throw new Error(`auth.json: ${fault}`);
    const next = data ? structuredClone(data) : fresh();
    const out = change(next);
    if (!valid(next)) throw new Error('auth.json: změna by soubor poškodila');
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 1)}\n`, { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* Windows */ }
    renameSync(tmp, file);
    seen = ''; fault = null;
    load();
    return out;
  }

  return { file, state, get: () => { load(); return data; }, fault: () => fault, update };
}
