/**
 * Kacey 2 — the server: boots the skeleton and opens the listeners.
 *
 * Browser (voice + text UI)  ->  this server  ->  Claude Agent SDK  ->  klaus_memory MCP
 *                                                                   +  one in-process MCP server per plugin
 *
 * One WebSocket connection == one continuous Claude session (core/session.js
 * KaceySession). Everything else is the skeleton's (core/, the contract is
 * docs/redesign/SKELETON-API.md) or a plugin's (plugins/<id>/):
 *
 *   core/skeleton.js        kacey.db, the plugin host, /api/plugins, /api/system,
 *                           /api/layouts, /api/settings, /api/app, /api/chat/sessions,
 *                           the plugins' routes and WebSocket upgrades
 *   core/routes/device.js   the bedside screen, presence, the voice bridge (frozen routes)
 *   core/tts.js             XTTS and POST /api/tts
 *
 * The order matters: the skeleton is created first, so its routes and the
 * plugin route dispatcher answer before anything below; the platform
 * services are filled in before skeleton.start(), which is when the plugins
 * get their ctx; the listeners open last, so the first page already sees
 * every plugin.
 */

import express from 'express';
import { WebSocketServer } from 'ws';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

import { createSkeleton } from './core/skeleton.js';
import { KaceySession, explainError, sanitiseImages } from './core/session.js';
import { loadCorePersona, makePersonaComposer } from './core/persona.js';
import { coreServers, CORE_TOOL_NAMES } from './core/core-tools.js';
import { createLlmService } from './core/llm.js';
import { createSttAdapter } from './core/stt.js';
import { createTts } from './core/tts.js';
import { createPresence, INTERACTION_KINDS } from './core/presence.js';
import { createVoiceBridge } from './core/voicebridge.js';
import * as screen from './core/screen.js';
import { deviceRouter, makeNextUp } from './core/routes/device.js';
import { createAuth } from './core/auth.js';
import { authFile, createAuthStore } from './core/auth-store.js';

import {
  VERSION, PORT, HOST, MODEL, EFFORT, PUBLIC_DIR,
  PYTHON_BIN, KLAUS_MEMORY_PYTHONPATH, KLAUS_DB, KLAUS_CALENDARS, KLAUS_ENV_FILE,
  MCP_SERVERS, MEMORY_TOOLS, ALLOWED_TOOLS, CHAT_DISALLOWED_TOOLS, OWNER_PROFILE,
  XTTS_URL, STT_URL, VOICES, DEFAULT_VOICE, TTS_DOTS, NOWPLAYING_URL,
  LOGICAL_DAY_START_HOUR, LIGHTSD_URL, LOCATION_TILE_URL, PREVIEW, STORAGE_DIR, BRIEF_AUDIO_DIR, OLD_DATA_DIR,
} from './config.js';

const log = (...a) => console.log('[kacey]', ...a);

/* The core persona (persona/core.md, or KACEY_PERSONA_PATH) with a {{PLUGINS}}
   slot the enabled plugins' fragments go into. */
const persona = loadCorePersona();
const composePersonaFor = makePersonaComposer(persona);

/* The tools every chat gets whatever is enabled: klaus-memory's allow-listed
   ones and kacey-core's (app_read, layout_read, layout_edit). The owner can
   switch them off on Nastavení (the core setting deniedTools). */
const CORE_ALLOWED_TOOLS = [...ALLOWED_TOOLS, ...CORE_TOOL_NAMES];

const app = express();
app.disable('x-powered-by');

/* ---------------------------------------------------------------------------
 * The sign-in (core/auth.js), before every route below. Without a password
 * (tools/auth.mjs password) nothing is asked. That one had been set is kept in
 * kacey.db too, so a lost auth.json closes Kacey instead of opening her.
 * ------------------------------------------------------------------------- */

const AUTH_MARK = 'auth:set';
const authStore = createAuthStore(authFile({ KLAUS_DB }), {
  wasSet: () => { try { return !PREVIEW && skeleton.db.kvGet(AUTH_MARK, false) === true; } catch { return false; } },
});
const auth = createAuth({
  store: authStore,
  pages: { login: path.join(PUBLIC_DIR, 'login.html') },
  preview: { on: PREVIEW, key: process.env.KACEY_PREVIEW_KEY || '' },
  wake: () => screen.wake('pointer'),
  log,
});
app.use(auth.gate);
app.use(auth.router());

