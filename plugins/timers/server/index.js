/* =========================================================================
   timers — server entry (Kacey 1: appstate.js `timers` section, kacey_kv
   'timers.presets').

   Running timers live in the page and nowhere else (a timer is about the next
   twenty minutes); the server keeps only the saved, named presets.

   - the legacy app section `timers` ({ presets }) that store.js reads in
     GET /api/app and writes with PUT /api/app/timers (SKELETON-API §4.10);
   - service timers.v1: presets() / setPresets(list, { origin });
   - event timers.changed { origin } after a write.
   ========================================================================= */

import { DEFAULT_PRESETS, normalizePresets } from '../shared/presets.js';

export async function start(ctx) {
  const read = () => {
    const v = ctx.kv.get('presets', null);
    return Array.isArray(v) ? v : DEFAULT_PRESETS.map((p) => ({ ...p }));
  };
  const write = (list, { origin = null } = {}) => {
    const clean = normalizePresets(list);
    ctx.kv.set('presets', clean);
    ctx.events.emit('timers.changed', { origin });
    return clean;
  };

  ctx.services.provide('timers.v1', {
    /** () -> [{ label, secs }] — the saved presets (Kacey 1's five until somebody saves one) */
    presets: () => read(),
    /** ([{ label, secs }], { origin? }) -> the stored list (cleaned) */
    setPresets: (list, opts) => write(list, opts),
  });

  ctx.appSection('timers', {
    read: () => ({ presets: read() }),
    write: (value, { origin } = {}) => ({ value: { presets: write(value && value.presets, { origin }) } }),
  });

  ctx.health(() => ({ ok: true, detail: `uložených časovačů ${read().length}` }));
}
