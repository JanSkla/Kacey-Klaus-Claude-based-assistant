/**
 * Kacey 2 — the chat turn engine (SKELETON-API §3 "Chat sessions", §4.8).
 *
 * One WebSocket connection == one continuous Claude session. The SDK is driven
 * in "streaming input" mode: a single query() call lives for the connection and
 * user turns are pushed into it through an async generator, so the assistant
 * remembers earlier turns without us replaying history.
 *
 * Moved here from server.js (Kacey 1 KaceySession) and opened up for plugins:
 *   - mcpServers / allowedTools / built-in tools / system prompt are the core
 *     ones (klaus-memory, config.js) MERGED with skeleton.llm({ turn }) — one
 *     in-process MCP server per enabled plugin — and, while the port is in
 *     progress, the legacy kacey-app server (app-tools.js) passed in as
 *     `legacyServer`;
 *   - the per-turn system note gets every plugin's ctx.turn.context line;
 *   - every tool result is fanned out to ctx.turn.onToolResult observers;
 *   - user_message.context (the browser's k.turnContext() data) reaches tool
 *     handlers as turn.uiContext;
 *   - the Agent SDK fixes tools and system prompt at query() start, so when the
 *     plugin set changes (skeleton.onChange) the session is flagged dirty and
 *     RECYCLED at the next turn boundary: the old query is closed and a new one
 *     starts with `resume: <sessionId>` — same conversation, new tools.
 *
 * Everything that used to be a module global in server.js (chats, PREVIEW,
 * the tool switches, the whiteboard note) is an option, so this module imports
 * nothing with side effects and the tests drive it with a fake query().
 */

import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';

import {
  MODEL, EFFORT, MCP_SERVERS, ALLOWED_TOOLS, CHAT_DISALLOWED_TOOLS, WEB_TOOLS, LOGICAL_DAY_START_HOUR,
} from '../config.js';
import { webTracker } from '../web.js';
import { turnClock } from '../public/js/core/due.js';
import { composePersona } from './persona.js';

// ---------------------------------------------------------------------------
// Small helpers (exported: server.js and the history route use them too)
// ---------------------------------------------------------------------------

const defaultLog = (...a) => console.log('[kacey]', ...a);

/** Strip the mcp__server__ prefix so the UI shows "memory_search". */
export const shortToolName = (name) =>
  name?.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name;

/** Where the per-turn system note starts in a stored user message (history replay cuts there). */
export const NUDGE_START = '\n\n[systémová poznámka';

/* What the user is told when a turn dies for a reason explainError() below does
   not recognise. The SDK's own wording is English diagnostics
   ("[ede_diagnostic] result_type=user stop_reason=tool_use") that means nothing
   to the person in the room, so it is never passed through; it goes to the log. */
export const ERR_TURN = 'Něco se nepovedlo. Zkus to prosím znovu.';

/* Not a failure but a real loss of capability, so it is worth saying out loud —
   she will answer, just without knowing anything about you. */
export const ERR_NO_MEMORY = 'Teď nemám přístup k paměti ani ke kalendáři.';

export const AUTH_HINT =
  'Kacey není přihlášená ke Claude. Na serveru spusť `claude`, přihlas se a restartuj Kacey ' +
  '(nebo nastav ANTHROPIC_API_KEY).';

export function isAuthError(err) {
  return err === 'authentication_failed' || err === 'oauth_org_not_allowed';
}

/* The text of an assistant error message — the SDK puts the real reason there
   ("API Error: 400 Claude Code 2.1.220 does not support this model; …") while
   `error` is often just 'unknown'. */
export function errorText(msg) {
  return (msg.message?.content || [])
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join(' ').trim();
}

/**
 * What to tell the person when a turn fails, from the SDK's error code and
 * text. Shown as an alert, never spoken (protocol.js cancels speech on
 * `error`), so it can name the cause and what to do about it. Anything not
 * recognised stays the plain sentence, plus a pointer to the log, which always
 * gets the full detail. `model` is named in the model-related hints.
 */
