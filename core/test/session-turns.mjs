// Kacey 2 — the chat turn engine (core/session.js) against a fake skeleton and
// a fake SDK query(): merged tools and persona, the per-turn note, frames,
// tool-result observers, uiContext reaching tools, and the recycle with resume.
// Run: node core/test/session-turns.mjs

import assert from 'node:assert/strict';

const S = await import('../session.js');
const config = await import('../../config.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}
const tick = () => new Promise((r) => setImmediate(r));
async function settle(n = 5) { for (let i = 0; i < n; i++) await tick(); }

/* ---- fakes ----------------------------------------------------------------- */

function fakeWs() {
  return { readyState: 1, sent: [], send(s) { this.sent.push(JSON.parse(s)); } };
}

/* A query() that answers each pulled user message with `script(msg, call)`. */
function fakeQuery(script = () => []) {
  const calls = [];
  let n = 0;
  const fn = ({ prompt, options }) => {
    const id = options.resume || `sess-${++n}`;
    const call = { options, prompts: [], closed: false, interrupted: 0 };
    calls.push(call);
    const it = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: id, model: options.model, mcp_servers: [{ name: 'klaus-memory', status: 'connected' }], tools: [] };
      for await (const m of prompt) {
        call.prompts.push(m);
        for (const out of script(m, call)) yield out;
        if (call.closed) return;
      }
    })();
    it.interrupt = async () => { call.interrupted++; };
    it.close = () => { call.closed = true; };
    return it;
  };
  fn.calls = calls;
  return fn;
}

function fakeSkeleton({ fragments = [{ id: 'tasks', name: 'Úkoly', text: 'Fragment úkolů.' }] } = {}) {
  const listeners = new Set();
  const sk = {
    turns: [], observed: [], events: [], llmCalls: 0,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    fire() { for (const fn of listeners) fn(); },
    listeners,
    bus: { emit: (name, payload, opts) => sk.events.push({ name, payload, opts }) },
    llm({ turn }) {
      sk.llmCalls++;
      sk.turns.push(turn);
      return {
        mcpServers: { tasks: { fake: 'tasks-server', n: sk.llmCalls } },
        allowedTools: ['mcp__tasks__app_task_add'],
        builtinTools: ['WebSearch', 'Bash'],
        persona: fragments,
        turnContext: (info) => `Plugin vidí ${Object.keys(info.uiContext || {}).join(',') || 'nic'}.`,
        onToolResult: (evt) => sk.observed.push(evt),
        toolAliases: {},
      };
    },
  };
  return sk;
}

/* The core servers as server.js passes them (core/core-tools.js coreServers):
   klaus-memory plain, kacey-core a getter, so every query builds a fresh one. */
const coreMcp = (made) => {
  const out = { 'klaus-memory': { fake: 'memory' } };
  Object.defineProperty(out, 'kacey-core', { enumerable: true, get: () => { made.push(true); return { fake: 'core', n: made.length }; } });
  return out;
};

function session(opts = {}) {
  const ws = fakeWs();
  const query = opts.query || fakeQuery();
  const made = [];
  const chats = { touched: [], touch(id, t) { this.touched.push([id, t]); } };
  const sk = opts.skeleton === undefined ? fakeSkeleton() : opts.skeleton;
  const s = new S.KaceySession(ws, {
    skeleton: sk, persona: opts.persona ?? 'Jádro.\n\n{{PLUGINS}}\n\nKonec.',
    chats, log: () => {}, query,
    toolAllowed: opts.toolAllowed || (() => true),
    coreMcpServers: coreMcp(made),
    coreAllowedTools: [...config.ALLOWED_TOOLS, 'mcp__kacey-core__app_read'],
    ...opts.extra,
  });
  return { s, ws, query, made, chats, sk };
}

/* ---- pure helpers ---------------------------------------------------------- */

