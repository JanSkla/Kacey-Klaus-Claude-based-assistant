/* Kacey 1 -> Kacey 2: the saved presets, kacey_kv 'timers.presets' (JSON) in
   klaus.db (read-only handle) -> this plugin's kv 'presets'. Only when the
   plugin has none yet (idempotent); without a Kacey 1 row the defaults stay. */

import { normalizePresets } from '../shared/presets.js';

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kacey_kv'`).get();
  if (!has) return;
  const row = legacy.prepare(`SELECT value FROM kacey_kv WHERE key = 'timers.presets'`).get();
  if (!row) return;
  let list;
  try { list = JSON.parse(row.value); } catch { return; }
  if (!Array.isArray(list)) return;
  if (ctx.kv.get('presets', null) != null) return;

  ctx.kv.set('presets', normalizePresets(list));
}
