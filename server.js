/**
 * Kacey — backend.
 *
 * Browser (voice+text UI)  ->  this server  ->  Claude Agent SDK  ->  klaus_memory MCP
 *
 * One WebSocket connection == one continuous Claude session. The SDK is driven in
 * "streaming input" mode: a single query() call lives for the whole connection and
 * we push user turns into it through an async generator, so the assistant remembers
 * earlier turns without us replaying history.
 */

import express from 'express';
import { WebSocketServer } from 'ws';
import { query, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';

import * as appstate from './appstate.js';
import { logicalDayOf, dayRangeOf, dayIndex } from './calendar-days.js';
import * as nightstore from './nightstore.js';
import { nextItem, createVoiceBridge, createDucker } from './voicebridge.js';
import { RuleSchema, explainIssues } from './rules.js';
import { makeAppServer, APP_SERVER_NAME, APP_TOOL_NAMES, setWriteListener, setUpgradeHandler } from './app-tools.js';
import * as selfupdate from './selfupdate.js';
import {
  startNight, stopNight, noteInteraction, backToSleep, noteSpeaking, noteVisibility, notePresence, nightState, INTERACTION_KINDS,
  startRun as startNight_run, push as pushNight, extendNight, nightLog, runSummary, settings as nightSettings,
} from './night.js';
import * as morning from './morning.js';
import * as screen from './screen.js';
import { targetDate } from './sleep.js';
import { kvGet, kvSet } from './db.js';
import { tentativeMap, setTentative, dropFlag } from './eventflags.js';
import * as calsync from './calsync.js';
import { ruleOffers, draftRuleFromExamples } from './nightplan.js';
import { BRIEF_AUDIO_DIR, makeSdkRunner } from './dream.js';
import * as notifications from './notifications.js';
import * as watchers from './watchers.js';
import * as monitor from './monitor.js';
import * as routineDays from './routine-days.js';
import * as gallery from './gallery.js';
import * as whiteboard from './whiteboard.js';
import * as stickies from './stickies.js';
import * as storage from './storage.js';
import * as stt from './stt.js';
import { makeFrameProxy } from './frameproxy.js';
import { webTracker, webOfTranscript, isTurnStart } from './web.js';
import { addDays, turnClock } from './public/js/core/due.js';

import {
  HERE, VERSION, PORT, HOST, MODEL, EFFORT, PERSONA_PATH, PUBLIC_DIR,
  PYTHON_BIN, KLAUS_MEMORY_PYTHONPATH, KLAUS_DB, KLAUS_CALENDARS, KLAUS_ENV_FILE,
  MCP_SERVERS, MEMORY_TOOLS, ALLOWED_TOOLS, CHAT_DISALLOWED_TOOLS, WEB_TOOLS,
  FALLBACK_PERSONA, OWNER_PROFILE, TURN_CONTEXT,
  XTTS_URL, VOICES, DEFAULT_VOICE, TTS_DOTS, NOWPLAYING_URL, DUCK_PERCENT,
  LOGICAL_DAY_START_HOUR, LIGHTSD_URL, PREVIEW, SELFUPDATE, GALLERY_DIR, WHITEBOARD_DIR,
} from './config.js';

// ---------------------------------------------------------------------------
// Persona
// ---------------------------------------------------------------------------

// The logical day ends at 04:00, so 01:30 still belongs to the previous date.
function logicalNow(now = new Date()) {
  const shifted = new Date(now.getTime() - LOGICAL_DAY_START_HOUR * 3600 * 1000);
  const today = `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-${String(shifted.getDate()).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return { today, time };
}

function renderPersona(template, now = new Date()) {
  const { today, time } = logicalNow(now);
  const filled = template
    .replace(/\{\{OWNER_PROFILE\}\}/g, OWNER_PROFILE)
    .replace(/\{\{TODAY\}\}/g, today)
    .replace(/\{\{NOW\}\}/g, time)
    .replace(/\{\{TURN_CONTEXT\}\}/g, TURN_CONTEXT);

  // Fail loudly rather than shipping "{{FOO}}" to the model as instructions.
  const leftover = filled.match(/\{\{[A-Z_]+\}\}/g);
  if (leftover) {
    console.warn(
      `[kacey] WARNING: unsubstituted persona placeholders: ${[...new Set(leftover)].join(', ')}. ` +
        `Add them to renderPersona() in server.js or remove them from the persona file.`,
    );
  }
  return filled;
}

function loadPersona() {
  try {
    const text = readFileSync(PERSONA_PATH, 'utf8').trim();
    if (!text) throw new Error('persona file is empty');
    log(`persona loaded from ${PERSONA_PATH} (${text.length} chars)`);
    return text;
  } catch (err) {
    console.warn(
      `[kacey] WARNING: could not load persona from ${PERSONA_PATH} (${err.message}). ` +
        `Using the built-in default. Set KACEY_PERSONA_PATH to point at your own file.`,
    );
    return FALLBACK_PERSONA;
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const log = (...a) => console.log('[kacey]', ...a);

/** Strip the mcp__server__ prefix so the UI shows "memory_search". */
const shortToolName = (name) =>
  name?.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name;

/* What the user is told when a turn dies for a reason explainError() below does
   not recognise. The SDK's own wording is English diagnostics
   ("[ede_diagnostic] result_type=user stop_reason=tool_use") that means nothing
   to the person in the room, so it is never passed through; it goes to the log. */
const ERR_TURN = 'Něco se nepovedlo. Zkus to prosím znovu.';

/* Not a failure but a real loss of capability, so it is worth saying out loud —
   she will answer, just without knowing anything about you. */
const ERR_NO_MEMORY = 'Teď nemám přístup k paměti ani ke kalendáři.';

const AUTH_HINT =
  'Kacey není přihlášená ke Claude. Na serveru spusť `claude`, přihlas se a restartuj Kacey ' +
  '(nebo nastav ANTHROPIC_API_KEY).';

function isAuthError(err) {
  return err === 'authentication_failed' || err === 'oauth_org_not_allowed';
}

/* The text of an assistant error message — the SDK puts the real reason there
   ("API Error: 400 Claude Code 2.1.220 does not support this model; …") while
   `error` is often just 'unknown'. */
function errorText(msg) {
  return (msg.message?.content || [])
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join(' ').trim();
}

/**
 * What to tell the person when a turn fails, from the SDK's error code and
 * text. Shown as an alert, never spoken (protocol.js cancels speech on
 * `error`), so it can name the cause and what to do about it. Anything not
 * recognised stays the plain sentence, plus a pointer to the log, which always
 * gets the full detail.
 */
function explainError(code, text = '') {
  const t = String(text);
  if (isAuthError(code) || /not authenticated|invalid.*(api key|token)|API Error: 401/i.test(t)) return AUTH_HINT;
  if (/does not support this model|or newer is required/i.test(t)) {
    const need = /version ([\d.]+) or newer/i.exec(t);
    return `Model ${MODEL} potřebuje novější Claude Agent SDK${need ? ` (Claude Code ${need[1]}+)` : ''}. ` +
      'Na serveru spusť `npm install` a restartuj Kacey, nebo nastav KACEY_MODEL na starší model.';
  }
  if (code === 'model_not_found' || /model.{0,40}(not found|not_found|does not exist)/i.test(t)) {
    return `Model „${MODEL}“ API nezná. Zkontroluj KACEY_MODEL v nastavení serveru.`;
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

// ---------------------------------------------------------------------------
// One WebSocket connection == one Kacey session
// ---------------------------------------------------------------------------

class KaceySession {
  /**
   * `embed`: a page shown inside the comparison (selfupdate.js) — its Claude
   * session starts only if someone actually writes to it, so two framed copies
   * of the app do not spawn two idle sessions. `resume`: a conversation from
   * the history, picked up where it ended.
   */
  constructor(ws, persona, { embed = false, resume = null } = {}) {
    this.ws = ws;
    this.embed = embed;
    this.resume = resume;
    this.started = false;
    // Rendered per connection, so {{TODAY}}/{{NOW}} are when it opened. A
    // session open across 04:00 keeps that date here; every turn carries the
    // current one (due.js turnClock, below), which is the one she goes by.
    this.persona = renderPersona(persona);
    this.sessionId = null;

    // Streaming-input plumbing: user turns are queued here and handed to the SDK
    // by the async generator below.
    this.pending = [];
    this.wake = null;
    this.closed = false;

    // Maps tool_use_id -> short tool name, so we can pair a tool_result back to
    // the tool that produced it and emit { phase: 'end' }.
    this.toolNames = new Map();

    // WebSearch / WebFetch calls by tool_use_id, with their input: the query or
    // the address, which the page shows under the answer (web.js).
    this.web = webTracker(WEB_TOOLS);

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
    this.pageBoard = null;
  }

  send(frame) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(frame));
  }

  /**
   * Queue a user turn for the live SDK session.
   *
   * `images` are base64 blocks from the composer's attachments. A turn with
   * images sends an array of content blocks instead of a plain string — the
   * text still carries the nudge below, because it has to be the LAST thing
   * the model reads and blocks are read in order.
   */
  /* The board on the owner's screen, so "dej to sem" needs no question. */
  boardNote() {
    const id = this.pageBoard?.id;
    const b = id ? whiteboard.get(id) : null;
    if (!b) return '';
    return ` Pán má na obrazovce otevřený whiteboard „${b.name}“ (${b.id}, ${b.doc.items.length} objektů)` +
      (this.pageBoard.selected?.length ? `, vybráno ${this.pageBoard.selected.length}` : '') +
      ' — „tady“, „na plochu“ a „tohle“ myslí ten; přečti ho přes app_whiteboard_read.';
  }

  pushUserMessage(text, images) {
    // Two rules keep slipping despite being in the persona, because the system
    // prompt sits far back in context while the model's tool-use reflex fires
    // right here: it opens with an English "I'll check your calendar." and it
    // refers to itself in masculine. Restating them on the turn itself puts
    // them in the most recent context, where they actually hold.
    // Kept short so it cannot crowd out what the user actually said.
    // The date rides along too: the persona's {{TODAY}} is from when the
    // session opened, and a phone keeps one open for days.
    const nudge =
      '\n\n[systémová poznámka: ' + turnClock(new Date(), LOGICAL_DAY_START_HOUR) + ' Veškerý text česky — včetně úvodní věty před ' +
      'použitím nástroje. O sobě mluv v ženském rodě (ráda, podívala jsem se). ' +
      'Anglicky jen tehdy, když uživatel píše anglicky.' + this.boardNote() + ']';

    const list = Array.isArray(images) ? images : [];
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
    if (this.wake) {
      const w = this.wake;
      this.wake = null;
      w();
    }
  }

  async *userMessageStream() {
    while (!this.closed) {
      if (this.pending.length === 0) {
        await new Promise((resolve) => {
          this.wake = resolve;
        });
        continue;
      }
      yield this.pending.shift();
    }
  }

  start() {
    this.started = true;
    this.query = query({
      prompt: this.userMessageStream(),
      options: {
        model: MODEL,
        effort: EFFORT,
        ...(this.resume ? { resume: this.resume } : {}),

        // The persona replaces the Claude Code system prompt entirely — we do not
        // want coding-agent instructions in a voice assistant.
        systemPrompt: this.persona,

        // SDK isolation: do not load settings.json / CLAUDE.md from disk. Kacey's
        // behaviour comes from persona/kacey.md alone.
        settingSources: [],

        /* klaus-memory (a subprocess) plus Kacey's own app tools, which run in
           THIS process — see app-tools.js. One server object per session so a
           restart cannot leave a stale instance behind. */
        mcpServers: {
          ...MCP_SERVERS,
          [APP_SERVER_NAME]: makeAppServer({
            sessionId: () => this.sessionId,
            images: () => this.lastImages,
            board: () => this.pageBoard,
            send: (frame) => this.send(frame),
          }),
        },

        // Use ONLY the server above. Without this, the SDK also auto-fetches the
        // account's claude.ai cloud connectors — Gmail, Google Calendar, Slack,
        // Notion and a dozen more turned up in Kacey's session. settingSources: []
        // does not stop them (they are not a settings source), and 15 servers
        // racing at startup is also what made klaus-memory time out.
        strictMcpConfig: true,

        // No built-in tools but the read-only web (config.js WEB_TOOLS); the
        // rest are the allow-listed MCP tools.
        tools: WEB_TOOLS.filter((t) => appstate.toolAllowed(t)),
        // Filtered through the controller's switches, so denying a tool there
        // actually removes it from the session rather than only dimming a chip.
        allowedTools: [...ALLOWED_TOOLS, ...APP_TOOL_NAMES].filter((t) => appstate.toolAllowed(t)),
        // A web tool switched off in the Controller is not only left out of
        // `tools` but refused outright.
        disallowedTools: [...CHAT_DISALLOWED_TOOLS, ...WEB_TOOLS.filter((t) => !appstate.toolAllowed(t))],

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
          if (line) log('cli/mcp stderr:', line.slice(0, 500));
        },
      },
    });

    this.pump();
  }

  async pump() {
    try {
      for await (const msg of this.query) {
        this.handle(msg);
      }
    } catch (err) {
      if (this.closed) return;
      log('session error:', err?.message || err);
      this.send({ type: 'error', message: explainError(null, err?.message) });
      this.send({ type: 'done' });
      this.turnActive = false;
    }
  }

  handle(msg) {
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.sessionId = msg.session_id;
          this.send({ type: 'session', sessionId: msg.session_id, resumed: !!this.resume });
          if (this.firstText && !this.embed && !PREVIEW) chats.touch(msg.session_id, this.firstText);
          this.firstText = null;

          const servers = msg.mcp_servers || [];
          log(
            `session ${msg.session_id} ready | model=${msg.model} | ` +
              `mcp=${servers.map((s) => `${s.name}:${s.status}`).join(', ') || 'none'} | ` +
              `tools=${(msg.tools || []).length}`,
          );
          for (const s of servers) {
            if (s.status !== 'connected') {
              log(`WARNING: memory server "${s.name}" is ${s.status} — no memory this session.`);
              this.send({ type: 'error', message: ERR_NO_MEMORY });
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
          // The code is often just 'unknown'; the reason is in the text. Both
          // go to the log, and explainError() turns them into something the
          // person can act on.
          const text = errorText(msg);
          log(`assistant error: ${msg.error}${text ? ` — ${text}` : ''}`);
          this.errorShown = true;
          this.send({ type: 'error', message: explainError(msg.error, text) });
          return;
        }

        for (const block of msg.message?.content ?? []) {
          if (block.type === 'tool_use') {
            const short = shortToolName(block.name);
            this.toolNames.set(block.id, short);
            this.web.use(block);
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
            const frame = this.web.result(block, content.length === 1 ? msg.tool_use_result : null);
            if (frame) this.send(frame);
            const name = this.toolNames.get(block.tool_use_id);
            if (name) {
              this.toolNames.delete(block.tool_use_id);
              this.send({ type: 'tool', name, phase: 'end' });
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
            log(`turn cancelled by the user (${detail})`);
          } else {
            log(`turn failed: ${detail}`);
            // Once per turn: an assistant error before this already said why.
            if (!this.errorShown) this.send({ type: 'error', message: explainError(null, detail) });
          }
        }
        for (const denial of msg.permission_denials || []) {
          log('permission denied:', denial.tool_name);
        }
        // Close any tool that never reported a result (e.g. interrupted).
        for (const [, name] of this.toolNames) {
          this.send({ type: 'tool', name, phase: 'end' });
        }
        this.toolNames.clear();
        this.web.clear();

        this.turnActive = false;
        this.interrupted = false;
        this.send({ type: 'done' });
        return;
      }

      default:
        // Everything else (status, thinking-token counters, hooks, task events…)
        // is deliberately not forwarded: `delta` must stay clean speech.
        return;
    }
  }

  onUserMessage(text, images) {
    if (!this.started) this.start();
    if (this.sessionId && !this.embed && !PREVIEW) chats.touch(this.sessionId, text);
    else this.firstText = this.firstText || text;
    this.turnActive = true;
    this.errorShown = false;
    this.interrupted = false;
    this.send({ type: 'thinking' });
    if (Array.isArray(images) && images.length) this.lastImages = images;
    this.pushUserMessage(text, images);
  }

  async onInterrupt() {
    if (!this.turnActive) return;
    this.interrupted = true;
    try {
      await this.query?.interrupt();
      log('turn interrupted');
    } catch (err) {
      log('interrupt failed:', err?.message || err);
      // Make sure the UI is never left spinning.
      if (this.turnActive) {
        this.turnActive = false;
        this.send({ type: 'done' });
      }
    }
  }

  dispose() {
    this.closed = true;
    if (this.wake) {
      const w = this.wake;
      this.wake = null;
      w();
    }
    try {
      this.query?.close?.();
    } catch {
      /* already gone */
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket
// ---------------------------------------------------------------------------

const persona = loadPersona();
const app = express();

/* ---------------------------------------------------------------------------
 * The conversation history (the chat's "Historie konverzací").
 *
 * The SDK keeps every session's transcript on disk; this keeps the list of the
 * ones that were chats with the owner (not night runs, not previews, not
 * framed copies), with a title from the first message. Resuming one is a new
 * socket with ?resume=<id>; its messages come from getSessionMessages().
 * ------------------------------------------------------------------------- */

const chats = {
  list() { return kvGet('chat.sessions', []); },
  touch(id, text) {
    if (!id || !text) return;
    const all = chats.list();
    const now = new Date().toISOString();
    let row = all.find((c) => c.id === id);
    if (!row) { row = { id, started_at: now, title: '', count: 0 }; all.push(row); }
    if (!row.title) row.title = String(text).replace(/\s+/g, ' ').trim().slice(0, 80);
    row.count += 2;              // the question and its answer
    row.updated_at = now;
    all.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    kvSet('chat.sessions', all.slice(0, 200));
  },
  has(id) { return chats.list().some((c) => c.id === id); },
};

const NUDGE_START = '\n\n[systémová poznámka';

/** A stored session as the transcript shows it: user and Kacey text, and
 *  after an answer that went to the web its sources ({ role: 'web', frames },
 *  the same `web` frames the live turn sent — web.js). */
function transcriptOf(messages) {
  const out = [];
  const web = webOfTranscript(messages, WEB_TOOLS);
  let turn = -1;
  const sources = () => { if (turn >= 0 && web[turn]?.length) out.push({ role: 'web', frames: web[turn] }); };
  for (const m of messages) {
    if (m.parent_tool_use_id) continue;
    const content = m.message?.content;
    if (m.type === 'user') {
      if (!isTurnStart(m)) continue;
      sources(); turn++;
      if (typeof content === 'string') out.push({ role: 'user', text: content.split(NUDGE_START)[0] });
      else {
        const text = content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').split(NUDGE_START)[0];
        const imgs = content.filter((b) => b.type === 'image').length;
        out.push({ role: 'user', text: text + (imgs ? ` [${imgs === 1 ? '1 obrázek' : `${imgs} obrázky`}]` : '') });
      }
    } else if (m.type === 'assistant' && Array.isArray(content)) {
      const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
      if (text) out.push({ role: 'assistant', text });
    }
  }
  sources();
  return out;
}

app.get('/api/chat/sessions', (_req, res) => {
  const marked = new Set(selfupdate.sessionsWithUpgrade());
  res.json({ sessions: chats.list().slice(0, 60).map((c) => ({ ...c, upgrade: marked.has(c.id) })) });
});

app.get('/api/chat/sessions/:id', async (req, res) => {
  if (!chats.has(req.params.id)) return res.status(404).json({ error: 'Taková konverzace není.' });
  try {
    const messages = await getSessionMessages(req.params.id, { dir: process.cwd() });
    res.json({ id: req.params.id, messages: transcriptOf(messages) });
  } catch (err) {
    log(`session ${req.params.id} not read: ${err.message}`);
    res.status(500).json({ error: 'Konverzaci se nepodařilo načíst.' });
  }
});

/* ---------------------------------------------------------------------------
 * Improving the app from the chat (selfupdate.js). The page drives the job
 * through these; every change comes back to all pages as an `upgrade` frame.
 * ------------------------------------------------------------------------- */

function upgradeRoute(fn) {
  return async (req, res) => {
    if (!SELFUPDATE) return res.status(404).json({ error: 'Vylepšování aplikace je vypnuté.' });
    try {
      const out = await fn(req.body || {});
      res.json({ ok: true, ...(out || {}), ...selfupdate.snapshot() });
    } catch (err) {
      if (!err.status) log(`upgrade: ${err.message}`);
      res.status(err.status || 500).json({ error: err.message });
    }
  };
}

app.get('/api/upgrade', (_req, res) => res.json(selfupdate.snapshot()));
const upJson = express.json({ limit: '32kb' });
app.post('/api/upgrade/start', upJson, upgradeRoute((b) => selfupdate.start({ answers: b.answers, note: b.note })));
app.post('/api/upgrade/cancel', upJson, upgradeRoute(() => selfupdate.cancel()));
app.post('/api/upgrade/refine', upJson, upgradeRoute((b) => selfupdate.refine({ text: b.text })));
app.post('/api/upgrade/restore', upJson, upgradeRoute(() => selfupdate.restorePrev()));
app.post('/api/upgrade/rev', upJson, upgradeRoute((b) => selfupdate.viewRev(Number(b.n))));
app.post('/api/upgrade/approve', upJson, upgradeRoute(() => selfupdate.approve()));
app.post('/api/upgrade/discard', upJson, upgradeRoute((b) => selfupdate.discard({ keep: b.keep === true })));
app.post('/api/upgrade/switch', upJson, upgradeRoute(() => selfupdate.switchNow()));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: VERSION, model: MODEL, effort: EFFORT, mcpServers: Object.keys(MCP_SERVERS), preview: PREVIEW });
});

/* The night routine's state — sleep, screen, lightsd, the last and next run
   (docs/DREAM.md). The controller readout reads this; open pages also get it
   pushed as `night_state` whenever it changes. */
app.get('/api/night', (_req, res) => {
  res.json(nightState());
});

/* A night run by hand, for testing (docs/DREAM.md §10). NOT a tool: no
   session's allow-list has it, because a run spends cloud calls, rewrites
   the brief and can add a batch of tasks — not something a misheard sentence
   should do. `wait: true` answers when the run has finished; otherwise it
   answers at once and the result is in /api/night/runs. */
app.post('/api/night/run', express.json({ limit: '4kb' }), async (req, res) => {
  const body = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : undefined;
  const promise = startNight_run('manual', new Date(), { force: !!body.force, date });
  if (!promise) return res.status(409).json({ error: 'běh nelze spustit' });
  if (!body.wait) return res.status(202).json({ ok: true, started: true, date: date || null });
  const run = await promise;
  if (!run) return res.status(409).json({ error: 'běh pro tento den už proběhl nebo právě běží (force: true ho spustí znovu)' });
  res.json({ ok: true, run });
});

/* "Zpět spát" in the night view (Claude Design 5c): the screen goes dark,
   the sleep state and the night run stay as they were. */
app.post('/api/night/back-to-sleep', (_req, res) => {
  res.json({ ok: true, sleep: backToSleep() });
});

app.get('/api/night/runs', (req, res) => {
  res.json({ runs: nightstore.recentRuns(Number(req.query.limit) || 10) });
});

/* The reasoning pass's proposals, reviewed one at a time (§11). */
app.get('/api/proposals', (req, res) => {
  const status = ['pending', 'accepted', 'rejected', 'edited', 'expired'].includes(req.query.status) ? req.query.status : undefined;
  res.json({ proposals: nightstore.listProposals({ status, limit: Number(req.query.limit) || 50 }) });
});

/* The learning loop (§13): kinds of proposal accepted three times, each
   with a rule draft built from the examples. Declined or made into a rule,
   a kind is not offered again. */
function closedKinds() { return kvGet('learning.closed_kinds', []) || []; }

app.get('/api/proposals/offers', (_req, res) => {
  const offers = ruleOffers(nightstore.recentDecisions(100), { closed: closedKinds() })
    .map((o) => ({ kind: o.kind, count: o.count, draft: draftRuleFromExamples(o.examples), labels: o.examples.map((e) => e.label) }));
  res.json({ offers });
});

app.post('/api/proposals/offers/:kind/close', express.json({ limit: '1kb' }), (req, res) => {
  const kind = String(req.params.kind || '');
  if (!/^[a-z0-9_]{3,40}$/.test(kind)) return res.status(400).json({ error: 'neplatný druh' });
  const closed = closedKinds();
  if (!closed.includes(kind)) closed.push(kind);
  kvSet('learning.closed_kinds', closed);
  log(`rule offer for "${kind}" closed (${req.body?.reason === 'ruled' ? 'made into a rule' : 'declined'})`);
  res.json({ ok: true });
});

app.post('/api/proposals/:id', express.json({ limit: '8kb' }), (req, res) => {
  try {
    const out = nightstore.decideProposal(req.params.id, req.body || {});
    morning.syncProposals();
    // Quiet: the owner did this, so no "změnila Kacey" toast — pages just reload.
    if (out.task) broadcast({ type: 'app_changed', section: 'tasks', quiet: true });
    broadcast({ type: 'app_changed', section: 'proposals' });
    pushNight();
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/voices', async (_req, res) => {
  let available = false;
  try {
    const r = await fetch(`${XTTS_URL}/health`, { signal: AbortSignal.timeout(3000) });
    available = r.ok && (await r.json()).ok === true;
  } catch {
    available = false;                       // XTTS not running — browser voice only
  }
  res.json({ voices: VOICES, defaultVoice: DEFAULT_VOICE, xtts: available });
});

/* ---------------------------------------------------------------------------
 * The application document — tasks, journal, routine, timers, settings.
 *
 * Everything the interface owns that klaus_memory does not. One document, read
 * whole and written section at a time. Stored in klaus_memory's SQLite file in
 * `kacey_`-prefixed tables — see db.js for why sharing the file is safe.
 * ------------------------------------------------------------------------- */

app.get('/api/app', (_req, res) => {
  // Seeding here rather than at boot: the controller should list the tools this
  // build actually exposes, including any added since the document was written.
  appstate.seedTools(ALLOWED_TOOLS);
  // deniedTools is read-only context, not part of the stored document: these
  // are refused by configuration and no switch in the UI can change that.
  res.json({ ...appstate.get(), deniedTools: CHAT_DISALLOWED_TOOLS });
});

app.put('/api/app/:section', express.json({ limit: '1mb' }), (req, res) => {
  const name = String(req.params.section || '');
  if (!appstate.SECTIONS.includes(name)) {
    return res.status(404).json({ error: `unknown section "${name}"` });
  }
  const value = req.body && Object.prototype.hasOwnProperty.call(req.body, 'value')
    ? req.body.value
    : req.body;
  if (value === undefined) return res.status(400).json({ error: 'nothing to store' });

  /* The task list is saved whole from the browser's copy, so it carries the
     revision that copy came from; a stale one is refused rather than allowed
     to delete what the night run added since (appstate.writeTasks). */
  const baseRev = name === 'tasks' && Number.isInteger(req.body?.base_rev) ? req.body.base_rev : undefined;
  try {
    const stored = appstate.setSection(name, value, { baseRev });
    res.json({ ok: true, section: name, value: stored, ...(name === 'tasks' ? { tasksRev: appstate.tasksRev() } : {}) });
  } catch (err) {
    if (err.code === 'CONFLICT') return res.status(409).json({ error: err.message, tasksRev: err.rev });
    res.status(400).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
 * The routine on concrete dates (routine-days.js): a day's divergences from
 * the default week, and the cemented history of finished days. The calendar's
 * buttons write through here; Kacey's app_routine_alter calls the same
 * alter(), and is the only one allowed to amend a cemented day.
 * ------------------------------------------------------------------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* Each date between from and to (at most 62), as everything should see it:
   cemented, live, or before the history began ('unrecorded'). */
app.get('/api/routine/days', (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || req.query.from || '');
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) return res.status(400).json({ error: 'from/to musí být YYYY-MM-DD' });
  try {
    routineDays.cementDue();
    const days = {};
    let n = 0;
    for (let d = from; d <= to && n < 62; d = addDays(d, 1), n++) days[d] = routineDays.dayView(d);
    res.json({ today: routineDays.today(), since: routineDays.historySince(), days });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/routine/alter', express.json({ limit: '16kb' }), (req, res) => {
  try {
    const out = routineDays.alter(req.body || {}, { origin: 'user' });
    // The owner's own tap: other pages reload, nobody gets a "Kacey changed it" toast.
    broadcast({ type: 'app_changed', section: 'routine_days', quiet: true });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
 * The night routine's rules (docs/DREAM.md §8) — for the rules editor. Kacey
 * edits the same rows through her rules_* tools; both paths validate with the
 * one zod schema in rules.js, and both broadcast app_changed { section:
 * 'rules' } so every open page reloads them.
 * ------------------------------------------------------------------------- */

function rulesPayload() {
  return { rulesets: nightstore.listRulesets() };
}

function rulesRoute(fn) {
  return (req, res) => {
    try {
      const out = fn(req);
      broadcast({ type: 'app_changed', section: 'rules' });
      res.json({ ok: true, ...out, ...rulesPayload() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  };
}

app.get('/api/rules', (_req, res) => {
  res.json(rulesPayload());
});

app.put('/api/rules/sets/:id', express.json({ limit: '32kb' }), rulesRoute((req) => {
  const id = req.params.id === 'new' ? undefined : req.params.id;
  return { ruleset: nightstore.upsertRuleset({ ...(req.body || {}), id }) };
}));

app.delete('/api/rules/sets/:id', rulesRoute((req) => ({ deleted: nightstore.deleteRuleset(req.params.id) })));

app.put('/api/rules/:id', express.json({ limit: '64kb' }), rulesRoute((req) => {
  const id = req.params.id === 'new' ? undefined : req.params.id;
  return { rule: nightstore.upsertRule({ ...(req.body || {}), id }).rule };
}));

app.delete('/api/rules/:id', rulesRoute((req) => ({ deleted: nightstore.deleteRule(req.params.id) })));

/* What a rule — saved, or a draft from the editor — would create over the
   next `days` (default 7). The same previewRules() the night run executes. */
app.post('/api/rules/preview', express.json({ limit: '64kb' }), (req, res) => {
  const body = req.body || {};
  const days = Math.min(31, Math.max(1, Number(body.days) || 7));
  let rules;
  if (body.rule_id) {
    const rule = nightstore.getRule(body.rule_id);
    if (!rule) return res.status(404).json({ error: 'pravidlo neexistuje' });
    rules = [rule];
  } else if (body.rule) {
    const parsed = RuleSchema.safeParse({ name: 'Návrh', ...body.rule });
    if (!parsed.success) return res.status(400).json({ error: explainIssues(parsed.error) });
    rules = [{ id: body.rule.id || 'draft', ...parsed.data }];
  }
  try {
    const from = new Date();
    // withSkipped: the editor also shows what `starts_before` turned away (never a task).
    res.json({ items: nightstore.previewWindow({ from, to: new Date(from.getTime() + days * 86400000), now: from, rules, withSkipped: true }) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
 * Morning mode (docs/DREAM.md §12) and the night's timeline.
 * ------------------------------------------------------------------------- */

app.get('/api/morning', (_req, res) => {
  const hist = morning.morningHistory();
  const recent = Object.fromEntries(Object.keys(hist).sort().slice(-14).map((k) => [k, hist[k]]));
  res.json({ morning: morning.morningState(), history: recent });
});

app.post('/api/morning/tick', express.json({ limit: '2kb' }), (req, res) => {
  try {
    res.json({ ok: true, morning: morning.tick(String(req.body?.key || ''), !!req.body?.done) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* The morning screen's checklist editor: today's items in their new order. */
app.post('/api/morning/today', express.json({ limit: '16kb' }), (req, res) => {
  try {
    res.json({ ok: true, morning: morning.editToday(req.body?.items) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* "Přehrát brief teď": start the morning by hand — no lid check, no clock. */
app.post('/api/morning/start', async (_req, res) => {
  res.json({ ok: true, morning: await morning.startMorning(new Date(), { manual: true }) });
});

/* "Zpět do klidu": the screen goes dark now. */
app.post('/api/morning/idle', (_req, res) => {
  res.json({ ok: true, morning: morning.idle() });
});

/* Everything the Brief view's night timeline draws, for the night that plans `date`. */
app.get('/api/night/cycle', (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : targetDate(new Date());
  const rec = morning.morningState();
  const seen = kvGet('lightsd.last', null) || {};
  res.json({
    date,
    log: nightLog(date),
    run: runSummary(nightstore.getRun(date)),
    morning: rec && rec.logical_date === date ? rec : (morning.morningHistory()[date] || null),
    wake_at: seen.wake_at || null,
    morning_peak_at: seen.morning_peak_at || null,
    settings: nightSettings(),
  });
});

/* The sunrise's −15 / +15 in the Brief view: move lightsd's "morning" routine
   on every lamp. lightsd stays ignorant of Kacey — this is an ordinary client
   of its schedule API, the same call its own page makes. */
app.post('/api/night/sunrise', express.json({ limit: '1kb' }), async (req, res) => {
  const minutes = Math.round(Number(req.body?.minutes));
  if (!Number.isFinite(minutes) || !minutes || Math.abs(minutes) > 180) return res.status(400).json({ error: 'minutes: ±1…180' });
  try {
    const list = await fetch(`${LIGHTSD_URL}/api/lights`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    let moved = 0;
    for (const l of list.lights || []) {
      const r = await fetch(`${LIGHTSD_URL}/api/lights/${encodeURIComponent(l.id)}/schedule/shift`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group: 'morning', minutes }), signal: AbortSignal.timeout(5000),
      });
      if (r.ok) moved++;
    }
    if (!moved) return res.status(409).json({ error: 'žádná lampa nemá ranní rutinu (skupinu "morning")' });
    const status = await fetch(`${LIGHTSD_URL}/api/status`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => ({}));
    log(`sunrise moved ${minutes > 0 ? '+' : ''}${minutes} min on ${moved} lamp(s)`);
    res.json({ ok: true, moved, wake_at: status.wake_at || null, morning_peak_at: status.morning_peak_at || null });
  } catch (err) {
    res.status(502).json({ error: `lightsd neodpovídá (${err.message})` });
  }
});

/* How many events each calendar source holds, all time — the Controller's
   "čte se z klaus_memory · 41 událostí". Read only, like /api/calendar. */
app.get('/api/calendar/sources', async (_req, res) => {
  let db;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(KLAUS_DB, { readOnly: true });
    const rows = db.prepare('SELECT source, COUNT(*) AS n FROM calendar_event GROUP BY source').all();
    res.json({ sources: rows.map((r) => ({ source: r.source, count: Number(r.n) || 0 })) });
  } catch (err) {
    res.status(503).json({ error: `Kalendář nelze otevřít: ${err.message}` });
  } finally {
    try { db && db.close(); } catch { /* already closed */ }
  }
});

/* The header's lights chip: what the room light shows right now, read from
   lightsd's status. Read only — the chip opens the Lights view to change it. */
app.get('/api/lights/state', async (_req, res) => {
  try {
    const status = await fetch(`${LIGHTSD_URL}/api/status`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json());
    const lamp = (status.lights || [])[0];
    const out = lamp && lamp.output;
    if (!out) return res.json({ ok: true, on: false, known: false });
    const color = out.color || {};
    res.json({
      ok: true, known: true, on: !!out.on, name: lamp.name || lamp.id,
      brightness: Math.round(Number(color.brightness) || 0), mode: color.mode || null, css: color.css || null,
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: `lightsd neodpovídá (${err.message})` });
  }
});

/* ---------------------------------------------------------------------------
 * Internal calendar — READ ONLY.
 *
 * The calendar is klaus_memory's own: table `calendar_event`, written by Kacey
 * through the calendar_create MCP tool. Editing stays in the conversation for
 * now, so this endpoint only reads.
 *
 * Read straight from SQLite with node:sqlite rather than standing up
 * klaus_memory's HTTP API on 8010: one less process to keep alive, and the MCP
 * server already owns the write path. Opened read-only, per request, so we never
 * hold a lock and always see Kacey's latest writes.
 *
 * Day boundaries follow klaus_memory's logical day, which ends at 04:00 — an
 * event at 01:30 belongs to the previous date, same rule the persona uses.
 * ------------------------------------------------------------------------- */

/** Every 'YYYY-MM' from a to b inclusive. Capped: a corrupt far-future row must
    not turn into an unbounded loop. */
function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [ey, em] = b.split('-').map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/* source_meta is free-form JSON written by whatever produced the event, so it is
   parsed defensively and only sent when it actually holds something. */
function parseSourceMeta(raw) {
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.keys(value).length ? value : null;
}

app.get('/api/calendar', async (req, res) => {
  // month=YYYY-MM shows one calendar month; omitted means the current one.
  const wantMonth = /^\d{4}-\d{2}$/.test(String(req.query.month || ''))
    ? String(req.query.month)
    : null;

  let db;
  try {
    // Dynamic import (this file is ESM, so there is no bare `require`), and lazy
    // so a Node build without node:sqlite still runs the rest of Kacey.
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(KLAUS_DB, { readOnly: true });
  } catch (err) {
    return res.status(503).json({ error: `Kalendář nelze otevřít: ${err.message}` });
  }

  try {
    const rows = db
      .prepare(
        `SELECT event_id, title, starts_at, ends_at, origin, sync_state,
                sensitivity, sync_error, source, source_meta, updated_at
           FROM calendar_event
          ORDER BY starts_at`,
      )
      .all();

    const today = logicalDayOf(new Date().toISOString());
    const month = wantMonth || today.slice(0, 7);
    // A preview shows sample invitations (calsync.js); the real app never has these.
    if (PREVIEW) {
      rows.push(...calsync.sampleRows(month));
      rows.sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
    }

    // Unsure events are Kacey's own flag (eventflags.js); klaus_memory has no column for it.
    let unsure = new Map();
    try { unsure = tentativeMap(); } catch (err) { log(`calendar: unsure flags unreadable (${err.message})`); }
    // The owner's answer to an invitation, from the last sync (calsync.js).
    let answers = new Map();
    try { answers = calsync.responseMap(); } catch (err) { log(`calendar: invitation answers unreadable (${err.message})`); }

    /* Resolve each event once to the range of days it covers. Ranges rather
       than a single bucket: an event that runs from July to August belongs on
       every day in between, and used to appear only on the day it started —
       which made a two-week holiday invisible in the month it mostly covers. */
    const spans = [];
    const byMonth = new Map();
    for (const r of rows) {
      const range = dayRangeOf(r);
      if (!range) continue;
      spans.push({ row: r, ...range });
      // A spanning event counts once in every month it touches.
      for (const m of monthsBetween(range.first.slice(0, 7), range.last.slice(0, 7))) {
        byMonth.set(m, (byMonth.get(m) || 0) + 1);
      }
    }

    // Every day of the requested month, so the view reads as a month even where
    // nothing is booked.
    const [y, mo] = month.split('-').map(Number);
    const dayCount = new Date(y, mo, 0).getDate();
    const days = [];
    for (let d = 1; d <= dayCount; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const events = [];
      for (const s of spans) {
        // 'YYYY-MM-DD' compares lexicographically the same as chronologically.
        if (date < s.first || date > s.last) continue;
        const count = dayIndex(s.last) - dayIndex(s.first) + 1;
        const index = dayIndex(date) - dayIndex(s.first) + 1;
        const meta = parseSourceMeta(s.row.source_meta);
        events.push({
          ...s.row,
          source_meta: meta,
          all_day: s.allDay,
          // needsAction · tentative · accepted · declined, or null: not an invitation.
          response: s.row.response || calsync.responseOf(s.row.event_id, meta, answers),
          tentative: unsure.has(s.row.event_id),
          tentative_note: unsure.get(s.row.event_id) || '',
          // Which slice of the event this day is, so the row can say so rather
          // than repeating the full time range on every day it covers.
          span: { index, count, first: index === 1, last: index === count },
        });
      }
      days.push({ date, events });
    }

    // Which months hold anything — so the UI can jump straight to a populated
    // month instead of the user clicking through empty ones.
    const monthsWithEvents = [...byMonth.entries()]
      .map(([m, count]) => ({ month: m, count }))
      .sort((a, b) => (a.month < b.month ? -1 : 1));

    /* The month's cemented routine days (routine-days.js). The lane draws a
       finished day from its frozen copy; live days it resolves itself from
       the app document's default week and overrides. */
    let routine = { since: null, days: {} };
    try {
      routineDays.cementDue();
      routine = { since: routineDays.historySince(), days: routineDays.snapshots(`${month}-01`, `${month}-31`) };
    } catch (err) { log(`calendar: routine history unreadable (${err.message})`); }

    res.json({
      today,
      month,
      monthEvents: byMonth.get(month) || 0,
      total: rows.length,
      monthsWithEvents,
      days,
      routine,
      sync: (() => { try { return calsync.syncState(); } catch { return null; } })(),
    });
  } catch (err) {
    log(`calendar read failed: ${err.message}`);
    res.status(500).json({ error: err.message });
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
});

/* ---------------------------------------------------------------------------
 * Calendar writes.
 *
 * Reads go straight to SQLite (above); writes must NOT, because klaus_memory
 * owns real logic here — it recomputes conflicts, stamps updated_at, and pushes
 * through to the external calendar backend. So each write runs
 * tools/calendar_write.py, which drives MemoryService properly.
 *
 * A short-lived process per write rather than another daemon: writes are
 * user-initiated and rare, and a dead daemon fails silently (which this project
 * has already been bitten by).
 * ------------------------------------------------------------------------- */

const EVENT_ID_RE = /^ev_[A-Za-z0-9_-]{4,64}$/;

function calendarWrite(payload) {
  return new Promise((resolve) => {
    const child = spawn(
      PYTHON_BIN,
      // Same two flags as the MCP server: without them a write to an external
      // event fails with "neznámý kalendářní zdroj 'osobní'".
      [
        path.join(HERE, 'tools', 'calendar_write.py'), '--db', KLAUS_DB,
        ...(existsSync(KLAUS_CALENDARS) ? ['--calendars', KLAUS_CALENDARS] : []),
        ...(existsSync(KLAUS_ENV_FILE) ? ['--env', KLAUS_ENV_FILE] : []),
      ],
      {
        env: { ...process.env, PYTHONPATH: KLAUS_MEMORY_PYTHONPATH, PYTHONIOENCODING: 'utf-8' },
      },
    );

    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 30000);

    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `nelze spustit python: ${e.message}` });
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        resolve({ ok: false, error: (err || out || 'zápis selhal').trim().slice(0, 300) });
      }
    });

    child.stdin.end(JSON.stringify(payload), 'utf8');
  });
}

app.post('/api/calendar/:id/update', express.json({ limit: '32kb' }), async (req, res) => {
  const id = String(req.params.id || '');
  if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });

  const body = req.body || {};
  const payload = { action: 'update', event_id: id };
  for (const key of ['title', 'starts_at', 'sensitivity']) {
    if (typeof body[key] === 'string' && body[key].trim()) payload[key] = body[key].trim();
  }
  // ends_at is tri-state: absent = keep, null = clear the end time.
  if ('ends_at' in body) payload.ends_at = body.ends_at === null ? null : String(body.ends_at);
  if (Object.keys(payload).length <= 2) {
    return res.status(400).json({ error: 'nic ke změně' });
  }

  const r = await calendarWrite(payload);
  log(`calendar update ${id}: ${r.ok ? 'ok' : 'FAILED ' + r.error}`);
  res.status(r.ok ? 200 : 400).json(r);
});

app.post('/api/calendar/:id/delete', express.json({ limit: '4kb' }), async (req, res) => {
  const id = String(req.params.id || '');
  if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });

  const r = await calendarWrite({ action: 'delete', event_id: id });
  log(`calendar delete ${id}: ${r.ok ? 'ok' : 'FAILED ' + r.error}`);
  if (r.ok) { dropFlag(id); calsync.dropResponse(id); }
  res.status(r.ok ? 200 : 400).json(r);
});

/* Sync every calendar now — the calendar page's Synchronizovat (calsync.js).
   The night run does the same at its start. Answers when the sync is over;
   the `calendar_sync` frame tells every other open page. */
app.get('/api/calendar/sync', (_req, res) => {
  try { res.json(calsync.syncState()); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/calendar/sync', async (_req, res) => {
  try {
    const last = await calsync.runSync('user');
    res.status(last.ok ? 200 : 502).json({ ok: last.ok, last });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/* Unsure or settled. Kacey's own flag, so no klaus_memory process: the event
   in Google and TimeTree does not change. */
app.post('/api/calendar/:id/tentative', express.json({ limit: '4kb' }), (req, res) => {
  const id = String(req.params.id || '');
  if (!EVENT_ID_RE.test(id)) return res.status(400).json({ error: 'neplatné event_id' });
  try {
    const on = req.body?.tentative !== false;
    setTentative(id, on, typeof req.body?.note === 'string' ? req.body.note : '');
    log(`calendar ${id}: ${on ? 'unsure' : 'settled'}`);
    res.json({ ok: true, tentative: on });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

/* ---------------------------------------------------------------------------
 * The phone's notifications (notifications.js).
 *
 * The Android app's relay posts here: a copy of what the phone's notification
 * shade shows, never anything fetched from the apps' servers. Like the rest
 * of the API there is no token — the server is reachable only on loopback and
 * the tailnet (HOST in config.js).
 * ------------------------------------------------------------------------- */

app.post('/api/notify', express.json({ limit: '1mb' }), (req, res) => {
  let out;
  try {
    out = notifications.ingest(req.body);
  } catch (err) {
    const msg = err?.issues ? err.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : err.message;
    return res.status(400).json({ ok: false, error: msg });
  }
  if (out.fresh.length || out.removed) {
    /* Only what a page needs to decide whether to say something; it fetches
       the rows themselves. Sensitive text stays out of the frame. */
    broadcast({
      type: 'notifications',
      fresh: out.fresh.map((n) => ({
        id: n.notif_id, package: n.package, app: n.app_label, kind: n.kind,
        conversation: n.conversation, sender: n.sender, posted_at: n.posted_at,
        sensitive: n.sensitivity === 'local_only',
      })),
      removed: out.removed,
      unread: notifications.unreadCounts(),
    });
  }
  if (out.fresh.length) log(`notify: ${out.fresh.length} new (${[...new Set(out.fresh.map((n) => n.app_label))].join(', ')})`);
  /* Hlídač zpráv: a watcher that fired goes back to the phone in this very
     answer (the relay rings for it), and to every open page as a flash. */
  let alerts = [];
  try { alerts = watchers.check(out.fresh); } catch (err) { log(`watchers: ${err.message}`); }
  for (const a of alerts) {
    broadcast({ type: 'watch_hit', watcher: a.watcher });
    log(`watch: ${a.watcher.who} (${a.watcher.app}) fired`);
  }
  res.json({
    ok: true, stored: out.fresh.length, duplicate: out.duplicate, removed: out.removed,
    alerts: alerts.map(({ id, title, text }) => ({ id, title, text })),
  });
});

/* Hlídač zpráv (watchers.js): the list on its own screen, its switches, and
   the chat's Hlídat zprávy dialog that starts one. */
watchers.onEvent((ev) => broadcast({ type: 'watchers', ...ev }));

app.get('/api/watchers', (req, res) => {
  let seen = [];
  try { seen = notifications.apps(); } catch (err) { log(`watchers: ${err.message}`); }
  res.json({ ok: true, watchers: watchers.list(), apps: watchers.appChoices(seen) });
});

app.post('/api/watchers', express.json({ limit: '4kb' }), (req, res) => {
  const b = req.body || {};
  try {
    const app_ = watchers.resolveApp(typeof b.app === 'string' ? b.app : '', notifications.apps());
    if (!app_) return res.status(400).json({ ok: false, error: `Aplikaci „${b.app}“ z telefonu neznám.` });
    const w = watchers.add({ who: b.who, ...app_, origin: 'page' });
    res.json({ ok: true, watcher: w, watchers: watchers.list() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.patch('/api/watchers/:id', express.json({ limit: '1kb' }), (req, res) => {
  try {
    const w = watchers.setActive(req.params.id, req.body?.active === true);
    res.json({ ok: true, watcher: w, watchers: watchers.list() });
  } catch (err) {
    res.status(404).json({ ok: false, error: err.message });
  }
});

app.delete('/api/watchers/:id', (req, res) => {
  try {
    watchers.remove(req.params.id);
    res.json({ ok: true, watchers: watchers.list() });
  } catch (err) {
    res.status(404).json({ ok: false, error: err.message });
  }
});

const isoOrNull = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

app.get('/api/notifications', (req, res) => {
  res.json({
    notifications: notifications.list({
      package: typeof req.query.package === 'string' ? req.query.package : undefined,
      kind: ['message', 'notification'].includes(req.query.kind) ? req.query.kind : undefined,
      unread: req.query.unread === '1' || req.query.unread === 'true',
      since: isoOrNull(req.query.since),
      before: isoOrNull(req.query.before),
      limit: Number(req.query.limit) || 100,
    }),
    unread: notifications.unreadCounts(),
  });
});

app.get('/api/notifications/apps', (req, res) => {
  res.json({ apps: notifications.apps({ since: isoOrNull(req.query.since) }), unread: notifications.unreadCounts() });
});

/* The Instagram DM window: threads, then one thread. `package` is there so
   another messaging app can get the same window later. */
app.get('/api/notifications/threads', (req, res) => {
  const pkg = typeof req.query.package === 'string' ? req.query.package : notifications.INSTAGRAM;
  res.json({ package: pkg, threads: notifications.threads(pkg, { limit: Number(req.query.limit) || 60 }) });
});

app.get('/api/notifications/thread', (req, res) => {
  const pkg = typeof req.query.package === 'string' ? req.query.package : notifications.INSTAGRAM;
  const conversation = typeof req.query.conversation === 'string' ? req.query.conversation : '';
  if (!conversation) return res.status(400).json({ error: 'chybí conversation' });
  res.json({ package: pkg, conversation, messages: notifications.thread(pkg, conversation, { limit: Number(req.query.limit) || 200 }) });
});

app.post('/api/notifications/read', express.json({ limit: '64kb' }), (req, res) => {
  const b = req.body || {};
  const changed = notifications.markRead({
    ids: Array.isArray(b.ids) ? b.ids : undefined,
    package: typeof b.package === 'string' ? b.package : undefined,
    conversation: typeof b.conversation === 'string' ? b.conversation : undefined,
    all: b.all === true,
  });
  const unread = notifications.unreadCounts();
  // Every other open page clears the same badges.
  if (changed) broadcast({ type: 'notifications', fresh: [], removed: 0, unread });
  res.json({ ok: true, changed, unread });
});

/* A model-written summary of what is unread: everything, or the Instagram
   DMs. One call per distinct set of unread rows (cached in notifications.js);
   two pages asking at once share it. */
const summaryRunner = makeSdkRunner({ timeoutMs: 120000 });
const summariesInFlight = new Map();
app.post('/api/notifications/summary', express.json({ limit: '1kb' }), async (req, res) => {
  const scope = req.body?.scope === 'dm' ? 'dm' : 'all';
  const force = req.body?.force === true;
  try {
    if (!summariesInFlight.has(scope)) {
      summariesInFlight.set(scope, notifications.summarize({ scope, force, runner: summaryRunner })
        .finally(() => summariesInFlight.delete(scope)));
    }
    res.json({ ok: true, ...(await summariesInFlight.get(scope)) });
  } catch (err) {
    log(`notification summary failed: ${err?.message || err}`);
    res.status(502).json({ ok: false, error: explainError(null, err?.message) });
  }
});

/* ---------------------------------------------------------------------------
 * The photo gallery (gallery.js). The Galerie screen uploads here; the chat's
 * app_gallery_save writes through the same module. Every change goes out as a
 * `gallery` frame, so an open grid fills in as descriptions land.
 * ------------------------------------------------------------------------- */

gallery.onEvent((ev) => broadcast({ type: 'gallery', ...ev }));

const galleryImage = (v) => (v && typeof v === 'object' && typeof v.data === 'string'
  && /^[A-Za-z0-9+/]+={0,2}$/.test(v.data) ? { media_type: String(v.media_type || ''), data: v.data } : null);

app.get('/api/gallery', async (req, res) => {
  try {
    res.json({ ok: true, ...(await gallery.list({ q: String(req.query.q || '').slice(0, 300), tag: String(req.query.tag || '').slice(0, 60) })) });
  } catch (err) {
    log(`gallery list failed: ${err?.message || err}`);
    res.status(500).json({ ok: false, error: 'Galerii se nepodařilo načíst.' });
  }
});

app.post('/api/gallery', express.json({ limit: '40mb' }), async (req, res) => {
  const b = req.body || {};
  try {
    const photo = await gallery.save({
      image: galleryImage(b.image), thumb: galleryImage(b.thumb), small: galleryImage(b.small),
      name: typeof b.name === 'string' ? b.name : '', width: b.width, height: b.height,
      taken_at: typeof b.taken_at === 'string' ? b.taken_at : undefined, source: 'gallery',
    });
    res.json({ ok: true, photo });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'Fotku se nepodařilo uložit.' });
  }
});

app.post('/api/gallery/:id/retry', (req, res) => {
  try { res.json({ ok: true, photo: gallery.retry(req.params.id) }); } catch (err) { res.status(404).json({ ok: false, error: err.message }); }
});

app.delete('/api/gallery/:id', (req, res) => {
  if (gallery.remove(req.params.id)) res.json({ ok: true, deleted: true });
  else res.status(404).json({ ok: false, error: 'Taková fotka není — možná už je smazaná.' });
});

app.use('/gallery-files', express.static(GALLERY_DIR, { maxAge: '30d', immutable: true, fallthrough: false }));

/* ---------------------------------------------------------------------------
 * Whiteboards (whiteboard.js). The Whiteboard screen saves the whole document
 * here, debounced, with the revision it started from; Kacey's tools write
 * through the same module. Every change goes out as a `whiteboard` frame.
 * ------------------------------------------------------------------------- */

whiteboard.onEvent((ev) => broadcast({ type: 'whiteboard', ...ev }));

/* What the page says it has open, cleaned: the id, the part of the board on
   screen, what is selected. Anything else is dropped. */
function pageBoardOf(v) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^b[a-z0-9]{4,40}$/.test(v.id)) return null;
  const view = v.view && typeof v.view === 'object' && ['x', 'y', 'w', 'h', 'z'].every((k) => Number.isFinite(v.view[k]))
    ? { x: v.view.x, y: v.view.y, w: v.view.w, h: v.view.h, z: v.view.z } : null;
  const selected = Array.isArray(v.selected) ? v.selected.filter((s) => typeof s === 'string').slice(0, 50).map((s) => s.slice(0, 40)) : [];
  return { id: v.id, view, selected };
}

const boardError = (res, err, status = 400) => res.status(status).json({ ok: false, error: err?.message || 'Whiteboard se nepodařilo uložit.' });

app.get('/api/whiteboards', (req, res) => {
  try { res.json({ ok: true, boards: whiteboard.list() }); } catch (err) { log(`whiteboards list failed: ${err?.message || err}`); boardError(res, { message: 'Whiteboardy se nepodařilo načíst.' }, 500); }
});

app.post('/api/whiteboards', express.json({ limit: '4mb' }), (req, res) => {
  const b = req.body || {};
  try { res.json({ ok: true, board: whiteboard.create({ name: b.name, doc: b.doc }) }); } catch (err) { boardError(res, err); }
});

app.get('/api/whiteboards/:id', (req, res) => {
  const b = whiteboard.get(req.params.id);
  if (b) res.json({ ok: true, board: b });
  else res.status(404).json({ ok: false, error: 'Takový whiteboard není — možná je smazaný.' });
});

app.put('/api/whiteboards/:id', express.json({ limit: '4mb' }), (req, res) => {
  const b = req.body || {};
  try {
    res.json({ ok: true, board: whiteboard.save(req.params.id, b.doc, { rev: b.rev, by: 'page', origin: String(b.origin || '').slice(0, 40) }) });
  } catch (err) {
    if (err instanceof whiteboard.Conflict) res.status(409).json({ ok: false, conflict: true, board: err.board, error: err.message });
    else boardError(res, err, 404);
  }
});

app.patch('/api/whiteboards/:id', express.json({ limit: '4kb' }), (req, res) => {
  try { res.json({ ok: true, board: whiteboard.summary(whiteboard.rename(req.params.id, req.body?.name)) }); } catch (err) { boardError(res, err); }
});

app.post('/api/whiteboards/:id/duplicate', express.json({ limit: '4kb' }), (req, res) => {
  try { res.json({ ok: true, board: whiteboard.duplicate(req.params.id, req.body?.name) }); } catch (err) { boardError(res, err, 404); }
});

app.delete('/api/whiteboards/:id', (req, res) => {
  if (whiteboard.remove(req.params.id)) res.json({ ok: true });
  else res.status(404).json({ ok: false, error: 'Takový whiteboard není — možná už je smazaný.' });
});

app.post('/api/whiteboards/:id/restore', (req, res) => {
  try { res.json({ ok: true, board: whiteboard.restore(req.params.id) }); } catch (err) { boardError(res, err, 404); }
});

app.post('/api/whiteboard-files', express.json({ limit: '40mb' }), (req, res) => {
  const b = req.body || {};
  try { res.json({ ok: true, file: whiteboard.saveFile({ name: b.name, type: b.type, data: b.data }) }); } catch (err) { boardError(res, err); }
});

/* Anything may be dropped on a board, so nothing served from here may run on
   Kacey's origin: an SVG or an HTML file opened in a tab is sandboxed. */
app.use('/whiteboard-files', express.static(WHITEBOARD_DIR, {
  maxAge: '30d', immutable: true, fallthrough: false,
  setHeaders: (res) => { res.setHeader('Content-Security-Policy', 'sandbox'); res.setHeader('X-Content-Type-Options', 'nosniff'); },
}));

/* ---------------------------------------------------------------------------
 * Úložiště (storage.js): any file up from one device, down on another. The
 * upload is the raw body (the page sends the File itself, so it streams to
 * disk); the name and the real type come in headers, because the body is
 * always sent as octet-stream. Every change goes out as a `storage` frame.
 * ------------------------------------------------------------------------- */

storage.onEvent((ev) => broadcast({ type: 'storage', ...ev }));

const storageError = (res, err, status = 400) => res.status(status).json({ ok: false, error: err?.message || 'Úložiště teď neodpovídá.' });
const headerText = (v) => { try { return decodeURIComponent(String(v || '')); } catch { return String(v || ''); } };

app.get('/api/storage', (req, res) => {
  try { res.json({ ok: true, ...storage.list() }); } catch (err) { log(`storage list failed: ${err?.message || err}`); storageError(res, { message: 'Úložiště se nepodařilo načíst.' }, 500); }
});

app.post('/api/storage', async (req, res) => {
  const expected = req.headers['content-length'] != null ? Number(req.headers['content-length']) : null;
  try {
    const file = await storage.receive(req, {
      name: headerText(req.headers['x-file-name']), type: headerText(req.headers['x-file-type']),
      device: String(req.headers['x-device'] || ''), expected: Number.isFinite(expected) ? expected : null,
      origin: String(req.headers['x-origin'] || '').slice(0, 40),
    });
    res.json({ ok: true, file });
  } catch (err) {
    if (!res.headersSent) storageError(res, err, /4 GB/.test(err.message) ? 413 : 400);
  }
});

app.post('/api/storage/delete', express.json({ limit: '64kb' }), (req, res) => {
  const gone = storage.remove(req.body?.ids, { origin: String(req.body?.origin || '').slice(0, 40) });
  if (gone.length) res.json({ ok: true, files: gone });
  else storageError(res, { message: 'Takový soubor není — možná už je smazaný.' }, 404);
});

app.post('/api/storage/restore', express.json({ limit: '64kb' }), (req, res) => {
  try { res.json({ ok: true, files: storage.restore(req.body?.ids, { origin: String(req.body?.origin || '').slice(0, 40) }) }); } catch (err) { storageError(res, err, 404); }
});

/* Always a download, never shown on Kacey's origin: whatever the file is, it
   is saved under its own name, sandboxed if a browser opens it anyway. */
app.get('/api/storage/:id/download', (req, res) => {
  const f = storage.get(req.params.id);
  if (!f) { res.status(404).type('text/plain; charset=utf-8').send('Takový soubor v úložišti není — možná je smazaný.'); return; }
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(storage.pathOf(f.id), f.name, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'Cache-Control': 'no-store' } }, (err) => {
    if (err && !res.headersSent) res.status(404).type('text/plain; charset=utf-8').send('Soubor na disku chybí.');
  });
});

/* The náhled: a file the page can show (public/js/core/filekind.js), inline,
   under the type its extension gives — text always as plain text. Sandboxed
   like the download, except a PDF (checked to be one), which a browser will
   not draw sandboxed. Ranges work, so a video seeks and a long text comes in
   its first megabyte. */
app.get('/api/storage/:id/view', (req, res) => {
  const v = storage.viewable(req.params.id);
  if (!v) { res.status(404).type('text/plain; charset=utf-8').send('Tenhle soubor se zobrazit nedá — stáhni si ho.'); return; }
  if (v.kind !== 'pdf') res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(path.resolve(storage.pathOf(v.file.id)), {
    headers: { 'Content-Type': v.type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(v.file.name)}`, 'Cache-Control': 'no-store' },
  }, (err) => {
    if (err && !res.headersSent) res.status(404).type('text/plain; charset=utf-8').send('Soubor na disku chybí.');
  });
});

