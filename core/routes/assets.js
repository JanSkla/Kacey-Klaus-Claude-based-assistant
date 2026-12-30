/**
 * Kacey 2 — static plugin assets (SKELETON-API.md §1).
 *
 * /plugins/<key>/client/* and /plugins/<key>/shared/* for every installed
 * plugin, and its film and picture for the page Pluginy: /plugins/<key>/shop/
 * day|evening.mp4|png|webp, nothing else of that folder (a plugin that was
 * never enabled may be there); '<id>@candidate' maps to plugins/.candidates/<id>/. Server code,
 * migrations and tests are never served. Cache: revalidate every time (ETag),
 * since plugins hot-reload. /plugins/<key>/~<rev>/client/* is the same file
 * under a per-revision path: a reloaded plugin's nested modules resolve below
 * it, so the browser imports them anew (core/plugins.js loadOne).
 */

import express from 'express';
import path from 'node:path';

export function assetsMiddleware(skel) {
  const cache = new Map(); // dir -> static handler
  const handlerFor = (dir) => {
    let h = cache.get(dir);
    if (!h) {
      h = express.static(dir, { fallthrough: true, index: false, dotfiles: 'ignore', maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') });
      if (cache.size > 500) cache.clear();
      cache.set(dir, h);
    }
    return h;
  };

  return (req, res, next) => {
    const m = /^\/plugins\/([^/]+)\/(?:~[0-9a-f]+\/)?(client|shared|shop)(\/.*)$/.exec(req.path);
    if (!m) return next();
    if (m[2] === 'shop' && !/^\/(day|evening)\.(mp4|png|webp)$/.test(m[3])) return next();
    let key;
    try { key = decodeURIComponent(m[1]); } catch { return next(); }
    const rec = skel.host.get(key);
    if (!rec) return next();
    const dir = path.join(rec.dir, m[2]);
    const origUrl = req.url;
    const q = origUrl.indexOf('?');
    req.url = m[3] + (q >= 0 ? origUrl.slice(q) : '');
    handlerFor(dir)(req, res, (err) => { req.url = origUrl; next(err); });
  };
}
