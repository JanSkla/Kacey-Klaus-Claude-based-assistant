/**
 * Kacey 2 — the headless LLM runner (SKELETON-API §4.11 `ctx.llm.run`).
 *
 * One Agent SDK query() per job, no conversation, no human to ask: the night
 * run's reasoning pass, the morning brief, a gallery description, a summary.
 * Extracted from dream.js makeSdkRunner (which stays as it is until the night
 * plugin is ported); the skeleton hands `createLlmService().run` to plugins as
 * `config.services.llm`, and the host scopes it per plugin (capability `llm`).
 *
 * Tool scope is explicit and small:
 *   - no built-in tools at all (DISALLOWED_TOOLS: no Bash, no files, no web);
 *   - `mcp: 'memory'` attaches klaus-memory, and only the tools named in
 *     `tools` are allowed — by default the two read-only searches
 *     (memory_search, memory_get_facts). A write tool (memory_remember) is
 *     allowed only when named; whether a plugin may name it is the host's
 *     capability check (memory.write), not this module's.
 *   - `mcp: 'none'` (default): no MCP server, no tools; the model only writes.
 *
 * The query function is injectable (`{ query }`) so tests never reach the SDK.
 */

import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';

import {
  MODEL, DREAM_EFFORT, MCP_SERVERS, MCP_SERVER_NAME, MEMORY_TOOLS, DISALLOWED_TOOLS,
} from '../config.js';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const DEFAULT_TIMEOUT_MS = 10 * 60000;
export const DEFAULT_MAX_TURNS = 8;

/** The read-only memory tools a job gets when it asks for memory but names none. */
export const MEMORY_READ_TOOLS = ['memory_search', 'memory_get_facts'];

const MEMORY_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

/**
 * The allow-list for a job: memory tool names, short ('memory_search') or
 * full ('mcp__klaus-memory__memory_search'). Anything that is not one of the
 * memory server's allow-listed tools (config.js MEMORY_TOOLS) is dropped —
 * there is nothing else a headless job could reach.
 */
export function scopeTools(tools, mcp) {
  if (mcp !== 'memory') return [];
  const wanted = Array.isArray(tools) && tools.length ? tools : MEMORY_READ_TOOLS;
  const out = [];
  for (const t of wanted) {
    const short = String(t).startsWith(MEMORY_PREFIX) ? String(t).slice(MEMORY_PREFIX.length) : String(t);
    if (MEMORY_TOOLS.includes(short)) out.push(MEMORY_PREFIX + short);
  }
  return [...new Set(out)];
}

/** The text of an assistant error message (the SDK puts the reason there). */
function errorText(msg) {
  return (msg.message?.content || []).map((b) => (b.type === 'text' ? b.text : '')).join(' ').trim();
}

/**
 * The runner service.
 *
 * `query`      the SDK query function (tests pass a fake).
 * `model`, `effort`, `timeoutMs`, `maxTurns`  defaults for every run.
 * `log`        diagnostics (stderr lines of the memory server, timeouts).
 *
 * -> { run({ prompt, system?, tools?, mcp?, model?, effort?, timeoutMs?, maxTurns?, images? }), supports }
 *
 * v2.0 addition (plugin gallery): `images` — [{ media_type, data }] (base64;
 * png/jpeg/webp/gif, at most 4, each at most 5 MB decoded) sent with the
 * prompt as one user message of image blocks + the text. `supports.images`
 * says so to callers that must work with an older service.
 *
 * run() resolves with { text, sessionId, durationMs, costUsd, numTurns, usage }
 * and rejects with an Error whose message is the model's own error text when
 * there is one (an auth failure, a model the SDK does not know), else the
 * SDK's errors, else the result subtype. A run past `timeoutMs` is
 * interrupted and rejects with err.code = 'timeout'.
 */
