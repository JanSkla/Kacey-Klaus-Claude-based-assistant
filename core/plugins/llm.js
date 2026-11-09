/**
 * Kacey 2 — what the enabled plugins contribute to one chat session
 * (SKELETON-API.md §4.8, DECISIONS D11).
 *
 * buildLlm(host, { turn }) is called once per chat session (and again when
 * the session is recycled after a plugin change). It builds FRESH in-process
 * MCP servers — one per running plugin with allowed tools, named <id>, so
 * the tools are mcp__<id>__<name> — plus the allow-list, built-in tools,
 * persona fragments, the per-turn context joiner, the tool-result fan-out
 * and the legacy alias table (mcp__kacey-app__X -> mcp__<id>__X).
 *
 * turn = { sessionId(), images(), uiContext(), send(frame) } — accessors,
 * resolved at CALL time so a long-lived session always hands the handler the
 * current turn's values.
 *
 * Candidates (<id>@candidate) are not part of the chat: the conversation uses
 * the live plugins only.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';

const call = (f, fallback) => { try { return typeof f === 'function' ? f() : fallback; } catch { return fallback; } };

export function resolveTurn(turn = {}) {
  return {
    sessionId: call(turn.sessionId, null) ?? null,
    images: call(turn.images, []) || [],
    uiContext: call(turn.uiContext, {}) || {},
    send: (frame) => { try { turn.send?.(frame); } catch { /* socket gone */ } },
  };
}

function personaText(host, rec, f) {
  try {
    const t = typeof f === 'function' ? f() : f;
    return typeof t === 'string' ? t.trim() : '';
  } catch (e) {
    host.log(`[${rec.key}] persona fragment selhal:`, e.message);
    return '';
  }
}

export function buildLlm(host, { turn = {} } = {}) {
  const denied = host.deniedTools();
  const live = host.running().filter((r) => !r.candidate && r.reg);
  const mcpServers = {};
  const allowedTools = [];
  const builtin = new Set();
  const persona = [];
  const toolAliases = {};

  for (const rec of live) {
    const deny = new Set(denied[rec.key] || []);
    const defs = [...rec.reg.tools.values()];
    for (const d of defs) toolAliases[`mcp__kacey-app__${d.name}`] = `mcp__${rec.id}__${d.name}`;
    const allowed = defs.filter((d) => !deny.has(d.name));
    if (allowed.length) {
      mcpServers[rec.id] = createSdkMcpServer({
        name: rec.id,
        version: rec.manifest.version,
        ...(rec.reg.instructions ? { instructions: rec.reg.instructions } : {}),
        tools: allowed.map((d) => tool(
          d.name,
          d.description,
          d.schema || {},
          (args) => host.callTool(rec.key, d.name, args, resolveTurn(turn)),
          d.annotations ? { annotations: d.annotations } : undefined,
        )),
      });
      for (const d of allowed) allowedTools.push(`mcp__${rec.id}__${d.name}`);
    }
    for (const b of rec.manifest.builtinTools) if (!deny.has(b)) builtin.add(b);

    // imported plugins' persona stays off until the owner grants 'persona'
    const personaOk = rec.source !== 'imported' || (rec.granted || []).includes('persona');
    if (personaOk) {
      const text = rec.reg.persona.map((f) => personaText(host, rec, f)).filter(Boolean).join('\n\n');
      if (text) persona.push({ id: rec.id, text });
    }
  }

  function turnContext(turnInfo = {}) {
    const lines = [];
    for (const rec of host.running().filter((r) => !r.candidate && r.reg)) {
      for (const fn of rec.reg.turnContext) {
        try {
          const line = fn(turnInfo);
          if (line && typeof line.then === 'function') { host.log(`[${rec.key}] turn.context vrátil Promise — ignoruji`); continue; }
          if (typeof line === 'string' && line.trim()) lines.push(line.trim());
        } catch (e) { host.log(`[${rec.key}] turn.context selhal:`, e.message); }
      }
    }
    return lines.join('\n');
  }

  function onToolResult(evt = {}) {
    for (const rec of host.running().filter((r) => !r.candidate && r.reg)) {
      for (const fn of rec.reg.toolObservers) {
        try {
          const r = fn(evt);
          r?.catch?.((e) => host.log(`[${rec.key}] onToolResult:`, e?.message || e));
        } catch (e) { host.log(`[${rec.key}] onToolResult:`, e.message); }
      }
    }
  }

  return { mcpServers, allowedTools, builtinTools: [...builtin], persona, turnContext, onToolResult, toolAliases };
}
