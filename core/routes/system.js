/**
 * Kacey 2 — /api/system (SKELETON-API.md §6, DECISIONS D1).
 *
 * POST /api/system/restart answers first, then after 300 ms:
 *   KACEY_RESTART_CMD set  -> runs it detached (how: 'cmd')
 *   config.shutdown given  -> calls it (the graceful shutdown of server.js,
 *                             which ends in exit(1) for systemd)  (how: 'exit')
 *   otherwise              -> process.exit(1)                       (how: 'exit')
 */

import express from 'express';
import { spawn } from 'node:child_process';

export function systemRouter(skel) {
  const r = express.Router();

  r.get('/api/system', (_req, res) => {
    res.json({ ok: true, ...skel.systemInfo() });
  });

  r.post('/api/system/restart', express.json({ limit: '1kb' }), (_req, res) => {
    const cmd = process.env.KACEY_RESTART_CMD || skel.config.KACEY_RESTART_CMD || '';
    const how = cmd ? 'cmd' : 'exit';
    res.json({ ok: true, how });
    skel.log(`[system] restart požadován (${how})`);
    const t = setTimeout(() => {
      if (cmd) {
        try {
          const child = spawn(cmd, { shell: true, detached: true, stdio: 'ignore' });
          child.unref();
        } catch (e) {
          skel.log('[system] restart příkaz selhal:', e.message);
        }
        return;
      }
      if (typeof skel.config.shutdown === 'function') {
        Promise.resolve().then(() => skel.config.shutdown('restart')).catch((e) => {
          skel.log('[system] shutdown selhal:', e?.message || e);
          process.exit(1);
        });
      } else {
        process.exit(1);
      }
    }, 300);
    t.unref?.();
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
