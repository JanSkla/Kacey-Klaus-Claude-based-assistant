// Kacey 2 — the persona composer (core/persona.js): placeholders, the logical
// day, plugin fragments at {{PLUGINS}} (or appended), and persona/core.md.
// Run: node core/test/persona-compose.mjs

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const persona = await import('../persona.js');
const config = await import('../../config.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}
const quiet = { log: () => {}, warn: () => {} };

await test('logicalNow: the day ends at 04:00', () => {
  assert.deepEqual(persona.logicalNow(new Date(2026, 10, 8, 1, 30), 4), { today: '2026-11-07', time: '01:30' });
  assert.deepEqual(persona.logicalNow(new Date(2026, 10, 8, 4, 0), 4), { today: '2026-11-08', time: '04:00' });
  assert.deepEqual(persona.logicalNow(new Date(2026, 0, 1, 2, 5), 4), { today: '2025-12-31', time: '02:05' });
});

await test('placeholders are filled; owner text with $ stays literal', () => {
  const out = persona.composePersona({
    coreTemplate: 'Kdo: {{OWNER_PROFILE}}\nDnes {{TODAY}} v {{NOW}}.\n{{TURN_CONTEXT}}',
    now: new Date(2026, 10, 8, 9, 7),
    ownerProfile: 'Pan $& Novák', turnContext: 'TC', warn: () => {},
  });
  assert.equal(out, 'Kdo: Pan $& Novák\nDnes 2026-11-08 v 09:07.\nTC');
});

await test('fragments go to {{PLUGINS}} in order, each under its name heading', () => {
  const out = persona.composePersona({
    coreTemplate: '# Kacey\n\nÚvod.\n\n{{PLUGINS}}\n\n### Hranice\nKonec.',
    fragments: [
      { id: 'tasks', name: 'Úkoly', text: 'Úkol zakládej přes app_task_add.' },
      { id: 'web', text: () => 'Hledej na webu.' },
      { id: 'gallery', text: '### Galerie fotek\nFotky ukládej.' },
    ],
    warn: () => {},
  });
  assert.equal(out,
    '# Kacey\n\nÚvod.\n\n### Úkoly\nÚkol zakládej přes app_task_add.\n\n### web\nHledej na webu.\n\n' +
    '### Galerie fotek\nFotky ukládej.\n\n### Hranice\nKonec.');
});

await test('no {{PLUGINS}}: fragments are appended; none leaves no hole', () => {
  const appended = persona.composePersona({ coreTemplate: 'Jádro.', fragments: [{ id: 'x', name: 'X', text: 'ahoj' }], warn: () => {} });
  assert.equal(appended, 'Jádro.\n\n### X\nahoj');
  const empty = persona.composePersona({ coreTemplate: 'A\r\n\r\n{{PLUGINS}}\r\n\r\nB', fragments: [], warn: () => {} });
  assert.equal(empty, 'A\n\nB');
  const blank = persona.composePersona({ coreTemplate: 'A\n\n{{PLUGINS}}\n\nB', fragments: [{ id: 'e', text: '  ' }], warn: () => {} });
  assert.equal(blank, 'A\n\nB');
});

await test('fragments get the placeholders too; a nested {{PLUGINS}} is dropped', () => {
  const out = persona.composePersona({
    coreTemplate: '{{PLUGINS}}', now: new Date(2026, 10, 8, 12, 0),
    fragments: [{ id: 'm', name: 'Ráno', text: 'Dnes je {{TODAY}}. {{PLUGINS}}' }], warn: () => {},
  });
  assert.equal(out, '### Ráno\nDnes je 2026-11-08.');
});

await test('a leftover placeholder warns; a throwing fragment is skipped with a warning', () => {
  const warnings = [];
  const out = persona.composePersona({
    coreTemplate: 'A {{FOO}}\n{{PLUGINS}}',
    fragments: [{ id: 'bad', text: () => { throw new Error('boom'); } }, { id: 'ok', name: 'OK', text: 'fine' }],
    warn: (m) => warnings.push(m),
  });
  assert.match(out, /### OK\nfine/);
  assert.ok(warnings.some((w) => /bad/.test(w) && /boom/.test(w)));
  assert.ok(warnings.some((w) => /\{\{FOO\}\}/.test(w)));
});

await test('empty core falls back to the built-in persona', () => {
  assert.equal(persona.composePersona({ coreTemplate: '', warn: () => {} }), config.FALLBACK_PERSONA);
});

await test("loadCorePersona: a missing file (Kacey 1's persona/kacey.md in the settings) -> persona/core.md, with a warning", () => {
  const warnings = [];
  const text = persona.loadCorePersona(path.join(HERE, '..', '..', 'persona', 'kacey.md'), { log: () => {}, warn: (m) => warnings.push(m) });
  assert.equal(text, persona.loadCorePersona(persona.CORE_PERSONA_PATH, quiet));
  assert.notEqual(text, config.FALLBACK_PERSONA);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Using persona\/core\.md/);
});

await test('persona/core.md has {{PLUGINS}} before the hard rules, and renders clean', async () => {
  const core = persona.loadCorePersona(persona.CORE_PERSONA_PATH, quiet);
  assert.ok(core.includes('{{PLUGINS}}'));
  // Kacey 1's persona/kacey.md (core.md without the slot) is gone with the core cleanup.
  assert.ok(!existsSync(path.join(HERE, '..', '..', 'persona', 'kacey.md')));
  // Before the hard rules at the end, so they stay the last word.
  assert.ok(core.indexOf('{{PLUGINS}}') < core.indexOf('### Vstup z ASR'));
  const warnings = [];
  const out = persona.composePersona({ coreTemplate: core, fragments: [{ id: 'demo', name: 'Demo', text: 'Fragment.' }], warn: (m) => warnings.push(m) });
  assert.deepEqual(warnings, []);
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(out));
  assert.ok(out.includes('### Demo\nFragment.\n\n### Vstup z ASR'));
  assert.ok(out.includes(config.OWNER_PROFILE));
});

await test('makePersonaComposer binds the template', () => {
  const compose = persona.makePersonaComposer('X {{PLUGINS}}', { warn: () => {} });
  assert.equal(compose([{ id: 'a', name: 'A', text: 't' }]), 'X ### A\nt');
});

console.log(`persona-compose: ${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