export function explainError(code, text = '', model = MODEL) {
  const t = String(text);
  if (isAuthError(code) || /not authenticated|invalid.*(api key|token)|API Error: 401/i.test(t)) return AUTH_HINT;
  if (/does not support this model|or newer is required/i.test(t)) {
    const need = /version ([\d.]+) or newer/i.exec(t);
    return `Model ${model} potřebuje novější Claude Agent SDK${need ? ` (Claude Code ${need[1]}+)` : ''}. ` +
      'Na serveru spusť `npm install` a restartuj Kacey, nebo nastav KACEY_MODEL na starší model.';
  }
  if (code === 'model_not_found' || /model.{0,40}(not found|not_found|does not exist)/i.test(t)) {
    return `Model „${model}“ API nezná. Zkontroluj KACEY_MODEL v nastavení serveru.`;
  }
  if (code === 'rate_limit' || /rate.?limit|usage limit|\b429\b/i.test(t)) {
    return 'Došel limit používání Claude. Zkus to za chvíli znovu.';
  }
  if (code === 'overloaded' || /overloaded|\b529\b/i.test(t)) {
    return 'Claude je teď přetížený. Zkus to za chvíli znovu.';
  }
  if (code === 'billing_error' || code === 'account_on_hold') {
    return 'Účet Claude, na kterém Kacey běží, je pozastavený nebo nemá zaplaceno. Zkontroluj ho na claude.ai.';
  }
  if (code === 'server_error' || /API Error: 5\d\d/.test(t)) {
    return 'Claude má výpadek na své straně. Zkus to za chvíli znovu.';
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network/i.test(t)) {
    return 'Kacey se nedostane ke Claude. Zkontroluj připojení serveru k internetu.';
  }
  if (code === 'max_output_tokens') return 'Odpověď byla moc dlouhá a uřízla se. Zkus otázku zúžit.';
  return ERR_TURN + ' Podrobnosti jsou v logu serveru.';
}

/* user_message.context: { <pluginId>: data } from the browser's k.turnContext()
   providers. Untrusted: only a plain object of plugin-id keys survives, and a
   context bigger than this is dropped whole rather than cut mid-JSON. */
export const UI_CONTEXT_MAX_BYTES = 64 * 1024;
const PLUGIN_KEY = /^[a-z][a-z0-9-]{1,30}(@candidate)?$/;

/** The browser's turn context, cleaned: a plain object keyed by plugin id, or {}. */
export function sanitiseUiContext(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (PLUGIN_KEY.test(k) && v !== undefined && typeof v !== 'function') out[k] = v;
  }
  try {
    if (Buffer.byteLength(JSON.stringify(out)) > UI_CONTEXT_MAX_BYTES) return {};
  } catch { return {}; }
  return out;
}

const uniq = (list) => [...new Set(list.filter((x) => typeof x === 'string' && x))];

/**
 * The query() options that depend on the plugin set — pure, so it is tested
 * on its own. `llm` is skeleton.llm()'s result (or null without a skeleton),
 * `legacy` the built legacy server ({ name, server, toolNames }) or null.
 *
 * Merge order for MCP servers: legacy, then plugins, then the core memory
 * server last, so a plugin can never shadow klaus-memory. Built-in tools on
 * the disallowed list stay refused whatever a plugin declares.
 */
