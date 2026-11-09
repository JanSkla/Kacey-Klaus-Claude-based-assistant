/* =========================================================================
   SHIM until night-and-morning cutover — the weather plugin
   (plugins/weather, service weather.v1) owns the forecast now. dream.js and
   morning.js still import from here; server.js binds the service right after
   the skeleton starts. Delete this file when night-and-morning is a plugin.
   Unbound (tests, plugin off) everything answers "no weather".
   ========================================================================= */

let svc = null;
export function bindWeatherService(get) { svc = get; }
const s = () => { try { return svc ? svc() : null; } catch { return null; } };
export const weatherKept = (date) => s()?.weatherKept(date) ?? null;
export const weatherFor = async (date, opts) => (await s()?.weatherFor(date, opts)) ?? null;
export const weatherLine = (w) => (w ? [w.temp_c != null ? `${w.temp_c} °C` : null, w.summary_day].filter(Boolean).join(', ') : '');