/* ---------------------------------------------------------------------------
 * The skeleton (core/skeleton.js). Its routes are mounted now; `platform` is
 * filled in below and reaches the plugins at skeleton.start().
 * ------------------------------------------------------------------------- */

/** Open chat sessions, for the skeleton's sendTo(sessionId, frame). */
const sessions = new Set();
const platform = {};
const skeleton = await createSkeleton({
  app,
  broadcast: (frame) => broadcast(frame),
  sendTo: (sessionId, frame) => {
    for (const s of sessions) if (s.sessionId === sessionId) s.send(frame);
  },
  config: {
    VERSION, PORT, HOST, MODEL, EFFORT, PREVIEW, KLAUS_DB, LOGICAL_DAY_START_HOUR,
    // The calendar plugin runs klaus_memory's Python for writes and the sync.
    PYTHON_BIN, KLAUS_MEMORY_PYTHONPATH, KLAUS_CALENDARS, KLAUS_ENV_FILE,
    LIGHTSD_URL, NOWPLAYING_URL, XTTS_URL, STT_URL,
    // The location plugin's map; null = OpenStreetMap.
    LOCATION_TILE_URL,
    // The voice plugin's /api/voices names the default XTTS speaker.
    DEFAULT_VOICE,
    // Plugins keep their files in <data>/plugins/<id>/; KACEY_STORAGE_DIR and
    // KACEY_BRIEF_AUDIO_DIR override that, OLD_DATA_DIR is where they were until 2.0.18.
    STORAGE_DIR, OLD_DATA_DIR,
    // OWNER_PROFILE goes into the night's reasoning pass.
    BRIEF_AUDIO_DIR, OWNER_PROFILE,
    // Nastavení → Oprávnění nástrojů: the core tools, and the built-ins no switch can open.
    // Candidates load only after self-build's gate approved their files (SKELETON-API §8).
    CANDIDATE_APPROVAL: process.env.KACEY_CANDIDATES !== 'any',
    coreTools: CORE_ALLOWED_TOOLS,
    refusedTools: CHAT_DISALLOWED_TOOLS,
    ...(process.env.KACEY_DB ? { KACEY_DB: process.env.KACEY_DB } : {}),
    shutdown: () => shutdown(1),
    services: platform,
  },
  log,
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: VERSION, model: MODEL, effort: EFFORT, mcpServers: Object.keys(MCP_SERVERS), preview: PREVIEW });
});

/* ---------------------------------------------------------------------------
 * The platform services — what the plugins get as ctx.llm, ctx.tts, ctx.stt,
 * ctx.screen, ctx.persona.render, ctx.presence, ctx.voice, ctx.hostServices
 * (core/plugins/ctx.js).
 * ------------------------------------------------------------------------- */

const tts = createTts({ url: XTTS_URL, voices: VOICES, defaultVoice: DEFAULT_VOICE, dots: TTS_DOTS, log });
const voice = createVoiceBridge({ send: (session, frame) => session.send(frame) });
const presence = createPresence({
  emit: (name, payload) => skeleton.bus.emit(name, payload, { local: true }),
  log,
});

/* The idle timeout of the bedside screen, in minutes (ctx.screen.setIdleMinutes:
   the night-and-morning plugin's setting; three minutes without it). */
const DEFAULT_SCREEN_IDLE = () => 3;
let screenIdle = DEFAULT_SCREEN_IDLE;

/**
 * The owner did something: a tap, a key, the wake word, a message. Light the
 * panel for whoever is there (the wake word said from bed, a tap or key at the
 * kiosk — on kaceybody nothing else would: the panel is dark at the backlight
 * and the OS does not know); a message typed on a phone is not somebody at the
 * bedside. Then tell the plugins (presence.interaction): the night-and-morning
 * plugin's sleep state and morning listen.
 */
function noteInteraction(kind) {
  if (!INTERACTION_KINDS.includes(kind)) return;
  if (!PREVIEW) {
    if (kind === 'message') screen.noteActivity();
    else screen.wake(kind === 'wake' ? 'wake word' : kind);
  }
  try { skeleton.bus.emit('presence.interaction', { kind, at: new Date().toISOString() }, { local: true }); } catch { /* bus gone */ }
}

