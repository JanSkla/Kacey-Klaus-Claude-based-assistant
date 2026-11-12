/**
 * Kacey — backend.
 *
 * Browser (voice+text UI)  ->  this server  ->  Claude Agent SDK  ->  klaus_memory MCP
 *
 * One WebSocket connection == one continuous Claude session (core/session.js
 * KaceySession). Kacey 2: the plugin skeleton (core/skeleton.js) is created
 * right after the express app, so its routes and the plugin route dispatcher
 * come before the Kacey 1 routes below (strangler: a legacy prefix is claimed
 * only by an ENABLED plugin that declares it; otherwise the Kacey 1 handler
 * here answers). It starts just before the listeners open.
 */

import express from 'express';
import { WebSocketServer } from 'ws';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

import * as appstate from './appstate.js';
import { nextItem, createVoiceBridge } from './voicebridge.js';
import { makeAppServer, APP_SERVER_NAME, APP_TOOL_NAMES, setWriteListener, setUpgradeHandler } from './app-tools.js';
import * as selfupdate from './selfupdate.js';
import * as screen from './screen.js';
import { kvGet, kvSet } from './db.js';
import { createSttAdapter } from './core/stt.js';
import { turnClock } from './public/js/core/due.js';
import { setDescribeSource } from './app-tools.js';
import { createSkeleton } from './core/skeleton.js';
import { KaceySession, explainError, NUDGE_START, isTurnStart } from './core/session.js';
import { loadCorePersona, makePersonaComposer, composePersona } from './core/persona.js';
import { createLlmService } from './core/llm.js';
import { coreServers, CORE_TOOL_NAMES } from './core/core-tools.js';

import {
  HERE, VERSION, PORT, HOST, MODEL, EFFORT, PERSONA_PATH, PUBLIC_DIR,
  PYTHON_BIN, KLAUS_MEMORY_PYTHONPATH, KLAUS_DB, KLAUS_CALENDARS, KLAUS_ENV_FILE,
  MCP_SERVERS, MEMORY_TOOLS, ALLOWED_TOOLS, CHAT_DISALLOWED_TOOLS,
  FALLBACK_PERSONA, OWNER_PROFILE, TURN_CONTEXT,
  XTTS_URL, STT_URL, VOICES, DEFAULT_VOICE, TTS_DOTS, NOWPLAYING_URL,
  LOGICAL_DAY_START_HOUR, LIGHTSD_URL, PREVIEW, SELFUPDATE, STORAGE_DIR, BRIEF_AUDIO_DIR,
} from './config.js';

/** What the page may report as an interaction (the night's sleep state listens). A mouse move is not one. */
const INTERACTION_KINDS = ['pointer', 'key', 'touch', 'wake', 'message'];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const log = (...a) => console.log('[kacey]', ...a);

// ---------------------------------------------------------------------------
// HTTP + WebSocket
// ---------------------------------------------------------------------------

/* The core persona (persona/core.md, or KACEY_PERSONA_PATH): Kacey 1's
   persona plus a {{PLUGINS}} slot the enabled plugins' fragments go into. */
const persona = loadCorePersona();
const composePersonaFor = makePersonaComposer(persona);
const app = express();

/* ---------------------------------------------------------------------------
 * Kacey 2 — the plugin skeleton (core/skeleton.js, docs/redesign/SKELETON-API.md).
 *
 * Created here, before any Kacey 1 route, so /api/plugins, /api/system,
 * /api/layouts, /plugins/<id>/… and the plugin route dispatcher are mounted
 * first. The dispatcher claims a legacy prefix only for a RUNNING plugin
 * that declares it in manifest.routes; for anything else it falls through
 * to the Kacey 1 handlers below, so a path is never handled twice.
 *
 * The platform services (TTS, voice bridge, …) are defined further down;
 * `platform` is filled in before skeleton.start(), which is when plugins get
 * their ctx.
 * ------------------------------------------------------------------------- */

/** Open chat sessions, for skeleton sendTo(sessionId, frame). */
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
    // The voice plugin's /api/voices names the default XTTS speaker.
    DEFAULT_VOICE,
    // The storage plugin keeps serving Kacey 1's folder (KACEY_STORAGE_DIR, else data/storage).
    STORAGE_DIR,
    // The night-and-morning plugin keeps Kacey 1's brief audio folder (KACEY_BRIEF_AUDIO_DIR, else data/brief-audio)
    // and puts the owner's profile into the night's reasoning pass.
    BRIEF_AUDIO_DIR, OWNER_PROFILE,
    ...(process.env.KACEY_DB ? { KACEY_DB: process.env.KACEY_DB } : {}),
    shutdown: () => shutdown(1),
    services: platform,
  },
  log: (...a) => console.log('[kacey]', ...a),
});
// app_read "all" also lists what the plugins describe (ctx.describe).
setDescribeSource(() => skeleton.describe());
/* SHIM until the skeleton routes WebSocket upgrades: the lights plugin's frame proxy (/lights/). */
const lightsService = () => (skeleton.services.has('lights.v1') ? skeleton.services.use('lights.v1') : null);
/* SHIM until the core cleanup (Controller → settings): the Controller's
   switches (settings.sources: which calendars the night's rules see) are
   still the core settings document; the night-and-morning plugin reads them
   through this core-provided service. */
