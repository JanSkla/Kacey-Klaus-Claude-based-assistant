/**
 * lights — listening to lightsd (copied from Kacey 1 lightsd.js).
 *
 * lightsd owns the lamps and the sleep button; Kacey only reads it. It pushes
 * its whole status over /ws about five times a second, so a press is seen
 * almost at once and a dropped socket is itself the "lightsd went away"
 * signal. While the socket is down, /api/status is polled every 30 s and the
 * socket keeps being retried with backoff. Nothing here ever writes to lightsd.
 *
 * Kacey 2 changes: the 30 s poll runs on an injected `every(ms, fn) -> cancel`
 * (the plugin passes ctx.schedule.every), the mode changes are reported
 * through `onMode`, and the last status is readable (`last()`) for the
 * lights.v1 service. The pure diff lives in diff.js.
 */

import WebSocket from 'ws';

export const POLL_MS = 30000;
const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 60000;

function defaultEvery(ms, fn) {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
}

/**
 * The live subscription. `onStatus(status, first)` gets every status (first =
 * the baseline of a new connection); the caller runs diffLightsd itself,
 * because only it knows Kacey's sleep state. `onMode(mode)` gets every change
 * of 'ws' | 'poll' | 'down'.
 */
export function makeLightsdClient({ url, onStatus, onMode = () => {}, log = () => {}, every = defaultEvery }) {
  const base = String(url).replace(/\/+$/, '');
  const wsUrl = base.replace(/^http/, 'ws') + '/ws';

  let ws = null;
  let mode = 'down';           // 'ws' | 'poll' | 'down'
  let last = null;             // the last status seen, whatever the channel
  let lastAt = null;
  let fresh = true;            // the next status is the first on its channel
  let backoff = BACKOFF_MIN_MS;
  let retryTimer = null;
  let cancelPoll = null;
  let stopped = false;
  let warnedDown = false;      // "unreachable" is said once per outage, not every 30 s

  function setMode(m) {
    if (m === mode) return;
    mode = m;
    try { onMode(m); } catch (err) { log(`lightsd mode handler failed: ${err.message}`); }
  }

  function deliver(status) {
    if (!status || typeof status !== 'object') return;
    const first = fresh;
    fresh = false;
    last = status;
    lastAt = new Date().toISOString();
    try { onStatus(status, first); } catch (err) { log(`lightsd status handler failed: ${err.message}`); }
  }

  async function poll() {
    if (stopped) return;
    try {
      const r = await fetch(base + '/api/status', { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const status = await r.json();
      if (stopped) return;
      if (mode !== 'ws') setMode('poll');
      warnedDown = false;
      deliver(status);
    } catch (err) {
      if (stopped) return;
      // A missed poll breaks the chain: the next success is a baseline again.
      if (!warnedDown) {
        warnedDown = true;
        log(`lightsd unreachable at ${base} (${err.message}); no sleep signal until it answers`);
      }
      if (mode !== 'ws') setMode('down');
      fresh = true;
    }
  }

  function startPolling() {
    if (cancelPoll || stopped) return;
    fresh = true;
    poll();
    cancelPoll = every(POLL_MS, poll);
  }

  function stopPolling() {
    if (cancelPoll) { try { cancelPoll(); } catch { /* gone */ } }
    cancelPoll = null;
  }

  function connect() {
    if (stopped) return;
    let opened = false;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      log(`lightsd ws failed to start (${err.message})`);
      scheduleRetry();
      return;
    }

    ws.on('open', () => {
      opened = true;
      backoff = BACKOFF_MIN_MS;
      stopPolling();
      setMode('ws');
      fresh = true;
      log(`lightsd connected (${wsUrl})`);
    });

    ws.on('message', (raw) => {
      let status;
      try { status = JSON.parse(raw.toString()); } catch { return; }
      deliver(status);
    });

    ws.on('error', () => { /* 'close' follows; the reason is not actionable */ });

    ws.on('close', () => {
      ws = null;
      if (stopped) return;
      // A retry that never opened leaves a working poll alone.
      if (opened) {
        log('lightsd connection lost; polling /api/status meanwhile');
        setMode('down');
      }
      startPolling();
      scheduleRetry();
    });
  }

  function scheduleRetry() {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, backoff);
    retryTimer.unref?.();
    backoff = Math.min(BACKOFF_MAX_MS, backoff * 2);
  }

  return {
    start() { stopped = false; connect(); },
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      retryTimer = null;
      stopPolling();
      try { ws?.close(); } catch { /* gone */ }
      ws = null;
    },
    /** The last raw status of lightsd, or null. */
    last() { return last; },
    status() {
      return {
        mode,
        seen_at: lastAt,
        sleeping: !!(last && last.sleep),
        wake_at: last?.wake_at ?? null,
        morning_peak_at: last?.morning_peak_at ?? null,
      };
    },
  };
}
