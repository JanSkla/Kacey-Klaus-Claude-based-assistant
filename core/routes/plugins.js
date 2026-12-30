/**
 * Kacey 2 — /api/plugins (SKELETON-API.md §6).
 *
 * Results from the host carry an HTTP `status` when they fail; it is used as
 * the response code and left out of the body.
 */

import express from 'express';

import { inspectPlugin } from '../plugins/inspect.js';

function reply(res, r) {
  const { status, ...body } = r || {};
  res.status(status || (body.ok === false ? 400 : 200)).json(body);
}

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res, next); } catch (e) { next(e); }
};

export function pluginsRouter(skel) {
  const host = skel.host;
  const r = express.Router();
  const json = express.json({ limit: '256kb' });
  /* A candidate with an approval entry belongs to self-build's plugin lane:
     its card holds the gate, the owner's ticks and the archive (§8). */
  const laneOwns = (id) => !!host.candidateEntry(id);
  const LANE_ONLY = { ok: false, status: 409, error: 'Tenhle kandidát se přijímá a zamítá na kartě sestavení.' };

  r.get('/api/plugins', (_req, res) => {
    res.json({ ok: true, plugins: host.list(), system: skel.systemInfo() });
  });

  r.get('/api/plugins/client', (_req, res) => {
    res.json({ ok: true, plugins: host.clientList() });
  });

  r.post('/api/plugins/import', express.raw({ type: () => true, limit: '20mb' }), wrap(async (req, res) => {
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || !buf.length) return reply(res, { ok: false, status: 400, error: 'Pošlete balíček .kpz jako tělo požadavku (application/zip).' });
    const cascade = req.query.cascade === '1' || req.query.cascade === 'true';
    reply(res, await host.importKpz(buf, { cascade }));
  }));

  /* A new installation: what the owner picked on "Co má Kacey umět?". */
  r.post('/api/plugins/choose', json, wrap(async (req, res) => {
    const ids = (x) => (Array.isArray(x) ? x.map(String) : []);
    reply(res, await host.choose({ on: ids(req.body?.on), off: ids(req.body?.off) }));
  }));

  r.post('/api/plugins/rescan', wrap(async (_req, res) => {
    reply(res, { ok: true, ...(await host.rescan()) });
  }));

  r.post('/api/plugins/:id/enable', json, wrap(async (req, res) => {
    reply(res, await host.enable(req.params.id, { cascade: !!req.body?.cascade, capabilities: req.body?.capabilities }));
  }));

  r.post('/api/plugins/:id/disable', json, wrap(async (req, res) => {
    reply(res, await host.disable(req.params.id, { cascade: !!req.body?.cascade }));
  }));

  r.post('/api/plugins/:id/reload', wrap(async (req, res) => {
    reply(res, await host.reload(req.params.id));
  }));

  r.get('/api/plugins/:id/inspect', wrap(async (req, res) => {
    const out = await inspectPlugin(host, req.params.id);
    if (!out) return reply(res, { ok: false, status: 404, error: 'Plugin nenalezen' });
    res.json(out);
  }));

  r.get('/api/plugins/:id/settings', (req, res) => {
    const rec = host.get(req.params.id);
    if (!rec?.manifest) return reply(res, { ok: false, status: 404, error: 'Plugin nenalezen' });
    reply(res, { ok: true, ...host.settingsOf(rec) });
  });

  r.put('/api/plugins/:id/settings', json, (req, res) => {
    const rec = host.get(req.params.id);
    if (!rec?.manifest) return reply(res, { ok: false, status: 404, error: 'Plugin nenalezen' });
    const b = req.body || {};
    const patch = b.values && typeof b.values === 'object' ? b.values
      : (typeof b.key === 'string' ? { [b.key]: b.value } : b);
    const out = host.setSettings(rec, patch);
    if (out.ok) skel.bus.emit('plugin.settings', { id: rec.key, values: out.values });
    reply(res, out.ok ? out : { ...out, status: 400, error: 'Neplatné nastavení' });
  });

  r.post('/api/plugins/:id/tools', json, (req, res) => {
    const denied = Array.isArray(req.body?.denied) ? req.body.denied.map(String) : null;
    if (!denied) return reply(res, { ok: false, status: 400, error: 'čekám { denied: [...] }' });
    reply(res, host.setDeniedTools(req.params.id, denied));
  });

  /* Secrets: write-only. GET lists which names are set, never the values. */
  r.get('/api/plugins/:id/secrets', (req, res) => {
    const rec = host.get(req.params.id);
    if (!rec) return reply(res, { ok: false, status: 404, error: 'Plugin nenalezen' });
    const names = skel.db.db.prepare('SELECT name, updated_at FROM core_secret WHERE plugin = ? ORDER BY name').all(rec.id);
    reply(res, { ok: true, secrets: names.map((n) => ({ name: n.name, updatedAt: n.updated_at })) });
  });
  r.put('/api/plugins/:id/secrets/:name', json, (req, res) => {
    const rec = host.get(req.params.id);
    if (!rec || rec.candidate) return reply(res, { ok: false, status: 404, error: 'Plugin nenalezen' });
    const name = String(req.params.name);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) return reply(res, { ok: false, status: 400, error: 'neplatné jméno' });
    const value = req.body?.value;
    if (value === null || value === '') {
      skel.db.db.prepare('DELETE FROM core_secret WHERE plugin = ? AND name = ?').run(rec.id, name);
    } else if (typeof value === 'string') {
      skel.db.db.prepare(`INSERT INTO core_secret (plugin, name, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(plugin, name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(rec.id, name, value, new Date().toISOString());
    } else return reply(res, { ok: false, status: 400, error: 'čekám { value: "..." }' });
    reply(res, { ok: true });
  });

  r.get('/api/plugins/:id/export', (req, res, next) => {
    try {
      const out = host.exportKpz(req.params.id);
      if (!out.ok) return reply(res, out);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.end(out.buffer);
    } catch (e) { next(e); }
  });

  r.post('/api/plugins/:id/accept', wrap(async (req, res) => {
    const id = String(req.params.id).replace(/@candidate$/, '');
    if (laneOwns(id)) return reply(res, LANE_ONLY);
    reply(res, await host.acceptCandidate(id));
  }));

  r.delete('/api/plugins/:id', json, wrap(async (req, res) => {
    if (/@candidate$/.test(req.params.id) && laneOwns(String(req.params.id).replace(/@candidate$/, ''))) return reply(res, LANE_ONLY);
    const deleteData = !!(req.body?.deleteData ?? (req.query.deleteData === '1' || req.query.deleteData === 'true'));
    reply(res, await host.uninstall(req.params.id, { deleteData }));
  }));

  // JSON errors for this router (body too large, bad JSON, thrown handlers)
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (!req.path.startsWith('/api/plugins')) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) skel.log('[plugins] route error:', err?.stack || err);
    res.status(status).json({ ok: false, error: status === 413 ? 'Balíček je větší než 20 MB.' : err.message });
  });

  return r;
}
