/* timers — shared: the saved presets (Kacey 1 appstate.js DEFAULT_PRESETS and
   the shape of kacey_kv 'timers.presets'). Pure; server, client and tests. */

export const DEFAULT_PRESETS = [
  { label: 'Pomodoro', secs: 1500 },
  { label: 'Krátká pauza', secs: 300 },
  { label: 'Steak, každá strana', secs: 240 },
  { label: 'Pračka', secs: 3300 },
  { label: 'Šlofík', secs: 1200 },
];

/* The quick durations of the Rychle grid, in seconds. */
export const QUICK = [60, 180, 300, 600, 900, 1200, 1500, 2700, 3600, 5400, 7200, 14400];

export const MAX_PRESETS = 100;
export const MAX_SECS = 36000 + 59;     // 600 min 59 s: the custom stepper's ceiling

/** [{ label, secs }] -> the same, cleaned: a label, whole seconds 1..MAX_SECS, unique labels, at most MAX_PRESETS. */
export function normalizePresets(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const label = String(p.label == null ? '' : p.label).trim().slice(0, 80);
    const secs = Math.round(Number(p.secs));
    if (!label || !Number.isFinite(secs) || secs < 1 || secs > MAX_SECS || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, secs });
    if (out.length >= MAX_PRESETS) break;
  }
  return out;
}

/** 300 -> '5 min', 3600 -> '1 h', 5400 -> '1 h 30' (the quick buttons). */
export function quickLabel(secs) {
  if (secs % 3600 === 0) return (secs / 3600) + ' h';
  if (secs >= 3600) return Math.floor(secs / 3600) + ' h ' + Math.round((secs % 3600) / 60);
  return (secs / 60) + ' min';
}
