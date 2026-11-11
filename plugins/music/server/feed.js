/**
 * music — nowplayingd's status feed, read by the server (Kacey 2).
 *
 * Kacey 1's mini player opened nowplayingd's /ws (ws://<host>:8081/ws)
 * straight from every browser. Kacey 2 keeps one connection here, in the
 * plugin, and hands each status to the pages as a `music.status` frame, so a
 * phone behind https or a page that cannot reach :8081 still sees what plays.
 *
 * nowplayingd is optional: knock politely, less often the longer it is away
 * (2 s doubling to 60 s, as the browser did). `status` is null while it is down.
 *
 *   const feed = createFeed({ url: () => 'http://127.0.0.1:8081', onStatus, log });
 *   feed.start(); feed.stop(); feed.status; feed.connected
 */

async function wsCtor() {
  if (typeof globalThis.WebSocket === 'function') return globalThis.WebSocket;
  const mod = await import('ws');            // Node 20: the ws package Kacey already has
  return mod.WebSocket || mod.default;
}

export function wsUrlOf(httpUrl) {
  const u = new URL(String(httpUrl));
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/ws';
  u.search = '';
  return u.href;
}

export function createFeed({ url, onStatus = () => {}, log = () => {}, WebSocketImpl = null,
  setTimer = setTimeout, clearTimer = clearTimeout, minRetryMs = 2000, maxRetryMs = 60000 } = {}) {
  let ws = null;
  let running = false;
  let retry = minRetryMs;
  let timer = null;
  let status = null;
  let connected = false;
  let lastJson = 'null';

  function publish(next) {
    const json = JSON.stringify(next ?? null);
    status = next ?? null;
    if (json === lastJson) return;
    lastJson = json;
    try { onStatus(status); } catch (e) { log(`feed listener: ${e.message}`); }
  }

  async function connect() {
    if (!running || ws) return;
    let Ctor;
    try { Ctor = WebSocketImpl || await wsCtor(); } catch (e) { log(`feed: no WebSocket (${e.message})`); return; }
    if (!running || ws) return;
    let sock;
    try { sock = new Ctor(wsUrlOf(url())); } catch (e) { schedule(); return; }
    ws = sock;
    sock.onopen = () => { retry = minRetryMs; connected = true; };
    sock.onmessage = (ev) => {
      let data;
      try { data = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      publish(data);
    };
    sock.onerror = () => { /* onclose follows */ };
    sock.onclose = () => {
      if (ws === sock) ws = null;
      connected = false;
      publish(null);
      schedule();
    };
  }

  function schedule() {
    if (!running || timer) return;
    const wait = retry;
    retry = Math.min(retry * 2, maxRetryMs);
    timer = setTimer(() => { timer = null; connect(); }, wait);
  }

  return {
    start() {
      if (running) return;
      running = true;
      retry = minRetryMs;
      connect();
    },
    stop() {
      running = false;
      if (timer) { clearTimer(timer); timer = null; }
      const w = ws;
      ws = null;
      connected = false;
      if (w) {
        w.onclose = null; w.onmessage = null; w.onerror = null;
        try { w.close(); } catch { /* already gone */ }
      }
      publish(null);
    },
    /** A status from elsewhere (a control POST's answer): shown at once, the feed confirms it. */
    push(next) { if (next && typeof next === 'object') publish(next); },
    get status() { return status; },
    get connected() { return connected; },
    get running() { return running; },
  };
}
