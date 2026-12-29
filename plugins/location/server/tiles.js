/* =========================================================================
   location — the map's tiles, fetched by Kacey so a page never talks to the
   map supplier. https://operations.osmfoundation.org/policies/tiles/ is the
   contract: only what somebody is looking at (no prefetching), an honest
   User-Agent, at most two at a time, kept at least 7 days, a conditional
   request afterwards.

   The bytes are files (`dir`/z/x/y.png), what is known about them a row in
   p_location_tile. A supplier that fails gets a pause; the kept tile is served
   meanwhile, however old.
   ========================================================================= */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const SOURCE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const USER_AGENT = 'Kacey/2 (self-hosted personal assistant)';
const DAY = 864e5;
const KEEP_MS = 7 * DAY;
const MAX_TILE = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

const fail = (status, message) => Object.assign(new Error(message), { status });

/** { z, x, y } as numbers, or null: a tile that does not exist. */
export function tileOf(z, x, y) {
  if (![z, x, y].every((v) => /^\d{1,6}$/.test(String(v)))) return null;
  const t = { z: Number(z), x: Number(x), y: Number(y) };
  return t.z <= 19 && t.x < 2 ** t.z && t.y < 2 ** t.z ? t : null;
}

/** When a tile stops being fresh: what the supplier says, at least 7 days. */
export function expiry(headers, now) {
  const maxAge = /(?:^|[\s,])max-age=(\d+)/i.exec(headers.get('cache-control') || '');
  const said = maxAge ? now + (Number(maxAge[1]) - (Number(headers.get('age')) || 0)) * 1000 : Date.parse(headers.get('expires') || '');
  return Math.min(Math.max(now + KEEP_MS, Number.isFinite(said) ? said : 0), now + 365 * DAY);
}

