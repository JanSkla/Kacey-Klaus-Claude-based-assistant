/**
 * Kacey 2 — presence (ctx.presence) and the owner's interactions.
 *
 * Presence: the last time someone was seen at a page — a presence frame, a
 * tap, a message. Listeners hear every sighting throttled to one a minute;
 * the bus gets `presence.changed` (local) at the same rate.
 *
 * Interactions: a tap, a key, the wake word, a message (the WS `interaction`
 * / `user_message` frames, POST /api/wake). Each is the core event
 * `presence.interaction` { kind, at } (local, unthrottled) — the
 * night-and-morning plugin's sleep state and morning listen. A mouse move is
 * not one. Moved from Kacey 1 server.js.
 */

/** What the page may report as an interaction. */
export const INTERACTION_KINDS = ['pointer', 'key', 'touch', 'wake', 'message'];

/**
 * `emit(name, payload)` reaches the core bus (local); `now()` for tests.
 * -> { get(), on(fn) -> off, note(kind) }
 */
export function createPresence({ emit = () => {}, log = () => {}, now = () => Date.now(), presentMs = 10 * 60000, throttleMs = 60000 } = {}) {
  let last = null;
  let lastEmit = 0;
  const listeners = new Set();
  const presence = {
    get: () => ({ lastSeen: last, present: !!last && now() - Date.parse(last) < presentMs }),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    note(kind) {
      last = new Date(now()).toISOString();
      if (now() - lastEmit < throttleMs) return;
      lastEmit = now();
      const state = { ...presence.get(), kind };
      for (const fn of listeners) { try { fn(state); } catch (err) { log(`presence listener failed: ${err.message}`); } }
      try { emit('presence.changed', state); } catch { /* bus gone */ }
    },
  };
  return presence;
}
