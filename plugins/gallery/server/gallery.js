/**
 * Galerie — the photo store (ported from Kacey 1 gallery.js).
 *
 * Photos taken or uploaded on the Galerie screen, or saved from the chat
 * ("ulož mi tuto fotku"), stored on this machine: the file in the gallery
 * folder, the row in kacey.db (p_gallery_photo). Every photo gets a title, a
 * caption and tags written by the model, plus broader keywords that are not
 * shown but make the search find "zvíře" for a dog. Those are embedded
 * (vectors.js) and the search ranks by meaning, with a nudge for a tag that
 * matches word for word.
 *
 * Nothing here is editable by hand — that was the owner's call. A description
 * that went wrong is retried, not corrected.
 *
 * Two ways in, two ways the description is written:
 *  - the Galerie screen uploads; the row starts `describing`, a headless model
 *    call writes the text, then it is `ready` (or `failed`, with a retry);
 *  - the chat tool (index.js) already has Kacey looking at the picture, so
 *    she writes the text in the tool call and the row is `ready` at once.
 *
 * Every change is reported through onEvent(), which index.js broadcasts as a
 * `gallery` frame: the grid updates, and the chat shows the saved photo.
 *
 * Kacey 1 was a module with globals (open(), GALLERY_DIR, a module-level
 * listener and describer). Here createGallery({...}) builds one instance per
 * plugin start, from the plugin's ctx.db, its folders and its describer.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { cosine, fold, toBlob, fromBlob } from './vectors.js';
import { MODEL_MAX_BYTES } from './describe.js';

export const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
export const MAX_BYTES = 25 * 1024 * 1024;     // the original, decoded
export const FILES_URL = '/gallery-files/';

const nowIso = () => new Date().toISOString();

function newId() { return 'p' + Date.now().toString(36) + randomBytes(3).toString('hex'); }

/* What the bytes are, whatever the page said they were: a file named .jpg that
   is really a PDF is refused, and a PNG sent as image/jpeg is stored as PNG. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(buf.toString('latin1', 0, 6))) return 'image/gif';
  return null;
}

function parseTags(s) { try { const a = JSON.parse(s); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }

/** A row as the page and Kacey see it. Never the vector, never the keywords. */
export function shape(r, score, filesUrl = FILES_URL) { return shapeRow(r, score, filesUrl); }
function shapeRow(r, score, filesUrl) {
  if (!r) return null;
  const FILES_URL = filesUrl;                       // a candidate serves its files under /p/<key>/files/
  const url = FILES_URL + encodeURIComponent(r.file);
  return {
    id: r.photo_id,
    url,
    thumb_url: r.thumb ? FILES_URL + encodeURIComponent(r.thumb) : url,
    title: r.title, caption: r.caption, tags: parseTags(r.tags),
    status: r.status, error: r.error || null, source: r.source,
    name: r.name, media_type: r.media_type, bytes: r.bytes, width: r.width, height: r.height,
    taken_at: r.taken_at, created_at: r.created_at,
    ...(score != null ? { score: Math.round(score * 1000) / 1000 } : {}),
  };
}

/** Every tag with how many photos carry it, commonest first. */
function tagCounts(list) {
  const seen = new Map();
  for (const r of list) for (const t of parseTags(r.tags)) seen.set(t, (seen.get(t) || 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'cs')).map(([name, count]) => ({ name, count }));
}

function searchText(r) {
  return [r.title, r.caption, parseTags(r.tags).join(' '), r.keywords].join('. ');
}

/** { media_type, buf } for an image its bytes confirm, else null. */
function decode(img) {
  if (!img || typeof img.data !== 'string' || !img.data) return null;
  const buf = Buffer.from(img.data, 'base64');
  const media_type = sniff(buf);
  return media_type ? { media_type, buf } : null;
}

