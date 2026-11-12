/**
 * Kacey 2 — the legacy application document (SKELETON-API.md §4.10).
 *
 * Kacey 1's client store (public/js/core/store.js) loads GET /api/app and
 * writes PUT /api/app/:section. Every section belongs to an enabled plugin
 * now (ctx.appSection): GET merges their read(), PUT dispatches to the owner
 * (with `rev` -> 409 on a conflict, `origin` echoed in the app_changed frame
 * the skeleton broadcasts). Kacey 1's own `settings` section is gone — the
 * core settings are GET/PUT /api/settings (core/routes/settings.js).
 */

import express from 'express';

export function appRouter(skel) {
  const r = express.Router();

  r.get('/api/app', (_req, res) => {
    let owned = {};
    try { owned = skel.appSections.read(); } catch (err) { skel.log(`[app] plugin app sections not read: ${err.message}`); }
    res.json({ version: 2, ...owned });
  });

  r.put('/api/app/:section', express.json({ limit: '1mb' }), async (req, res) => {
    const name = String(req.params.section || '');
    if (!skel.appSections.has(name)) return res.status(404).json({ error: `unknown section "${name}"` });
    const value = req.body && Object.prototype.hasOwnProperty.call(req.body, 'value') ? req.body.value : req.body;
    if (value === undefined) return res.status(400).json({ error: 'nothing to store' });
    const origin = typeof req.body?.origin === 'string' ? req.body.origin.slice(0, 64) : (req.get('x-kacey-origin') || null);
    const rev = Number.isInteger(req.body?.base_rev) ? req.body.base_rev : (Number.isInteger(req.body?.rev) ? req.body.rev : undefined);
    try {
      const out = await skel.appSections.write(name, value, { origin, rev });
      const extra = out && typeof out === 'object' && !Array.isArray(out) && 'value' in out ? out : { value: out };
      return res.json({ ok: true, section: name, ...extra });
    } catch (err) {
      if (err.code === 'CONFLICT') return res.status(409).json({ error: err.message, tasksRev: err.rev, rev: err.rev });
      return res.status(400).json({ error: err.message });
    }
  });

  // JSON errors (bad JSON body, too large) instead of Express's HTML page
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (!req.path.startsWith('/api/app')) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) skel.log('[app] route error:', err?.stack || err);
    res.status(status).json({ error: status >= 500 ? 'Interní chyba serveru.' : err.message });
  });

  return r;
}
