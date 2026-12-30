/**
 * Kacey 2 — plugin manifest schema, validation and the engines check
 * (SKELETON-API.md §2).
 *
 * validateManifest(raw, { expectedId }) -> { ok, manifest, errors, warnings }
 * The returned manifest is normalised: every list exists, surfaces has every
 * surface kind, settings and events are objects.
 */

import { z } from 'zod';

export const API_VERSION = '2.0.0';
export const ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
/* Ids that would collide with core kv keys ('settings:<id>', 'tools.denied')
   or core URL space. */
export const RESERVED_IDS = ['core', 'settings', 'tools', 'system', 'layout', 'layouts', 'plugins', 'api', 'app', 'kacey', 'p'];

export const KNOWN_CAPABILITIES = [
  'db', 'kv', 'files', 'llm', 'memory.read', 'memory.write', 'calendar.write', 'notifications.read',
  'secrets', 'audio.speak', 'audio.mic', 'device.screen', 'schedule', 'net', 'process.spawn',
  // v2.0 additions (plugin self-build): ctx.system.restart; ctx.plugins (bundled plugins only).
  'system.restart', 'plugins.manage',
];
export const SIDE_EFFECTS = ['lights', 'speak', 'calendar.write', 'notify', 'screen', 'llm', 'external'];
export const SURFACE_KINDS = ['views', 'blocks', 'headerChips', 'chatCards', 'overlays', 'takeovers', 'settingsGroups'];
/* The page Pluginy: which filter a plugin is under (manifest shop.category). */
export const SHOP_CATEGORIES = ['day', 'home', 'files', 'self'];
export const DEVICE_ROLES = ['phone', 'desktop', 'kiosk', 'bubble'];

/* Root prefixes a plugin may not claim as legacy routes. */
const RESERVED_ROUTE_ROOTS = ['/api/plugins', '/api/system', '/api/layouts', '/p', '/plugins', '/js', '/css', '/ws'];

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(v) {
  const m = SEMVER_RE.exec(String(v || '').trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null };
}

export function compareSemver(a, b) {
  const x = typeof a === 'string' ? parseSemver(a) : a;
  const y = typeof b === 'string' ? parseSemver(b) : b;
  if (!x || !y) return NaN;
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/**
 * Does `version` satisfy `range`? Supports '*', 'x.y.z' (exact), '^x.y.z',
 * '~x.y.z', '>=x.y.z', and alternatives joined with '||'.
 */
export function satisfies(version, range) {
  const v = parseSemver(version);
  if (!v) return false;
  return String(range || '').split('||').some((part) => {
    const r = part.trim();
    if (r === '*' || r === '') return r === '*';
    let op = '', base = r;
    const m = /^(\^|~|>=|=)?\s*(.+)$/.exec(r);
    if (m) { op = m[1] || ''; base = m[2]; }
    const b = parseSemver(base);
    if (!b) return false;
    const ge = compareSemver(v, b) >= 0;
    if (op === '' || op === '=') return compareSemver(v, b) === 0;
    if (op === '>=') return ge;
    if (op === '~') return ge && v.major === b.major && v.minor === b.minor;
    // caret
    if (!ge) return false;
    if (b.major > 0) return v.major === b.major;
    if (b.minor > 0) return v.major === 0 && v.minor === b.minor;
    return v.major === 0 && v.minor === 0 && v.patch === b.patch;
  });
}

const str = z.string();
const strList = z.array(z.string()).optional();
const entry = z.looseObject({ id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'id: malá písmena, číslice, pomlčky') });

