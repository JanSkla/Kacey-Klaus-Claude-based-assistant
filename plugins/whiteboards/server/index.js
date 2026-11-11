/**
 * whiteboards — server. Ported from Kacey 1 (KC 1.0.23): whiteboard.js, the
 * /api/whiteboards*, /api/whiteboard-files and /whiteboard-files routes of
 * server.js (with pageBoardOf / boardNote), app_whiteboard_read / _edit /
 * _manage of app-tools.js and db.js kacey_whiteboard.
 *
 *   - boards live in p_whiteboards_board (migrations/), imported once from
 *     Kacey 1's kacey_whiteboard; dropped files stay where Kacey 1 kept them
 *     (fileDirs() below);
 *   - HTTP: the Kacey 1 paths, and the same under /p/whiteboards/ (boards…,
 *     files, files/<file>);
 *   - every change goes out as a `whiteboard` frame (created, changed,
 *     renamed, removed, restored) and as the local event
 *     `whiteboards.changed { event, id }`;
 *   - Kacey's three tools; the open board comes from the page's turn context
 *     (k.turnContext → turn.uiContext.whiteboards), and ctx.turn.context adds
 *     the "open board" sentence to the per-turn note (Kacey 1 boardNote);
 *   - image items look the photo up in gallery.v1 when the gallery runs
 *     (manifest enhances);
 *   - service whiteboards.v1 (README.md);
 *   - a preview (candidate, or config.PREVIEW) with no boards gets two samples.
 */

import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { createBoards, summary, FILE_NAME } from './boards.js';
import { toolDefs, boardNote, pageBoardOf, INSTRUCTIONS } from './tools.js';

/* Where Kacey 1 kept the dropped files: KACEY_WHITEBOARD_DIR, else <repo>/data/whiteboard. */
function legacyDir(ctx) {
  let env = '';
  try { env = ctx.env('KACEY_WHITEBOARD_DIR') || ''; } catch { env = ''; }
  if (env) return { dir: path.resolve(env), from: 'KACEY_WHITEBOARD_DIR' };
  let root = path.dirname(ctx.dir);                               // plugins/  (or plugins/.candidates/)
  if (path.basename(root).startsWith('.')) root = path.dirname(root);
  const old = path.join(path.dirname(root), 'data', 'whiteboard');
  return existsSync(old) ? { dir: old, from: 'Kacey 1 data/whiteboard' } : null;
}

/**
 * The folder of the dropped files.
 *  - live plugin: KACEY_WHITEBOARD_DIR when set; else Kacey 1's
 *    <repo>/data/whiteboard when it exists (not moved by the port); else the
 *    plugin's own data folder (ctx.files.dir).
 *  - candidate: its own data folder for what it writes; it reads the live
 *    plugin's files too.
 */
export function fileDirs(ctx) {
  const old = legacyDir(ctx);
  const own = () => ctx.files.dir;
  if (!ctx.candidate) {
    if (old) return { dir: old.dir, readDirs: [old.dir], from: old.from };
    return { dir: own(), readDirs: [own()], from: 'data/plugins/whiteboards' };
  }
  const live = old ? old.dir : path.join(path.dirname(own()), ctx.id);
  return { dir: own(), readDirs: [own(), live], from: 'candidate' };
}

