// Kacey 2 — the headless LLM runner (core/llm.js, SKELETON-API §4.11) with a
// fake SDK query(): tool scope, options, result, errors, timeout, and the
// Kacey 1 runner shape.
// Run: node core/test/session-llm-runner.mjs

import assert from 'node:assert/strict';

const L = await import('../llm.js');
const config = await import('../../config.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

/* A query() that yields `msgs` (or hangs until interrupted when `hang`). */
function fakeQuery(msgs, { hang = false } = {}) {
  const calls = [];
  const fn = ({ prompt, options }) => {
    const call = { prompt, options, interrupted: 0, closed: false };
    calls.push(call);
    let stop;
    const stopped = new Promise((r) => { stop = r; });
    const it = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 'job-1' };
      if (hang) {
        await stopped;
        yield { type: 'result', subtype: 'error_during_execution', errors: ['aborted'] };
        return;
      }
      for (const m of msgs) yield m;
    })();
    it.interrupt = async () => { call.interrupted++; stop(); };
    it.close = () => { call.closed = true; };
    return it;
  };
  fn.calls = calls;
  return fn;
}

const ok = (text) => [{ type: 'result', subtype: 'success', result: text, duration_ms: 12, total_cost_usd: 0.01, num_turns: 2 }];
const MEM = { 'klaus-memory': { fake: 'memory' } };

await test('scopeTools: memory names only, short or full, read-only by default', () => {
  assert.deepEqual(L.scopeTools(undefined, 'none'), []);
  assert.deepEqual(L.scopeTools(undefined, 'memory'),
    ['mcp__klaus-memory__memory_search', 'mcp__klaus-memory__memory_get_facts']);
  assert.deepEqual(L.scopeTools(['memory_remember', 'mcp__klaus-memory__journal_day', 'Bash', 'mcp__x__y', 'memory_reembed'], 'memory'),
    ['mcp__klaus-memory__memory_remember', 'mcp__klaus-memory__journal_day']);
});

await test('run: plain job — no tools, no servers, defaults applied', async () => {
  const q = fakeQuery(ok('{"a":1}'));
  const { run } = L.createLlmService({ query: q, log: () => {}, mcpServers: MEM });
  const out = await run({ prompt: 'Napiš JSON', system: 'Jsi plánovač.' });
  assert.equal(out.text, '{"a":1}');
  assert.equal(out.sessionId, 'job-1');
  assert.equal(out.numTurns, 2);
  assert.equal(out.costUsd, 0.01);
  const o = q.calls[0].options;
  assert.equal(q.calls[0].prompt, 'Napiš JSON');
  assert.equal(o.systemPrompt, 'Jsi plánovač.');
  assert.deepEqual(o.tools, []);
  assert.deepEqual(o.mcpServers, {});
  assert.deepEqual(o.allowedTools, []);
  assert.deepEqual(o.disallowedTools, config.DISALLOWED_TOOLS);
  assert.deepEqual(o.settingSources, []);
  assert.equal(o.permissionMode, 'dontAsk');
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.maxTurns, L.DEFAULT_MAX_TURNS);
  assert.equal(o.model, config.MODEL);
  assert.equal(o.effort, config.DREAM_EFFORT);
  assert.equal(q.calls[0].closed, true);
});

await test('run: memory scope, model/effort/maxTurns overrides, bad effort ignored', async () => {
  const q = fakeQuery(ok('hotovo'));
  const { run } = L.createLlmService({ query: q, log: () => {}, mcpServers: MEM, effort: 'low' });
  await run({ prompt: 'p', mcp: 'memory', tools: ['memory_search'], model: 'claude-x', effort: 'high', maxTurns: 3 });
  let o = q.calls[0].options;
  assert.deepEqual(o.mcpServers, MEM);
  assert.deepEqual(o.allowedTools, ['mcp__klaus-memory__memory_search']);
  assert.equal(o.model, 'claude-x');
  assert.equal(o.effort, 'high');
  assert.equal(o.maxTurns, 3);
  await run({ prompt: 'p', effort: 'turbo' });
  o = q.calls[1].options;
  assert.equal(o.effort, 'low');
});