export function mergeLlmOptions({
  llm = null,
  legacy = null,
  coreMcpServers = MCP_SERVERS,
  coreAllowedTools = ALLOWED_TOOLS,
  webTools = WEB_TOOLS,
  disallowedTools = CHAT_DISALLOWED_TOOLS,
  toolAllowed = () => true,
  log = defaultLog,
} = {}) {
  const pluginServers = llm?.mcpServers || {};
  for (const name of Object.keys(pluginServers)) {
    if (name in coreMcpServers || name === legacy?.name) log(`WARNING: plugin MCP server "${name}" collides with a core one — ignored`);
  }
  const mcpServers = {
    ...(legacy ? { [legacy.name]: legacy.server } : {}),
    ...Object.fromEntries(Object.entries(pluginServers)
      .filter(([name]) => !(name in coreMcpServers) && name !== legacy?.name)),
    ...coreMcpServers,
  };

  const builtins = uniq([...webTools, ...(llm?.builtinTools || [])])
    .filter((t) => !disallowedTools.includes(t));
  // Filtered through the tool switches, so denying a tool actually removes it
  // from the session rather than only dimming a chip.
  const tools = builtins.filter((t) => toolAllowed(t));
  const allowedTools = uniq([
    ...coreAllowedTools,
    ...(legacy?.toolNames || []),
    ...(llm?.allowedTools || []),
    ...builtins,
  ]).filter((t) => toolAllowed(t));
  // A built-in switched off is not only left out of `tools` but refused outright.
  const disallowed = uniq([...disallowedTools, ...builtins.filter((t) => !toolAllowed(t))]);

  return { mcpServers, tools, allowedTools, disallowedTools: disallowed };
}

/**
 * The per-turn system note appended to the user's text. Two rules keep
 * slipping despite being in the persona, because the system prompt sits far
 * back in context while the model's tool-use reflex fires right here: it opens
 * with an English "I'll check your calendar." and it refers to itself in
 * masculine. Restating them on the turn itself puts them in the most recent
 * context, where they actually hold. Kept short so it cannot crowd out what
 * the user actually said. The date rides along too: the persona's {{TODAY}} is
 * from when the session opened, and a phone keeps one open for days.
 *
 * `extras` are the extra sentences: the whiteboard note (Kacey 1 boardNote)
 * and the plugins' ctx.turn.context lines.
 */
export function buildNudge({ now = new Date(), dayStartHour = LOGICAL_DAY_START_HOUR, extras = [] } = {}) {
  const tail = extras.map((s) => String(s || '').trim()).filter(Boolean).map((s) => ' ' + s).join('');
  return NUDGE_START + ': ' + turnClock(now, dayStartHour) + ' Veškerý text česky — včetně úvodní věty před ' +
    'použitím nástroje. O sobě mluv v ženském rodě (ráda, podívala jsem se). ' +
    'Anglicky jen tehdy, když uživatel píše anglicky.' + tail + ']';
}

/** The text of a tool_result block's content. */
function resultText(block) {
  const c = block?.content;
  if (typeof c === 'string') return c;
  return Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('\n') : '';
}

// ---------------------------------------------------------------------------
// One WebSocket connection == one Kacey session
// ---------------------------------------------------------------------------

