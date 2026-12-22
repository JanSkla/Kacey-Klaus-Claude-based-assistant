/**
 * Kacey 2 — the persona composer (SKELETON-API §1, §4.8; DECISIONS D11).
 *
 * The system prompt is the core persona (persona/core.md) with every enabled
 * plugin's fragment inserted at its `{{PLUGINS}}` placeholder, then the usual
 * substitution blocks filled in. Kacey 1 did the substitution in server.js
 * (renderPersona / loadPersona / logicalNow); this is the same logic, moved
 * into the skeleton and extended with the fragments.
 *
 * Placeholders, for the core file AND for plugin fragments:
 *   {{OWNER_PROFILE}}  who Kacey serves (config.js OWNER_PROFILE, env KACEY_OWNER)
 *   {{TODAY}}          the logical date (the day ends at 04:00) when rendered
 *   {{NOW}}            the wall-clock HH:MM when rendered
 *   {{TURN_CONTEXT}}   how she gets context (config.js TURN_CONTEXT)
 *   {{PLUGINS}}        core file only: where the plugin fragments go. Without
 *                      it, the fragments are appended at the end.
 *
 * A placeholder left over after rendering is warned about loudly, never
 * silently shipped to the model as "instructions".
 *
 * Pure apart from loadCorePersona() (one file read) and the warning.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OWNER_PROFILE, TURN_CONTEXT, LOGICAL_DAY_START_HOUR, FALLBACK_PERSONA } from '../config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The core persona the skeleton ships: persona/core.md next to core/. */
export const CORE_PERSONA_PATH = path.join(HERE, '..', 'persona', 'core.md');

const PLUGINS_RE = /\{\{PLUGINS\}\}/g;
const HEADING_RE = /^\s*#{1,6}\s/;

const pad = (n) => String(n).padStart(2, '0');

/**
 * The logical date and the wall-clock time. The logical day ends at 04:00
 * (config LOGICAL_DAY_START_HOUR), so 01:30 still belongs to the previous date.
 * -> { today: 'YYYY-MM-DD', time: 'HH:MM' }
 */
export function logicalNow(now = new Date(), dayStartHour = LOGICAL_DAY_START_HOUR) {
  const shifted = new Date(now.getTime() - dayStartHour * 3600 * 1000);
  const today = `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return { today, time };
}

/**
 * One fragment as it sits in the prompt: under a `### <plugin name>` heading,
 * unless the fragment already opens with a heading of its own (ported persona
 * sections keep theirs, e.g. "### Štítky úkolů"). Empty text -> ''.
 */
export function renderFragment({ id, name, text } = {}) {
  const body = String((typeof text === 'function' ? text() : text) ?? '').replace(/\r\n?/g, '\n')
    .replace(PLUGINS_RE, '')                    // a fragment cannot nest the plugin list
    .trim();
  if (!body) return '';
  if (HEADING_RE.test(body)) return body;
  return `### ${name || id || 'Plugin'}\n${body}`;
}

/** Fill the substitution blocks of a template (core or fragment). */
function fill(template, { now, ownerProfile, turnContext, dayStartHour }) {
  const { today, time } = logicalNow(now, dayStartHour);
  // Functions as replacements, so a `$&` in the owner's profile stays literal.
  return template
    .replace(/\{\{OWNER_PROFILE\}\}/g, () => ownerProfile)
    .replace(/\{\{TODAY\}\}/g, () => today)
    .replace(/\{\{NOW\}\}/g, () => time)
    .replace(/\{\{TURN_CONTEXT\}\}/g, () => turnContext);
}

/**
 * The full system prompt.
 *
 * `coreTemplate`  the core persona text (loadCorePersona()).
 * `fragments`     [{ id, text, name? }] in order — skeleton.llm().persona; `text`
 *                 may also be a function. `name` (the plugin's display name)
 *                 is used for the heading when present, else the id.
 * `now`           the moment {{TODAY}}/{{NOW}} are rendered for (the night
 *                 brief passes 07:00 of the day it is read on).
 * `ownerProfile`, `turnContext`, `dayStartHour` default to config.js; `warn`
 * receives the leftover-placeholder warning (default console.warn).
 */
export function composePersona({
  coreTemplate,
  fragments = [],
  now = new Date(),
  ownerProfile = OWNER_PROFILE,
  turnContext = TURN_CONTEXT,
  dayStartHour = LOGICAL_DAY_START_HOUR,
  warn = (msg) => console.warn(`[kacey] WARNING: ${msg}`),
} = {}) {
  // LF only: a Windows checkout gives CRLF, and the blank-line tidy below
  // (and the fragments) assume \n.
  const core = String(coreTemplate ?? '').replace(/\r\n?/g, '\n').trim() || FALLBACK_PERSONA;
  const block = (Array.isArray(fragments) ? fragments : [])
    .map((f) => {
      try { return renderFragment(f || {}); } catch (err) {
        warn(`persona fragment of "${f?.id}" failed: ${err?.message || err}`);
        return '';
      }
    })
    .filter(Boolean)
    .join('\n\n');

  let composed;
  if (core.includes('{{PLUGINS}}')) {
    composed = core.replace(PLUGINS_RE, () => block);
  } else {
    composed = block ? `${core}\n\n${block}` : core;
  }
  // An empty plugin list must not leave a hole of blank lines behind.
  composed = composed.replace(/\n{3,}/g, '\n\n');

  const filled = fill(composed, { now, ownerProfile, turnContext, dayStartHour });

  // Fail loudly rather than shipping "{{FOO}}" to the model as instructions.
  const leftover = filled.match(/\{\{[A-Z_]+\}\}/g);
  if (leftover) {
    warn(
      `unsubstituted persona placeholders: ${[...new Set(leftover)].join(', ')}. ` +
        'Add them to composePersona() in core/persona.js or remove them from the persona / fragment.',
    );
  }
  return filled;
}

/**
 * The core persona template from disk. An empty or unreadable file falls back to
 * persona/core.md with a warning (Kacey 1's settings name persona/kacey.md, which
 * Kacey 2 does not have), and only then to config.js FALLBACK_PERSONA.
 * Default path: env KACEY_PERSONA_PATH when set (an owner's own file keeps
 * working; without {{PLUGINS}} the fragments are appended), else persona/core.md.
 */
export function loadCorePersona(file = process.env.KACEY_PERSONA_PATH || CORE_PERSONA_PATH, { log = console.log, warn = console.warn } = {}) {
  try {
    const text = readFileSync(file, 'utf8').trim();
    if (!text) throw new Error('persona file is empty');
    log(`[kacey] persona loaded from ${file} (${text.length} chars)`);
    return text;
  } catch (err) {
    warn(
      `[kacey] WARNING: could not load persona from ${file} (${err.message}). ` +
        `Using ${path.resolve(file) === CORE_PERSONA_PATH ? 'the built-in default' : 'persona/core.md'}. Set KACEY_PERSONA_PATH to point at your own file.`,
    );
    return path.resolve(file) === CORE_PERSONA_PATH ? FALLBACK_PERSONA : loadCorePersona(CORE_PERSONA_PATH, { log, warn });
  }
}

/**
 * A composer bound to one core template: `(fragments, now?) => string`. This is
 * what KaceySession takes as its `persona` option.
 */
export function makePersonaComposer(coreTemplate, defaults = {}) {
  return (fragments = [], now = new Date()) => composePersona({ ...defaults, coreTemplate, fragments, now });
}