/* ---------------------------------------------------------------------------
 * Lístečky (stickies.js): sticky notes over every page of the desktop. The
 * page writes one note's changed fields at a time; app_sticky writes through
 * the same module. Every change goes out as a `stickies` frame.
 * ------------------------------------------------------------------------- */

stickies.onEvent((ev) => broadcast({ type: 'stickies', ...ev }));

const stickyOrigin = (b) => String((b && b.origin) || '').slice(0, 40);
const stickyError = (res, err, status = 400) => res.status(status).json({ ok: false, error: err?.message || 'Lísteček se nepodařilo uložit.' });

app.get('/api/stickies', (req, res) => {
  try { res.json({ ok: true, stickies: stickies.list() }); } catch (err) { log(`stickies list failed: ${err?.message || err}`); stickyError(res, { message: 'Lístečky se nepodařilo načíst.' }, 500); }
});

app.post('/api/stickies', express.json({ limit: '64kb' }), (req, res) => {
  const b = req.body || {};
  try { res.json({ ok: true, sticky: stickies.create({ text: b.text, x: b.x, y: b.y, w: b.w, h: b.h, origin: stickyOrigin(b) }) }); } catch (err) { stickyError(res, err); }
});

app.patch('/api/stickies/:id', express.json({ limit: '64kb' }), (req, res) => {
  const b = req.body || {};
  const part = {};
  for (const k of ['text', 'x', 'y', 'w', 'h']) if (k in b) part[k] = b[k];
  try {
    const note = stickies.update(req.params.id, part, { origin: stickyOrigin(b) });
    if (note) res.json({ ok: true, sticky: note });
    else res.status(404).json({ ok: false, error: 'Takový lísteček není — možná už je smazaný.' });
  } catch (err) { stickyError(res, err, 500); }
});