export function createLlmService({
  query = sdkQuery,
  model: defaultModel = MODEL,
  effort: defaultEffort = DREAM_EFFORT,
  timeoutMs: defaultTimeout = DEFAULT_TIMEOUT_MS,
  maxTurns: defaultMaxTurns = DEFAULT_MAX_TURNS,
  mcpServers = MCP_SERVERS,
  log = (...a) => console.log('[llm]', ...a),
} = {}) {
  async function run({
    prompt, system = '', tools, mcp = 'none', model, effort, timeoutMs, maxTurns, images,
  } = {}) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('llm.run: prompt is required');
    const pics = cleanImages(images);
    const memory = mcp === 'memory' && mcpServers?.[MCP_SERVER_NAME];
    const allowed = memory ? scopeTools(tools, 'memory') : [];
    const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : defaultTimeout;

    const q = query({
      prompt: pics.length ? withImages(prompt, pics) : prompt,
      options: {
        model: model || defaultModel,
        effort: EFFORTS.includes(effort) ? effort : defaultEffort,
        systemPrompt: system || '',
        // No settings.json / CLAUDE.md from disk, no built-ins, no cloud connectors.
        settingSources: [],
        tools: [],
        mcpServers: memory ? { [MCP_SERVER_NAME]: mcpServers[MCP_SERVER_NAME] } : {},
        strictMcpConfig: true,
        allowedTools: allowed,
        disallowedTools: DISALLOWED_TOOLS,
        // Nobody to ask: anything not allowed above is refused outright.
        permissionMode: 'dontAsk',
        maxTurns: Number(maxTurns) > 0 ? Number(maxTurns) : defaultMaxTurns,
        stderr: (data) => {
          const line = String(data).trim();
          if (line) log('cli/mcp stderr:', line.slice(0, 500));
        },
      },
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      log(`run interrupted after ${limit} ms`);
      Promise.resolve(q.interrupt?.()).catch(() => {});
    }, limit);
    const started = Date.now();
    try {
      let lastError = '';
      let sessionId = null;
      for await (const msg of q) {
        if (msg.session_id && !sessionId) sessionId = msg.session_id;
        if (msg.type === 'assistant' && msg.error) {
          lastError = errorText(msg) || msg.error;
        }
        if (msg.type === 'result') {
          if (msg.subtype === 'success' && typeof msg.result === 'string' && !timedOut) {
            return {
              text: msg.result,
              sessionId,
              durationMs: Number(msg.duration_ms) || Date.now() - started,
              costUsd: Number(msg.total_cost_usd) || 0,
              numTurns: Number(msg.num_turns) || 0,
              usage: msg.usage || null,
            };
          }
          throw runError(timedOut, limit, lastError || (msg.errors || []).join('; ') || msg.subtype);
        }
      }
      throw runError(timedOut, limit, lastError || 'model skončil bez výsledku');
    } finally {
      clearTimeout(timer);
      try { q.close?.(); } catch { /* gone */ }
    }
  }

  return { run, supports: { images: true } };
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_COUNT = 4;

/* The images of a run, checked: a wrong type, an empty or oversized picture
   is the caller's mistake and throws (a silent drop would have the model
   describe nothing). */
function cleanImages(images) {
  if (images == null) return [];
  if (!Array.isArray(images)) throw new Error('llm.run: images must be an array');
  if (images.length > IMAGE_MAX_COUNT) throw new Error(`llm.run: at most ${IMAGE_MAX_COUNT} images`);
  return images.map((img) => {
    if (!img || typeof img.data !== 'string' || !img.data || !IMAGE_TYPES.includes(img.media_type)) {
      throw new Error('llm.run: an image needs media_type (png/jpeg/webp/gif) and base64 data');
    }
    if (Math.floor(img.data.length * 3 / 4) > IMAGE_MAX_BYTES) throw new Error('llm.run: image over 5 MB');
    return { media_type: img.media_type, data: img.data };
  });
}

/* One user message: the pictures, then the words (the SDK's streaming input). */
async function* withImages(prompt, pics) {
  yield {
    type: 'user',
    message: {
      role: 'user',
      content: [
        ...pics.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } })),
        { type: 'text', text: prompt },
      ],
    },
    parent_tool_use_id: null,
  };
}

function runError(timedOut, limit, message) {
  const err = new Error(timedOut ? `llm run timed out after ${limit} ms` : message);
  if (timedOut) err.code = 'timeout';
  return err;
}

/**
 * The Kacey 1 runner shape, for code that still calls
 * `runner({ system, prompt, memory }) -> text` (dream.js, morning.js, the
 * gallery describer). Same behaviour as dream.js makeSdkRunner.
 */
export function makeSdkRunner({ timeoutMs = DEFAULT_TIMEOUT_MS, query = sdkQuery, ...rest } = {}) {
  const { run } = createLlmService({ query, timeoutMs, ...rest });
  return async ({ system, prompt, memory = false }) =>
    (await run({ system, prompt, mcp: memory ? 'memory' : 'none' })).text;
}
