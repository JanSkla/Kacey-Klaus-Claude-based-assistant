/**
 * lights — reading and nudging lightsd over its HTTP API (copied from the
 * Kacey 1 server.js handlers GET /api/lights/state and POST /api/night/sunrise).
 *
 * Pure-ish helpers: every function takes lightsd's base URL; nothing here
 * keeps state. The plugin's routes and the lights.v1 service call them.
 */

/** The header chip's shape from one lightsd status (the room lamp = the first lamp). */
export function chipState(status) {
  const lamp = ((status && status.lights) || [])[0];
  const out = lamp && lamp.output;
  if (!out) return { ok: true, on: false, known: false };
  const color = out.color || {};
  return {
    ok: true, known: true, on: !!out.on, name: lamp.name || lamp.id,
    brightness: Math.round(Number(color.brightness) || 0), mode: color.mode || null, css: color.css || null,
  };
}

/** GET <lightsd>/api/status -> chipState. Throws when lightsd does not answer. */
export async function readState(base, { timeoutMs = 3000 } = {}) {
  const status = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(timeoutMs) }).then((r) => r.json());
  return chipState(status);
}

export class SunriseError extends Error {
  constructor(message, status) { super(message); this.name = 'SunriseError'; this.status = status; }
}

/** Validates the −15 / +15: a whole number of minutes, ±1…180. Returns it or throws SunriseError(400). */
export function sunriseMinutes(raw) {
  const minutes = Math.round(Number(raw));
  if (!Number.isFinite(minutes) || !minutes || Math.abs(minutes) > 180) throw new SunriseError('minutes: ±1…180', 400);
  return minutes;
}

/**
 * The sunrise's −15 / +15 in the Brief view: move lightsd's "morning" routine
 * on every lamp. lightsd stays ignorant of Kacey — this is an ordinary client
 * of its schedule API, the same call its own page makes.
 *
 * -> { ok: true, moved, wake_at, morning_peak_at }
 * Throws SunriseError: 400 bad minutes, 409 no lamp has a morning routine,
 * 502 lightsd does not answer.
 */
export async function shiftSunrise(base, rawMinutes, { log = () => {} } = {}) {
  const minutes = sunriseMinutes(rawMinutes);
  let moved = 0;
  try {
    const list = await fetch(`${base}/api/lights`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    for (const l of list.lights || []) {
      const r = await fetch(`${base}/api/lights/${encodeURIComponent(l.id)}/schedule/shift`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group: 'morning', minutes }), signal: AbortSignal.timeout(5000),
      });
      if (r.ok) moved++;
    }
  } catch (err) {
    throw new SunriseError(`lightsd neodpovídá (${err.message})`, 502);
  }
  if (!moved) throw new SunriseError('žádná lampa nemá ranní rutinu (skupinu "morning")', 409);
  const status = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => ({}));
  log(`sunrise moved ${minutes > 0 ? '+' : ''}${minutes} min on ${moved} lamp(s)`);
  return { ok: true, moved, wake_at: status.wake_at || null, morning_peak_at: status.morning_peak_at || null };
}
