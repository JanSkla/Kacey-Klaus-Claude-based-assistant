/* =========================================================================
   web-search — server entry (Kacey 1: web.js + the web tracking inside
   KaceySession + webOfTranscript in the history route, KC 1.0.23).

   - manifest.builtinTools turns on the SDK built-ins WebSearch / WebFetch for
     the chat (the night, the brief and the gallery describer never get them:
     config DISALLOWED_TOOLS). The per-tool switch is the plugin's Inspect panel.
   - ctx.turn.onToolResult sees every finished tool; for a web lookup it sends
     one `web` frame to the session that ran it (the page collects them and
     draws one sources card under the answer when the turn is done).
   - History: the same frames, rebuilt from the SDK's stored session, as ONE
     chat card per turn ({ type: 'web', frames: [...] }), handed to the core
     history route through ctx.history.cards (v2.0 addition) and offered as
     the service web-search.v1.

     GET /p/web-search/status   which tools, lookups since start, Kacey 1 switches
   ========================================================================= */

import { WEB_TOOLS, webFrame, webOfTranscript } from '../shared/web.js';

/** The built-ins this plugin turns on (the manifest is the source of truth). */
function toolsOf(ctx) {
  const list = Array.isArray(ctx.manifest?.builtinTools) ? ctx.manifest.builtinTools : [];
  return list.length ? [...list] : [...WEB_TOOLS];
}

/**
 * The `web` frame for one onToolResult event (core/session.js
 * notifyToolResult: { name, input, result, content, structured, isError }),
 * or null when it was not a web lookup / had no usable address.
 */
export function frameOfEvent(evt, tools = WEB_TOOLS) {
  if (!evt || !tools.includes(evt.name)) return null;
  const block = {
    type: 'tool_result',
    content: evt.content !== undefined ? evt.content : (typeof evt.result === 'string' ? evt.result : ''),
    is_error: evt.isError === true,
  };
  return webFrame({ name: evt.name, input: evt.input || {} }, block, evt.structured || null);
}

/**
 * History: per turn (index = the turn's place among the owner's messages,
 * shared/web.js isTurnStart) the chat cards to show after that turn's answer —
 * [] or one { type: 'web', frames } card.
 */
export function transcriptCards(messages, tools = WEB_TOOLS) {
  return webOfTranscript(messages, tools).map((frames) => (frames && frames.length ? [{ type: 'web', frames }] : []));
}

export async function start(ctx) {
  const tools = toolsOf(ctx);
  const seen = { search: 0, fetch: 0, failed: 0, last: null };

  ctx.turn.onToolResult((evt) => {
    const frame = frameOfEvent(evt, tools);
    if (!frame) return;
    seen[frame.tool === 'fetch' ? 'fetch' : 'search']++;
    if (!frame.ok) seen.failed++;
    seen.last = new Date().toISOString();
    if (typeof evt.send === 'function') evt.send(frame);
    else if (evt.sessionId) ctx.frames.send(evt.sessionId, frame);
    // other plugins may watch the web use; not forwarded to browsers
    ctx.events.emit('web-search.lookup', {
      tool: frame.tool, ok: frame.ok, query: frame.query || '', count: frame.sources.length, sessionId: evt.sessionId || null,
    }, { local: true });
  });

  const service = {
    /** () -> ['WebSearch', 'WebFetch'] — the built-ins this plugin turns on. */
    tools: () => [...tools],
    /** (evt) -> web frame | null — evt as ctx.turn.onToolResult gets it. */
    frameOf: (evt) => frameOfEvent(evt, tools),
    /** (messages) -> frames[][] — the web frames of each turn of a stored SDK session. */
    framesOfTranscript: (messages) => webOfTranscript(messages, tools),
    /** (messages) -> cards[][] — per turn [] or [{ type: 'web', frames }] (history replay, role 'card'). */
    transcriptCards: (messages) => transcriptCards(messages, tools),
  };
  ctx.services.provide('web-search.v1', service);

  // The core history route (GET /api/chat/sessions/:id) asks for these.
  ctx.history.cards(service.transcriptCards);

  const legacySwitches = () => {
    try { return ctx.kv.get('legacy.toolSwitches', null); } catch { return null; }
  };

  ctx.routes.get('/status', (_req, res) => {
    res.json({ ok: true, tools, seen, legacyToolSwitches: legacySwitches() });
  });

  ctx.health(() => {
    const legacy = legacySwitches();
    const off = legacy ? Object.entries(legacy).filter(([, on]) => on === false).map(([n]) => n) : [];
    return {
      ok: true,
      detail: `${seen.search}× hledání, ${seen.fetch}× stránka od startu` +
        (seen.failed ? `, ${seen.failed}× nepovedlo` : '') +
        (off.length ? ` · v Kacey 1 bylo vypnuto: ${off.join(', ')}` : ''),
    };
  });
}
