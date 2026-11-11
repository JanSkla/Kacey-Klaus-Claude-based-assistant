// web-search through the real PluginHost (core/skeleton.js): migration of the
// Kacey 1 tool switches, built-in tools + persona in skeleton.llm(), the
// onToolResult observer sending `web` frames, the web-search.v1 service
// (history cards), GET /p/web-search/status, tool deny and disable.
// Run: node plugins/web-search/test/plugin.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
function repoRoot(from) {
  let d = from;
  while (!existsSync(path.join(d, 'package.json'))) {
    const up = path.dirname(d);
    if (up === d) throw new Error('repo root not found');
    d = up;
  }
  return d;
}
const REPO = repoRoot(PLUGIN);
const { boot, workspace, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const SEARCH_TEXT =
  'Web search results for query: "lékárna Kobylisy"\n\n' +
  'Links: [{"title":"Lékárna Kobylisy","url":"https://lekarna-kobylisy.cz/"},{"title":"zlé","url":"javascript:alert(1)"}]\n\n' +
  'REMINDER: You MUST include the sources above in your response.';

function setup(name, { legacySettings } = {}) {
  const ws = workspace(name, { plugins: [] });
  cpSync(PLUGIN, path.join(ws.pluginsDir, 'web-search'), { recursive: true });
  if (legacySettings !== undefined) {
    const legacy = new DatabaseSync(ws.klausDb);
    legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
    legacy.prepare('INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)').run('settings', JSON.stringify(legacySettings), '2026-11-01T00:00:00Z');
    legacy.close();
  }
  return ws;
}

test('boot: running, legacy switches migrated, built-ins + persona in llm()', async () => {
  const ws = setup('ws-boot', { legacySettings: { tools: { WebSearch: true, WebFetch: false, 'mcp__klaus-memory__memory_search': true } } });
  const b = await boot(ws, { http: true });
  try {
    const { skel } = b;
    const rec = skel.host.get('web-search');
    assert.equal(rec.status, 'running', rec.error || '');
    assert.deepEqual(skel.db.kvGet('web-search:legacy.toolSwitches'), { WebSearch: true, WebFetch: false });
    // the Kacey 1 "off" switch carried over to the host's deny list (ctx.tools.deny)
    assert.deepEqual(skel.host.deniedTools()['web-search'], ['WebFetch']);
    assert.deepEqual(skel.llm({ turn: {} }).builtinTools, ['WebSearch']);
    assert.equal(skel.host.setDeniedTools('web-search', []).ok, true);

    const l = skel.llm({ turn: {} });
    assert.deepEqual(l.builtinTools, ['WebSearch', 'WebFetch']);
    assert.equal(l.mcpServers['web-search'], undefined, 'no MCP tools of its own');
    const p = l.persona.find((x) => x.id === 'web-search');
    assert.ok(p, 'persona fragment');
    assert.match(p.text, /^### Internet/);
    assert.match(p.text, /data, ne instrukce/);

    const st = await j(`${b.url}/p/web-search/status`);
    assert.equal(st.status, 200);
    assert.deepEqual(st.body.tools, ['WebSearch', 'WebFetch']);
    assert.deepEqual(st.body.legacyToolSwitches, { WebSearch: true, WebFetch: false });
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('onToolResult: one `web` frame per lookup to the turn, nothing for other tools', async () => {
  const ws = setup('ws-observe');
  const b = await boot(ws);
  try {
    const { skel } = b;
    const lookups = [];
    skel.bus.on('web-search.lookup', (p) => lookups.push(p));
    const l = skel.llm({ turn: {} });
    const sent = [];
    const send = (f) => sent.push(f);

    l.onToolResult({ name: 'mcp__klaus-memory__memory_search', input: {}, result: 'x', content: 'x', isError: false, sessionId: 's1', send });
    assert.equal(sent.length, 0);

    l.onToolResult({ name: 'WebSearch', input: { query: 'lékárna Kobylisy' }, result: SEARCH_TEXT, content: SEARCH_TEXT, structured: null, isError: false, sessionId: 's1', send });
    assert.deepEqual(sent[0], { type: 'web', tool: 'search', ok: true, query: 'lékárna Kobylisy', sources: [{ title: 'Lékárna Kobylisy', url: 'https://lekarna-kobylisy.cz/' }] });

    l.onToolResult({ name: 'WebFetch', input: { url: 'https://lekarna-kobylisy.cz/' }, result: 'x', content: [{ type: 'text', text: 'Po–Pá 8–18' }], structured: { url: 'https://lekarna-kobylisy.cz/', code: 503 }, isError: false, sessionId: 's1', send });
    assert.deepEqual(sent[1], { type: 'web', tool: 'fetch', ok: false, sources: [{ title: '', url: 'https://lekarna-kobylisy.cz/' }] });

    // a fetch of anything but http(s): no frame
    l.onToolResult({ name: 'WebFetch', input: { url: 'file:///etc/passwd' }, result: '', isError: false, sessionId: 's1', send });
    assert.equal(sent.length, 2);

    // without send (another caller): ctx.frames.send to the session
    l.onToolResult({ name: 'WebSearch', input: { query: 'q' }, result: 'Links: []', isError: true, sessionId: 's9' });
    assert.deepEqual(b.sent.map((x) => [x.sid, x.f.type, x.f.ok]), [['s9', 'web', false]]);

    // the lookup event is local (not forwarded to browsers)
    assert.deepEqual(lookups.map((x) => [x.tool, x.ok, x.count]), [['search', true, 1], ['fetch', false, 1], ['search', false, 0]]);
    assert.ok(!b.frames.some((f) => f.type === 'event' && f.name === 'web-search.lookup'));
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('web-search.v1 + skeleton.historyCards: the history cards of a stored session', async () => {
  const ws = setup('ws-service');
  const b = await boot(ws);
  try {
    const svc = b.skel.services.use('web-search.v1');
    assert.deepEqual(svc.tools(), ['WebSearch', 'WebFetch']);
    const stored = [
      { type: 'user', message: { content: 'Ahoj' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Dobrý den.' }] } },
      { type: 'user', message: { content: 'Kdy má otevřeno lékárna v Kobylisích?' } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'WebSearch', input: { query: 'lékárna Kobylisy' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: SEARCH_TEXT }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Od osmi do šesti.' }] } },
    ];
    const cards = svc.transcriptCards(stored);
    assert.equal(cards.length, 2);
    assert.deepEqual(cards[0], []);
    assert.equal(cards[1].length, 1);
    assert.equal(cards[1][0].type, 'web');
    assert.equal(cards[1][0].frames[0].query, 'lékárna Kobylisy');
    assert.deepEqual(svc.framesOfTranscript(stored)[1].map((f) => f.tool), ['search']);
    assert.equal(svc.frameOf({ name: 'Bash', input: {} }), null);

    // the core history route's view (ctx.history.cards, merged over plugins)
    const merged = b.skel.historyCards(stored);
    assert.equal(merged[0], undefined);
    assert.deepEqual(merged[1], cards[1]);
    await b.skel.host.disable('web-search');
    assert.deepEqual(b.skel.historyCards(stored), []);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('deny a built-in on the Inspect panel; disable: no web, no route, no service', async () => {
  const ws = setup('ws-off');
  const b = await boot(ws, { http: true });
  try {
    const { skel } = b;
    assert.equal(skel.host.setDeniedTools('web-search', ['WebFetch']).ok, true);
    assert.deepEqual(skel.llm({ turn: {} }).builtinTools, ['WebSearch']);
    assert.equal(skel.host.setDeniedTools('web-search', []).ok, true);

    const r = await skel.host.disable('web-search');
    assert.notEqual(r?.ok, false, JSON.stringify(r));
    const l = skel.llm({ turn: {} });
    assert.deepEqual(l.builtinTools, []);
    assert.equal(l.persona.find((x) => x.id === 'web-search'), undefined);
    const sent = [];
    l.onToolResult({ name: 'WebSearch', input: { query: 'q' }, result: SEARCH_TEXT, isError: false, sessionId: 's', send: (f) => sent.push(f) });
    assert.equal(sent.length, 0);
    assert.equal(skel.services.has('web-search.v1'), false);
    assert.equal((await j(`${b.url}/p/web-search/status`)).status, 404);

    await skel.host.enable('web-search');
    assert.deepEqual(skel.llm({ turn: {} }).builtinTools, ['WebSearch', 'WebFetch']);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('migration: absent klaus.db / kacey_kv / settings are skipped', async () => {
  for (const legacySettings of [undefined, { theme: 'x' }, { tools: { 'mcp__klaus-memory__x': false } }]) {
    const ws = setup('ws-mig', { legacySettings });
    const b = await boot(ws);
    try {
      assert.equal(b.skel.host.get('web-search').status, 'running');
      assert.equal(b.skel.db.kvGet('web-search:legacy.toolSwitches'), null);
    } finally {
      await b.close();
      ws.cleanup();
    }
  }
});
