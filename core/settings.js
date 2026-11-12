/**
 * Kacey 2 — the core settings (SKELETON-API.md §4.12, §6).
 *
 * What Kacey 1's Controller stored in its settings document (appstate.js,
 * klaus.db kacey_kv 'settings') and is not any one plugin's:
 *
 *   sources      which calendars the night's rules see — { cal_<source>: false }
 *                switches one off (cal_ + the source name without diacritics:
 *                'osobní' -> cal_osobni); a missing key is on
 *   memory       which parts of the memory Kacey should use — { people, work,
 *                health, journal }: false = off (the owner's preference, kept
 *                for the persona and the memory server; nothing filters on it yet)
 *   deniedTools  full names of the CORE tools Kacey does not get (klaus-memory's
 *                and kacey-core's: 'mcp__klaus-memory__calendar_delete'); a
 *                plugin's own tools are switched on its Inspect panel
 *                (core_kv tools.denied), not here
 *
 * Stored in kacey.db core_kv under 'settings:core' (the same shape as a
 * plugin's 'settings:<id>'; 'core' is a reserved plugin id). Every change is
 * the core event `settings.changed` { keys, values } (forwarded to browsers).
 * Plugins read them through ctx.coreSettings (read only); the owner changes
 * them on the Nastavení view (route `controller`) and Pluginy → Kacey (jádro)
 * through GET/PUT /api/settings.
 *
 * The one-time import of Kacey 1's values is core migration 002_legacy_core
 * (core/db.js), which uses legacyCoreSettings() below.
 */

export const CORE_SETTINGS_KEY = 'settings:core';

export const CORE_SETTINGS = Object.freeze({
  sources: {
    type: 'json',
    default: {},
    label: 'Zdroje dat',
    description: 'Které kalendáře vidí noční pravidla: { cal_<zdroj>: false } zdroj vypne, chybějící klíč = zapnuto.',
    scope: 'synced',
  },
  memory: {
    type: 'json',
    default: {},
    label: 'Sekce paměti',
    description: 'Které části paměti má Kacey používat (people, work, health, journal): false = vypnuto.',
    scope: 'synced',
  },
  deniedTools: {
    type: 'json',
    default: [],
    label: 'Zakázané nástroje jádra',
    description: 'Plná jména nástrojů jádra (klaus-memory, kacey-core), které Kacey nedostane. Platí od další relace.',
    scope: 'synced',
  },
});

const SWITCH_KEY = /^[a-z][a-z0-9_]{0,40}$/;
const TOOL_NAME = /^[A-Za-z][\w-]{0,40}(__[\w-]{1,64}){0,2}$/;