await test('mergeLlmOptions: core + plugins, the core servers cannot be shadowed', () => {
  const logs = [];
  const m = S.mergeLlmOptions({
    llm: { mcpServers: { tasks: 1, 'klaus-memory': 'evil' }, allowedTools: ['mcp__tasks__a', 'mcp__tasks__b'], builtinTools: ['WebSearch', 'WebFetch', 'Read'] },
    coreMcpServers: { 'klaus-memory': 'M', 'kacey-core': 'C' },
    coreAllowedTools: ['mcp__klaus-memory__memory_search', 'mcp__kacey-core__app_read', 'WebSearch', 'WebFetch'],
    toolAllowed: (t) => t !== 'mcp__tasks__b' && t !== 'WebFetch',
    log: (...a) => logs.push(a.join(' ')),
  });
  assert.deepEqual(m.mcpServers, { tasks: 1, 'klaus-memory': 'M', 'kacey-core': 'C' });
  assert.ok(logs.some((l) => /klaus-memory/.test(l)));
  assert.deepEqual(m.tools, ['WebSearch']);                        // Read is disallowed, WebFetch switched off
  assert.ok(m.allowedTools.includes('mcp__tasks__a'));
  assert.ok(!m.allowedTools.includes('mcp__tasks__b'));
  assert.ok(m.allowedTools.includes('mcp__kacey-core__app_read'));
  assert.ok(!m.allowedTools.includes('Read'));
  assert.ok(m.disallowedTools.includes('WebFetch') && m.disallowedTools.includes('Read'));
  assert.ok(!m.disallowedTools.includes('WebSearch'));
});

await test('mergeLlmOptions without a skeleton is Kacey 1 exactly', () => {
  const m = S.mergeLlmOptions({});
  // no built-in tools without a plugin declaring them (the web is web-search's)
  assert.deepEqual(m.tools, []);
  assert.deepEqual(m.allowedTools, config.ALLOWED_TOOLS);
  assert.ok(!m.allowedTools.includes('WebSearch'));
  assert.deepEqual(m.disallowedTools, config.CHAT_DISALLOWED_TOOLS);
  assert.deepEqual(Object.keys(m.mcpServers), Object.keys(config.MCP_SERVERS));
});

await test('sanitiseUiContext keeps plugin-keyed plain data only', () => {
  assert.deepEqual(S.sanitiseUiContext(null), {});
  assert.deepEqual(S.sanitiseUiContext([1]), {});
  assert.deepEqual(S.sanitiseUiContext({ tasks: { a: 1 }, 'BAD KEY': 1, 'xy@candidate': 2 }), { tasks: { a: 1 }, 'xy@candidate': 2 });
  assert.deepEqual(S.sanitiseUiContext({ big: 'x'.repeat(S.UI_CONTEXT_MAX_BYTES + 10) }), {});
});

await test('buildNudge starts with NUDGE_START and carries the extras', () => {
  const n = S.buildNudge({ now: new Date(2026, 10, 8, 9, 0), extras: [' A.', '', 'B.'] });
  assert.ok(n.startsWith(S.NUDGE_START + ': Teď je'));
  assert.ok(n.endsWith('anglicky. A. B.]'));
});

/* ---- the session ----------------------------------------------------------- */

await test('start: merged options, composed persona, a fresh kacey-core', async () => {
  const { s, query, made } = session();
  s.start();
  await settle();
  const o = query.calls[0].options;
  assert.deepEqual(Object.keys(o.mcpServers).sort(), ['kacey-core', 'klaus-memory', 'tasks']);
  assert.ok(o.allowedTools.includes('mcp__tasks__app_task_add'));
  assert.ok(o.allowedTools.includes('mcp__kacey-core__app_read'));
  assert.ok(o.allowedTools.includes('mcp__klaus-memory__memory_search'));
  assert.ok(!o.tools.includes('Bash') && o.tools.includes('WebSearch'));
  assert.equal(o.permissionMode, 'dontAsk');
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.includePartialMessages, true);
  assert.equal(o.resume, undefined);
  assert.equal(o.systemPrompt, 'Jádro.\n\n### Úkoly\nFragment úkolů.\n\nKonec.');
  assert.equal(made.length, 1);
  assert.equal(o.mcpServers['kacey-core'].n, 1);
  assert.equal(s.sessionId, 'sess-1');
  s.dispose();
});