skeleton.services.provide('appsettings.v1', { get: () => appstate.get().settings }, 'core');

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

/** A stored session as the transcript shows it: user and Kacey text, and
 *  after each answer the plugins' chat cards for that turn ({ role: 'card',
 *  frame } — skeleton.historyCards / ctx.history.cards; the web-search
 *  plugin's sources card was Kacey 1 { role: 'web', frames }). */
function transcriptOf(messages) {
  const out = [];
  const cards = skeleton.historyCards(messages);
  let turn = -1;
  const sources = () => { if (turn >= 0) for (const frame of cards[turn] || []) out.push({ role: 'card', frame }); };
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

/* The night routine (/api/night…, /api/proposals…, /api/rules…, /api/morning…,
   /api/brief/audio/…) is the night-and-morning plugin's: plugins/night-and-morning,
   served under the same paths (manifest routes). */

/* GET /api/voices (the XTTS speakers for the voice select) is the voice
   plugin's route (plugins/voice). */

/* ---------------------------------------------------------------------------
 * The application document — tasks, journal, routine, timers (their plugins' sections), settings.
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
  // Kacey 2: sections owned by an enabled plugin (ctx.appSection) come from it.
  let owned = {};
  try { owned = skeleton.appSections.read(); } catch (err) { log(`plugin app sections not read: ${err.message}`); }
  res.json({ ...appstate.get(), ...owned, deniedTools: CHAT_DISALLOWED_TOOLS });
});

app.put('/api/app/:section', express.json({ limit: '1mb' }), async (req, res) => {
  const name = String(req.params.section || '');
  /* Kacey 2 (SKELETON-API §4.10): a section an enabled plugin owns goes to
     that plugin, which broadcasts app_changed itself; the rest stays here. */
  if (skeleton.appSections.has(name)) {
    const value = req.body && Object.prototype.hasOwnProperty.call(req.body, 'value') ? req.body.value : req.body;
    if (value === undefined) return res.status(400).json({ error: 'nothing to store' });
    const origin = typeof req.body?.origin === 'string' ? req.body.origin.slice(0, 64) : (req.get('x-kacey-origin') || null);
    const rev = Number.isInteger(req.body?.base_rev) ? req.body.base_rev : (Number.isInteger(req.body?.rev) ? req.body.rev : undefined);
    try {
      const out = await skeleton.appSections.write(name, value, { origin, rev });
      const extra = out && typeof out === 'object' && !Array.isArray(out) && 'value' in out ? out : { value: out };
      return res.json({ ok: true, section: name, ...extra });
    } catch (err) {
      if (err.code === 'CONFLICT') return res.status(409).json({ error: err.message, tasksRev: err.rev, rev: err.rev });
      return res.status(400).json({ error: err.message });
    }
  }
  if (!appstate.SECTIONS.includes(name)) {
    return res.status(404).json({ error: `unknown section "${name}"` });
  }
  const value = req.body && Object.prototype.hasOwnProperty.call(req.body, 'value')
    ? req.body.value
    : req.body;
  if (value === undefined) return res.status(400).json({ error: 'nothing to store' });

  /* tasks / checklists / taskTags (with the base_rev → 409 contract) are the
     tasks plugin's sections, dispatched above. */
  try {
    const stored = appstate.setSection(name, value);
    res.json({ ok: true, section: name, value: stored });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* The routine on concrete dates — GET /api/routine/days and POST
   /api/routine/alter — is the routine plugin's (plugins/routine, a declared
   legacy route prefix). */

/* The calendar (GET /api/calendar, /api/calendar/sources, the event writes,
   the sync, unsure events) is the calendar plugin's: plugins/calendar,
   served under the same paths (manifest routes). */

/* The phone's notifications (POST /api/notify — frozen, the Android relay —
   and /api/notifications…) are the notifications plugin's: plugins/notifications,
   served under the same paths (manifest routes). */

/* The photo gallery (/api/gallery…, /gallery-files/…) is the gallery plugin's
   (plugins/gallery, manifest.routes): the plugin host serves those paths. */

/* Whiteboards (/api/whiteboards…, /api/whiteboard-files, /whiteboard-files/…) are the
   whiteboards plugin's (plugins/whiteboards, manifest.routes); the open board reaches Kacey
   through its turn context (k.turnContext → ctx.turn.context). */

/* Úložiště (/api/storage…: list, the raw streamed upload, delete / restore, download,
   the náhled) is the storage plugin's (plugins/storage, manifest.routes). Its bytes stay
   in Kacey 1's STORAGE_DIR (config.js), passed to the skeleton config below. */

/* Lístečky (/api/stickies…) are the stickies plugin's (plugins/stickies). */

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

/* The idle timeout of the bedside screen, in minutes (ctx.screen.setIdleMinutes). */
const DEFAULT_SCREEN_IDLE = () => 3;
let screenIdle = DEFAULT_SCREEN_IDLE;

const voice = createVoiceBridge({ send: (session, frame) => session.send(frame) });
/* Ducking the music while Kacey listens: the music plugin (plugins/music,
   music.v1), through ctx.voice.subscribe and the core event voice.speaking. */

/** The next timed event or task, for the widget's "DALŠÍ" row (/api/next,
    frozen): the calendar plugin's calendar.v1 and the tasks plugin's tasks.v1;
    either one off simply contributes nothing. */
function nextUp() {
  const now = new Date();
  let events = [];
  try {
    if (skeleton.services.has('calendar.v1')) {
      events = skeleton.services.use('calendar.v1').range(new Date(now.getTime() - 86400000), new Date(now.getTime() + 3 * 86400000));
    }
  } catch (err) {
    log(`next: calendar unavailable (${err.message})`);
  }
  let tasks = [];
  try { if (skeleton.services.has('tasks.v1')) tasks = skeleton.services.use('tasks.v1').list() || []; } catch (err) { log(`next: tasks unavailable (${err.message})`); }
  return nextItem({ events, tasks, now });
}

const voicePayload = () => ({ ...voice.status(), lock: screen.isLocked(), next: nextUp() });

/* Presence for plugins (ctx.presence): the last time someone was seen at a
   page — a presence frame, a tap, a message. Listeners hear every sighting
   (throttled to one a minute); the bus gets presence.changed. */
const presence = (() => {
  let last = null;
  let lastEmit = 0;
  const listeners = new Set();
  return {
    get: () => ({ lastSeen: last, present: !!last && Date.now() - Date.parse(last) < 10 * 60000 }),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    note(kind) {
      last = new Date().toISOString();
      if (Date.now() - lastEmit < 60000) return;
      lastEmit = Date.now();
      const state = { ...presence.get(), kind };
      for (const fn of listeners) { try { fn(state); } catch (err) { log(`presence listener failed: ${err.message}`); } }
      try { skeleton.bus.emit('presence.changed', state, { local: true }); } catch { /* bus gone */ }
    },
  };
})();

app.use(['/api/voice', '/api/next', '/api/wake', '/api/presence', '/api/screen/lock', '/api/screen/keep'], voiceCors);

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

/* POST /api/screen/vinyl (the vinyl on the whole screen holds the panel lit)
   is the music plugin's route (plugins/music). */

/* The mouse over the music visual: the same as over the kiosk page — wakes a
   dark screen and keeps a lit one lit (screen.js). A signal, not a request. */
app.post('/api/presence', (_req, res) => {
  screen.wake('pointer');
  res.status(204).end();
});

/* /api/monitor (the second monitor) is the bedside-kiosk plugin's route (plugins/bedside-kiosk). */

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
 * Hlasitost Kacey (GET/PUT /api/voice/volume, the voice_volume frame) and
 * speech-to-text (POST /api/stt, /api/stt/health, /api/stt/model, the `stt`
 * frame) are the voice plugin's routes now (plugins/voice) — the frozen paths
 * keep answering through its manifest.routes. The core keeps ctx.stt, a thin
 * adapter to the same sidecar (core/stt.js).
 * ------------------------------------------------------------------------- */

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
/* Kacey 2: what the plugins get as ctx.llm / ctx.tts / ctx.stt / ctx.screen /
   ctx.presence / ctx.voice / ctx.hostServices (core/plugins/ctx.js). Filled in
   here because these live further up this file; the plugins only receive
   them at skeleton.start(), below. */
Object.assign(platform, {
  llm: createLlmService({ log: (...a) => log('[llm]', ...a) }),
  tts: {
    synthesize: async (text, v = DEFAULT_VOICE) => (await synthesize(text, v)).audio,
    voices: () => VOICES,
  },
  stt: createSttAdapter({ url: STT_URL }),
  screen: {
    hold: (reason, ms = 0) => screen.hold(String(reason), true, { ttlMs: Number(ms) || 0 }),
    release: (reason) => screen.hold(String(reason), false),
    isLocked: () => screen.isLocked(),
    onLockChange: (fn) => screen.onLockChange(fn),
    /* v2.0 additions (plugin night-and-morning): the bedside panel as the night
       and the morning drive it (screen.js). */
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

app.post('/share-target', (_req, res) => res.redirect(303, '/#main'));

/* The branch's preview, framed in the comparison on this origin (selfupdate.js). */
if (SELFUPDATE) app.use('/preview', selfupdate.previewHttp);

/* /lights/ (lightsd framed on this origin) is the lights plugin's route (plugins/lights). */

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
  // SHIM until the skeleton routes WebSocket upgrades: the lights plugin's frame proxy.
  if (pathname.startsWith('/lights/')) { const l = lightsService(); if (l) l.proxyUpgrade(req, socket, head); else socket.destroy(); return; }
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
  /* core/session.js: the Kacey 1 turn engine plus the enabled plugins' MCP
     servers, persona fragments and turn hooks (skeleton.llm), the legacy
     kacey-app tools (app-tools.js) while they are being ported, and the
     always-on kacey-core server (layout_edit). Recycled at the next turn
     boundary whenever the plugin set changes. */
  const session = new KaceySession(ws, {
    skeleton,
    persona: composePersonaFor,
    embed,
    resume,
    legacyServer: { name: APP_SERVER_NAME, make: makeAppServer, toolNames: APP_TOOL_NAMES },
    chats,
    log,
    PREVIEW,
    toolAllowed: (name) => appstate.toolAllowed(name),
    coreMcpServers: coreServers(MCP_SERVERS, {
      skeleton,
      broadcast: (frame) => broadcast(frame),
      turn: { send: (frame) => session.send(frame), sessionId: () => session.sessionId },
    }),
    coreAllowedTools: [...ALLOWED_TOOLS, ...CORE_TOOL_NAMES],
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
    features: ['night', 'voicecast', 'notifications', 'history', 'plugins', ...(SELFUPDATE ? ['upgrade'] : [])],
    preview: PREVIEW,
  });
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

    /* Kacey 2: a frame type an enabled plugin declares in clientFrames goes to
       its ctx.ws.on handlers first. The chat's own two never do. */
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
         so `voice.speaking` stays a core event after the voice plugin's
         cutover — the music plugin ducks on it with or without that plugin. */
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

/* Kacey 2: open kacey.db, run the core migrations, start the enabled
   plugins — before the listeners open, so the first page already sees them.
   A broken skeleton must not take Kacey 1 down: it is logged and the app
   runs without plugins. */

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

try {
  await skeleton.start();
} catch (err) {
  log(`WARNING: plugin skeleton failed to start (${err?.stack || err}) — running without plugins`);
}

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
  // Whether the external calendars are wired up: the calendar plugin says so at its start.
  log(`allowed tools (${ALLOWED_TOOLS.length}): ${[...MEMORY_TOOLS].join(', ')}`);
  // Photos left "describing" by the last run: the gallery plugin resumes them at its start.
  if (PREVIEW) {
    log('PREVIEW of a kaceyFeature branch — no night routine, no screen, no music');
    // The calendar's preview sync and sample invitations: the calendar plugin (config.PREVIEW).
    // An empty gallery's sample photos: the gallery plugin (config.PREVIEW).
    // Two sample whiteboards: the whiteboards plugin (config.PREVIEW).
    // A sample sticky note: the stickies plugin (config.PREVIEW).
    // A few files in the Úložiště: the storage plugin (config.PREVIEW).
    return;
  }
  if (SELFUPDATE) {
    setUpgradeHandler((spec, sessionId) => selfupdate.request(spec, sessionId));
    selfupdate.initSelfUpdate({ broadcast, shutdown });
  }
  /* The bedside screen's idle check (screen.js). Its timeout is the night's
     setting (Noc a ráno; the night-and-morning plugin sets it through
     ctx.screen.setIdleMinutes) — three minutes without that plugin. */
  screen.startScreen({ getIdleMinutes: () => { try { return screenIdle(); } catch { return 3; } } });
  /* The night routine (sleep, the night run, the morning) is the
     night-and-morning plugin's: it started with the skeleton. */
});

/* Stopping cleanly. `code` 1 is the switch to a new version (selfupdate.js):
   systemd's Restart=on-failure / always starts the new code. */
function shutdown(code = 0) {
  screen.stopScreen();
  selfupdate.stopSelfUpdate();     // the preview process and any agent run
  appstate.flushNow();            // close the database cleanly
  for (const ws of wss.clients) ws.close();
  loopback?.close();
  setTimeout(() => process.exit(code), 2000);
  // The plugins stop (ctx.onStop, kacey.db closed) before the process goes.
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