/* Smazat všechny lístečky: the notes as they were, for the page's Vrátit. */
app.delete('/api/stickies', (req, res) => {
  try { res.json({ ok: true, stickies: stickies.removeAll({ origin: String(req.query.origin || '').slice(0, 40) }) }); } catch (err) { log(`stickies clear failed: ${err?.message || err}`); stickyError(res, { message: 'Lístečky se nepodařilo smazat.' }, 500); }
});

/* …and its Vrátit: `ids` back in one go (as many as fit). */
app.post('/api/stickies/restore', express.json({ limit: '16kb' }), (req, res) => {
  const b = req.body || {};
  try { res.json({ ok: true, stickies: stickies.restoreMany(b.ids, { origin: stickyOrigin(b) }) }); } catch (err) { stickyError(res, err, 404); }
});

app.delete('/api/stickies/:id', (req, res) => {
  const note = stickies.remove(req.params.id, { origin: String(req.query.origin || '').slice(0, 40) });
  if (note) res.json({ ok: true, sticky: note });
  else res.status(404).json({ ok: false, error: 'Takový lísteček není — možná už je smazaný.' });
});

app.post('/api/stickies/:id/restore', express.json({ limit: '4kb' }), (req, res) => {
  try { res.json({ ok: true, sticky: stickies.restore(req.params.id, { origin: stickyOrigin(req.body) }) }); } catch (err) { stickyError(res, err, 404); }
});

