/* v2.0 additions (plugin web-search):
   - ctx.history.cards(fn) + skeleton.historyCards(messages): per turn, the
     chat-card frames the live plugins add to a reopened conversation (only
     declared frame types; a throwing decorator is skipped; gone on disable);
   - ctx.tools.deny(names): a plugin narrows its OWN tools on the deny list;
   - client: k.showChatCard, the chat-card li's data-card, the chat.turnEnd
     bus event (static checks).
   Run: node core/test/history-cards.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { boot, workspace, REPO } from './_helpers.mjs';

function addPlugin(ws) {
  const dir = path.join(ws.pluginsDir, 'deco');
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    id: 'deco', name: 'Deco', version: '1.0.0', engines: { kacey: '^2.0.0' }, enabledByDefault: true, capabilities: ['kv'],
    tools: ['deco_a', 'deco_b'], builtinTools: ['WebFetch'], frames: ['deco.card'],
    surfaces: { chatCards: ['deco.other'] },
  }));
  writeFileSync(path.join(dir, 'server', 'index.js'), `
    export async function start(ctx) {
      for (const n of ['deco_a', 'deco_b']) ctx.tools.define({ name: n, handler: async () => ({ content: [] }) });
      ctx.history.cards((messages) => messages.map((m, i) => (i === 1 ? [{ type: 'deco.card', n: i }, { type: 'nope' }] : i === 2 ? { type: 'deco.other' } : [])));
      ctx.history.cards(() => { throw new Error('boom'); });
      ctx.kv.set('denied', [ctx.tools.deny(['deco_b', 'WebFetch', 'memory_search']), ctx.tools.deny([])]);
    }`);
}

test('history cards + tools.deny', async () => {
  const ws = workspace('histcards', { plugins: [] });
  addPlugin(ws);
  const b = await boot(ws);
  try {
    const { skel } = b;
    assert.equal(skel.host.get('deco').status, 'running', skel.host.get('deco').error || '');
    const cards = skel.historyCards(['a', 'b', 'c']);
    assert.deepEqual(cards[0], undefined);
    assert.deepEqual(cards[1], [{ type: 'deco.card', n: 1 }]);           // undeclared 'nope' dropped
    assert.deepEqual(cards[2], [{ type: 'deco.other' }]);                 // a single frame is fine
    assert.ok(b.logs.some((l) => /history\.cards: boom/.test(l)));
    assert.deepEqual(skel.historyCards(null), []);

    assert.deepEqual(skel.db.kvGet('deco:denied'), [true, false]);
    assert.deepEqual(skel.host.deniedTools().deco, ['deco_b', 'WebFetch']); // not memory_search (not its own)
    const l = skel.llm({ turn: {} });
    assert.deepEqual(l.builtinTools, []);
    assert.ok(l.allowedTools.includes('mcp__deco__deco_a') && !l.allowedTools.includes('mcp__deco__deco_b'));

    await skel.host.disable('deco');
    assert.deepEqual(skel.historyCards(['a', 'b']), []);
  } finally {
    await b.close();
    ws.cleanup();
  }
});

test('client: k.showChatCard, data-card, chat.turnEnd, history role card', () => {
  const plugins = readFileSync(path.join(REPO, 'public/js/core/plugins.js'), 'utf8');
  assert.match(plugins, /showChatCard: function \(frame\)/);
  assert.match(plugins, /'data-card': frame && frame\.type/);
  const proto = readFileSync(path.join(REPO, 'public/js/net/protocol.js'), 'utf8');
  assert.equal((proto.match(/bus\.emit\('chat\.turnEnd'/g) || []).length, 4);   // done/error x main/aside
  const hist = readFileSync(path.join(REPO, 'public/js/ui/history.js'), 'utf8');
  assert.match(hist, /m\.role === 'card' && m\.frame/);
  assert.ok(!/role === 'web'/.test(hist));
});