await test('a turn: thinking, deltas, tool frames, observers, done (no web frame from the core)', async () => {
  const script = (m) => [
    { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Podívám se.' } } },
    { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'secret' } } },
    { type: 'assistant', message: { content: [
      { type: 'text', text: 'Podívám se.' },
      { type: 'tool_use', id: 't1', name: 'mcp__tasks__app_task_add', input: { title: 'Mléko' } },
    ] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }] }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'WebSearch', input: { query: 'počasí' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'Web search results for query: "počasí"\n\nLinks: [{"title":"ČHMÚ","url":"https://chmu.cz"}]' }] } },
    { type: 'result', subtype: 'success' },
  ];
  const { s, ws, sk, chats } = session({ query: fakeQuery(script) });
  s.start();
  await settle();
  s.onUserMessage('Přidej mléko', [], { tasks: { view: 'list' }, 'NOPE': 1 });
  await settle(10);
  const types = ws.sent.map((f) => f.type);
  assert.deepEqual(types, ['session', 'thinking', 'delta', 'tool', 'tool', 'tool', 'tool', 'done']);
  assert.deepEqual(ws.sent.filter((f) => f.type === 'delta').map((f) => f.text), ['Podívám se.']);
  assert.deepEqual(ws.sent.filter((f) => f.type === 'tool').map((f) => `${f.name}:${f.phase}`),
    ['app_task_add:start', 'app_task_add:end', 'WebSearch:start', 'WebSearch:end']);
  // the `web` source frame is the web-search plugin's (its onToolResult observer)
  assert.ok(!ws.sent.some((f) => f.type === 'web'));
  assert.equal(sk.observed.length, 2);
  assert.deepEqual(
    { name: sk.observed[0].name, fullName: sk.observed[0].fullName, input: sk.observed[0].input, result: sk.observed[0].result, isError: sk.observed[0].isError },
    { name: 'app_task_add', fullName: 'mcp__tasks__app_task_add', input: { title: 'Mléko' }, result: 'ok', isError: false });
  assert.equal(typeof sk.observed[0].send, 'function');
  assert.equal(sk.observed[1].name, 'WebSearch');
  assert.match(String(sk.observed[1].content), /Links:/);
  // uiContext reaches the tools' turn getters, cleaned.
  assert.deepEqual(sk.turns[0].uiContext(), { tasks: { view: 'list' } });
  assert.equal(sk.turns[0].sessionId(), 'sess-1');
  assert.equal(s.pending.length, 0);
  assert.deepEqual(chats.touched, [['sess-1', 'Přidej mléko']]);
  assert.deepEqual(sk.events.map((e) => e.name), ['session.turnStart', 'session.turnEnd']);
  assert.equal(sk.events[0].opts.local, true);
  s.dispose();
});

await test('the turn note: clock, plugin context lines; images as blocks', async () => {
  const { s, query } = session();
  s.start();
  await settle();
  s.onUserMessage('Co tady je?', [{ media_type: 'image/png', data: 'AAAA' }], { whiteboard: { id: 'babcd1' } });
  await settle();
  const msg = query.calls[0].prompts[0];
  const content = msg.message.content;
  assert.equal(content[0].type, 'image');
  assert.equal(content[0].source.media_type, 'image/png');
  const text = content[1].text;
  assert.ok(text.startsWith('Co tady je?' + S.NUDGE_START));
  assert.match(text, /Teď je .*\(\d{4}-\d{2}-\d{2}\), \d\d:\d\d\./);
  assert.match(text, /\. Plugin vidí whiteboard\.\]$/);
  assert.deepEqual(s.lastImages, [{ media_type: 'image/png', data: 'AAAA' }]);
  s.dispose();
});