export async function start(ctx) {
  const dirs = fileDirs(ctx);

  const boards = createBoards({
    db: ctx.db,
    filesDir: () => dirs.dir,
    emit: (ev) => {
      ctx.frames.broadcast({ type: 'whiteboard', ...ev });
      ctx.events.emit('whiteboards.changed', { event: ev.event, id: ev.board?.id || null }, { local: true });
    },
  });

  /* gallery.v1, when the gallery plugin runs (manifest enhances). */
  const gallery = (id) => (ctx.services.has('gallery.v1') ? ctx.services.use('gallery.v1').get(id) : null);

  /* ---- HTTP -------------------------------------------------------------
     Legacy prefixes reach the router unstripped (/api/whiteboards…,
     /api/whiteboard-files, /whiteboard-files/…); /p/whiteboards/… arrives
     stripped (boards…, files, files/…). */
  const r = ctx.routes;
  const boardError = (res, err, status = 400) => res.status(status).json({ ok: false, error: err?.message || 'Whiteboard se nepodařilo uložit.' });

  r.get(['/api/whiteboards', '/boards'], (req, res) => {
    try { res.json({ ok: true, boards: boards.list() }); } catch (err) {
      ctx.log(`list failed: ${err?.message || err}`);
      boardError(res, { message: 'Whiteboardy se nepodařilo načíst.' }, 500);
    }
  });

  r.post(['/api/whiteboards', '/boards'], express.json({ limit: '4mb' }), (req, res) => {
    const b = req.body || {};
    try { res.json({ ok: true, board: boards.create({ name: b.name, doc: b.doc }) }); } catch (err) { boardError(res, err); }
  });

  r.get(['/api/whiteboards/:id', '/boards/:id'], (req, res) => {
    const b = boards.get(req.params.id);
    if (b) res.json({ ok: true, board: b });
    else res.status(404).json({ ok: false, error: 'Takový whiteboard není — možná je smazaný.' });
  });

  r.put(['/api/whiteboards/:id', '/boards/:id'], express.json({ limit: '4mb' }), (req, res) => {
    const b = req.body || {};
    try {
      res.json({ ok: true, board: boards.save(req.params.id, b.doc, { rev: b.rev, by: 'page', origin: String(b.origin || '').slice(0, 40) }) });
    } catch (err) {
      if (err instanceof boards.Conflict) res.status(409).json({ ok: false, conflict: true, board: err.board, error: err.message });
      else boardError(res, err, 404);
    }
  });

  r.patch(['/api/whiteboards/:id', '/boards/:id'], express.json({ limit: '4kb' }), (req, res) => {
    try { res.json({ ok: true, board: summary(boards.rename(req.params.id, req.body?.name)) }); } catch (err) { boardError(res, err); }
  });

  r.post(['/api/whiteboards/:id/duplicate', '/boards/:id/duplicate'], express.json({ limit: '4kb' }), (req, res) => {
    try { res.json({ ok: true, board: boards.duplicate(req.params.id, req.body?.name) }); } catch (err) { boardError(res, err, 404); }
  });

  r.delete(['/api/whiteboards/:id', '/boards/:id'], (req, res) => {
    if (boards.remove(req.params.id)) res.json({ ok: true });
    else res.status(404).json({ ok: false, error: 'Takový whiteboard není — možná už je smazaný.' });
  });

  r.post(['/api/whiteboards/:id/restore', '/boards/:id/restore'], (req, res) => {
    try { res.json({ ok: true, board: boards.restore(req.params.id) }); } catch (err) { boardError(res, err, 404); }
  });

  r.post(['/api/whiteboard-files', '/files'], express.json({ limit: '40mb' }), (req, res) => {
    const b = req.body || {};
    try { res.json({ ok: true, file: boards.saveFile({ name: b.name, type: b.type, data: b.data }) }); } catch (err) { boardError(res, err); }
  });

  /* Anything may be dropped on a board, so nothing served from here may run on
     Kacey's origin: an SVG or an HTML file opened in a tab is sandboxed.
     (Kacey 1: express.static(WHITEBOARD_DIR, 30 d, immutable, no fallthrough).) */
  r.get(['/whiteboard-files/:file', '/files/:file'], (req, res) => {
    const name = String(req.params.file || '');
    const dir = FILE_NAME.test(name) ? dirs.readDirs.find((d) => existsSync(path.join(d, name))) : null;
    if (!dir) return res.status(404).end();
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(name, { root: dir, maxAge: '30d', immutable: true }, (err) => {
      if (err && !res.headersSent) res.status(err.status || 404).end();
    });
  });

  /* ---- Kacey ------------------------------------------------------------ */
  ctx.tools.instructions(INSTRUCTIONS);
  for (const def of toolDefs(boards, { gallery })) ctx.tools.define(def);

  /* The board on the owner's screen (Kacey 1: KaceySession boardNote). */
  ctx.turn.context((turn) => {
    try { return boardNote(boards, pageBoardOf(turn?.uiContext?.whiteboards)); } catch { return ''; }
  });

  /* ---- whiteboards.v1 (README.md) --------------------------------------- */
  ctx.services.provide('whiteboards.v1', {
    /** The board summaries, newest change first: [{ id, name, rev, counts, preview, created_at, updated_at }]. */
    list: () => boards.list(),
    /** One board with its document ({ id, name, rev, doc, … }), by id or by name; null when none. */
    get: (ref) => boards.find(ref),
    /** A new board ({ name, doc? }) — returns it. */
    create: (input = {}) => boards.create(input),
    /** The board in words, as Kacey reads it. */
    describe: (ref) => { const b = boards.find(ref); return b ? boards.describe(b) : null; },
    /** Apply Kacey's operations (see app_whiteboard_edit) to a board: { board, done, errors, changes, counts }. */
    edit: (ref, ops) => {
      const b = boards.find(ref);
      if (!b) throw new Error('Takový whiteboard nemám.');
      return boards.applyOps(b, Array.isArray(ops) ? ops : [], { gallery });
    },
  });

  /* ---- previews: something to look at ---------------------------------- */
  ctx.previewSeed(async () => { boards.seedSamples(); });
  if (!ctx.candidate && ctx.config.PREVIEW) {
    try { const n = boards.seedSamples(); if (n) ctx.log(`${n} ukázkové whiteboardy pro náhled`); } catch (err) { ctx.log(`ukázkové whiteboardy se nepovedly: ${err.message}`); }
  }

  ctx.health(() => {
    const n = boards.list().length;
    return { ok: true, detail: `${n} whiteboardů · soubory ${dirs.dir} (${dirs.from})${ctx.services.has('gallery.v1') ? '' : ' · bez Galerie (obrázky z fotek nejdou)'}` };
  });
}
