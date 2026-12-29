/**
 * music — server (Kacey 2 plugin, ported from KC 1.0.23).
 *
 * What plays on kaceybody comes from nowplayingd (lights repo,
 * tools/nowplaying, :8081). Kacey 1 talked to it from three places; here all
 * of it is one plugin:
 *
 * - the status feed (server.js had none; every browser opened :8081/ws):
 *   one server-side connection (feed.js), handed to pages as `music.status`
 *   frames and read by GET /p/music/status;
 * - the mini player's controls (browser → :8081/api/player|seek|volume) are
 *   proxied: POST /p/music/player|seek|volume, and the turntable sprite sheet
 *   is GET /p/music/np/<path>;
 * - the ducker (voicebridge.js createDucker, driven from server.js by the
 *   voice bridge's `listening` and the page's `speaking` frame): ducker.js,
 *   driven by ctx.voice.subscribe and the core event `voice.speaking`;
 * - the vinyl screen hold (server.js POST /api/screen/vinyl, screen.hold
 *   'vinyl', 90 s TTL): the same legacy route plus /p/music/vinyl, through
 *   ctx.screen.
 *
 * Provides music.v1 (README.md). Preview and candidates: no feed in a
 * preview, no ducking and no control or hold ever reaches nowplayingd or the
 * screen (ctx.dryRun).
 */

import express from 'express';

import { createDucker } from './ducker.js';
import { createFeed } from './feed.js';

const DEFAULT_URL = 'http://127.0.0.1:8081';
const VINYL_HOLD_MS = 90000;
const ACTIONS = ['play', 'pause', 'next', 'previous'];

/* nowplayingd's corner widget and the visual are another origin: the routes
   server.js answered CORS for (voiceCors) keep doing so — /api/screen/vinyl
   is one of them. Loopback, kaceybody and the tailnet only. */
const VOICE_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|kaceybody(\.[a-z0-9-]+\.ts\.net)?|100\.\d+\.\d+\.\d+)(:\d+)?$/;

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

/** What nowplayingd's page asks Kacey for: these stay hers under /hudba/ (ctx.frameProxy `own`). */
const KACEYS = ['/api/voice', '/api/wake', '/api/presence', '/api/screen'];
const WAITING = '<!doctype html><meta charset="utf-8"><title>Hudba</title><body style="background:#08080B;color:#9a9aa2;font:16px system-ui;margin:24px">Přehrávač neodpovídá.</body>';