await test('recycle: onChange marks dirty, next turn resumes on a fresh query', async () => {
  const script = () => [{ type: 'result', subtype: 'success' }];
  const { s, ws, query, sk, made } = session({ query: fakeQuery(script) });
  s.start();
  await settle();
  s.onUserMessage('jedna');
  await settle();
  assert.equal(query.calls.length, 1);
  sk.fire();
  assert.equal(s.dirty, true);
  s.onUserMessage('dva');
  await settle(10);
  assert.equal(query.calls.length, 2);
  assert.equal(query.calls[0].closed, true);
  assert.equal(query.calls[1].options.resume, 'sess-1');
  assert.equal(sk.llmCalls, 2);
  assert.equal(made.length, 2);                           // fresh kacey-core too
  assert.equal(query.calls[1].options.mcpServers['kacey-core'].n, 2);
  assert.equal(query.calls[1].options.mcpServers.tasks.n, 2);   // fresh plugin server
  assert.deepEqual(query.calls[0].prompts.map((p) => p.message.content.split(S.NUDGE_START)[0]), ['jedna']);
  assert.deepEqual(query.calls[1].prompts.map((p) => p.message.content.split(S.NUDGE_START)[0]), ['dva']);
  assert.equal(s.dirty, false);
  assert.equal(s.recycles, 1);
  const sessions = ws.sent.filter((f) => f.type === 'session');
  assert.deepEqual(sessions.map((f) => f.resumed), [false, true]);
  assert.equal(ws.sent.filter((f) => f.type === 'done').length, 2);
  assert.ok(!ws.sent.some((f) => f.type === 'error'));
  s.dispose();
  assert.equal(sk.listeners.size, 0);                     // unsubscribed
});

await test('no recycle mid-turn; it waits for the boundary', async () => {
  const { s, query, sk } = session({ query: fakeQuery(() => []) });
  s.start();
  await settle();
  s.onUserMessage('dlouhý tah');
  await settle();
  sk.fire();
  assert.equal(s.recycle(), false);
  assert.equal(query.calls.length, 1);
  s.handle({ type: 'result', subtype: 'success' });
  assert.equal(s.turnActive, false);
  s.onUserMessage('další');
  await settle();
  assert.equal(query.calls.length, 2);
  s.dispose();
});

await test('embed: nothing starts until the first message', async () => {
  const { s, query } = session({ extra: { embed: true } });
  assert.equal(query.calls.length, 0);
  s.onUserMessage('ahoj');
  await settle();
  assert.equal(query.calls.length, 1);
  s.dispose();
});

await test('errors: a failed turn alerts once, a cancelled one stays quiet', async () => {
  const { s, ws } = session();
  s.start();
  await settle();
  s.onUserMessage('x');
  s.handle({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: 'API Error: 429' }] } });
  s.handle({ type: 'result', subtype: 'error_during_execution', errors: ['boom'] });
  const errors = ws.sent.filter((f) => f.type === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /limit/);

  ws.sent.length = 0;
  s.onUserMessage('y');
  await s.onInterrupt();
  s.handle({ type: 'result', subtype: 'error_during_execution', errors: ['aborted'] });
  assert.ok(!ws.sent.some((f) => f.type === 'error'));
  assert.ok(ws.sent.some((f) => f.type === 'done'));
  s.dispose();
});

await test('a skeleton whose llm() throws still gives a working core session', async () => {
  const sk = { llm() { throw new Error('host broken'); }, onChange() { return () => {}; } };
  const { s, query } = session({ skeleton: sk });
  s.start();
  await settle();
  const o = query.calls[0].options;
  assert.deepEqual(Object.keys(o.mcpServers).sort(), ['kacey-core', 'klaus-memory']);
  assert.equal(o.systemPrompt, 'Jádro.\n\nKonec.');
  s.dispose();
});

await test('isTurnStart: the owner’s own messages only', () => {
  assert.equal(S.isTurnStart({ type: 'user', message: { content: 'Ahoj' } }), true);
  assert.equal(S.isTurnStart({ type: 'user', message: { content: [{ type: 'text', text: 'a' }, { type: 'image' }] } }), true);
  assert.equal(S.isTurnStart({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } }), false);
  assert.equal(S.isTurnStart({ type: 'user', parent_tool_use_id: 'p', message: { content: 'sub' } }), false);
  assert.equal(S.isTurnStart({ type: 'assistant', message: { content: 'x' } }), false);
  assert.equal(S.isTurnStart(null), false);
});

console.log(`session-turns: ${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
