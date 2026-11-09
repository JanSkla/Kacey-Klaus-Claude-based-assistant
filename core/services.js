/**
 * Kacey 2 — the service registry, the inner communication interface between
 * plugins (SKELETON-API.md §4.7, DECISIONS D5).
 *
 * provide(name, impl, owner) publishes; use(name) returns a PROXY that looks
 * the provider up on every access, so a consumer keeps working across a
 * provider's reload and gets ServiceUnavailable while it is disabled.
 */

export class ServiceUnavailable extends Error {
  constructor(name) {
    super(`Služba ${name} není dostupná (poskytovatel je vypnutý nebo chybí).`);
    this.name = 'ServiceUnavailable';
    this.code = 'SERVICE_UNAVAILABLE';
    this.service = name;
  }
}

export function createServices({ log = console.log } = {}) {
  const providers = new Map(); // name -> { owner, impl }

  function provide(name, impl, owner = 'core') {
    if (!impl || (typeof impl !== 'object' && typeof impl !== 'function')) throw new TypeError(`provide(${name}): impl must be an object`);
    const cur = providers.get(name);
    if (cur && cur.owner !== owner) throw new Error(`Služba ${name} je už poskytována pluginem ${cur.owner}.`);
    const entry = { owner, impl };
    providers.set(name, entry);
    return () => { if (providers.get(name) === entry) providers.delete(name); };
  }

  function use(name) {
    return new Proxy({}, {
      get(_t, prop) {
        if (typeof prop === 'symbol' || prop === 'then') return undefined;
        if (prop === '__service') return name;
        if (prop === '__available') return providers.has(name);
        const cur = providers.get(name);
        if (!cur) return () => { throw new ServiceUnavailable(name); };
        const v = cur.impl[prop];
        if (typeof v !== 'function') return v;
        return (...args) => {
          const now = providers.get(name);
          if (!now) throw new ServiceUnavailable(name);
          const fn = now.impl[prop];
          if (typeof fn !== 'function') throw new TypeError(`${name}.${String(prop)} není funkce`);
          return fn.apply(now.impl, args);
        };
      },
      has(_t, prop) { const cur = providers.get(name); return !!cur && prop in cur.impl; },
      ownKeys() { const cur = providers.get(name); return cur ? Reflect.ownKeys(cur.impl) : []; },
      getOwnPropertyDescriptor(_t, prop) {
        const cur = providers.get(name);
        if (!cur || !(prop in cur.impl)) return undefined;
        return { enumerable: true, configurable: true, value: cur.impl[prop] };
      },
    });
  }

  const has = (name) => providers.has(name);
  const providerOf = (name) => providers.get(name)?.owner ?? null;
  const get = (name) => providers.get(name)?.impl ?? null;
  const list = () => [...providers.entries()].map(([name, p]) => ({ name, owner: p.owner }));
  function withdrawAll(owner) {
    for (const [name, p] of [...providers]) if (p.owner === owner) providers.delete(name);
  }
  return { provide, use, has, providerOf, get, list, withdrawAll, ServiceUnavailable };
}