export class KaceySession {
  /**
   * `ws`            the socket (anything with readyState and send(string)).
   * Options:
   * `skeleton`      the plugin skeleton (core/skeleton.js) or null: llm(),
   *                 onChange(), bus. Without it the session is Kacey 1's.
   * `persona`       the system prompt source: a composer
   *                 `(fragments, now) => string` (persona.js makePersonaComposer),
   *                 or a template string (composed with persona.js), or null
   *                 (config FALLBACK_PERSONA via composePersona).
   * `embed`         a page shown inside the comparison (selfupdate.js) — its
   *                 Claude session starts only if someone actually writes to
   *                 it, so two framed copies of the app do not spawn two idle
   *                 sessions.
   * `resume`        a conversation from the history, picked up where it ended.
   * `legacyServer`  { name, make(turnGetters), toolNames } — the Kacey 1
   *                 kacey-app server (app-tools.js makeAppServer,
   *                 APP_SERVER_NAME, APP_TOOL_NAMES) while its tools are being
   *                 ported. turnGetters = { sessionId, images, board, uiContext, send }.
   * `chats`         the history list ({ touch(id, text) }) or null.
   * `log`           log function.  `PREVIEW`  a kaceyFeature preview process.
   * `toolAllowed`   (fullName) => boolean — the Controller tool switches
   *                 (appstate.toolAllowed). Default: everything allowed.
   * `boardNote`     (pageBoard) => string — the open-whiteboard sentence of
   *                 the turn note, until the whiteboard plugin moves it to a
   *                 ctx.turn.context hook.
   * `webTracking`   boolean | () => boolean — whether this session sends the
   *                 `web` source frames itself (web.js). Turn it off once the
   *                 web plugin sends them from its onToolResult observer.
   * `query`, `model`, `effort`, `coreMcpServers`, `coreAllowedTools`,
   * `webTools`, `disallowedTools`, `dayStartHour`  — injectable for tests.
   */
  constructor(ws, {
    skeleton = null,
    persona = null,
    embed = false,
    resume = null,
    legacyServer = null,
    chats = null,
    log = defaultLog,
    PREVIEW = false,
    toolAllowed = () => true,
    boardNote = null,
    webTracking = true,
    query = sdkQuery,
    model = MODEL,
    effort = EFFORT,
    coreMcpServers = MCP_SERVERS,
    coreAllowedTools = ALLOWED_TOOLS,
    webTools = WEB_TOOLS,
    disallowedTools = CHAT_DISALLOWED_TOOLS,
    dayStartHour = LOGICAL_DAY_START_HOUR,
  } = {}) {
    this.ws = ws;
    this.skeleton = skeleton;
    this.personaSource = persona;
    this.embed = embed;
    this.resume = resume;
    this.legacyServer = legacyServer;
    this.chats = chats;
    this.log = log;
    this.PREVIEW = PREVIEW;
    this.toolAllowed = toolAllowed;
    this.boardNoteFn = boardNote;
    this.webTracking = webTracking;
    this.queryFn = query;
    this.model = model;
    this.effort = effort;
    this.coreMcpServers = coreMcpServers;
    this.coreAllowedTools = coreAllowedTools;
    this.webTools = webTools;
    this.disallowedTools = disallowedTools;
    this.dayStartHour = dayStartHour;

    this.started = false;
    this.sessionId = null;
    this.query = null;
    // skeleton.llm()'s result for the live query: turnContext, onToolResult.
    this.llm = null;
    // The system prompt of the live query (rendered at each start, so
    // {{TODAY}}/{{NOW}} are when it started; every turn carries the current
    // date anyway — buildNudge).
    this.persona = '';

    // Streaming-input plumbing: user turns are queued here and handed to the SDK
    // by the async generator below. `generation` changes on every recycle so
    // the old query's generator stops pulling.
    this.pending = [];
    this.wake = null;
    this.closed = false;
    this.generation = 0;

    // Set by skeleton.onChange: the plugin set (tools, persona) changed, so the
    // query is recycled at the next turn boundary.
    this.dirty = false;
    this.recycles = 0;
    this.offChange = null;
    if (skeleton && typeof skeleton.onChange === 'function') {
      const fn = () => this.markDirty();
      const off = skeleton.onChange(fn);
      this.offChange = typeof off === 'function' ? off : () => {
        const host = skeleton.host;
        try { (host?.off || host?.removeListener)?.call(host, 'changed', fn); } catch { /* gone */ }
      };
    }

    // Maps tool_use_id -> { name (short), fullName, input }, so a tool_result
    // can be paired back to the tool that produced it ({ phase: 'end' } and
    // the onToolResult observers).
    this.toolCalls = new Map();

    // WebSearch / WebFetch calls by tool_use_id, with their input: the query or
    // the address, which the page shows under the answer (web.js).
    this.web = webTracker(webTools);

    // True once we have seen at least one text_delta. From then on we trust the
    // delta stream for assistant text and ignore the completed assistant text
    // blocks (which would otherwise duplicate everything the UI already spoke).
    this.sawTextDelta = false;

    this.turnActive = false;

    // Set when the user cancels a turn ("ticho", or the stop button), so the
    // `result` that follows is not reported to them as a failure.
    this.interrupted = false;

    // The pictures of the last turn that had any — what "ulož mi tuto fotku"
    // points at, even a turn or two after the photo came (app_gallery_save).
    this.lastImages = [];

    // The whiteboard the page has open as this turn was sent — what "tady",
    // "na plochu" and "tohle" point at (app_whiteboard_*): { id, view, selected }.
    // server.js sets it from user_message.board.
    this.pageBoard = null;

    // user_message.context of the latest turn: { <pluginId>: data }.
    this.uiContext = {};
  }

