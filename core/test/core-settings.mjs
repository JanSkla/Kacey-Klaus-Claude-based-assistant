// The core cleanup (KC 2.0.0): the core settings (core/settings.js, GET/PUT
// /api/settings, ctx.coreSettings, toolAllowed), the one-time Kacey 1 import
// (core migration 002_legacy_core: klaus.db kacey_kv 'settings' and
// 'chat.sessions'), the legacy application document /api/app (core/routes/app.js)
// and the conversation history routes (core/chats.js).
// Run: node core/test/core-settings.mjs

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { boot, j, workspace } from './_helpers.mjs';
import { legacyCoreSettings, checkCoreSetting, CORE_SETTINGS } from '../settings.js';
import { transcriptOf } from '../chats.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

/* ---- pure ------------------------------------------------------------------- */

await test('legacyCoreSettings: what the core keeps of Kacey 1 settings', () => {
  assert.equal(legacyCoreSettings(null), null);
  assert.equal(legacyCoreSettings({ hue: 200, calOn: { x: false } }), null);
  assert.deepEqual(legacyCoreSettings({
    hue: 200,
    sources: { cal_prace: false, cal_osobni: true, lights: false, music: false, junk: 'x' },
    memory: { dreams: false, people: true },
    tools: {
      'mcp__klaus-memory__calendar_delete': false,
      'mcp__klaus-memory__memory_search': true,
      'mcp__kacey-app__app_read': false,
      'mcp__kacey-app__app_task_add': false,     // a plugin's: its own import
      WebSearch: false,                          // web-search's
    },
  }), {
    sources: { cal_prace: false, cal_osobni: true },
    memory: { dreams: false, people: true },
    deniedTools: ['mcp__klaus-memory__calendar_delete', 'mcp__kacey-core__app_read'],
  });
});

await test('checkCoreSetting: switches and tool names only', () => {
  assert.deepEqual(checkCoreSetting('sources', { cal_prace: false }), { cal_prace: false });
  assert.throws(() => checkCoreSetting('sources', ['x']), /objekt/);
  assert.throws(() => checkCoreSetting('memory', { people: 'yes' }), /true\/false/);
  assert.throws(() => checkCoreSetting('memory', { 'Bad Key': true }), /neplatný klíč/);
  assert.deepEqual(checkCoreSetting('deniedTools', ['mcp__klaus-memory__x', 'mcp__klaus-memory__x']), ['mcp__klaus-memory__x']);
  assert.throws(() => checkCoreSetting('deniedTools', 'x'), /pole/);
  assert.throws(() => checkCoreSetting('deniedTools', ['rm -rf /']), /neplatné jméno/);
  assert.throws(() => checkCoreSetting('hue', 1), /neznámé/);
  assert.deepEqual(Object.keys(CORE_SETTINGS), ['sources', 'memory', 'deniedTools']);
});

await test('transcriptOf: text, the turn note cut, images counted, cards after each answer', () => {
  const out = transcriptOf([
    { type: 'user', message: { content: 'Ahoj\n\n[systémová poznámka: Teď je …]' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Dobrý den.' }] } },
    { type: 'user', message: { content: [{ type: 'image' }, { type: 'text', text: 'Co to je?' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }] } },
    { type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: 'sub' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Kočka.' }] } },
  ], [[], [{ type: 'web', n: 1 }]]);
  assert.deepEqual(out, [
    { role: 'user', text: 'Ahoj' },
    { role: 'assistant', text: 'Dobrý den.' },
    { role: 'user', text: 'Co to je? [1 obrázek]' },
    { role: 'assistant', text: 'Kočka.' },
    { role: 'card', frame: { type: 'web', n: 1 } },
  ]);
});

/* ---- the skeleton ----------------------------------------------------------- */

const ws = workspace('core-settings', { plugins: [] });
/* A plugin that reads the core settings (ctx.coreSettings) and owns an app section. */
function plugin(id, manifest, body) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true, ...manifest }));
  writeFileSync(path.join(dir, 'server', 'index.js'), `export async function start(ctx) { ${body} }\n`);
}
plugin('reader', { provides: ['reader.v1'], appSections: ['thing'] }, `
  const seen = [];
  ctx.coreSettings.onChange((e) => seen.push(e.keys.join(',')));
  let thing = { n: 1 };
  ctx.appSection('thing', { read: () => thing, write: (v) => { thing = v; return { value: thing }; } });
  ctx.services.provide('reader.v1', { sources: () => ctx.coreSettings.get('sources'), all: () => ctx.coreSettings.all(), seen: () => seen.slice() });
`);