/** { key: boolean } with sane keys only; throws on a non-object. */
function switches(value, what) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${what}: čekám objekt { klíč: true/false }`);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (!SWITCH_KEY.test(k)) throw new Error(`${what}: neplatný klíč "${k}"`);
    if (typeof v !== 'boolean') throw new Error(`${what}.${k}: čekám true/false`);
    out[k] = v;
  }
  return out;
}

/** One core setting made safe, or a thrown Error with a Czech message. */
export function checkCoreSetting(key, value) {
  switch (key) {
    case 'sources': return switches(value, 'sources');
    case 'memory': return switches(value, 'memory');
    case 'deniedTools': {
      if (!Array.isArray(value)) throw new Error('deniedTools: čekám pole jmen nástrojů');
      if (value.length > 200) throw new Error('deniedTools: nejvýš 200 nástrojů');
      const out = [];
      for (const n of value) {
        if (typeof n !== 'string' || !TOOL_NAME.test(n)) throw new Error(`deniedTools: neplatné jméno nástroje "${n}"`);
        if (!out.includes(n)) out.push(n);
      }
      return out;
    }
    default: throw new Error('neznámé nastavení');
  }
}

/**
 * The core settings over a kv store ({ kvGet, kvSet } — the skeleton's db
 * facade; kvSet throws before start()). `bus` gets `settings.changed`.
 */
export function createCoreSettings({ kv, bus = null, log = () => {} } = {}) {
  const stored = () => {
    const s = kv.kvGet(CORE_SETTINGS_KEY, {});
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  };

  const settings = {
    schema: CORE_SETTINGS,

    get(key) {
      const def = CORE_SETTINGS[key];
      if (!def) return undefined;
      const s = stored();
      return Object.prototype.hasOwnProperty.call(s, key) ? s[key] : structuredClone(def.default);
    },

    all() {
      const out = {};
      for (const key of Object.keys(CORE_SETTINGS)) out[key] = settings.get(key);
      return out;
    },

    /** Validate + store a patch { key: value }. -> { ok, values } | { ok: false, errors, values }. */
    set(patch) {
      const errors = {};
      const clean = {};
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, errors: { '': 'čekám { klíč: hodnota }' }, values: settings.all() };
      for (const [key, value] of Object.entries(patch)) {
        if (!CORE_SETTINGS[key]) { errors[key] = 'neznámé nastavení'; continue; }
        try { clean[key] = checkCoreSetting(key, value); } catch (e) { errors[key] = e.message; }
      }
      if (Object.keys(errors).length) return { ok: false, errors, values: settings.all() };
      const keys = Object.keys(clean);
      if (!keys.length) return { ok: true, values: settings.all() };
      kv.kvSet(CORE_SETTINGS_KEY, { ...stored(), ...clean });
      const values = settings.all();
      try { bus?.emit('settings.changed', { keys, values }); } catch (e) { log('[settings] settings.changed:', e?.message || e); }
      return { ok: true, values };
    },

    /** Is a core tool (full name) allowed? Consulted when a chat session starts. */
    toolAllowed(fullName) {
      const denied = settings.get('deniedTools');
      return !(Array.isArray(denied) && denied.includes(fullName));
    },

    /** fn({ keys, values }) on every change. -> off() */
    onChange(fn) {
      if (!bus || typeof fn !== 'function') return () => {};
      return bus.on('settings.changed', fn);
    },
  };
  return settings;
}

/* ---- Kacey 1 import (core migration 002_legacy_core) -------------------- */

/** Kacey 1 settings.tools names that are core tools now (kacey-app's app_read moved to kacey-core). */
function coreToolName(name) {
  if (/^mcp__klaus-memory__[\w-]+$/.test(name)) return name;
  if (name === 'mcp__kacey-app__app_read') return 'mcp__kacey-core__app_read';
  return null;
}

/**
 * Kacey 1's settings document (klaus.db kacey_kv 'settings') -> the core
 * settings it carries, or null when there is nothing. The Controller's other
 * switches went to their plugins' own imports: sources.lights / .music (the
 * lights and music plugins), the plugin tools in settings.tools (each
 * plugin's ctx.tools.deny), calOn (calendar), taskTags (tasks), ttsVolume
 * (voice), night / injected / briefPrompt (night-and-morning), stickies.
 * hue and wakeMin were never read (the hue is per device, localStorage).
 */
export function legacyCoreSettings(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const bools = (o, skip = []) => {
    const out = {};
    if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
    for (const [k, v] of Object.entries(o)) if (typeof v === 'boolean' && SWITCH_KEY.test(k) && !skip.includes(k)) out[k] = v;
    return out;
  };
  const out = {};
  const sources = bools(doc.sources, ['lights', 'music']);
  if (Object.keys(sources).length) out.sources = sources;
  const memory = bools(doc.memory);
  if (Object.keys(memory).length) out.memory = memory;
  const denied = [];
  if (doc.tools && typeof doc.tools === 'object' && !Array.isArray(doc.tools)) {
    for (const [name, on] of Object.entries(doc.tools)) {
      const core = on === false ? coreToolName(name) : null;
      if (core && !denied.includes(core)) denied.push(core);
    }
  }
  if (denied.length) out.deniedTools = denied;
  return Object.keys(out).length ? out : null;
}