  send(frame) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(frame));
  }

  /** The plugin set changed: recycle at the next turn boundary. */
  markDirty() {
    if (this.closed) return;
    this.dirty = true;
  }

  /* The getters tools see. Resolved at call time, so a tool always gets the
     current turn's images, page context and session id. */
  turnGetters() {
    return {
      sessionId: () => this.sessionId,
      images: () => this.lastImages,
      uiContext: () => this.uiContext,
      board: () => this.pageBoard,
      send: (frame) => this.send(frame),
    };
  }

  /* The open whiteboard on the owner's screen, so "dej to sem" needs no question. */
  boardNote() {
    if (typeof this.boardNoteFn !== 'function') return '';
    try { return this.boardNoteFn(this.pageBoard) || ''; } catch (err) {
      this.log(`board note failed: ${err?.message || err}`);
      return '';
    }
  }

  /* The plugins' ctx.turn.context lines for this turn. */
  turnContextLines(info) {
    if (typeof this.llm?.turnContext !== 'function') return '';
    try { return this.llm.turnContext(info) || ''; } catch (err) {
      this.log(`turn context failed: ${err?.message || err}`);
      return '';
    }
  }

  /**
   * Queue a user turn for the live SDK session.
   *
   * `images` are base64 blocks from the composer's attachments. A turn with
   * images sends an array of content blocks instead of a plain string — the
   * text still carries the nudge, because it has to be the LAST thing the
   * model reads and blocks are read in order.
   */
  pushUserMessage(text, images) {
    const list = Array.isArray(images) ? images : [];
    const info = { sessionId: this.sessionId, text, images: list, uiContext: this.uiContext };
    const nudge = buildNudge({
      now: new Date(),
      dayStartHour: this.dayStartHour,
      extras: [this.boardNote(), this.turnContextLines(info)],
    });

    const content = list.length
      ? [
          ...list.map((img) => ({
            type: 'image',
            source: { type: 'base64', media_type: img.media_type, data: img.data },
          })),
          { type: 'text', text: text + nudge },
        ]
      : text + nudge;

    this.pending.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      session_id: this.sessionId ?? undefined,
    });
    this.wakeStream();
  }

  wakeStream() {
    if (this.wake) {
      const w = this.wake;
      this.wake = null;
      w();
    }
  }

  async *userMessageStream(generation = this.generation) {
    while (!this.closed && generation === this.generation) {
      if (this.pending.length === 0) {
        await new Promise((resolve) => {
          this.wake = resolve;
        });
        continue;
      }
      yield this.pending.shift();
    }
  }

  /* The system prompt from the persona source and the plugin fragments. */
  renderPersona(fragments) {
    const src = this.personaSource;
    if (typeof src === 'function') return src(fragments, new Date());
    return composePersona({ coreTemplate: typeof src === 'string' ? src : '', fragments, now: new Date() });
  }

  /* skeleton.llm() for this session; a broken plugin set must not take the
     chat down — the session then runs on the core tools alone. */
  pluginLlm() {
    if (typeof this.skeleton?.llm !== 'function') return null;
    try {
      return this.skeleton.llm({ turn: this.turnGetters() }) || null;
    } catch (err) {
      this.log(`plugin tools unavailable this session: ${err?.message || err}`);
      return null;
    }
  }

  /* The legacy kacey-app server, built fresh per query so a recycle cannot
     leave a stale instance behind. */
  legacy() {
    const l = this.legacyServer;
    if (!l || typeof l.make !== 'function' || !l.name) return null;
    try {
      return { name: l.name, server: l.make(this.turnGetters()), toolNames: l.toolNames || [] };
    } catch (err) {
      this.log(`legacy app tools unavailable: ${err?.message || err}`);
      return null;
    }
  }

  /** Start (or, with `resume`, continue) the SDK query. */
  start({ resume = this.resume } = {}) {
    this.started = true;
    this.dirty = false;
    this.llm = this.pluginLlm();
    const merged = mergeLlmOptions({
      llm: this.llm,
      legacy: this.legacy(),
      coreMcpServers: this.coreMcpServers,
      coreAllowedTools: this.coreAllowedTools,
      webTools: this.webTools,
      disallowedTools: this.disallowedTools,
      toolAllowed: this.toolAllowed,
      log: this.log,
    });
    this.persona = this.renderPersona(Array.isArray(this.llm?.persona) ? this.llm.persona : []);
    this.resumedFrom = resume || null;

    const q = this.queryFn({
      prompt: this.userMessageStream(this.generation),
      options: {
        model: this.model,
        effort: this.effort,
        ...(resume ? { resume } : {}),

        // The persona replaces the Claude Code system prompt entirely — we do not
        // want coding-agent instructions in a voice assistant.
        systemPrompt: this.persona,

        // SDK isolation: do not load settings.json / CLAUDE.md from disk. Kacey's
        // behaviour comes from the persona alone.
        settingSources: [],

        /* klaus-memory (a subprocess), the legacy kacey-app server and one
           in-process server per enabled plugin. One server object per query. */
        mcpServers: merged.mcpServers,

        // Use ONLY the servers above. Without this, the SDK also auto-fetches the
        // account's claude.ai cloud connectors — Gmail, Google Calendar, Slack,
        // Notion and a dozen more turned up in Kacey's session. settingSources: []
        // does not stop them (they are not a settings source), and 15 servers
        // racing at startup is also what made klaus-memory time out.
        strictMcpConfig: true,

        // No built-in tools but the read-only web (and what a plugin declares in
        // builtinTools); the rest are the allow-listed MCP tools.
        tools: merged.tools,
        allowedTools: merged.allowedTools,
        disallowedTools: merged.disallowedTools,

        // Never prompt for permission (there is no terminal and no human to ask);
        // anything not pre-approved above is denied outright. This is what keeps a
        // voice turn from hanging forever on an invisible confirmation prompt.
        permissionMode: 'dontAsk',

        // Needed for the `delta` frames the frontend speaks as it arrives.
        includePartialMessages: true,

        stderr: (data) => {
          // klaus_memory writes warnings to stderr (e.g. no OPENROUTER_API_KEY).
          // That is normal — log it, never treat it as failure.
          const line = data.toString().trim();
          if (line) this.log('cli/mcp stderr:', line.slice(0, 500));
        },
      },
    });
    this.query = q;
    this.pump(q);
  }

  /**
   * Swap the SDK query for a fresh one on the same conversation: the old one
   * is closed, the new one resumes the session id, so the new plugin set's
   * tools and persona apply from the next turn. Only between turns.
   */
  recycle() {
    if (this.closed || this.turnActive) return false;
    const old = this.query;
    const resume = this.sessionId || this.resume;
    this.generation += 1;
    this.wakeStream();              // the old generator sees the new generation and ends
    this.query = null;
    try { old?.close?.(); } catch { /* already gone */ }
    this.recycles += 1;
    this.log(`session ${resume || '(new)'} recycled — plugin set changed`);
    this.start({ resume });
    return true;
  }

  async pump(q) {
    try {
      for await (const msg of q) {
        if (q !== this.query) return;   // recycled: the old query's tail is not ours
        this.handle(msg);
      }
    } catch (err) {
      if (this.closed || q !== this.query) return;
      this.log('session error:', err?.message || err);
      this.send({ type: 'error', message: explainError(null, err?.message, this.model) });
      this.send({ type: 'done' });
      this.turnActive = false;
    }
  }

  /* Tell the observers (ctx.turn.onToolResult) a tool finished. */
  notifyToolResult(call, block, structured) {
    if (typeof this.llm?.onToolResult !== 'function') return;
    try {
      this.llm.onToolResult({
        name: call?.name || shortToolName(call?.fullName) || '',
        fullName: call?.fullName || '',
        input: call?.input ?? {},
        result: resultText(block),
        content: block?.content,
        structured: structured ?? null,
        isError: block?.is_error === true,
        sessionId: this.sessionId,
        send: (frame) => this.send(frame),
      });
    } catch (err) {
      this.log(`tool result observer failed: ${err?.message || err}`);
    }
  }

  webTrackingOn() {
    return typeof this.webTracking === 'function' ? !!this.webTracking() : this.webTracking !== false;
  }

  handle(msg) {
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.sessionId = msg.session_id;
          this.send({ type: 'session', sessionId: msg.session_id, resumed: !!this.resumedFrom });
          if (this.firstText && !this.embed && !this.PREVIEW) this.chats?.touch(msg.session_id, this.firstText);
          this.firstText = null;

          const servers = msg.mcp_servers || [];
          this.log(
            `session ${msg.session_id} ready | model=${msg.model} | ` +
              `mcp=${servers.map((s) => `${s.name}:${s.status}`).join(', ') || 'none'} | ` +
              `tools=${(msg.tools || []).length}`,
          );
          for (const s of servers) {
            if (s.status !== 'connected') {
              this.log(`WARNING: MCP server "${s.name}" is ${s.status} — its tools are missing this session.`);
              // Only the memory server is worth an alert; a plugin's own server
              // is in-process and its failure shows on the Plugins page.
              if (s.name in this.coreMcpServers) this.send({ type: 'error', message: ERR_NO_MEMORY });
            }
          }
        }
        return;

      // Streamed assistant text -> `delta`. TEXT ONLY: we deliberately ignore
      // thinking_delta and input_json_delta so no reasoning or tool-call JSON is
      // ever spoken aloud.
      case 'stream_event': {
        const ev = msg.event;
        if (
          msg.parent_tool_use_id == null &&
          ev?.type === 'content_block_delta' &&
          ev.delta?.type === 'text_delta' &&
          ev.delta.text
        ) {
          this.sawTextDelta = true;
          this.send({ type: 'delta', text: ev.delta.text });
        }
        return;
      }

      case 'assistant': {
        // Auth (and other hard model errors) arrive as an assistant message whose
        // text is the error string. Surface it as `error` — never as `delta`, or
        // the browser would read "Failed to authenticate..." out loud.
        if (msg.error) {
          const text = errorText(msg);
          this.log(`assistant error: ${msg.error}${text ? ` — ${text}` : ''}`);
          this.errorShown = true;
          this.send({ type: 'error', message: explainError(msg.error, text, this.model) });
          return;
        }

        for (const block of msg.message?.content ?? []) {
          if (block.type === 'tool_use') {
            const short = shortToolName(block.name);
            this.toolCalls.set(block.id, { name: short, fullName: block.name, input: block.input ?? {} });
            if (this.webTrackingOn()) this.web.use(block);
            this.send({ type: 'tool', name: short, phase: 'start' });
          } else if (block.type === 'text' && !this.sawTextDelta && block.text) {
            // Fallback only: partial messages unavailable, so send the whole text.
            this.send({ type: 'delta', text: block.text });
          }
        }
        return;
      }

      case 'user': {
        // Tool results come back as synthetic user messages.
        const content = msg.message?.content;
        if (!Array.isArray(content)) return;
        for (const block of content) {
          if (block.type === 'tool_result') {
            const structured = content.length === 1 ? msg.tool_use_result : null;
            if (this.webTrackingOn()) {
              const frame = this.web.result(block, structured);
              if (frame) this.send(frame);
            }
            const call = this.toolCalls.get(block.tool_use_id);
            this.notifyToolResult(call, block, structured);
            if (call) {
              this.toolCalls.delete(block.tool_use_id);
              this.send({ type: 'tool', name: call.name, phase: 'end' });
            }
          }
        }
        return;
      }

      case 'result': {
        // End of a turn: success, failure, or a turn the user cancelled.
        if (msg.subtype !== 'success') {
          const detail = (msg.errors || []).join('; ') || msg.subtype;
          if (this.interrupted) {
            /* The user said "ticho" or pressed stop. The SDK reports the aborted
               turn as a failure, which it is not — it is exactly what was asked
               for, and there is nothing to tell anyone.

               Staying quiet also matters beyond the wording: an `error` frame
               clears resumeVoiceLoop in the browser, which would kill the
               hands-free loop that barge-in deliberately keeps alive. Saying
               "ticho" is meant to stop her talking, not to end the
               conversation. */
            this.log(`turn cancelled by the user (${detail})`);
          } else {
            this.log(`turn failed: ${detail}`);
            // Once per turn: an assistant error before this already said why.
            if (!this.errorShown) this.send({ type: 'error', message: explainError(null, detail, this.model) });
          }
        }
        for (const denial of msg.permission_denials || []) {
          this.log('permission denied:', denial.tool_name);
        }
        // Close any tool that never reported a result (e.g. interrupted).
        for (const [, call] of this.toolCalls) {
          this.send({ type: 'tool', name: call.name, phase: 'end' });
        }
        this.toolCalls.clear();
        this.web.clear();

        this.turnActive = false;
        this.interrupted = false;
        this.emit('session.turnEnd');
        this.send({ type: 'done' });
        return;
      }

      default:
        // Everything else (status, thinking-token counters, hooks, task events…)
        // is deliberately not forwarded: `delta` must stay clean speech.
        return;
    }
  }

  /* Core session events on the server bus (§4.6); local — browsers get
     thinking/done frames already. */
  emit(name) {
    try { this.skeleton?.bus?.emit?.(name, { sessionId: this.sessionId }, { local: true }); } catch (err) {
      this.log(`${name} handler failed: ${err?.message || err}`);
    }
  }

  /**
   * A user turn. `context` is user_message.context — the browser's
   * k.turnContext() data, { <pluginId>: data } — which tools read as
   * turn.uiContext(). A pending plugin change recycles the query first.
   */
  onUserMessage(text, images, context) {
    if (!this.started) this.start();
    else if (this.dirty && !this.turnActive) this.recycle();
    if (this.sessionId && !this.embed && !this.PREVIEW) this.chats?.touch(this.sessionId, text);
    else this.firstText = this.firstText || text;
    this.turnActive = true;
    this.errorShown = false;
    this.interrupted = false;
    this.uiContext = sanitiseUiContext(context);
    this.send({ type: 'thinking' });
    if (Array.isArray(images) && images.length) this.lastImages = images;
    this.emit('session.turnStart');
    this.pushUserMessage(text, images);
  }

  async onInterrupt() {
    if (!this.turnActive) return;
    this.interrupted = true;
    try {
      await this.query?.interrupt();
      this.log('turn interrupted');
    } catch (err) {
      this.log('interrupt failed:', err?.message || err);
      // Make sure the UI is never left spinning.
      if (this.turnActive) {
        this.turnActive = false;
        this.send({ type: 'done' });
      }
    }
  }

  dispose() {
    this.closed = true;
    try { this.offChange?.(); } catch { /* gone */ }
    this.offChange = null;
    this.wakeStream();
    try {
      this.query?.close?.();
    } catch {
      /* already gone */
    }
  }
}
