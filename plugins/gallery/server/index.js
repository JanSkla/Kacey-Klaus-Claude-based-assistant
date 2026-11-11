/**
 * gallery — server. Ported from Kacey 1 (KC 1.0.23): gallery.js, vectors.js,
 * gallery-samples.js, the /api/gallery* and /gallery-files routes of
 * server.js, app_gallery_save / app_gallery_search of app-tools.js and
 * db.js kacey_photo.
 *
 *   - the photos' rows live in p_gallery_photo (migrations/), imported once
 *     from Kacey 1's kacey_photo; the files stay where Kacey 1 kept them
 *     (photoDirs() below);
 *   - HTTP: the Kacey 1 paths (/api/gallery, /api/gallery/:id/retry,
 *     DELETE /api/gallery/:id, /gallery-files/<file>) and the same under
 *     /p/gallery/ (photos, photos/:id, photos/:id/retry, files/<file>);
 *   - every change goes out as a `gallery` frame { event, photo } (added,
 *     ready, failed, removed), so an open grid fills in as descriptions
 *     land, and as the local event `gallery.changed { event, id }`;
 *   - Kacey's tools app_gallery_save (the picture of the turn: turn.images)
 *     and app_gallery_search — same names, schemas and answers; both show
 *     the photos in that chat (turn.send: `gallery` frames saved_chat / hits,
 *     drawn by the client's chat card);
 *   - descriptions are written by ctx.llm.run({ images }) (describe.js);
 *   - service gallery.v1 (README.md);
 *   - a preview (candidate, or config.PREVIEW) with no photos gets eight
 *     painted samples (samples.js).
 */

import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { createGallery, describeForModel, TYPES } from './gallery.js';
import { createEmbedder } from './vectors.js';
import { makeDescriber } from './describe.js';
import { seedSamples } from './samples.js';

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

/* Where Kacey 1 kept the photos: KACEY_GALLERY_DIR, else <repo>/data/gallery. */
function legacyDir(ctx) {
  let env = '';
  try { env = ctx.env('KACEY_GALLERY_DIR') || ''; } catch { env = ''; }
  if (env) return { dir: path.resolve(env), from: 'KACEY_GALLERY_DIR' };
  let root = path.dirname(ctx.dir);                               // plugins/  (or plugins/.candidates/)
  if (path.basename(root).startsWith('.')) root = path.dirname(root);
  const old = path.join(path.dirname(root), 'data', 'gallery');
  return existsSync(old) ? { dir: old, from: 'Kacey 1 data/gallery' } : null;
}

/**
 * The folder of the photo files.
 *  - live plugin: KACEY_GALLERY_DIR when set; else Kacey 1's <repo>/data/gallery
 *    when that folder exists (the files are not moved by the port); else the
 *    plugin's own data folder (ctx.files.dir).
 *  - candidate: its own data folder for what it writes; it reads the live
 *    plugin's files too and never deletes them.
 */
export function photoDirs(ctx) {
  const old = legacyDir(ctx);
  const own = () => ctx.files.dir;
  if (!ctx.candidate) {
    if (old) return { dir: old.dir, readDirs: [old.dir], from: old.from };
    return { dir: own(), readDirs: [own()], from: 'data/plugins/gallery' };
  }
  const live = old ? old.dir : path.join(path.dirname(own()), ctx.id);
  return { dir: own(), readDirs: [own(), live], from: 'candidate' };
}

