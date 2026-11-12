/**
 * Kacey 2 — the device routes: the bedside screen, presence and the voice
 * bridge to the music visual (frozen contracts, SKELETON-API.md §0). Moved
 * from Kacey 1 server.js unchanged.
 *
 *   GET/POST /api/screen/lock   the header's lock: the panel never goes dark on
 *                               its own while it is on (core/screen.js)
 *   GET/POST /api/screen/keep   the same lock under its old name, for
 *                               nowplayingd's corner widget (lights repo)
 *   POST /api/presence          the mouse over the music visual: wakes a dark
 *                               panel, keeps a lit one lit — a signal, not a request
 *   GET  /api/next              the next timed event or task ("DALŠÍ")
 *   GET  /api/voice             the voice bridge's state + lock + next
 *   GET  /api/voice/events      the same as a stream (SSE), next refreshed each minute
 *   POST /api/wake              ask the kiosk page to listen (409 without one)
 *   POST /api/voice/stop        stop listening
 *
 * The music visual's widget is a different origin, so these routes (and only
 * these) answer CORS for loopback, kaceybody and the tailnet.
 */

import express from 'express';

import { nextItem } from '../voicebridge.js';

/**
 * The next timed event or task, for the widget's "DALŠÍ" row (/api/next,
 * frozen): the calendar plugin's calendar.v1 and the tasks plugin's tasks.v1
 * through the service registry; either one off simply contributes nothing.
 */
export function makeNextUp(services, log = () => {}) {
  return function nextUp() {
    const now = new Date();
    let events = [];
    try {
      if (services.has('calendar.v1')) {
        events = services.use('calendar.v1').range(new Date(now.getTime() - 86400000), new Date(now.getTime() + 3 * 86400000));
      }
    } catch (err) { log(`next: calendar unavailable (${err.message})`); }
    let tasks = [];
    try { if (services.has('tasks.v1')) tasks = services.use('tasks.v1').list() || []; } catch (err) { log(`next: tasks unavailable (${err.message})`); }
    return nextItem({ events, tasks, now });
  };
}

const VOICE_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|kaceybody(\.[a-z0-9-]+\.ts\.net)?|100\.\d+\.\d+\.\d+)(:\d+)?$/;
const CORS_PATHS = ['/api/voice', '/api/next', '/api/wake', '/api/presence', '/api/screen/lock', '/api/screen/keep'];

export function voiceCors(req, res, next) {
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
 * `voice` the voice bridge (core/voicebridge.js), `screen` core/screen.js,
 * `nextUp()` -> the next item or null, `noteInteraction(kind)`.
 */
export function deviceRouter({ voice, screen, nextUp, noteInteraction = () => {} }) {
  const r = express.Router();
  const small = express.json({ limit: '1kb' });
  r.use(CORS_PATHS, voiceCors);

  r.get('/api/screen/lock', (_req, res) => res.json({ lock: screen.isLocked() }));
  r.post('/api/screen/lock', small, (req, res) => {
    const on = req.body && req.body.on;
    if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
    res.json({ lock: screen.setLock(on, 'button') });
  });

  r.get('/api/screen/keep', (_req, res) => res.json({ keep: screen.isLocked() }));
  r.post('/api/screen/keep', small, (req, res) => {
    const on = req.body && req.body.on;
    if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
    res.json({ keep: screen.setLock(on, 'visual') });
  });

  r.post('/api/presence', (_req, res) => {
    screen.wake('pointer');
    res.status(204).end();
  });

  r.get('/api/next', (_req, res) => res.json({ next: nextUp() }));

  r.get('/api/voice', (_req, res) => res.json({ ...voice.status(), lock: screen.isLocked(), next: nextUp() }));

  /* A stream rather than polling: the transcript changes several times a
     second while she listens. The next item rides along and is refreshed each
     minute, so the widget needs one connection for everything. */
  r.get('/api/voice/events', (req, res) => {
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

  r.post('/api/wake', (_req, res) => {
    if (!voice.wake()) return res.status(409).json({ error: 'Kacey teď nemá stránku, která by mohla poslouchat.' });
    noteInteraction('wake');
    res.status(202).json(voice.status());
  });

  r.post('/api/voice/stop', (_req, res) => {
    voice.stop();
    res.status(202).json(voice.status());
  });

  return r;
}
