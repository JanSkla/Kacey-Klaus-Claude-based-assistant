/**
 * Kacey 2 — /api/system (SKELETON-API.md §6, DECISIONS D1).
 *
 * POST /api/system/restart answers first, then after 300 ms restarts the
 * process the one way core/restart.js knows (KACEY_RESTART_CMD, else the
 * graceful shutdown that ends in exit(1) for systemd).
 */

import express from 'express';
import { restartProcess } from '../restart.js';

export function systemRouter(skel) {
  const r = express.Router();

  r.get('/api/system', (_req, res) => {
    res.json({ ok: true, ...skel.systemInfo() });
  });

  r.post('/api/system/restart', express.json({ limit: '1kb' }), (_req, res) => {
    const out = restartProcess({ config: skel.config, log: (...a) => skel.log(...a) });
    res.json({ ok: true, how: out.how });
  });

  // JSON errors (bad JSON body, too large) instead of Express's HTML stack page
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (req.path !== '/api/system' && !req.path.startsWith('/api/system/')) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) skel.log('[system] route error:', err?.stack || err);
    res.status(status).json({ ok: false, error: status >= 500 ? 'Interní chyba serveru.' : err.message });
  });

  return r;
}