export async function start(ctx) {
  const dirs = photoDirs(ctx);
  const filesUrl = ctx.candidate ? `/p/${ctx.key}/files/` : '/gallery-files/';

  const env = (name) => { try { return ctx.env(name) || ''; } catch { return ''; } };
  const embedder = createEmbedder(() => ({
    url: ctx.settings.get('embedUrl') || env('KACEY_EMBED_URL'),
    model: ctx.settings.get('embedModel') || env('KACEY_EMBED_MODEL'),
  }), (...a) => ctx.log(...a));

  const gallery = createGallery({
    db: ctx.db,
    dir: dirs.dir,
    readDirs: dirs.readDirs,
    embedder,
    describe: makeDescriber(ctx),
    filesUrl,
    log: (...a) => ctx.log(...a),
    onEvent: (ev) => {
      ctx.frames.broadcast({ type: 'gallery', ...ev });
      ctx.events.emit('gallery.changed', { event: ev.event, id: ev.photo?.id || null }, { local: true });
    },
  });
  ctx.onStop(() => gallery.stop());

  /* ---- HTTP -------------------------------------------------------------
     Legacy prefixes reach the router unstripped (/api/gallery…,
     /gallery-files/…); /p/gallery/… arrives stripped (photos…, files/…). */
  const r = ctx.routes;
  const image = (v) => (v && typeof v === 'object' && typeof v.data === 'string'
    && /^[A-Za-z0-9+/]+={0,2}$/.test(v.data) ? { media_type: String(v.media_type || ''), data: v.data } : null);

  r.get(['/api/gallery', '/photos'], async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 200));   // v1.0.0: ?limit= (the layout block)
      res.json({ ok: true, ...(await gallery.list({ q: String(req.query.q || '').slice(0, 300), tag: String(req.query.tag || '').slice(0, 60), limit })) });
    } catch (err) {
      ctx.log(`list failed: ${err?.message || err}`);
      res.status(500).json({ ok: false, error: 'Galerii se nepodařilo načíst.' });
    }
  });

  r.post(['/api/gallery', '/photos'], express.json({ limit: '40mb' }), async (req, res) => {
    const b = req.body || {};
    try {
      const photo = await gallery.save({
        image: image(b.image), thumb: image(b.thumb), small: image(b.small),
        name: typeof b.name === 'string' ? b.name : '', width: b.width, height: b.height,
        taken_at: typeof b.taken_at === 'string' ? b.taken_at : undefined, source: 'gallery',
      });
      res.json({ ok: true, photo });
    } catch (err) {
      res.status(400).json({ ok: false, error: err?.message || 'Fotku se nepodařilo uložit.' });
    }
  });

  r.get('/photos/:id', (req, res) => {
    const photo = gallery.get(req.params.id);
    if (!photo) return res.status(404).json({ ok: false, error: 'Taková fotka není.' });
    res.json({ ok: true, photo });
  });

  r.post(['/api/gallery/:id/retry', '/photos/:id/retry'], (req, res) => {
    try { res.json({ ok: true, photo: gallery.retry(req.params.id) }); } catch (err) { res.status(404).json({ ok: false, error: err.message }); }
  });

  r.delete(['/api/gallery/:id', '/photos/:id'], (req, res) => {
    if (gallery.remove(req.params.id)) res.json({ ok: true, deleted: true });
    else res.status(404).json({ ok: false, error: 'Taková fotka není — možná už je smazaná.' });
  });

  /* The files (Kacey 1: express.static(GALLERY_DIR, 30 d, immutable, no fallthrough)). */
  r.get(['/gallery-files/:file', '/files/:file'], (req, res) => {
    const at = gallery.locate(req.params.file);
    if (!at) return res.status(404).end();
    res.sendFile(at.file, { root: at.dir, maxAge: '30d', immutable: true }, (err) => {
      if (err && !res.headersSent) res.status(err.status || 404).end();
    });
  });

  /* ---- Kacey's tools (Kacey 1 app-tools.js) -------------------------------
     Both need the turn: the save takes the picture the owner sent in the chat
     (turn.images — the last turn that had any), and both show the photos in
     that chat (turn.send) as a `gallery` frame the page draws under her words. */
  ctx.tools.instructions(
    'Fotku z chatu uložíš do pánovy Galerie přes app_gallery_save (popis a štítky píšeš ty); ' +
    'na staré fotky se ptá app_gallery_search.');

  ctx.tools.define({
    name: 'app_gallery_save',
    description: 'Uloží fotku, kterou pán poslal do chatu, do jeho Galerie na serveru — „ulož mi tuto fotku“, „dej to do galerie“. ' +
      'Fotku vidíš, takže popis napíšeš ty: title (2–6 slov), caption (1–2 věty, co je na ní; neodhaduj, kdo jsou lidé), ' +
      'tags (3–8 štítků malými písmeny) a keywords (10–25 slov pro hledání: nadřazené pojmy, synonyma, barvy, místo, text na fotce). ' +
      'Pán popisky neupravuje, tak ať sedí. Poslal-li víc obrázků a neřekl který, ulož všechny (volej nástroj pro každý).',
    schema: {
      image: z.number().int().min(1).max(4).optional().describe('Kolikátý obrázek z poslední zprávy s obrázky (od 1). Výchozí 1.'),
      title: z.string().min(2).max(80),
      caption: z.string().min(3).max(400),
      tags: z.array(z.string().min(1).max(30)).min(1).max(8),
      keywords: z.array(z.string().min(1).max(40)).max(25).optional(),
    },
    handler: async ({ image: nth = 1, title, caption, tags, keywords }, turn = {}) => {
      const list = Array.isArray(turn.images) ? turn.images : [];
      const img = list[nth - 1];
      if (!img) return fail('V téhle konverzaci žádnou fotku nemám — popros pána, ať ji pošle (sponka nebo vložit).');
      try {
        const photo = await gallery.save({ image: img, source: 'chat', meta: { title, caption, tags, keywords } });
        if (photo.status !== 'ready') return text('Uloženo do Galerie, ale tvůj popis se nepoužil — popis a štítky dopíše galerie sama za chvilku.');
        turn.send?.({ type: 'gallery', event: 'saved_chat', photo });
        return text(`Uloženo do Galerie: ${describeForModel(photo)}`);
      } catch (err) {
        return fail(`Neuloženo: ${err.message}`);
      }
    },
  });

  ctx.tools.define({
    name: 'app_gallery_search',
    description: 'Hledá v pánově Galerii fotek podle významu („fotka psa z chalupy“, „účtenka z Alzy“, „ty západy slunce z léta“) ' +
      'nebo podle štítku. Vrátí nejpodobnější fotky s datem, popisem a štítky; pánovi se zároveň ukážou náhledy v chatu, ' +
      'takže je nevypisuj všechny — řekni, co jsi našla, a zmiň nejlepší shodu.',
    schema: {
      query: z.string().max(300).describe('Co hledá, jeho slovy. Prázdné = nejnovější fotky.'),
      tag: z.string().max(60).optional().describe('Jen fotky s tímto štítkem.'),
      limit: z.number().int().min(1).max(12).optional(),
    },
    handler: async ({ query: q, tag, limit = 6 }, turn = {}) => {
      let found;
      try { found = await gallery.list({ q, tag: tag || '', limit }); } catch (err) {
        return fail(`Galerii se nepodařilo prohledat: ${err.message}`);
      }
      const ready = found.photos.filter((p) => p.status === 'ready');
      turn.send?.({ type: 'gallery', event: 'hits', query: q, tag: tag || '', photos: ready });
      if (!found.total) return text('Galerie je zatím prázdná.');
      if (!ready.length) return text(`Nic podobného jsem nenašla (v galerii je ${found.total} fotek).`);
      return text(`${ready.length} fotek (z ${found.total}), nejpodobnější první:\n` + ready.map(describeForModel).join('\n'));
    },
  });

  /* ---- gallery.v1 (README.md) --------------------------------------------- */
  ctx.services.provide('gallery.v1', {
    /** One photo as the page sees it ({ id, url, thumb_url, title, caption, tags, status, … }) or null. */
    get: (id) => gallery.get(id),
    /** { photos, tags, total, describing, index } — ranked by meaning with `q`, filtered by `tag`. */
    list: (opts = {}) => gallery.list(opts),
    /** Store a photo ({ image: { media_type, data }, thumb?, small?, name?, width?, height?, taken_at?, source?, meta? }). */
    save: (input = {}) => gallery.save(input),
    count: () => gallery.count(),
    /** Where the original file is: { path, media_type, name, bytes } or null (for a reader on this machine). */
    file(id) {
      const p = gallery.get(id);
      if (!p) return null;
      const name = decodeURIComponent(p.url.slice(p.url.lastIndexOf('/') + 1));
      const abs = gallery.filePath(name);
      return abs ? { path: abs, media_type: p.media_type, name: p.name || name, bytes: p.bytes } : null;
    },
    /** One line per photo, as Kacey reads a search result. */
    describeForModel,
    /** The image types the gallery stores: { 'image/jpeg': 'jpg', … }. */
    types: () => ({ ...TYPES }),
  });

  /* ---- previews: something to look at ------------------------------------- */
  ctx.previewSeed(async () => { await seedSamples(gallery); });

  if (!ctx.candidate) {
    /* Photos the last run was still describing when it stopped. */
    try {
      const n = gallery.resumeInterrupted();
      if (n) ctx.log(`popisuji znovu ${n} fotek po restartu`);
    } catch (err) { ctx.log(`resume failed: ${err.message}`); }
    /* The core lane's preview process (KACEY_PREVIEW=1): an empty gallery
       shows nothing to compare. */
    if (ctx.config.PREVIEW) {
      seedSamples(gallery)
        .then((n) => { if (n) ctx.log(`${n} ukázkových fotek pro náhled`); })
        .catch((err) => ctx.log(`ukázkové fotky se nepovedly: ${err.message}`));
    }
  }

  ctx.health(() => {
    const idx = embedder.describeIndex();
    return {
      ok: true,
      detail: `${gallery.count()} fotek · soubory ${dirs.dir} (${dirs.from}) · vektory ${idx.model}${idx.remote ? ' (vzdálený model)' : ''}`
        + (gallery.pending() ? ` · popisuje se ${gallery.pending()}` : ''),
    };
  });
}