/**
 * Normalise text for XTTS.
 *
 * A full stop makes XTTS produce a hard terminal drop — clipped, and it often
 * swallows the last syllable. A comma gives a softer boundary, which measurably
 * cleans up the delivery (found by ear in the Voice Lab, 2026-08-17).
 *
 * This runs at the synthesis boundary, NOT before it: the frontend splits the
 * reply into sentences on '.', so rewriting dots earlier would leave it with no
 * boundaries to split on and Kacey would speak the whole reply as one breath.
 *
 * Set KACEY_TTS_DOTS=keep to send the text through untouched.
 */
function ttsText(input) {
  let s = String(input);
  if (TTS_DOTS !== 'comma') return s.trim();

  // "..." would become ",,," — make it a real ellipsis first.
  s = s.replace(/\.{2,}/g, '…');
  s = s.replace(/\./g, ',');
  // Czech writes decimals with a comma anyway, so "3.14" -> "3,14" is a bonus.
  s = s.replace(/\s+,/g, ',');        // stray " ," from an odd split
  s = s.replace(/,{2,}/g, ',');       // ",," reads as a stumble
  // A question or exclamation mark already carries the boundary; a comma glued to
  // either side ("Ano!, Hned,") reads as a stumble. The stronger mark wins.
  s = s.replace(/,(\s*[!?])/g, '$1');
  s = s.replace(/([!?])\s*,/g, '$1');
  return s.trim();
}