Object.assign(platform, {
  llm: createLlmService({ log: (...a) => log('[llm]', ...a) }),
  tts: {
    synthesize: async (text, v = DEFAULT_VOICE) => (await tts.synthesize(text, v)).audio,
    voices: () => VOICES,
  },
  stt: createSttAdapter({ url: STT_URL }),
  screen: {
    hold: (reason, ms = 0) => screen.hold(String(reason), true, { ttlMs: Number(ms) || 0 }),
    release: (reason) => screen.hold(String(reason), false),
    isLocked: () => screen.isLocked(),
    onLockChange: (fn) => screen.onLockChange(fn),
    /* v2.0 additions (plugin night-and-morning): the bedside panel as the night
       and the morning drive it (core/screen.js). */
    on: (reason) => screen.on(String(reason)),
    off: (reason, opts) => screen.off(String(reason), opts || {}),
    wake: (reason) => screen.wake(String(reason)),
    status: () => screen.status(),
    readLid: () => screen.readLid(),
    setIdleMinutes: (fn) => { screenIdle = typeof fn === 'function' ? fn : DEFAULT_SCREEN_IDLE; },
  },
  /* v2.0 addition (plugin night-and-morning): Kacey's system prompt rendered
     for another moment (ctx.persona.render) — the brief is written at night
     in her voice for 07:00. */
  persona: {
    render: (at) => {
      let fragments = [];
      try { fragments = skeleton.llm({ turn: {} }).persona || []; } catch (err) { log(`persona: plugin fragments not read (${err.message})`); }
      return composePersonaFor(fragments, at instanceof Date ? at : new Date());
    },
  },
  presence,
  voice,
  hostServices: { lightsd: LIGHTSD_URL, nowplayingd: NOWPLAYING_URL, xtts: XTTS_URL, stt: STT_URL },
});

/* ---------------------------------------------------------------------------
 * The core's own routes after the skeleton's and the plugins'.
 * ------------------------------------------------------------------------- */

app.use(tts.router());
app.use(deviceRouter({ voice, screen, nextUp: makeNextUp(skeleton.services, log), noteInteraction }));
/* Every open page follows the screen lock, so two headers never disagree. */
screen.onLockChange((on) => broadcast({ type: 'screen_lock', on }));

/* The installed web app's share target is caught by public/sw.js. This only
   answers when the worker is not running yet (first launch after install), so
   the share opens Kacey instead of a 404 — the image itself is lost then. */
app.post('/share-target', (_req, res) => res.redirect(303, '/#main'));

app.use(express.static(PUBLIC_DIR));
app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

/* ---------------------------------------------------------------------------
 * HTTP + WebSocket listeners.
 * ------------------------------------------------------------------------- */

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

/* One WebSocket server for both listeners: attached by hand to each one's
   upgrade event, since `{ server }` can only bind to one. A plugin's own
   upgrades (ctx.ws.upgrade: the lights plugin's /lights/, the self-build
   plugin's /preview/ws) go to it; everything else but /ws is refused. */
const wss = new WebSocketServer({ noServer: true });
function onUpgrade(req, socket, head) {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { /* malformed */ }
  if (!auth.gateUpgrade(req, socket)) return;
  try { if (skeleton.handleUpgrade(req, socket, head)) return; } catch (err) { log(`upgrade ${pathname} failed: ${err?.message || err}`); }
  if (pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
}
server.on('upgrade', onUpgrade);
if (loopback) loopback.on('upgrade', onUpgrade);

/** One frame to every open page. */
function broadcast(frame) {
  /* The morning starts and the display by the bed is locked: a chime, and not a word of the brief. */
  if (frame?.type === 'morning') auth.chime();
  const text = JSON.stringify(frame);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(text);
  }
}