// Kacey 1's klaus.db: the Controller's settings and the conversation list.
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
const ins = legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
ins.run('settings', JSON.stringify({ hue: 193, sources: { cal_prace: false, lights: false }, memory: { dreams: false }, tools: { 'mcp__klaus-memory__calendar_delete': false } }), 'x');
ins.run('chat.sessions', JSON.stringify([{ id: 's-old', title: 'Stará', started_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', count: 2 }]), 'x');
legacy.close();

const CORE_TOOLS = ['mcp__klaus-memory__memory_search', 'mcp__klaus-memory__calendar_delete', 'mcp__kacey-core__app_read'];
const messages = { 's-old': [{ type: 'user', message: { content: 'Ahoj' } }, { type: 'assistant', message: { content: [{ type: 'text', text: 'Dobrý den.' }] } }] };
const getSessionMessages = async (id) => { if (!messages[id]) throw new Error('no such file'); return messages[id]; };

let b = await boot(ws, { http: true, config: { coreTools: CORE_TOOLS, refusedTools: ['Bash', 'Read'], getSessionMessages } });
try {
  await test('002_legacy_core: Kacey 1 settings and chats imported once, klaus.db untouched', () => {
    const migs = b.skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'core' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_core', '002_legacy_core', '003_chats']);
    assert.deepEqual(b.skel.settings.all(), {
      sources: { cal_prace: false },
      memory: { dreams: false },
      deniedTools: ['mcp__klaus-memory__calendar_delete'],
    });
    assert.deepEqual(b.skel.chats.list().map((c) => c.id), ['s-old']);
    const check = new DatabaseSync(ws.klausDb, { readOnly: true });
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM kacey_kv').get().n, 2);
    check.close();
  });

  await test('toolAllowed: the core deny list', () => {
    assert.equal(b.skel.settings.toolAllowed('mcp__klaus-memory__calendar_delete'), false);
    assert.equal(b.skel.settings.toolAllowed('mcp__klaus-memory__memory_search'), true);
    assert.equal(b.skel.settings.toolAllowed('mcp__tasks__app_task_add'), true);
  });

  await test('GET /api/settings: schema, values, the core tools, the refused built-ins', async () => {
    const r = await j(`${b.url}/api/settings`);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body.schema), ['sources', 'memory', 'deniedTools']);
    assert.deepEqual(r.body.values.sources, { cal_prace: false });
    assert.deepEqual(r.body.tools.map((t) => `${t.server}/${t.name}:${t.allowed}`), [
      'klaus-memory/memory_search:true', 'klaus-memory/calendar_delete:false', 'kacey-core/app_read:true',
    ]);
    assert.deepEqual(r.body.refused, ['Bash', 'Read']);
  });

  await test('PUT /api/settings: validated, stored, settings.changed to the plugins and the browsers', async () => {
    let r = await j(`${b.url}/api/settings`, { method: 'PUT', json: { values: { sources: { cal_prace: true, cal_rodina: false } } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.values.sources, { cal_prace: true, cal_rodina: false });
    const svc = b.skel.services.use('reader.v1');
    assert.deepEqual(svc.sources(), { cal_prace: true, cal_rodina: false });
    assert.deepEqual(svc.seen(), ['sources']);
    const ev = b.frames.filter((f) => f.type === 'event' && f.name === 'settings.changed');
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].payload.keys, ['sources']);

    r = await j(`${b.url}/api/settings`, { method: 'PUT', json: { values: { deniedTools: 'all', nope: 1 } } });
    assert.equal(r.status, 400);
    assert.equal(r.body.ok, false);
    assert.ok(r.body.errors.deniedTools && r.body.errors.nope);
    assert.deepEqual(b.skel.settings.get('deniedTools'), ['mcp__klaus-memory__calendar_delete'], 'nothing stored from a bad patch');

    r = await j(`${b.url}/api/settings`, { method: 'PUT', json: { key: 'deniedTools', value: [] } });
    assert.equal(r.status, 200);
    assert.equal(b.skel.settings.toolAllowed('mcp__klaus-memory__calendar_delete'), true);
  });

  await test('/api/app: the plugins\' sections only; PUT dispatches, unknown is 404', async () => {
    let r = await j(`${b.url}/api/app`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { version: 2, thing: { n: 1 } });
    assert.equal(r.body.settings, undefined, 'Kacey 1 settings section is gone (GET /api/settings)');
    r = await j(`${b.url}/api/app/thing`, { method: 'PUT', json: { value: { n: 2 }, origin: 'p1' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, section: 'thing', value: { n: 2 } });
    assert.ok(b.frames.some((f) => f.type === 'app_changed' && f.section === 'thing' && f.origin === 'p1'));
    r = await j(`${b.url}/api/app/settings`, { method: 'PUT', json: { value: {} } });
    assert.equal(r.status, 404);
    r = await j(`${b.url}/api/app/thing`, { method: 'PUT', json: {} });
    assert.equal(r.status, 200, 'an empty object is a value');
  });

  await test('/api/chat/sessions: the list (kacey.db), touch, a transcript, 404', async () => {
    b.skel.chats.touch('s-new', 'Jaké bude  počasí?');
    let r = await j(`${b.url}/api/chat/sessions`);
    assert.deepEqual(r.body.sessions.map((c) => `${c.id}:${c.title}:${c.count}`), ['s-new:Jaké bude počasí?:2', 's-old:Stará:2']);
    assert.deepEqual(r.body.sessions[0].tags, []);
    r = await j(`${b.url}/api/chat/sessions/s-old`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.messages, [{ role: 'user', text: 'Ahoj' }, { role: 'assistant', text: 'Dobrý den.' }]);
    assert.equal((await j(`${b.url}/api/chat/sessions/nope`)).status, 404);
    assert.equal((await j(`${b.url}/api/chat/sessions/s-new`)).status, 500, 'listed but no transcript on disk');
  });
} finally {
  await b.close();
}

await test('a reboot keeps the owner\'s values (the import does not run again)', async () => {
  b = await boot(ws, { http: false });
  try {
    assert.deepEqual(b.skel.settings.get('sources'), { cal_prace: true, cal_rodina: false });
    assert.deepEqual(b.skel.settings.get('deniedTools'), []);
    assert.deepEqual(b.skel.chats.list().map((c) => c.id), ['s-new', 's-old']);
  } finally { await b.close(); }
});

await test('without a klaus.db: defaults, the migration still recorded', async () => {
  const ws2 = workspace('core-settings-empty', { plugins: [] });
  const b2 = await boot(ws2);
  try {
    assert.deepEqual(b2.skel.settings.all(), { sources: {}, memory: {}, deniedTools: [] });
    assert.deepEqual(b2.skel.chats.list(), []);
    assert.equal(b2.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'core' AND name = '002_legacy_core'`).get().n, 1);
  } finally { await b2.close(); ws2.cleanup(); }
});

ws.cleanup();
console.log(`core-settings: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