/* ---------------------------------------------------------------------------
 * The music visual's corner widget (nowplayingd, :8081) — voicebridge.js.
 * It reads the next thing in the day and whether Kacey is listening, and can
 * ask the kiosk page to listen. A different origin, so these few routes (and
 * only these) answer CORS for loopback, kaceybody and the tailnet.
 * ------------------------------------------------------------------------- */

const VOICE_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|kaceybody(\.[a-z0-9-]+\.ts\.net)?|100\.\d+\.\d+\.\d+)(:\d+)?$/;

function voiceCors(req, res, next) {
  const origin = req.headers.origin;
  if (origin && VOICE_ORIGIN.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}

const voice = createVoiceBridge({ send: (session, frame) => session.send(frame) });
const ducker = createDucker({ url: NOWPLAYING_URL, level: DUCK_PERCENT, log });
voice.subscribe((s) => ducker.update({ listening: s.listening }));

/** The next timed event or task, for the widget's "DALŠÍ" row. */
function nextUp() {
  const now = new Date();
  let events = [];
  try {
    events = nightstore.readCalendar(new Date(now.getTime() - 86400000), new Date(now.getTime() + 3 * 86400000));
  } catch (err) {
    log(`next: calendar unavailable (${err.message})`);
  }
  const tasks = appstate.get().tasks || [];
  return nextItem({ events, tasks, now });
}

const voicePayload = () => ({ ...voice.status(), lock: screen.isLocked(), next: nextUp() });

app.use(['/api/voice', '/api/next', '/api/wake', '/api/presence', '/api/screen/lock', '/api/screen/keep', '/api/screen/vinyl'], voiceCors);

/* The lock: the square button in Kacey's header holds the bedside screen on —
   no idle timeout until it is pressed again (screen.js). Every open page
   follows through the `screen_lock` frame, so two headers never disagree. */
app.get('/api/screen/lock', (_req, res) => res.json({ lock: screen.isLocked() }));
app.post('/api/screen/lock', express.json({ limit: '1kb' }), (req, res) => {
  const on = req.body && req.body.on;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
  res.json({ lock: screen.setLock(on, 'button') });
});
/* Every open page follows the lock, so two headers never disagree (the frame
   is ignored by an older page). */
screen.onLockChange((on) => broadcast({ type: 'screen_lock', on }));

/* The old door, for nowplayingd's visual corner widget in the lights repo: the
   same lock under its old name. Kacey's own pages use /api/screen/lock. */
app.get('/api/screen/keep', (_req, res) => res.json({ keep: screen.isLocked() }));
app.post('/api/screen/keep', express.json({ limit: '1kb' }), (req, res) => {
  const on = req.body && req.body.on;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
  res.json({ keep: screen.setLock(on, 'visual') });
});

/* The vinyl on the whole screen (the kiosk's .visualover): nobody taps a
   record playing, so the page says it is up — every VINYL_HOLD_MS while it
   is — and the screen stays lit without the lock. A page that goes away stops
   holding by itself when the hold expires. */
const VINYL_HOLD_MS = 90000;
app.post('/api/screen/vinyl', express.json({ limit: '1kb' }), (req, res) => {
  const on = req.body && req.body.on;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
  screen.hold('vinyl', on, { ttlMs: VINYL_HOLD_MS });
  res.status(204).end();
});

/* The mouse over the music visual: the same as over the kiosk page — wakes a
   dark screen and keeps a lit one lit (screen.js). A signal, not a request. */
app.post('/api/presence', (_req, res) => {
  notePresence();
  res.status(204).end();
});

/* The second monitor (monitor.js): Moonlight over the kiosk, showing the PC's
   virtual display. Off again, the kiosk shows Kacey. Not CORS-open: the
   Controller is same-origin, and a script on the PC can use curl. */
app.get('/api/monitor', (_req, res) => res.json(monitor.status()));
app.post('/api/monitor', express.json({ limit: '1kb' }), async (req, res) => {
  const on = req.body && req.body.on;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
  if (on) monitor.start('switch');
  else monitor.stop('switch');
  /* Answer with how it went, not how it began. Started: not paired or the PC
     away shows within a few seconds. Stopped: Moonlight takes a moment to exit. */
  const until = Date.now() + (on ? 4000 : 5000);
  while (Date.now() < until && monitor.status().state === 'on') {
    await new Promise((r) => setTimeout(r, 200));
  }
  const s = monitor.status();
  res.status(on && s.state !== 'on' ? 409 : 200).json(s);
});

app.get('/api/next', (_req, res) => res.json({ next: nextUp() }));

app.get('/api/voice', (_req, res) => res.json(voicePayload()));

/* A stream rather than polling: the transcript changes several times a
   second while she listens. The next item rides along and is refreshed each
   minute, so the widget needs one connection for everything. */
app.get('/api/voice/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  let next = nextUp();
  const push = (s) => res.write(`data: ${JSON.stringify({ ...s, lock: screen.isLocked(), next })}\n\n`);
  push(voice.status());
  const unsubscribe = voice.subscribe(push);
  const unlock = screen.onLockChange(() => push(voice.status()));
  const minute = setInterval(() => { next = nextUp(); push(voice.status()); }, 60000);
  req.on('close', () => { unsubscribe(); unlock(); clearInterval(minute); });
});

