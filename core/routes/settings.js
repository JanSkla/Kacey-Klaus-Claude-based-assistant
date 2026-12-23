/**
 * Kacey 2 — the core settings over HTTP (SKELETON-API.md §4.12, §6).
 *
 *   GET /api/settings  { ok, schema, values, tools, refused }
 *     tools:   the core tools the chat may get — [{ name, fullName, server, allowed }]
 *              (klaus-memory's and kacey-core's; a plugin's own tools are on
 *              its Inspect panel, POST /api/plugins/:id/tools)
 *     refused: built-ins refused by configuration (config.js
 *              CHAT_DISALLOWED_TOOLS) — no switch can change those
 *   GET /api/place     { ok, name, lat, lon } — where Kacey lives: the weather
 *     plugin's setting, read also while that plugin is off (the day and evening
 *     look follow the sun there, public/js/ui/theme.js). Never sent anywhere.
 *   PUT /api/settings  { values: { key: value } }  -> { ok, values } | 400 { ok: false, errors }
 */

import express from 'express';

/** The weather plugin's defaults (plugins/weather/manifest.json). */
const PLACE = { place: 'Praha', lat: 50.08, lon: 14.42 };

const short = (full) => String(full).split('__').pop() || String(full);
const server = (full) => (String(full).startsWith('mcp__') ? String(full).split('__')[1] : 'vestavěný');

export function settingsRouter(skel) {
  const r = express.Router();

  r.get('/api/settings', (_req, res) => {
    const s = skel.settings;
    const tools = (skel.config.coreTools || []).map((fullName) => ({
      name: short(fullName), fullName, server: server(fullName), allowed: s.toolAllowed(fullName),
    }));
    res.json({ ok: true, schema: s.schema, values: s.all(), tools, refused: skel.config.refusedTools || [] });
  });

  r.get('/api/place', (_req, res) => {
    const s = skel.db.kvGet('settings:weather', {}) || {};
    const ok = Number.isFinite(s.lat ?? PLACE.lat) && Number.isFinite(s.lon ?? PLACE.lon);
    const p = ok ? { ...PLACE, ...s } : PLACE;
    res.json({ ok: true, name: String(p.place || PLACE.place), lat: p.lat, lon: p.lon });
  });

  r.put('/api/settings', express.json({ limit: '64kb' }), (req, res) => {
    const b = req.body || {};
    const patch = b.values && typeof b.values === 'object' ? b.values : (typeof b.key === 'string' ? { [b.key]: b.value } : b);
    const out = skel.settings.set(patch);
    if (!out.ok) return res.status(400).json({ ...out, error: 'Neplatné nastavení' });
    res.json(out);
  });

  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (req.path !== '/api/settings') return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500) skel.log('[settings] route error:', err?.stack || err);
    res.status(status).json({ ok: false, error: status >= 500 ? 'Interní chyba serveru.' : err.message });
  });

  return r;
}