export function makeTiles({
  db, dir, source = SOURCE, fetchImpl = (...a) => fetch(...a), now = Date.now, log = () => {},
  maxBytes = 200 * 1024 * 1024, parallel = 2, timeoutMs = 10000, pauseMs = 30000,
}) {
  const T = db.t('tile');
  const fileOf = (key) => path.join(dir(), `${key}.png`);
  const jobs = new Map();   // key -> { promise, wanted, started }: one fetch per tile
  const queue = [];
  let running = 0, pausedUntil = 0, closed = false;
  const stop = new AbortController();
  let total = db.get(`SELECT COALESCE(SUM(bytes), 0) AS n FROM ${T}`).n;

  function pump() {
    while (running < parallel && queue.length) {
      const job = queue.shift();
      job.started = true;
      running++;
      job.run().then(job.resolve, job.reject).finally(() => { running--; jobs.delete(job.key); pump(); });
    }
  }

  /** `signal`: the page that asked has gone. A tile nobody waits for any more is not fetched. */
  function enqueue(key, row, signal) {
    let job = jobs.get(key);
    if (!job) {
      job = { key, wanted: 0, started: false, run: () => download(key, row) };
      job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
      job.promise.catch(() => {});
      jobs.set(key, job);
      queue.push(job);
    }
    job.wanted++;
    signal?.addEventListener('abort', () => {
      if (--job.wanted > 0 || job.started || !queue.includes(job)) return;
      queue.splice(queue.indexOf(job), 1);
      jobs.delete(key);
      job.reject(fail(499, 'nikdo už nečeká'));
    }, { once: true });
    pump();
    return job.promise;
  }

  async function download(key, row) {
    if (closed || now() < pausedUntil) throw fail(502, 'mapa teď není dostupná');
    const [z, x, y] = key.split('/');
    const headers = { 'User-Agent': USER_AGENT, Accept: 'image/png' };
    if (row?.etag) headers['If-None-Match'] = row.etag;
    else if (row?.modified) headers['If-Modified-Since'] = row.modified;
    let res, body;
    try {
      res = await fetchImpl(source.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(timeoutMs)]) });
      if (res.status === 200 && !(Number(res.headers.get('content-length')) > MAX_TILE)) body = Buffer.from(await res.arrayBuffer());
      else await res.body?.cancel();
    } catch (err) {
      pausedUntil = now() + pauseMs;
      if (!closed) log(`mapa: dodavatel neodpověděl (${err.name === 'TimeoutError' ? 'vypršel čas' : err.cause?.code || err.message})`);
      throw fail(502, 'mapa teď není dostupná');
    }
    if (closed) throw fail(502, 'mapa teď není dostupná');
    if (res.status === 304 && row) {
      db.run(`UPDATE ${T} SET expires_at = ? WHERE tile = ?`, expiry(res.headers, now()), key);
      return;
    }
    if (res.status === 404) throw fail(404, 'takový kus mapy není');
    if (!body || body.length > MAX_TILE || !body.subarray(0, 4).equals(PNG)) {
      // Refused or overloaded: leave the supplier alone for as long as it asks, at most an hour.
      if (res.status === 429 || res.status === 403 || res.status >= 500) pausedUntil = now() + Math.min(Math.max(pauseMs, (Number(res.headers.get('retry-after')) || 0) * 1000), 3600000);
      log(`mapa: dodavatel odpověděl ${res.status}`);
      throw fail(502, 'mapa teď není dostupná');
    }
    const file = fileOf(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(`${file}.part`, body);
    await rename(`${file}.part`, file);
    if (closed) return;
    const had = db.get(`SELECT bytes FROM ${T} WHERE tile = ?`, key)?.bytes || 0;
    db.run(`INSERT INTO ${T} (tile, bytes, etag, modified, expires_at, used_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(tile) DO UPDATE SET bytes = excluded.bytes, etag = excluded.etag, modified = excluded.modified, expires_at = excluded.expires_at, used_at = excluded.used_at`,
    key, body.length, res.headers.get('etag'), res.headers.get('last-modified'), expiry(res.headers, now()), now());
    total += body.length - had;
    if (total > maxBytes) await drop();
  }

  /** Over the limit: the longest unseen go first, down to nine tenths of it. */
  async function drop() {
    const gone = [];
    for (const r of db.all(`SELECT tile, bytes FROM ${T} ORDER BY used_at, tile`)) {
      if (total <= maxBytes * 0.9) break;
      total -= r.bytes;
      db.run(`DELETE FROM ${T} WHERE tile = ?`, r.tile);
      gone.push(r.tile);
    }
    for (const key of gone) await rm(fileOf(key), { force: true });
  }

  const read = async (key) => { try { return await readFile(fileOf(key)); } catch { return null; } };

  /** → { body, maxAge (seconds a browser may keep it), stale }; throws with `status` 404 or 502. */
  async function get(z, x, y, { signal } = {}) {
    const t = tileOf(z, x, y);
    if (!t) throw fail(404, 'takový kus mapy není');
    const key = `${t.z}/${t.x}/${t.y}`;
    const rowOf = () => db.get(`SELECT * FROM ${T} WHERE tile = ?`, key) || null;
    let row = rowOf(), body = row && await read(key), err = null;
    if (!body || row.expires_at <= now()) {
      try {
        await enqueue(key, body ? row : null, signal);
        row = rowOf();
        body = await read(key);
      } catch (e) { err = e; }
    }
    if (!body || !row) throw err || fail(502, 'mapa teď není dostupná');
    if (now() - row.used_at > DAY) db.run(`UPDATE ${T} SET used_at = ? WHERE tile = ?`, now(), key);
    const left = Math.floor((row.expires_at - now()) / 1000);
    return { body, stale: left <= 0, maxAge: Math.max(300, left) };
  }

  return { get, bytes: () => total, close: () => { closed = true; stop.abort(); for (const j of queue.splice(0)) j.reject(fail(502, 'mapa se vypíná')); } };
}