app.post('/api/wake', (_req, res) => {
  if (!voice.wake()) {
    return res.status(409).json({ error: 'Kacey teď nemá stránku, která by mohla poslouchat.' });
  }
  noteInteraction('wake');
  res.status(202).json(voice.status());
});

app.post('/api/voice/stop', (_req, res) => {
  voice.stop();
  res.status(202).json(voice.status());
});

/* ---------------------------------------------------------------------------
 * Hlasitost Kacey — how loud her own voice is, 0–100 % (Controller → Hlas,
 * public/js/core/voicevolume.js). Its own door rather than the settings
 * section, so a stale page saving settings cannot put an old volume back;
 * every page follows through a `voice_volume` frame. Kacey's app_voice_volume
 * writes the same row and goes out as `app_changed` (with an undo).
 * ------------------------------------------------------------------------- */

app.put('/api/voice/volume', express.json(), (req, res) => {
  try {
    const out = appstate.setVoiceVolume(req.body?.percent, { by: 'owner' });
    broadcast({ type: 'voice_volume', ...out });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
 * Speech-to-text, for a browser without Web Speech recognition (the kiosk's
 * Epiphany). The page records one utterance as WAV and posts it here; the
 * Whisper sidecar transcribes it on this machine — the audio never leaves it.
 * ------------------------------------------------------------------------- */

/* Whisper small, large v3, turbo or Parakeet (stt.js): the sidecar holds one, the
 * owner's choice is kept in the database, and a switch from the Controller or
 * from Kacey (app_stt) goes out as an `stt` frame so every page follows. */
stt.onEvent((ev) => {
  log(`stt: switching to ${ev.choice} (${ev.by})${ev.preview ? ' — pretended, preview' : ''}`);
  broadcast({ type: 'stt', ...ev });
});

app.get('/api/stt/health', async (_req, res) => {
  res.json(await stt.health());
});

app.post('/api/stt/model', express.json(), async (req, res) => {
  try {
    const out = await stt.setModel(req.body?.model, { by: 'user', origin: String(req.body?.origin || '').slice(0, 40) });
    res.status(202).json(out);
  } catch (err) {
    log(`stt switch failed: ${err.message}`);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/stt', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '12mb' }), async (req, res) => {
  try {
    const partial = req.query.partial === '1';
    const out = await stt.transcribe(req.body, { lang: req.query.lang, type: req.get('content-type') || 'audio/wav', partial });
    // The words so far, every second or so while the owner speaks: not worth a line each.
    if (!partial) log(`stt: ${out.model || ''} ${out.audio_seconds}s -> ${JSON.stringify(out.text).slice(0, 80)} in ${out.seconds} s`);
    res.json(out);
  } catch (err) {
    // Loading the other model: the page says so and tries the browser's engine.
    if (err.code === 'loading') return res.status(503).json({ error: err.message, loading: true });
    if (err.code === 'partial') return res.status(409).json({ error: err.message, partial: false });
    log(`stt failed: ${err.message}`);
    res.status(err.status || 502).json({ error: err.message });
  }
});

/**
 * One sentence through XTTS, as a WAV buffer. Shared by /api/tts and the
 * night run, which renders the morning brief's lines ahead of time (on
 * kaceybody's GPU XTTS is slower than real time; a finished file is not).
 */
async function synthesize(text, voice = DEFAULT_VOICE) {
  const spoken = ttsText(text);
  if (!spoken) throw new Error('nothing to speak');
  const started = Date.now();
  const upstream = await fetch(`${XTTS_URL}/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: spoken, speaker: voice, language: 'cs' }),
    // Synthesis of a sentence can take tens of seconds on a small GPU or a CPU.
    signal: AbortSignal.timeout(120000),
  });
  if (!upstream.ok) throw new Error(`XTTS ${upstream.status}`);
  const audio = Buffer.from(await upstream.arrayBuffer());
  const ms = Date.now() - started;
  log(`tts ${voice}: ${JSON.stringify(spoken)} -> ${audio.length} B in ${ms} ms`);
  return { audio, ms };
}

/* The morning brief's pre-rendered clips (see dream.js renderBriefAudio). */
app.get('/api/brief/audio/:date/:n', (req, res) => {
  const { date, n } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,3}$/.test(n)) return res.status(400).end();
  const file = path.join(BRIEF_AUDIO_DIR, date, `${n}.wav`);
  if (!existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(file);
});

app.post('/api/tts', express.json({ limit: '64kb' }), async (req, res) => {
  const { text, voice } = req.body || {};
  if (!text || !voice) return res.status(400).json({ error: 'text and voice are required' });
  if (!VOICES.some((v) => v.id === voice)) {
    return res.status(400).json({ error: `unknown voice "${voice}"` });
  }

  if (!ttsText(text)) return res.status(400).json({ error: 'nothing to speak' });

  try {
    const { audio, ms } = await synthesize(text, voice);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('X-Tts-Ms', String(ms));
    res.end(audio);
  } catch (err) {
    log(`tts failed (${voice}): ${err.message}`);
    res.status(502).json({ error: `Hlasový server neodpovídá (${err.message})` });
  }
});

// The frontend agent owns public/ exclusively.
/* The installed web app's share target is caught by public/sw.js. This only
   answers when the worker is not running yet (first launch after install), so
   the share opens Kacey instead of a 404 — the image itself is lost then. */
app.post('/share-target', (_req, res) => res.redirect(303, '/#main'));

/* The branch's preview, framed in the comparison on this origin (selfupdate.js). */
if (SELFUPDATE) app.use('/preview', selfupdate.previewHttp);

/* lightsd, framed in the Lights view and opened on its own at /lights/ — on
   this origin, so a phone or a laptop on the https address reaches it too
   (frameproxy.js). lightsd itself is only ever reached at LIGHTSD_URL. */
const lightsProxy = makeFrameProxy({
  prefix: '/lights', target: () => LIGHTSD_URL,
  waiting: '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">' +
    '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#161616;color:#9a9a9a;font:14px Consolas,monospace">' +
    'lightsd neodpovídá.</body>',
});
// Express matches /lights and /lights/ alike; only the bare one is redirected.
app.use('/lights', (req, res) => {
  if (req.originalUrl === '/lights' || req.originalUrl.startsWith('/lights?')) {
    res.redirect(302, '/lights/' + req.originalUrl.slice('/lights'.length));
    return;
  }
  lightsProxy.http(req, res);
});

app.use(express.static(PUBLIC_DIR));
app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

const server = createServer(app);
/* Loopback as well, whenever HOST is something else (a Tailscale address).
   The bedside kiosk has to open Kacey at http://localhost — the only plain-
   http origin a browser grants the microphone on — and local tools (npm run
   night:run, the runbook's checks) call localhost too. Loopback is reachable
   only from this machine, so it exposes nothing HOST did not already. */
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::'];
const loopback = LOCAL_HOSTS.includes(HOST) ? null : createServer(app);
/* Node cuts any request still arriving after 5 minutes; a 2 GB video up from
   the phone into the Úložiště takes longer. Only the owner's devices reach
   these listeners, so the whole upload gets as long as it needs. */
for (const s of [server, loopback]) if (s) s.requestTimeout = 0;
/* ---------------------------------------------------------------------------
 * Attachments.
 *
 * Images only, and only the formats the model actually accepts. Everything is
 * re-validated here rather than trusted from the browser: the frame arrives
 * over a socket that anything on the loopback interface can open.
 * ------------------------------------------------------------------------- */

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;     // per image, decoded
const MAX_IMAGES = 4;                        // per turn

/* Returns the accepted images. On rejection the array carries an `.error`
   string — checked by the caller BEFORE length, because a rejection on the
   first image returns an empty array that still has to be reported. */
function sanitiseImages(raw) {
  const out = [];
  if (!Array.isArray(raw) || !raw.length) return out;

  for (const item of raw.slice(0, MAX_IMAGES)) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.media_type || '');
    const data = String(item.data || '');
    if (!IMAGE_TYPES.includes(type)) {
      out.error = `Nepodporovaný typ přílohy: ${type || 'neznámý'}.`;
      return out;
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      out.error = 'Příloha není platný base64.';
      return out;
    }
    // base64 inflates by 4/3; check the decoded size, which is what counts.
    if (data.length * 3 / 4 > MAX_IMAGE_BYTES) {
      out.error = `Obrázek je moc velký (limit ${MAX_IMAGE_BYTES / 1024 / 1024} MB).`;
      return out;
    }
    out.push({ media_type: type, data });
  }
  return out;
}

/* One WebSocket server for both listeners: attached by hand to each one's
   upgrade event, since `{ server }` can only bind to one. */
const wss = new WebSocketServer({ noServer: true });
function onUpgrade(req, socket, head) {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { /* malformed */ }
  if (SELFUPDATE && pathname.startsWith('/preview/')) { selfupdate.previewUpgrade(req, socket, head); return; }
  if (pathname.startsWith('/lights/')) { lightsProxy.upgrade(req, socket, head); return; }
  if (pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
}
server.on('upgrade', onUpgrade);
if (loopback) loopback.on('upgrade', onUpgrade);

/** One frame to every open page. */
function broadcast(frame) {
  const text = JSON.stringify(frame);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(text);
  }
}

/* Kacey's app tools write straight into appstate, so an open page would sit on
   a stale routine unless it is told. Every write is broadcast to every client,
   carrying the previous value so the browser can offer an undo. */
setWriteListener((section, undo) => {
  broadcast({ type: 'app_changed', section, undo });
  log(`app tool wrote ${section}`);
});

wss.on('connection', (ws, req) => {
  let params = new URLSearchParams();
  try { params = new URL(req.url, 'http://localhost').searchParams; } catch { /* malformed */ }
  const embed = params.get('embed') === '1';
  const wanted = params.get('resume');
  const resume = wanted && !embed && chats.has(wanted) ? wanted : null;
  log(`client connected${embed ? ' (embedded)' : ''}${resume ? ` (resuming ${resume})` : ''}`);
  const session = new KaceySession(ws, persona, { embed, resume });

  // Sent immediately, before the SDK has finished booting, so the UI can render.
  /* `features` tells the page which of its optional frames this server
     understands. An unknown client frame is answered with an `error` below,
     so a newer page must not send `interaction` to an older server. */
  session.send({
    type: 'ready', version: VERSION, model: MODEL, mcpServers: Object.keys(MCP_SERVERS),
    features: ['night', 'voicecast', 'notifications', 'history', ...(SELFUPDATE ? ['upgrade'] : [])],
    preview: PREVIEW,
  });
  session.send({ type: 'night_state', ...nightState() });
  if (SELFUPDATE) session.send({ type: 'upgrade', ...selfupdate.snapshot() });

  try {
    // A framed copy starts its Claude session on its first message (onUserMessage).
    if (!embed) session.start();
  } catch (err) {
    log('failed to start session:', err?.message || err);
    session.send({ type: 'error', message: explainError(null, err?.message) });
  }

  ws.on('message', async (raw) => {
    let frame;
    try {
      frame = JSON.parse(raw.toString());
    } catch {
      session.send({ type: 'error', message: 'Malformed JSON frame.' });
      return;
    }

    if (frame?.type === 'user_message') {
      const text = typeof frame.text === 'string' ? frame.text.trim() : '';
      const images = sanitiseImages(frame.images);

      // An attachment on its own is a legitimate turn — "here, look at this".
      if (!text && !images.length) {
        session.send({ type: 'error', message: 'Empty user_message.' });
        return;
      }
      // Not `images.length && images.error` — a first image that fails
      // validation leaves an EMPTY array carrying the error, and that guard
      // would drop the attachment silently instead of saying why.
      if (images.error) {
        session.send({ type: 'error', message: images.error });
        return;
      }
      noteInteraction('message');
      session.pageBoard = pageBoardOf(frame.board);
      session.onUserMessage(text || 'Podívej se na tohle.', images);
    } else if (frame?.type === 'interrupt') {
      await session.onInterrupt();
    } else if ((PREVIEW || embed) && frame?.type !== 'user_message') {
      /* A preview, or a page framed in the comparison, is not someone at the
         bedside: no presence, no voice, no ducking the music. */
    } else if (frame?.type === 'interaction') {
      // A tap, a key, the wake word — the page throttles these. Anything else
      // in `kind` is dropped silently: it is a signal, not a request.
      if (INTERACTION_KINDS.includes(frame.kind)) noteInteraction(frame.kind);
    } else if (frame?.type === 'presence') {
      notePresence();
    } else if (frame?.type === 'speaking') {
      noteSpeaking(frame.on === true);
      ducker.update({ speaking: frame.on === true });
    } else if (frame?.type === 'voice_page') {
      voice.page(session, { kiosk: frame.kiosk === true, available: frame.available === true });
    } else if (frame?.type === 'listening') {
      voice.listening(session, frame.on === true, typeof frame.transcript === 'string' ? frame.transcript : '');
    } else if (frame?.type === 'morning_ack') {
      if (typeof frame.logical_date === 'string') morning.ackMorning(frame.logical_date);
    } else if (frame?.type === 'visibility') {
      if (frame.state === 'visible' || frame.state === 'hidden') noteVisibility(frame.state);
    } else {
      session.send({ type: 'error', message: `Unknown frame type: ${frame?.type}` });
    }
  });

  ws.on('close', () => {
    log('client disconnected');
    voice.drop(session);
    session.dispose();
  });

  ws.on('error', (err) => log('websocket error:', err?.message || err));
});

if (loopback) {
  loopback.on('error', (err) => log(`loopback listener failed (${err.message}) — the kiosk needs http://localhost:${PORT}`));
  loopback.listen(PORT, '127.0.0.1', () => log(`also listening on http://127.0.0.1:${PORT} (the kiosk, local tools)`));
}

server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT}  (ws://${HOST}:${PORT}/ws)`);
  log(`KC ${VERSION} | model=${MODEL} effort=${EFFORT}`);
  log(`memory db=${KLAUS_DB}`);
  // A missing database is not an error to SQLite — it creates an empty one and
  // Kacey then runs with no memory and no calendar. Say so at startup instead.
  if (!existsSync(KLAUS_DB)) {
    log(`WARNING: ${KLAUS_DB} does not exist — an empty one will be created ` +
        'and Kacey will have no memory and no calendar. Set KLAUS_DB.');
  }
  /* Say plainly whether the external calendars are wired up. Silence here is
     what made this hard to find: reads come from the mirror in SQLite and look
     perfectly healthy, and only a write says "neznámý kalendářní zdroj". */
  if (existsSync(KLAUS_CALENDARS)) {
    log(`calendars=${KLAUS_CALENDARS}` +
        (existsSync(KLAUS_ENV_FILE) ? ` env=${KLAUS_ENV_FILE}` : ' (no .env — Google not authorised)'));
  } else {
    log(`WARNING: ${KLAUS_CALENDARS} not found — the calendar runs in memory. ` +
        'Reads still work (they come from the mirror), but deleting or editing ' +
        'an event from Google or TimeTree will fail. Set KLAUS_CALENDARS.');
  }
  log(`allowed tools (${ALLOWED_TOOLS.length}): ${[...MEMORY_TOOLS, ...WEB_TOOLS].join(', ')}`);
  /* Photos the last run was still describing when it stopped. */
  try {
    const n = gallery.resumeInterrupted();
    if (n) log(`gallery: describing ${n} photo(s) again after the restart`);
  } catch (err) { log(`gallery resume failed: ${err.message}`); }
  calsync.setBroadcast(broadcast);
  if (PREVIEW) {
    log('PREVIEW of a kaceyFeature branch — no night routine, no screen, no music');
    calsync.seedPreview();
    // An empty gallery shows nothing to compare: paint a few sample photos.
    import('./gallery-samples.js')
      .then((m) => m.seedSamples())
      .then((n) => { if (n) log(`gallery: ${n} sample photos for the preview`); })
      .catch((err) => log(`gallery samples not made: ${err.message}`));
    // And two whiteboards, so the gallery and a full board have something to show.
    try { const n = whiteboard.seedSamples(); if (n) log(`whiteboard: ${n} sample boards for the preview`); } catch (err) { log(`whiteboard samples not made: ${err.message}`); }
    // And a sticky note, so the layer over every page shows.
    try { if (stickies.seedSample()) log('stickies: a sample note for the preview'); } catch (err) { log(`sticky sample not made: ${err.message}`); }
    // And a few files in the Úložiště.
    try { const n = storage.seedSamples(); if (n) log(`storage: ${n} sample files for the preview`); } catch (err) { log(`storage samples not made: ${err.message}`); }
    return;
  }
  if (SELFUPDATE) {
    setUpgradeHandler((spec, sessionId) => selfupdate.request(spec, sessionId));
    selfupdate.initSelfUpdate({ broadcast, shutdown });
  }
  try { nightstore.seedStarterRules(); } catch (err) { log(`starter rules not seeded: ${err.message}`); }
  /* The brief is in Kacey's voice, rendered for the morning it is read in,
     so {{TODAY}} is the day being planned. */
  const briefPersona = (date) => {
    const [y, m, d] = date.split('-').map(Number);
    return renderPersona(persona, new Date(y, m - 1, d, 7, 0));
  };
  // Morning first, so the night's first tick already carries it.
  // The brief's lines are rendered to audio with the default voice at night.
  const briefSynth = (text) => synthesize(text, DEFAULT_VOICE).then((r) => r.audio);
  extendNight(morning.initMorning({
    synth: briefSynth,
    broadcast,
    push: pushNight,
    settings: nightSettings,
    persona: briefPersona,
  }));
  startNight({
    synth: briefSynth,
    broadcast,
    persona: briefPersona,
    onWrite: (section) => broadcast({ type: 'app_changed', section }),
    // Every calendar synced first, so the night plans on fresh data (calsync.js).
    syncCalendar: (by) => calsync.runSync(by),
  });
});

/* Stopping cleanly. `code` 1 is the switch to a new version (selfupdate.js):
   systemd's Restart=on-failure / always starts the new code. */
function shutdown(code = 0) {
  stopNight();
  selfupdate.stopSelfUpdate();     // the preview process and any agent run
  monitor.stop('shutdown');       // never leave a Moonlight over the kiosk with nobody owning it
  appstate.flushNow();            // close the database cleanly
  for (const ws of wss.clients) ws.close();
  loopback?.close();
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 2000);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    log(`${sig} — shutting down`);
    shutdown(0);
  });
}
