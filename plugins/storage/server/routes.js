/**
 * storage plugin — HTTP routes (ported from Kacey 1 server.js "Úložiště").
 *
 * Defined on ctx.routes at their legacy paths, so they answer at the frozen
 * root URLs (manifest.routes: "/api/storage") AND under /p/storage/api/storage.
 *
 * The upload is the raw body (the page sends the File itself, so it streams
 * to disk); the name and the real type come in headers, because the body is
 * always sent as octet-stream. Every change goes out as a `storage` frame
 * (server/index.js).
 */

import express from 'express';
import path from 'node:path';

export function mountRoutes(ctx, store) {
  const r = ctx.routes;
  const storageError = (res, err, status = 400) => res.status(status).json({ ok: false, error: err?.message || 'Úložiště teď neodpovídá.' });
  const headerText = (v) => { try { return decodeURIComponent(String(v || '')); } catch { return String(v || ''); } };

  /* Node cuts any request still arriving after requestTimeout (5 min by
     default); a 2 GB video up from the phone takes longer. server.js sets
     requestTimeout = 0 on its listeners (Kacey 1, kept by the skeleton); should
     a listener still have one, the first upload lifts it — only the owner's
     devices reach these listeners. See PORTING.md / skeletonGaps. */
  let warned = false;
  const longRequest = (req) => {
    const srv = req.socket?.server;
    if (srv && Number(srv.requestTimeout) > 0) {
      srv.requestTimeout = 0;
      if (!warned) { warned = true; ctx.log('requestTimeout listeneru byl > 0 — pro nahrávání do Úložiště nastaven na 0'); }
    }
    try { req.setTimeout?.(0); } catch { /* not a socket */ }
  };

  r.get('/api/storage', (req, res) => {
    try { res.json({ ok: true, ...store.list() }); } catch (err) { ctx.log(`storage list failed: ${err?.message || err}`); storageError(res, { message: 'Úložiště se nepodařilo načíst.' }, 500); }
  });

  r.post('/api/storage', async (req, res) => {
    longRequest(req);
    const expected = req.headers['content-length'] != null ? Number(req.headers['content-length']) : null;
    try {
      const file = await store.receive(req, {
        name: headerText(req.headers['x-file-name']), type: headerText(req.headers['x-file-type']),
        device: String(req.headers['x-device'] || ''), expected: Number.isFinite(expected) ? expected : null,
        origin: String(req.headers['x-origin'] || '').slice(0, 40),
      });
      res.json({ ok: true, file });
    } catch (err) {
      if (!res.headersSent) storageError(res, err, /4 GB/.test(err.message) ? 413 : 400);
    }
  });

  r.post('/api/storage/delete', express.json({ limit: '64kb' }), (req, res) => {
    const gone = store.remove(req.body?.ids, { origin: String(req.body?.origin || '').slice(0, 40) });
    if (gone.length) res.json({ ok: true, files: gone });
    else storageError(res, { message: 'Takový soubor není — možná už je smazaný.' }, 404);
  });

  r.post('/api/storage/restore', express.json({ limit: '64kb' }), (req, res) => {
    try { res.json({ ok: true, files: store.restore(req.body?.ids, { origin: String(req.body?.origin || '').slice(0, 40) }) }); } catch (err) { storageError(res, err, 404); }
  });

  /* Always a download, never shown on Kacey's origin: whatever the file is, it
     is saved under its own name (Content-Disposition with filename*= for the
     Czech letters).
     1.0.7: no `Content-Security-Policy: sandbox` here any more. A phone's
     browser (Chrome on Android, the installed PWA, Safari) takes a download
     whose response is sandboxed without `allow-downloads` as a download from a
     sandboxed frame and blocks it — that was "na mobilu nejde stahovat". The
     body is still never drawn: attachment + application/octet-stream + nosniff,
     and `default-src 'none'` should a browser open it anyway. The type is
     always octet-stream, so no browser swaps or adds an extension by the type
     the uploading device guessed (a .md saved as .md.txt, a .heic as .jpg). */
  r.get('/api/storage/:id/download', (req, res) => {
    const f = store.get(req.params.id);
    if (!f) { res.status(404).type('text/plain; charset=utf-8').send('Takový soubor v úložišti není — možná je smazaný.'); return; }
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Download-Options', 'noopen');
    res.download(path.resolve(store.pathOf(f.id)), f.name, { dotfiles: 'allow', headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }, (err) => {
      if (err && !res.headersSent) res.status(404).type('text/plain; charset=utf-8').send('Soubor na disku chybí.');
    });
  });

  /* The náhled: a file the page can show (shared/filekind.js), inline, under
     the type its extension gives — text always as plain text. Sandboxed like
     the download, except a PDF (checked to be one), which a browser will not
     draw sandboxed. Ranges work, so a video seeks and a long text comes in its
     first megabyte. */
  r.get('/api/storage/:id/view', (req, res) => {
    const v = store.viewable(req.params.id);
    if (!v) { res.status(404).type('text/plain; charset=utf-8').send('Tenhle soubor se zobrazit nedá — stáhni si ho.'); return; }
    if (v.kind !== 'pdf') res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(path.resolve(store.pathOf(v.file.id)), {
      dotfiles: 'allow',   // the folder may sit under a dot-folder (a worktree, .tmp); the id itself never starts with a dot
      headers: { 'Content-Type': v.type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(v.file.name)}`, 'Cache-Control': 'no-store' },
    }, (err) => {
      if (err && !res.headersSent) res.status(404).type('text/plain; charset=utf-8').send('Soubor na disku chybí.');
    });
  });
}