wss.on('connection', (ws, req) => {
  let params = new URLSearchParams();
  try { params = new URL(req.url, 'http://localhost').searchParams; } catch { /* malformed */ }
  const embed = params.get('embed') === '1';
  const wanted = params.get('resume');
  const resume = wanted && !embed && skeleton.chats.has(wanted) ? wanted : null;
  log(`client connected${embed ? ' (embedded)' : ''}${resume ? ` (resuming ${resume})` : ''}`);
  /* core/session.js: the turn engine with the enabled plugins' MCP servers,
     persona fragments and turn hooks (skeleton.llm) and the core servers
     (klaus-memory, kacey-core). Recycled at the next turn boundary whenever
     the plugin set changes. */
  const session = new KaceySession(ws, {
    skeleton,
    persona: composePersonaFor,
    embed,
    resume,
    chats: skeleton.chats,
    log,
    PREVIEW,
    toolAllowed: (name) => skeleton.settings.toolAllowed(name),
    coreMcpServers: coreServers(MCP_SERVERS, {
      skeleton,
      broadcast: (frame) => broadcast(frame),
      turn: { send: (frame) => session.send(frame), sessionId: () => session.sessionId },
    }),
    coreAllowedTools: CORE_ALLOWED_TOOLS,
  });
  sessions.add(session);
  /* What a plugin's ctx.ws.on handler gets as `conn`; the session id is read
     when the frame arrives (it is null until the SDK has started). */
  const conn = { get sessionId() { return session.sessionId; }, send: (frame) => session.send(frame) };

  // Sent immediately, before the SDK has finished booting, so the UI can render.
  /* `features` tells the page which of its optional frames this server
     understands. An unknown client frame is answered with an `error` below,
     so a newer page must not send `interaction` to an older server. */
  session.send({
    type: 'ready', version: VERSION, model: MODEL, mcpServers: Object.keys(MCP_SERVERS),
    features: ['night', 'voicecast', 'notifications', 'history', 'plugins'],
    preview: PREVIEW,
  });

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

    /* A frame type an enabled plugin declares in clientFrames goes to its
       ctx.ws.on handlers first. The chat's own two never do. */
    if (frame?.type !== 'user_message' && frame?.type !== 'interrupt') {
      let handled = false;
      try { handled = skeleton.handleClientFrame(frame, conn); } catch (err) { log(`plugin frame ${frame?.type} failed: ${err.message}`); }
      if (handled) return;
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
      if (!PREVIEW && !embed) presence.note('message');
      // frame.context: the browser's k.turnContext() data, { <pluginId>: data }.
      session.onUserMessage(text || 'Podívej se na tohle.', images, frame.context);
    } else if (frame?.type === 'interrupt') {
      await session.onInterrupt();
    } else if ((PREVIEW || embed) && frame?.type !== 'user_message') {
      /* A preview, or a page framed in the comparison, is not someone at the
         bedside: no presence, no voice, no ducking the music. */
    } else if (frame?.type === 'interaction') {
      // A tap, a key, the wake word — the page throttles these. Anything else
      // in `kind` is dropped silently: it is a signal, not a request.
      if (INTERACTION_KINDS.includes(frame.kind)) { noteInteraction(frame.kind); presence.note(frame.kind); }
    } else if (frame?.type === 'presence') {
      /* The mouse over the kiosk page: wakes or keeps the panel lit, but is
         NOT an interaction — a cat on the touchpad must not cancel the night. */
      screen.wake('pointer');
      presence.note('presence');
    } else if (frame?.type === 'speaking') {
      // Kacey is speaking: the panel stays on, the idle clock starts when she stops.
      screen.setSpeaking(frame.on === true);
      /* Her voice is core TTS (the 'speaking' frame comes from net/activity.js),
         so `voice.speaking` is a core event — the music plugin ducks on it with
         or without the voice plugin. */
      try { skeleton.bus.emit('voice.speaking', { on: frame.on === true }, { local: true }); } catch { /* bus gone */ }
    } else if (frame?.type === 'voice_page') {
      voice.page(session, { kiosk: frame.kiosk === true, available: frame.available === true });
    } else if (frame?.type === 'listening') {
      voice.listening(session, frame.on === true, typeof frame.transcript === 'string' ? frame.transcript : '');
    } else if (frame?.type === 'visibility') {
      /* docs/DREAM.md §6: whether Chromium hides a kiosk page when the panel
         blanks is measured on kaceybody, not assumed — so the page reports. */
      if (frame.state === 'visible' || frame.state === 'hidden') log(`page visibility: ${frame.state} (screen ${screen.status().state})`);
    } else {
      session.send({ type: 'error', message: `Unknown frame type: ${frame?.type}` });
    }
  });

  ws.on('close', () => {
    log('client disconnected');
    voice.drop(session);
    sessions.delete(session);
    session.dispose();
  });

  ws.on('error', (err) => log('websocket error:', err?.message || err));
});

/* ---------------------------------------------------------------------------
 * Start.
 * ------------------------------------------------------------------------- */

/* Failing-plugin isolation beyond the request boundary: an unhandled
   rejection or a throw in a timer from plugin code stops that plugin (marked
   failed, counted toward the 3-failure auto-disable) instead of the whole
   process. A non-plugin uncaught exception stays fatal (logged, clean
   shutdown); a non-plugin unhandled rejection is logged and Kacey goes on. */