function cleanMeta(meta) {
  const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const tags = [...new Set((Array.isArray(meta.tags) ? meta.tags : [])
    .map((t) => clip(t, 30).toLowerCase()).filter(Boolean))].slice(0, 10);
  const keywords = (Array.isArray(meta.keywords) ? meta.keywords : String(meta.keywords || '').split(/[,;]/))
    .map((k) => clip(k, 40)).filter(Boolean).slice(0, 40).join(', ');
  return { title: clip(meta.title, 80), caption: clip(meta.caption, 400), tags, keywords };
}

/** One line per photo, as Kacey reads a search result. */
export function describeForModel(p) {
  const when = new Date(p.taken_at || p.created_at);
  const d = isNaN(when) ? '' : `${when.getDate()}. ${when.getMonth() + 1}. ${when.getFullYear()}`;
  return `- (${p.id}) ${d} · ${p.title} — ${p.caption} [${p.tags.join(', ')}]${p.score != null ? ` · shoda ${p.score}` : ''}`;
}

/**
 * One gallery.
 *   db          the plugin's ctx.db (t(), prepare/get/all/run)
 *   dir         the folder new files are written to (and deleted from)
 *   readDirs    folders a file is looked up in, in order (dir first); a
 *               candidate reads the live plugin's files but never deletes them
 *   embedder    vectors.createEmbedder(...)
 *   describe    (img) -> Promise<meta>   the model call (describe.js)
 *   onEvent     ({ event, photo }) -> void
 *   filesUrl    where the files are served (default /gallery-files/)
 *   log         diagnostics
 */