const settingDef = z.looseObject({
  type: z.enum(['boolean', 'number', 'integer', 'string', 'enum', 'json']),
  default: z.any().optional(),
  label: z.string().optional(),
  scope: z.enum(['synced', 'device']).optional(),
  options: z.array(z.any()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

/* What the page Pluginy says about a plugin. Its film and picture are files:
   shop/day|evening.mp4 and .png (or .webp), found by the host. */
const shopDef = z.looseObject({
  line: z.string().min(1).max(90),
  category: z.enum(SHOP_CATEGORIES).optional(),
  does: z.array(z.string().min(1).max(90)).max(3).optional(),
  order: z.number().optional(),
});

export const ManifestSchema = z.looseObject({
  id: z.string().regex(ID_RE, 'id musí odpovídat /^[a-z][a-z0-9-]{1,30}$/'),
  name: str.min(1),
  version: str.regex(SEMVER_RE, 'version musí být semver x.y.z'),
  description: str.optional(),
  engines: z.looseObject({ kacey: str.min(1) }),
  author: str.optional(),
  icon: str.optional(),
  shop: shopDef.optional(),
  enabledByDefault: z.boolean().optional(),
  core: z.boolean().optional(),
  capabilities: strList,
  provides: z.array(z.string().regex(/^[a-z][a-z0-9-]*\.v\d+$/, 'služba ve tvaru jmeno.v1')).optional(),
  requires: strList,
  enhances: strList,
  tools: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'jméno nástroje [A-Za-z0-9_-]')).optional(),
  builtinTools: strList,
  frames: strList,
  clientFrames: strList,
  events: z.looseObject({ emits: strList, subscribes: strList }).optional(),
  jobs: strList,
  routes: z.array(z.string().regex(/^\/[A-Za-z0-9/_-]+$/, 'route prefix musí začínat /')).optional(),
  appSections: strList,
  settings: z.record(z.string(), settingDef).optional(),
  surfaces: z.looseObject({
    views: z.array(entry).optional(),
    blocks: z.array(entry).optional(),
    headerChips: z.array(entry).optional(),
    chatCards: z.array(z.any()).optional(),
    overlays: z.array(entry).optional(),
    takeovers: z.array(entry).optional(),
    settingsGroups: z.array(entry).optional(),
  }).optional(),
  persona: str.optional(),
  hostServices: strList,
  sideEffects: strList,
  devices: strList,
  design: z.enum(['pending', 'synced']).optional(),
});

/** Fill every optional list/object so consumers never null-check. */
export function normalizeManifest(m) {
  const out = { ...m };
  for (const k of ['capabilities', 'provides', 'requires', 'enhances', 'tools', 'builtinTools', 'frames', 'clientFrames',
    'jobs', 'routes', 'appSections', 'hostServices', 'sideEffects']) out[k] = Array.isArray(m[k]) ? [...m[k]] : [];
  out.devices = Array.isArray(m.devices) && m.devices.length ? [...m.devices] : [...DEVICE_ROLES];
  out.events = { emits: [...(m.events?.emits || [])], subscribes: [...(m.events?.subscribes || [])] };
  out.settings = { ...(m.settings || {}) };
  out.surfaces = { ...(m.surfaces || {}) };
  for (const k of SURFACE_KINDS) out.surfaces[k] = Array.isArray(m.surfaces?.[k]) ? [...m.surfaces[k]] : [];
  out.description = m.description || '';
  out.author = m.author || '';
  out.icon = m.icon || 'puzzle';
  out.enabledByDefault = m.enabledByDefault !== false;
  out.core = m.core === true;
  out.design = m.design || 'pending';
  return out;
}

export function validateManifest(raw, { expectedId = null, apiVersion = API_VERSION } = {}) {
  const errors = [], warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, manifest: null, errors: ['manifest.json není objekt'], warnings };
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    for (const i of parsed.error.issues) errors.push(`${i.path.join('.') || '(root)'}: ${i.message}`);
    return { ok: false, manifest: null, errors, warnings };
  }
  const m = normalizeManifest(parsed.data);
  if (expectedId && m.id !== expectedId) errors.push(`id "${m.id}" neodpovídá složce "${expectedId}"`);
  if (RESERVED_IDS.includes(m.id)) errors.push(`id "${m.id}" je rezervované`);
  if (!satisfies(apiVersion, m.engines.kacey)) errors.push(`engines.kacey "${m.engines.kacey}" nesplňuje API skeletonu ${apiVersion}`);
  for (const e of m.events.emits) if (!e.startsWith(`${m.id}.`)) errors.push(`events.emits "${e}" musí začínat "${m.id}."`);
  for (const r of m.routes) {
    if (r === '/' || RESERVED_ROUTE_ROOTS.some((x) => r === x || r.startsWith(x + '/'))) {
      errors.push(`routes "${r}" je vyhrazená cesta skeletonu`);
    }
  }
  for (const c of m.capabilities) {
    if (!KNOWN_CAPABILITIES.includes(c) && !/^host:[a-z0-9-]+$/.test(c)) warnings.push(`neznámá schopnost "${c}"`);
  }
  for (const s of m.sideEffects) if (!SIDE_EFFECTS.includes(s)) warnings.push(`neznámý vedlejší efekt "${s}"`);
  for (const d of m.devices) if (!DEVICE_ROLES.includes(d)) warnings.push(`neznámé zařízení "${d}"`);
  for (const [k, s] of Object.entries(m.settings)) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(k)) errors.push(`settings "${k}": neplatný klíč`);
    if (s.type === 'enum' && !Array.isArray(s.options)) errors.push(`settings "${k}": enum potřebuje options`);
  }
  return { ok: errors.length === 0, manifest: errors.length ? null : m, errors, warnings };
}

/** Validate one settings value against its manifest definition. Returns { ok, value, error }. */
export function checkSetting(def, value) {
  if (!def) return { ok: false, error: 'neznámé nastavení' };
  switch (def.type) {
    case 'boolean': return typeof value === 'boolean' ? { ok: true, value } : { ok: false, error: 'čekám true/false' };
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, error: 'čekám číslo' };
      if (def.type === 'integer' && !Number.isInteger(value)) return { ok: false, error: 'čekám celé číslo' };
      if (def.min !== undefined && value < def.min) return { ok: false, error: `minimum je ${def.min}` };
      if (def.max !== undefined && value > def.max) return { ok: false, error: `maximum je ${def.max}` };
      return { ok: true, value };
    }
    case 'string': return typeof value === 'string' ? { ok: true, value } : { ok: false, error: 'čekám text' };
    case 'enum': {
      const opts = (def.options || []).map((o) => (o && typeof o === 'object' ? o.value : o));
      return opts.includes(value) ? { ok: true, value } : { ok: false, error: `povolené hodnoty: ${opts.join(', ')}` };
    }
    case 'json': {
      try { JSON.stringify(value); return { ok: true, value }; } catch { return { ok: false, error: 'neplatná hodnota' }; }
    }
    default: return { ok: false, error: 'neznámý typ' };
  }
}
