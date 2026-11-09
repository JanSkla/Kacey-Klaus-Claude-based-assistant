/**
 * Kacey 2 — /api/layouts/:role (SKELETON-API.md §5.4).
 *
 * One stored layout per device role in core_layout. A missing row means
 * "no own layout": GET returns layout null + isDefault true and the client
 * builds the default. Changes emit 'layout.changed' { role } (forwarded to
 * browsers as an event frame, so other devices of that role re-render).
 */

import express from 'express';
import { z } from 'zod';

export const ROLES = ['phone', 'desktop', 'kiosk', 'bubble'];

const Block = z.looseObject({
  block: z.string().min(1).max(120),
  span: z.number().int().min(1).max(12).optional(),
  rows: z.union([z.number().int().min(1).max(24), z.literal('fill')]).optional(),
});
const Page = z.looseObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  title: z.string().max(80).optional(),
  icon: z.string().max(40).optional(),
  nav: z.boolean().optional(),
  blocks: z.array(Block).max(64),
});
export const LayoutSchema = z.looseObject({ pages: z.array(Page).max(32) });

export function readLayout(kdb, role) {
  const row = kdb.db.prepare('SELECT layout FROM core_layout WHERE role = ?').get(role);
  if (!row) return null;
  try { return JSON.parse(row.layout); } catch { return null; }
}

export function layoutsRouter(skel) {
  const r = express.Router();
  const k = skel.db;
  const roleOk = (req, res) => {
    if (ROLES.includes(req.params.role)) return true;
    res.status(404).json({ ok: false, error: `neznámá role "${req.params.role}" (${ROLES.join(', ')})` });
    return false;
  };

  r.get('/api/layouts/:role', (req, res) => {
    if (!roleOk(req, res)) return;
    const layout = readLayout(k, req.params.role);
    res.json({ ok: true, role: req.params.role, layout, isDefault: layout === null });
  });

  r.put('/api/layouts/:role', express.json({ limit: '256kb' }), (req, res) => {
    if (!roleOk(req, res)) return;
    const raw = req.body && Object.prototype.hasOwnProperty.call(req.body, 'layout') ? req.body.layout : req.body;
    if (raw === null) {
      k.db.prepare('DELETE FROM core_layout WHERE role = ?').run(req.params.role);
      skel.bus.emit('layout.changed', { role: req.params.role });
      return res.json({ ok: true, role: req.params.role, layout: null, isDefault: true });
    }
    const parsed = LayoutSchema.safeParse(raw);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const ids = parsed.data.pages.map((p) => p.id);
    if (new Set(ids).size !== ids.length) return res.status(400).json({ ok: false, error: 'id stránek se opakují' });
    k.db.prepare(`INSERT INTO core_layout (role, layout, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(role) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at`)
      .run(req.params.role, JSON.stringify(parsed.data), new Date().toISOString());
    skel.bus.emit('layout.changed', { role: req.params.role });
    res.json({ ok: true, role: req.params.role, layout: parsed.data, isDefault: false });
  });

  r.post('/api/layouts/:role/reset', (req, res) => {
    if (!roleOk(req, res)) return;
    k.db.prepare('DELETE FROM core_layout WHERE role = ?').run(req.params.role);
    skel.bus.emit('layout.changed', { role: req.params.role });
    res.json({ ok: true, role: req.params.role, layout: null, isDefault: true });
  });

  // JSON errors (bad JSON body, too large) instead of Express's HTML stack page
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (!req.path.startsWith('/api/layouts/')) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) skel.log('[layouts] route error:', err?.stack || err);
    res.status(status).json({ ok: false, error: status >= 500 ? 'Interní chyba serveru.' : err.message });
  });

  return r;
}