export async function start(ctx) {
  const npUrl = () => ctx.hostServices.url('nowplayingd') || ctx.config.NOWPLAYING_URL || DEFAULT_URL;
  const dry = () => ctx.dryRun('external');
  const fetchImpl = (...a) => fetch(...a);

  /* ---- the feed ------------------------------------------------------- */
  let lastTrackKey = null;
  const show = () => ctx.settings.get('showPlayer') !== false;
  const frame = () => ({ type: 'music.status', show: show(), status: show() ? feed.status : null });

  const feed = createFeed({
    url: npUrl,
    log: (m) => ctx.log(m),
    onStatus(status) {
      ctx.frames.broadcast(frame());
      const t = status && status.track;
      const key = JSON.stringify(t ? [t.title || '', t.artist || '', !!status.playing] : null);
      if (key !== lastTrackKey) {
        lastTrackKey = key;
        ctx.events.emit('music.changed', t
          ? { playing: !!status.playing, title: t.title || '', artist: t.artist || '', device: status.device || null }
          : { playing: false, title: null, artist: null, device: null });
      }
    },
  });
  const feedOn = () => !ctx.config.PREVIEW && show();
  const syncFeed = () => { if (feedOn()) feed.start(); else feed.stop(); };
  syncFeed();
  ctx.onStop(() => feed.stop());

  /* ---- ducking -------------------------------------------------------- */
  const ducker = createDucker({
    url: npUrl,
    level: () => ctx.settings.get('duckPercent'),
    fetchImpl,
    log: (m) => ctx.log(m),
    onChange: (ducked) => ctx.events.emit('music.ducked', { ducked }),
  });
  ctx.onStop(() => ducker.dispose());

  /* A preview or a page framed in the comparison is not someone at the
     bedside: no ducking (server.js skips their frames already; a candidate
     is dry-run here). */
  if (!dry()) {
    const off = ctx.voice && typeof ctx.voice.subscribe === 'function'
      ? ctx.voice.subscribe((s) => ducker.update({ listening: !!(s && s.listening) }))
      : null;
    if (typeof off === 'function') ctx.onStop(off);
    ctx.events.on('voice.speaking', (p) => ducker.update({ speaking: !!(p && p.on === true) }));
  }

  ctx.settings.onChange((name) => {
    if (name === 'showPlayer') {
      syncFeed();
      ctx.frames.broadcast(frame());
    }
  });

  /* ---- talking to nowplayingd ----------------------------------------- */
  async function npCall(path, body) {
    const res = await fetchImpl(`${npUrl()}${path}`, body === undefined ? { signal: AbortSignal.timeout(5000) } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function control(path, body) {
    if (dry()) {
      ctx.log(`[dry-run] nowplayingd ${path}`, JSON.stringify(body));
      return { ok: true, status: 200, data: { ...(feed.status || {}), dryRun: true } };
    }
    const out = await npCall(path, body);
    if (out.ok && out.data && typeof out.data === 'object') feed.push(out.data);
    return out;
  }

  /* ---- music.v1 ------------------------------------------------------- */
  const service = {
    /** The last status from nowplayingd's feed, or null (down, off, or a preview). */
    nowPlaying() { return feed.status; },
    /** Ask nowplayingd now (GET /api/now) instead of the feed; null when it does not answer. */
    async refresh() {
      try { const r = await npCall('/api/now'); return r.ok ? r.data : null; } catch { return null; }
    },
    /** Hold the music down for `reason` until unduck(reason). */
    duck(reason = 'service') { return dry() ? Promise.resolve() : ducker.duck(reason); },
    unduck(reason = 'service') { return dry() ? Promise.resolve() : ducker.unduck(reason); },
    /** The raw Kacey 1 input: { listening?, speaking? }. */
    update(state = {}) { return dry() ? Promise.resolve() : ducker.update(state || {}); },
    isDucked() { return ducker.ducked; },
    async control(action) {
      if (!ACTIONS.includes(action)) throw new Error(`neznámý povel "${action}"`);
      return (await control('/api/player', { action })).data;
    },
    async setVolume(percent) {
      const p = Math.max(0, Math.min(100, Math.round(Number(percent))));
      if (!Number.isFinite(p)) throw new Error('hlasitost musí být číslo 0–100');
      return (await control('/api/volume', { percent: p })).data;
    },
    async seek(positionMs) {
      const ms = Math.max(0, Math.round(Number(positionMs)));
      if (!Number.isFinite(ms)) throw new Error('pozice musí být číslo');
      return (await control('/api/seek', { position_ms: ms })).data;
    },
  };
  ctx.services.provide('music.v1', service);

  /* ---- routes --------------------------------------------------------- */
  const r = ctx.routes;
  const json = express.json({ limit: '1kb' });

  r.get('/status', (_req, res) => {
    res.json({ ok: true, show: show(), status: show() ? feed.status : null, connected: feed.connected,
      ducked: ducker.ducked });
  });

  const forward = (path, check) => async (req, res) => {
    const body = check(req.body || {});
    if (body.error) return res.status(400).json({ error: body.error });
    try {
      const out = await control(path, body.value);
      res.status(out.ok ? 200 : (out.status || 502)).json(out.data && typeof out.data === 'object' ? out.data : {});
    } catch (e) {
      ctx.log(`nowplayingd ${path}: ${e.message}`);
      res.status(502).json({ error: 'nowplayingd neodpovídá.' });
    }
  };
  r.post('/player', json, forward('/api/player', (b) => (ACTIONS.includes(b.action)
    ? { value: { action: b.action } } : { error: `action musí být ${ACTIONS.join(' / ')}` })));
  r.post('/volume', json, forward('/api/volume', (b) => (typeof b.percent === 'number' && b.percent >= 0 && b.percent <= 100
    ? { value: { percent: Math.round(b.percent) } } : { error: 'percent musí být číslo 0–100' })));
  r.post('/seek', json, forward('/api/seek', (b) => (typeof b.position_ms === 'number' && b.position_ms >= 0
    ? { value: { position_ms: Math.round(b.position_ms) } } : { error: 'position_ms musí být číslo ≥ 0' })));

  /* The turntable sprite sheet nowplayingd renders per track (status.vinyl.src),
     and anything else of its own the mini player draws: GET only, never above
     its root. */
  const file = (under) => async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rel = under + (req.url || '/');
    if (rel.includes('..') || rel.includes('\\') || !rel.startsWith('/')) return res.status(400).end();
    try {
      const up = await fetchImpl(`${npUrl()}${rel}`, { signal: AbortSignal.timeout(10000) });
      res.status(up.status);
      for (const h of ['content-type', 'cache-control', 'etag', 'last-modified']) {
        const v = up.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await up.arrayBuffer()));
    } catch (e) {
      res.status(502).json({ error: 'nowplayingd neodpovídá.' });
    }
  };
  r.use('/np', file(''));

  /* nowplayingd's own page, the visual, at /hudba/ on Kacey's origin: behind her sign-in, reachable on the
     https address, and the only way the bedside display has to it (tools/kiosk-user.sh closes :8081 there).
     Its page sets the sprite sheet as image.src = "/vinyl/…", which no shim sees: that path is passed on too. */
  const visual = ctx.frameProxy({ prefix: '/hudba', target: npUrl, waiting: WAITING, own: KACEYS });
  r.use('/hudba', (req, res) => {
    if (req.originalUrl === '/hudba' || req.originalUrl.startsWith('/hudba?')) {
      res.redirect(302, '/hudba/' + req.originalUrl.slice('/hudba'.length));
      return;
    }
    if (dry() && req.method !== 'GET' && req.method !== 'HEAD') { res.status(204).end(); return; }
    visual.http(req, res);
  });
  ctx.ws.upgrade('/hudba/', (req, socket, head) => visual.upgrade(req, socket, head));
  r.use('/vinyl', file('/vinyl'));

  /* The vinyl on the whole screen (the kiosk's takeover): nobody taps a
     record playing, so the page says it is up — every 30 s while it is — and
     the screen stays lit without the lock. A page that goes away stops
     holding by itself when the hold expires (VINYL_HOLD_MS). */
  function vinyl(req, res) {
    const on = req.body && req.body.on;
    if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
    const screen = ctx.screen;
    if (screen) {
      if (on) screen.hold('vinyl', VINYL_HOLD_MS);
      else screen.release('vinyl');
    }
    res.status(204).end();
  }
  r.post('/vinyl', json, vinyl);
  r.options('/api/screen/vinyl', voiceCors);
  r.post('/api/screen/vinyl', voiceCors, json, vinyl);

  ctx.health(() => ({
    ok: !feedOn() || feed.connected,
    detail: !feedOn()
      ? (ctx.config.PREVIEW ? 'náhled: bez nowplayingd' : 'přehrávač vypnutý v nastavení')
      : feed.connected ? `nowplayingd ${npUrl()} · ${ducker.ducked ? 'ztlumeno' : 'hlasitost beze změny'}` : `nowplayingd ${npUrl()} neodpovídá`,
  }));
}

export async function stop() { /* feed, ducker and voice subscription close through ctx.onStop */ }