await test('run: errors carry the model text, then the SDK errors', async () => {
  const q1 = fakeQuery([
    { type: 'assistant', error: 'unknown', message: { content: [{ type: 'text', text: 'API Error: 401 invalid api key' }] } },
    { type: 'result', subtype: 'error_during_execution', errors: ['x'] },
  ]);
  await assert.rejects(L.createLlmService({ query: q1, log: () => {} }).run({ prompt: 'p' }), /401 invalid api key/);
  const q2 = fakeQuery([{ type: 'result', subtype: 'error_max_turns', errors: [] }]);
  await assert.rejects(L.createLlmService({ query: q2, log: () => {} }).run({ prompt: 'p' }), /error_max_turns/);
  const q3 = fakeQuery([]);
  await assert.rejects(L.createLlmService({ query: q3, log: () => {} }).run({ prompt: 'p' }), /bez výsledku/);
  await assert.rejects(L.createLlmService({ query: q3, log: () => {} }).run({ prompt: '  ' }), /prompt is required/);
});

await test('run: timeout interrupts and rejects with code timeout', async () => {
  const q = fakeQuery([], { hang: true });
  const { run } = L.createLlmService({ query: q, log: () => {} });
  const err = await run({ prompt: 'p', timeoutMs: 30 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, 'timeout');
  assert.equal(q.calls[0].interrupted, 1);
  assert.equal(q.calls[0].closed, true);
});

await test('run: images go out as one user message of image blocks + the text (v2.0 addition, plugin gallery)', async () => {
  const q = fakeQuery(ok('{"title":"x"}'));
  const svc = L.createLlmService({ query: q, log: () => {} });
  assert.equal(svc.supports.images, true);
  const r = await svc.run({ prompt: 'Popiš.', system: 's', images: [{ media_type: 'image/png', data: 'AAAA', extra: 1 }], effort: 'low', maxTurns: 1 });
  assert.equal(r.text, '{"title":"x"}');
  const sent = [];
  for await (const m of q.calls[0].prompt) sent.push(m);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'user');
  assert.deepEqual(sent[0].message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'text', text: 'Popiš.' },
  ]);
  assert.equal(q.calls[0].options.maxTurns, 1);
  // no images: the prompt stays a plain string
  const q2 = fakeQuery(ok('a'));
  await L.createLlmService({ query: q2, log: () => {} }).run({ prompt: 'p', images: [] });
  assert.equal(q2.calls[0].prompt, 'p');
  // a wrong picture is the caller's mistake
  await assert.rejects(svc.run({ prompt: 'p', images: [{ media_type: 'application/pdf', data: 'AAAA' }] }), /media_type/);
  await assert.rejects(svc.run({ prompt: 'p', images: [{ media_type: 'image/png', data: '' }] }), /media_type/);
  await assert.rejects(svc.run({ prompt: 'p', images: 'x' }), /array/);
  await assert.rejects(svc.run({ prompt: 'p', images: new Array(5).fill({ media_type: 'image/png', data: 'AAAA' }) }), /at most 4/);
  await assert.rejects(svc.run({ prompt: 'p', images: [{ media_type: 'image/png', data: 'A'.repeat(7 * 1024 * 1024) }] }), /5 MB/);
});

await test('makeSdkRunner: the Kacey 1 shape resolves with the text', async () => {
  const q = fakeQuery(ok('věta'));
  const runner = L.makeSdkRunner({ query: q, log: () => {}, mcpServers: MEM });
  assert.equal(await runner({ system: 's', prompt: 'p', memory: true }), 'věta');
  assert.deepEqual(q.calls[0].options.allowedTools,
    ['mcp__klaus-memory__memory_search', 'mcp__klaus-memory__memory_get_facts']);
});

console.log(`session-llm-runner: ${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
