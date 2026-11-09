/**
 * Kacey 2 — the server event bus (SKELETON-API.md §4.6).
 *
 * on(name, fn) -> off();  on('*', fn) sees every event as fn(payload, name).
 * emit(name, payload, { local }) calls handlers synchronously, each isolated
 * (a throwing or rejecting handler is logged, the rest still run), then
 * forwards { type: 'event', name, payload } to browsers unless local.
 */

export function createBus({ forward = null, log = console.log } = {}) {
  const handlers = new Map(); // name -> Set<fn>

  function on(name, fn) {
    if (typeof fn !== 'function') throw new TypeError('bus.on: handler must be a function');
    const key = String(name);
    if (!handlers.has(key)) handlers.set(key, new Set());
    const set = handlers.get(key);
    // wrap so the same fn registered twice is two subscriptions with two offs
    const entry = (p, n) => fn(p, n);
    set.add(entry);
    return () => { set.delete(entry); if (!set.size) handlers.delete(key); };
  }

  function emit(name, payload, { local = false } = {}) {
    const key = String(name);
    const list = [...(handlers.get(key) || []), ...(key === '*' ? [] : handlers.get('*') || [])];
    for (const fn of list) {
      try {
        const r = fn(payload, key);
        if (r && typeof r.then === 'function') r.catch((e) => log(`[bus] handler of ${key} failed:`, e?.message || e));
      } catch (e) {
        log(`[bus] handler of ${key} failed:`, e?.message || e);
      }
    }
    if (!local && forward) {
      try { forward({ type: 'event', name: key, payload: payload ?? null }); } catch (e) { log('[bus] forward failed:', e?.message || e); }
    }
  }

  const listenerCount = (name) => handlers.get(String(name))?.size || 0;
  return { on, emit, listenerCount };
}