export function createGallery({ db, dir, readDirs = null, embedder, describe, onEvent = () => {}, filesUrl = FILES_URL, log = () => {} }) {
  const T = db.t('photo');
  const shape = (r, score) => shapeRow(r, score, filesUrl);
  const lookIn = readDirs && readDirs.length ? readDirs : [dir];
  let listener = typeof onEvent === 'function' ? onEvent : () => {};
  const emit = (event, photo, extra) => { try { listener({ event, photo, ...extra }); } catch { /* a page went away */ } };

  /* The model call that writes a description. Tests put their own in. */
  const realDescribe = describe || (async () => { throw new Error('model teď není k dispozici'); });
  let describer = realDescribe;

  /* The model copy is kept in memory only until it is described; a retry after
     a restart reads the stored file. */
  const pendingImages = new Map();
  let stopped = false;

  const row = (id) => db.get(`SELECT * FROM ${T} WHERE photo_id = ?`, String(id));
  const rows = () => db.all(`SELECT * FROM ${T} ORDER BY created_at DESC, rowid DESC`);

  function filePath(file) {
    for (const d of lookIn) {
      const p = path.join(d, file);
      if (existsSync(p)) return p;
    }
    return null;
  }

  /** The folder a stored file is in ({ dir, file }), or null. Only plain names: no paths. */
  function locate(file) {
    const name = String(file || '');
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith('.')) return null;
    for (const d of lookIn) if (existsSync(path.join(d, name))) return { dir: d, file: name };
    return null;
  }

  function get(id) { return shape(row(id)); }

  /* A vector from another embedder is in another space: embed it again. Runs on
     the first search after the embedder changed, row by row. */
  async function ensureVector(r, model) {
    if (r.embedding && r.embed_model === model) return fromBlob(r.embedding);
    const { vec, model: used } = await embedder.embed(searchText(r));
    db.run(`UPDATE ${T} SET embedding = ?, embed_model = ? WHERE photo_id = ?`, toBlob(vec), used, r.photo_id);
    return vec;
  }

  /**
   * The list for the page and for Kacey. With `q`, ranked by meaning; with
   * `tag`, only photos carrying it. Photos still being described are listed
   * (newest first) but not searched — there is nothing to search yet.
   */
  async function list({ q = '', tag = '', limit = 200 } = {}) {
    const all = rows();
    const tags = tagCounts(all.filter((r) => r.status === 'ready'));
    const pool = tag ? all.filter((r) => parseTags(r.tags).some((t) => fold(t) === fold(tag))) : all;
    const question = String(q || '').trim();
    let photos;

    if (!question) {
      photos = pool.slice(0, limit).map((r) => shape(r));
    } else {
      const { vec, model } = await embedder.embed(question);
      const words = new Set(fold(question).split(' ').filter((w) => w.length > 2));
      const scored = [];
      for (const r of pool) {
        if (r.status !== 'ready') continue;
        let s = cosine(vec, await ensureVector(r, model));
        // A tag said word for word is the strongest hint there is.
        if (parseTags(r.tags).some((t) => fold(t).split(' ').some((w) => words.has(w)))) s += 0.2;
        scored.push([s, r]);
      }
      scored.sort((a, b) => b[0] - a[0]);
      const best = scored.length ? scored[0][0] : 0;
      photos = scored
        .filter(([s]) => s >= 0.12 && s >= best * 0.45)
        .slice(0, limit)
        .map(([s, r]) => shape(r, s));
    }

    return {
      photos, tags, total: all.length,
      describing: all.filter((r) => r.status === 'describing').length,
      index: { ...embedder.describeIndex(), vectors: all.filter((r) => r.embedding).length },
    };
  }

  function writeFile(id, suffix, media_type, buf) {
    mkdirSync(dir, { recursive: true });
    const file = `${id}${suffix}.${TYPES[media_type]}`;
    writeFileSync(path.join(dir, file), buf);
    return file;
  }

  async function finish(id, meta) {
    const m = cleanMeta(meta);
    if (!m.title || !m.tags.length) throw new Error('popis je prázdný');
    const { vec, model } = await embedder.embed(searchText({ ...m, tags: JSON.stringify(m.tags) }));
    db.run(
      `UPDATE ${T} SET status = 'ready', error = NULL, title = ?, caption = ?, tags = ?, keywords = ?,
         embedding = ?, embed_model = ?, updated_at = ? WHERE photo_id = ?`,
      m.title, m.caption, JSON.stringify(m.tags), m.keywords, toBlob(vec), model, nowIso(), id,
    );
    const photo = get(id);
    emit('ready', photo);
    return photo;
  }

  /**
   * Store a photo. `image` is the original ({ media_type, data } base64);
   * `thumb` an optional small copy for the grid; `small` an optional copy the
   * model can read (≤5 MB) — without one the original is described, if it fits.
   * `meta` ({ title, caption, tags, keywords }) is given when Kacey already
   * described it in the chat; otherwise the description runs in the background.
   */
  async function save({ image, thumb, small, name = '', width, height, taken_at, source = 'gallery', meta } = {}) {
    if (!image || !image.data) throw new Error('Fotka je prázdná.');
    if (Math.floor(String(image.data).length * 3 / 4) > MAX_BYTES) throw new Error(`Fotka je moc velká (limit ${MAX_BYTES / 1024 / 1024} MB).`);
    const orig = decode(image);
    if (!orig) throw new Error('Tohle není fotka, kterou umím uložit (JPEG, PNG, WebP, GIF).');
    const th = decode(thumb);
    const sm = decode(small);

    const id = newId();
    const file = writeFile(id, '', orig.media_type, orig.buf);
    const thumbFile = th ? writeFile(id, '-t', th.media_type, th.buf) : null;
    const at = nowIso();
    const when = taken_at && !isNaN(new Date(taken_at)) ? new Date(taken_at).toISOString() : at;
    db.run(
      `INSERT INTO ${T} (photo_id, file, thumb, media_type, bytes, width, height, name, source, status,
         taken_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'describing', ?, ?, ?)`,
      id, file, thumbFile, orig.media_type, orig.buf.length, Number(width) || null, Number(height) || null,
      String(name).replace(/[\\/]/g, '_').slice(0, 200), source === 'chat' ? 'chat' : 'gallery', when, at, at,
    );
    emit('added', get(id));

    if (meta) {
      // Kacey's own words from the chat. Were they unusable (no title, no tag),
      // the photo is not lost: the model describes it as it would an upload.
      try { return await finish(id, meta); } catch (err) { log(`${id} chat description not used: ${err.message}`); }
    }
    describeLater(id, sm ? { media_type: sm.media_type, data: small.data } : { media_type: orig.media_type, data: image.data });
    return get(id);
  }

  function markFailed(id, message) {
    db.run(`UPDATE ${T} SET status = 'failed', error = ?, updated_at = ? WHERE photo_id = ?`,
      String(message || '').slice(0, 200), nowIso(), id);
  }

  function describeLater(id, img) {
    pendingImages.set(id, img);
    Promise.resolve().then(() => describer(img))
      .then((meta) => { if (stopped) throw new Error('galerie se vypnula'); return finish(id, meta); })
      .catch((err) => {
        if (stopped) return;          // the next start resumes it from the file
        log(`${id} not described: ${err.message}`);
        try { markFailed(id, err.message || err); emit('failed', get(id)); } catch { /* db closed */ }
      })
      .finally(() => pendingImages.delete(id));
  }

  function readBase64(file) {
    const p = filePath(file);
    return p ? readFileSync(p).toString('base64') : null;
  }

  function retry(id) {
    const r = row(id);
    if (!r) throw new Error('Taková fotka není.');
    if (r.status === 'describing' && pendingImages.has(r.photo_id)) return shape(r);
    let img = pendingImages.get(r.photo_id);
    if (!img) {
      // Prefer the grid copy when the original is too big for the model.
      const pick = r.bytes > MODEL_MAX_BYTES && r.thumb ? r.thumb : r.file;
      const data = readBase64(pick);
      if (data == null) throw new Error('Soubor fotky na serveru chybí.');
      const ext = pick.split('.').pop();
      const type = Object.keys(TYPES).find((t) => TYPES[t] === ext) || r.media_type;
      img = { media_type: type, data };
    }
    db.run(`UPDATE ${T} SET status = 'describing', error = NULL, updated_at = ? WHERE photo_id = ?`, nowIso(), r.photo_id);
    emit('added', get(r.photo_id));
    describeLater(r.photo_id, img);
    return get(r.photo_id);
  }

  /**
   * After a restart: a photo that was being described when the server stopped
   * would say "Popisuji…" for ever. Describe it again from the stored file.
   * Returns how many were picked up.
   */
  function resumeInterrupted() {
    const stuck = db.all(`SELECT photo_id FROM ${T} WHERE status = 'describing'`)
      .filter((r) => !pendingImages.has(r.photo_id));
    for (const r of stuck) {
      try { retry(r.photo_id); } catch (err) { markFailed(r.photo_id, err.message); }
    }
    return stuck.length;
  }

  function remove(id) {
    const r = row(id);
    if (!r) return false;
    db.run(`DELETE FROM ${T} WHERE photo_id = ?`, r.photo_id);
    // Only the own folder: a candidate never deletes the live plugin's files.
    for (const f of [r.file, r.thumb]) {
      const p = f ? path.join(dir, f) : null;
      if (p && existsSync(p)) { try { unlinkSync(p); } catch { /* gone */ } }
    }
    emit('removed', { id: r.photo_id });
    return true;
  }

  function count() { return db.get(`SELECT COUNT(*) AS n FROM ${T}`).n; }

  return {
    get, list, save, retry, resumeInterrupted, remove, count, filePath, locate, dir,
    describeForModel,
    onEvent(fn) { listener = typeof fn === 'function' ? fn : () => {}; },
    setDescriber(fn) { describer = typeof fn === 'function' ? fn : realDescribe; },
    /** Stop reporting: descriptions still running are dropped (the next start resumes them). */
    stop() { stopped = true; listener = () => {}; },
    pending: () => pendingImages.size,
  };
}