let fatalSeen = false;
process.on('unhandledRejection', (reason) => {
  const key = skeleton.fault(reason);
  if (key) return log(`plugin ${key}: unhandled rejection — plugin stopped: ${reason?.stack || reason}`);
  log(`WARNING: unhandled rejection: ${reason?.stack || reason}`);
});
process.on('uncaughtException', (err) => {
  const key = skeleton.fault(err);
  if (key) return log(`plugin ${key}: uncaught exception — plugin stopped: ${err?.stack || err}`);
  log(`FATAL: uncaught exception: ${err?.stack || err}`);
  if (fatalSeen) process.exit(1);
  fatalSeen = true;
  try { shutdown(1); } catch { process.exit(1); }
});

/* kacey.db (core migrations, the Kacey 1 import), then the enabled plugins —
   before the listeners open. A broken skeleton is logged and Kacey answers
   without plugins (the chat and memory still work). */
try {
  await skeleton.start();
} catch (err) {
  log(`WARNING: plugin skeleton failed to start (${err?.stack || err}) — running without plugins`);
}

/* A password is set: remember it beside the data (see AUTH_MARK), and say what the gate does. */
function noteAuth() {
  const st = auth.state();
  if (st !== 'on' || PREVIEW) return st;
  try { if (skeleton.db.kvGet(AUTH_MARK, false) !== true) skeleton.db.kvSet(AUTH_MARK, true); } catch { /* no database: the file alone decides */ }
  return st;
}
setInterval(noteAuth, 60_000).unref();
log({
  on: 'sign-in: on',
  off: 'sign-in: OFF — whoever reaches this address gets in (node tools/auth.mjs password)',
  broken: `WARNING: sign-in: ${authStore.file} cannot be read, nobody gets in (node tools/auth.mjs password)`,
}[noteAuth()]);

if (loopback) {
  loopback.on('error', (err) => log(`loopback listener failed (${err.message}) — the kiosk needs http://localhost:${PORT}`));
  loopback.listen(PORT, '127.0.0.1', () => log(`also listening on http://127.0.0.1:${PORT} (the kiosk, local tools)`));
}

server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT}  (ws://${HOST}:${PORT}/ws)`);
  log(`KC ${VERSION} | model=${MODEL} effort=${EFFORT}`);
  log(`memory db=${KLAUS_DB}`);
  // A missing database is not an error to SQLite — klaus_memory creates an
  // empty one and Kacey then runs with no memory and no calendar. Say so.
  if (!existsSync(KLAUS_DB)) {
    log(`WARNING: ${KLAUS_DB} does not exist — an empty one will be created ` +
        'and Kacey will have no memory and no calendar. Set KLAUS_DB.');
  }
  log(`allowed tools (${ALLOWED_TOOLS.length}): ${[...MEMORY_TOOLS].join(', ')}`);
  if (PREVIEW) {
    /* A preview of a core-lane branch (plugins/self-build): no screen; each
       plugin decides its own preview behaviour from config.PREVIEW. */
    log('PREVIEW of a kaceyFeature branch — no night routine, no screen, no music');
    return;
  }
  /* The bedside screen's idle check (core/screen.js). Its timeout is the
     night's setting (the night-and-morning plugin sets it through
     ctx.screen.setIdleMinutes) — three minutes without that plugin. */
  screen.startScreen({ getIdleMinutes: () => { try { return screenIdle(); } catch { return 3; } } });
});

/* Stopping cleanly. `code` 1 is a restart (POST /api/system/restart, the
   self-build plugin's switch to a new version): systemd's Restart=on-failure /
   always starts the new code. The plugins stop (ctx.onStop: the preview
   process, an agent run, the lightsd listener) and kacey.db closes in
   skeleton.stop(). */
function shutdown(code = 0) {
  auth.stop();
  screen.stopScreen();
  for (const ws of wss.clients) ws.close();
  loopback?.close();
  setTimeout(() => process.exit(code), 2000);
  Promise.resolve()
    .then(() => skeleton.stop())
    .catch((err) => log(`skeleton stop failed: ${err?.message || err}`))
    .finally(() => server.close(() => process.exit(code)));
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    log(`${sig} — shutting down`);
    shutdown(0);
  });
}
