/**
 * Kacey — the gate in front of everything (docs/redesign/ZABEZPECENI-NAVRH.md).
 *
 * One middleware before every route and one check before every WebSocket. A
 * request gets through when it carries
 *   - a device's cookie (signed in with the password; a browser or the phone),
 *   - the bedside display's cookie (PIN or password; kept in memory only, so a
 *     restart locks the display),
 *   - the phone's relay key — for POST /api/notify and POST /api/location, nothing else,
 *   - the local key from auth.json (tools on this machine, run by the owner).
 * Without a password set nothing is asked (state 'off', core/auth-store.js).
 *
 * Wrong tries only ever wait (5 free, then 30 s, 1, 2 and at most 5 minutes),
 * per device that tries. Nothing locks for good and nothing is deleted.
 */

import express from 'express';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';

import { DEVICE_MAX, PASSWORD_MIN, PIN_RE, checkHash, makeHash, newToken, tokenHash } from './auth-store.js';

export const COOKIE = 'kacey_s';
const YEAR = 365 * 86400;
const FREE_TRIES = 5;
const WAITS = [30, 60, 120, 300];                 // seconds; the last one stays
const FORGET_MS = 3600_000;                       // an hour without a try starts over
const WAITER_MS = 12_000;                         // a locked display asks every 3 s
const SEEN_EVERY_MS = 3600_000;
const RELAY_PATHS = new Set(['/api/notify', '/api/location']);

/* What a page needs to draw the sign-in screen, and nothing that says anything about the owner. */
const OPEN_GET = new Set(['/login', '/api/health', '/manifest.webmanifest', '/sw.js', '/css/login.css', '/js/login.js', '/js/theme-boot.js', '/js/core/sun.js', '/api/auth/state', '/api/auth/wait']);
const OPEN_POST = new Set(['/api/auth/login', '/api/auth/pin', '/api/auth/touch']);
const OPEN_FILES = /^\/(fonts|icons)\/[\w-]+(\.[\w-]+)+$/;

export function readCookie(header, name = COOKIE) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** The Cookie header without Kacey's own: what another local app behind frameProxy may see. */
export function withoutSession(header) {
  return String(header || '').split(';').map((s) => s.trim()).filter((s) => s && !s.startsWith(`${COOKIE}=`)).join('; ');
}

/** The page that sent it is Kacey's own (or it is not a page: no Origin). */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { const { host } = new URL(origin); return host === req.headers.host || host === req.headers['x-forwarded-host']; } catch { return false; }
}

const LOOPBACK = /^(::ffff:)?127\.|^::1$/;
const isLocal = (req) => LOOPBACK.test(req.socket?.localAddress || '') && LOOPBACK.test(req.socket?.remoteAddress || '') && !req.headers['x-forwarded-for'];

/** Who is trying, for the waits. Behind `tailscale serve` the sender is this machine and the header says who it was. */
function sourceOf(req) {
  if (isLocal(req)) return 'local';
  const from = req.socket?.remoteAddress || '?';
  if (from !== req.socket?.localAddress) return from;
  const via = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return `via:${via || from}`;
}

export function createThrottle({ now = Date.now } = {}) {
  const by = new Map();       // source -> { n, until, last }
  function rec(key) {
    const r = by.get(key);
    if (r && now() - r.last > FORGET_MS && now() >= r.until) { by.delete(key); return null; }
    return r || null;
  }
  return {
    /** Seconds to wait before the next try, 0 = go on. */
    wait(key) { const r = rec(key); return r ? Math.max(0, Math.ceil((r.until - now()) / 1000)) : 0; },
    /** A wrong try; the seconds to wait now. */
    miss(key) {
      if (by.size > 500 && !by.has(key)) by.delete(by.keys().next().value);
      const r = rec(key) || { n: 0, until: 0, last: 0 };
      r.n += 1; r.last = now();
      const over = r.n - FREE_TRIES;
      r.until = over < 0 ? 0 : now() + WAITS[Math.min(over, WAITS.length - 1)] * 1000;
      by.set(key, r);
      return this.wait(key);
    },
    clear(key) { by.delete(key); },
    tries: (key) => rec(key)?.n || 0,
  };
}

/* --- the notebook itself: is it on the charger, whose network is it on --- */

const read = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return null; } };

/** { mains: true|false|null, gateway: 'aa:bb:…'|'?'|null } — null where it cannot be known; '?' a gateway without an address yet. */
export function readSurroundings() {
  let mains = null;
  const root = '/sys/class/power_supply';
  try {
    for (const d of readdirSync(root)) {
      if (read(`${root}/${d}/type`) !== 'Mains') continue;
      mains = mains || read(`${root}/${d}/online`) === '1';
    }
  } catch { /* not Linux */ }
  const routes = read('/proc/net/route');
  if (routes == null) return { mains, gateway: undefined };
  const def = routes.split('\n').slice(1).map((l) => l.split(/\s+/)).find((c) => c[1] === '00000000' && c[2] !== '00000000');
  if (!def) return { mains, gateway: null };
  const ip = def[2].match(/../g).reverse().map((h) => parseInt(h, 16)).join('.');
  const row = (read('/proc/net/arp') || '').split('\n').map((l) => l.split(/\s+/)).find((c) => c[0] === ip && c[5] === def[0]);
  return { mains, gateway: row && row[3] !== '00:00:00:00:00:00' ? row[3] : '?' };
}

/**
 * @param o.store          core/auth-store.js
 * @param o.pages          { login: absolute path of login.html }
 * @param o.preview        { on, key } — a preview of a new version: no sign-in, but only through the running Kacey
 * @param o.wake           a tap on the locked display: light the panel
 */
export function createAuth({ store, pages = {}, preview = { on: false }, wake = () => {}, log = () => {}, now = Date.now, surroundings = readSurroundings, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const throttle = createThrottle({ now });
  const kiosks = new Map();        // tokenHash -> { id, at }   (the unlocked display)
  const waiters = new Map();       // id -> { seen, granted }   (locked displays asking)
  const live = new Map();          // identity id -> Set(close())  (open sockets and streams)
  let queue = Promise.resolve();
  let queued = 0;
  const misses = [];
  let chimeAt = 0;
  let guard = null;

  const devices = () => store.get()?.devices || [];

  /* ---- who is it --------------------------------------------------------- */

  function identify(req) {
    const st = store.state();
    if (st === 'off') return { kind: 'open', id: 'open' };
    if (st === 'broken') return null;
    const local = req.headers['x-kacey-local'];
    const key = store.get().localKey;
    if (local && key && isLocal(req)) {
      const a = Buffer.from(tokenHash(local)), b = Buffer.from(tokenHash(key));
      if (timingSafeEqual(a, b)) return { kind: 'local', id: 'local' };
    }
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (bearer) {
      const h = tokenHash(bearer);
      const d = devices().find((x) => x.relay === h);
      return d ? { kind: 'relay', id: d.id, device: d } : null;
    }
    const token = readCookie(req.headers.cookie);
    if (!token) return null;
    const h = tokenHash(token);
    const k = kiosks.get(h);
    if (k) return isLocal(req) ? { kind: 'kiosk', id: k.id } : null;
    const d = devices().find((x) => x.hash === h);
    if (!d) return null;
    if (now() - (Date.parse(d.seen) || 0) > SEEN_EVERY_MS) {
      try { store.update((s) => { const x = s.devices.find((y) => y.id === d.id); if (x) x.seen = new Date(now()).toISOString(); }); }
      catch (err) { log(`auth: last use not written (${err.message})`); }
    }
    return { kind: 'device', id: d.id, device: d };
  }

  /* ---- open connections, so that signing a device out closes them --------- */

  function hold(who, close) {
    if (!who || who.kind === 'local') return () => {};
    if (!live.has(who.id)) live.set(who.id, new Set());
    const set = live.get(who.id);
    set.add(close);
    return () => { set.delete(close); if (!set.size && live.get(who.id) === set) live.delete(who.id); };
  }
  function cut(id) {
    const set = live.get(id);
    live.delete(id);
    for (const close of set || []) { try { close(); } catch { /* gone already */ } }
  }

  /* tools/auth.mjs changes the file from outside: whoever it turned away loses the open sockets too. */
  const sweep = setInterval(() => {
    const st = store.state();
    if (st === 'off') return;
    cut('open');
    const ok = new Set([...devices().map((d) => d.id), ...[...kiosks.values()].map((k) => k.id)]);
    for (const id of [...live.keys()]) if (!ok.has(id)) cut(id);
  }, 10_000);
  sweep.unref?.();

  /* ---- the gate ----------------------------------------------------------- */

  const previewOk = (req) => !preview.key || req.headers['x-kacey-preview'] === preview.key;

  function open(req) {
    if (req.method === 'GET' || req.method === 'HEAD') return OPEN_GET.has(req.path) || OPEN_FILES.test(req.path);
    return req.method === 'POST' && OPEN_POST.has(req.path);
  }

  function gate(req, res, next) {
    if (preview.on) {
      if (req.path === '/api/health' || previewOk(req)) return next();
      return res.status(403).json({ ok: false, error: 'Náhled se otevírá jen v Kacey.' });
    }
    const who = identify(req);
    if (who?.kind === 'open') { res.on('close', hold(who, () => res.destroy())); return next(); }
    const reads = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (!reads && !sameOrigin(req)) return res.status(403).json({ ok: false, error: 'Požadavek z cizí stránky.' });
    if (who?.kind === 'relay') {
      if (req.method === 'POST' && RELAY_PATHS.has(req.path)) return next();
      return res.status(403).json({ ok: false, error: 'Tenhle klíč umí jen předat oznámení.' });
    }
    if (who) {
      req.kaceyAuth = who;
      const release = hold(who, () => res.destroy());
      res.on('close', release);
      return next();
    }
    if (open(req)) return next();
    if (req.method === 'GET' && /\btext\/html\b/.test(req.headers.accept || '')) {
      return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    // The share target opens the page; the picture itself is lost, as without the service worker.
    if (req.method === 'POST' && req.path === '/share-target') return res.redirect(303, '/login');
    return res.status(401).json({ ok: false, login: true, error: 'Nejdřív se přihlas.' });
  }

  /** Before a WebSocket: the identity, or null when it was refused and closed. */
  function gateUpgrade(req, socket) {
    const refuse = (line) => { try { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { socket.destroy(); } return null; };
    if (preview.on) return previewOk(req) ? { kind: 'open', id: 'open' } : refuse('403 Forbidden');
    if (!sameOrigin(req)) return refuse('403 Forbidden');
    const who = identify(req);
    if (!who || who.kind === 'relay') return refuse('401 Unauthorized');
    socket.on('close', hold(who, () => socket.destroy()));
    return who;
  }

  /* ---- signing in ---------------------------------------------------------- */

  /** One try at a time, and slower once many went wrong everywhere (guessing from many addresses). */
  function attempt(req, secret, rec) {
    const key = sourceOf(req);
    const wait = throttle.wait(key);
    if (wait) return Promise.resolve({ ok: false, wait });
    if (queued >= 8) return Promise.resolve({ ok: false, wait: 5 });
    queued++;
    const run = queue.then(async () => {
      const again = throttle.wait(key);               // the try before this one was wrong too
      if (again) return { ok: false, wait: again };
      while (misses.length && now() - misses[0] > 600_000) misses.shift();
      if (misses.length > 30) await sleep(1000);
      if (await checkHash(secret, rec)) { throttle.clear(key); return { ok: true }; }
      misses.push(now());
      const w = throttle.miss(key);
      log(`auth: wrong try from ${key} (${throttle.tries(key)}×)`);
      return { ok: false, wait: w };
    }).finally(() => { queued--; });
    queue = run.catch(() => {});
    return run;
  }

  const setCookie = (req, res, value, maxAge) => {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.append('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}${maxAge == null ? '' : `; Max-Age=${maxAge}`}`);
  };
  const say = (wait) => (wait ? 'Teď chvíli počkej, pak to zkus znovu.' : null);

  function openKiosk(req, res) {
    const token = newToken();
    const id = `kiosk:${tokenHash(token).slice(0, 8)}`;
    kiosks.set(tokenHash(token), { id, at: now() });
    setCookie(req, res, token, null);
    startGuard();
    log('auth: the bedside display is unlocked');
  }

  function lockKiosk(why) {
    const had = [...kiosks.values()];
    kiosks.clear();
    for (const w of waiters.values()) w.granted = false;
    for (const k of had) cut(k.id);
    if (guard) { clearInterval(guard); guard = null; }
    if (had.length) log(`auth: the bedside display is locked (${why})`);
    return had.length > 0;
  }

  /* While the display is open: off the charger for 30 s, on another network, or five minutes without one → locked. */
  function startGuard() {
    if (guard) clearInterval(guard);
    const home = surroundings();
    let unplugged = 0, offline = 0;
    guard = setInterval(() => {
      const s = surroundings();
      if (home.mains && s.mains === false) { unplugged = unplugged || now(); if (now() - unplugged >= 30_000) return lockKiosk('off the charger'); } else unplugged = 0;
      if (home.gateway) {
        if (s.gateway === null) { offline = offline || now(); if (now() - offline >= 300_000) return lockKiosk('no network'); } else offline = 0;
        if (home.gateway !== '?' && s.gateway && s.gateway !== '?' && s.gateway !== home.gateway) return lockKiosk('another network');
        if (home.gateway === '?' && s.gateway && s.gateway !== '?') home.gateway = s.gateway;
      }
    }, 5000);
    guard.unref?.();
  }

  const waiting = () => [...waiters.values()].some((w) => now() - w.seen < WAITER_MS);

  /* ---- the routes ----------------------------------------------------------- */

  function router() {
    const r = express.Router();
    const small = express.json({ limit: '4kb' });
    const text = (v, max = 200) => (typeof v === 'string' && v.length <= max ? v : '');

    r.get('/login', (_req, res) => {
      if (store.state() === 'off') return res.redirect(302, '/');
      res.set('Cache-Control', 'no-store').set('X-Frame-Options', 'SAMEORIGIN').sendFile(path.basename(pages.login), { root: path.dirname(pages.login) });
    });

    /* What the sign-in page has to know. `signedIn` also tells a page whose socket was closed what happened. */
    r.get('/api/auth/state', (req, res) => {
      const st = store.state();
      const who = identify(req);
      res.set('Cache-Control', 'no-store').json({
        ok: true, state: st, signedIn: !!who && who.kind !== 'relay', kind: who?.kind || null,
        local: isLocal(req), pin: st === 'on' && isLocal(req) && !!store.get()?.pin, wait: throttle.wait(sourceOf(req)),
      });
    });

    /* { password, name, kind: 'browser'|'phone', kiosk } → a cookie; the phone gets its relay key too. */
    r.post('/api/auth/login', small, async (req, res) => {
      if (store.state() !== 'on') return res.status(409).json({ ok: false, error: store.state() === 'broken' ? 'Soubor s heslem nejde přečíst.' : 'Heslo není nastavené.' });
      const b = req.body || {};
      const got = await attempt(req, text(b.password), store.get().password);
      if (!got.ok) return res.status(got.wait ? 429 : 401).json({ ok: false, wait: got.wait, error: say(got.wait) || 'Tohle heslo nesedí.' });
      if (b.kiosk === true && isLocal(req)) { openKiosk(req, res); return res.json({ ok: true }); }
      const token = newToken();
      const relay = b.kind === 'phone' ? newToken() : null;
      const at = new Date(now()).toISOString();
      const old = readCookie(req.headers.cookie);
      const gone = store.update((s) => {
        const before = s.devices.map((d) => d.id);
        if (old) s.devices = s.devices.filter((d) => d.hash !== tokenHash(old));
        s.devices.push({
          id: newToken().slice(0, 12), hash: tokenHash(token), ...(relay ? { relay: tokenHash(relay) } : {}),
          name: text(b.name, 60).trim() || 'Zařízení', kind: relay ? 'phone' : 'browser', created: at, seen: at,
        });
        s.devices.sort((x, y) => (x.seen < y.seen ? 1 : -1)).splice(DEVICE_MAX);
        const kept = new Set(s.devices.map((d) => d.id));
        return before.filter((id) => !kept.has(id));
      });
      gone.forEach(cut);
      setCookie(req, res, token, YEAR);
      log(`auth: signed in from ${sourceOf(req)}`);
      res.json({ ok: true, ...(relay ? { relay } : {}) });
    });

    /* The PIN opens only the display of this machine. */
    r.post('/api/auth/pin', small, async (req, res) => {
      if (!isLocal(req)) return res.status(403).json({ ok: false, error: 'PIN platí jen na displeji u postele.' });
      if (store.state() !== 'on' || !store.get().pin) return res.status(409).json({ ok: false, error: 'PIN není nastavený, použij heslo.' });
      const got = await attempt(req, text(req.body?.pin), store.get().pin);
      if (!got.ok) return res.status(got.wait ? 429 : 401).json({ ok: false, wait: got.wait, error: say(got.wait) || 'Tenhle PIN nesedí.' });
      openKiosk(req, res);
      res.json({ ok: true });
    });

    /* The locked display asks here: did somebody unlock it from a phone, is it time to wake up. */
    r.get('/api/auth/wait', (req, res) => {
      if (!isLocal(req)) return res.status(403).json({ ok: false });
      const id = text(req.query.id, 40);
      if (!id) return res.status(400).json({ ok: false });
      for (const [k, w] of waiters) if (now() - w.seen > WAITER_MS) waiters.delete(k);
      const w = waiters.get(id) || { granted: false };
      w.seen = now();
      if (waiters.size < 20 || waiters.has(id)) waiters.set(id, w);
      res.set('Cache-Control', 'no-store');
      if (w.granted && store.state() === 'on') { waiters.delete(id); openKiosk(req, res); return res.json({ ok: true, open: true }); }
      res.json({ ok: true, open: store.state() === 'off', chime: now() - chimeAt < 60_000 ? chimeAt : 0 });
    });

    r.post('/api/auth/touch', (req, res) => { if (isLocal(req)) wake(); res.status(204).end(); });

    /* ---- from here on somebody is signed in (the gate) ---- */

    const mine = (req, res, next) => {
      if (req.kaceyAuth?.kind === 'device') return next();
      if (store.state() === 'off') return res.status(409).json({ ok: false, off: true, error: 'Přihlášení není zapnuté.' });
      return res.status(403).json({ ok: false, error: 'Tohle jde jen z telefonu nebo počítače.' });
    };

    r.get('/api/auth/devices', mine, (req, res) => {
      res.set('Cache-Control', 'no-store').json({
        ok: true,
        devices: devices().map((d) => ({ id: d.id, name: d.name, kind: d.kind, created: d.created, seen: d.seen, me: d.id === req.kaceyAuth.id })),
        display: { open: kiosks.size > 0, waiting: waiting(), pin: !!store.get().pin },
      });
    });

    r.post('/api/auth/devices/remove', mine, small, (req, res) => {
      const id = text(req.body?.id, 40);
      const was = store.update((s) => { const n = s.devices.length; s.devices = s.devices.filter((d) => d.id !== id); return n !== s.devices.length; });
      if (!was) return res.status(404).json({ ok: false, error: 'Tohle zařízení už přihlášené není.' });
      res.json({ ok: true });
      res.once('finish', () => cut(id));
      log('auth: a device was signed out');
    });

    r.post('/api/auth/logout', (req, res) => {
      const who = req.kaceyAuth;
      if (who?.kind === 'kiosk') { res.json({ ok: true }); res.once('finish', () => lockKiosk('by hand')); return; }
      if (who?.kind === 'device') store.update((s) => { s.devices = s.devices.filter((d) => d.id !== who.id); });
      setCookie(req, res, '', 0);
      res.json({ ok: true });
      if (who) res.once('finish', () => cut(who.id));
    });

    /* Everything but the device that asks: the other devices signed out, the display locked. */
    r.post('/api/auth/lock-all', mine, (req, res) => {
      const me = req.kaceyAuth.id;
      const gone = store.update((s) => { const out = s.devices.filter((d) => d.id !== me).map((d) => d.id); s.devices = s.devices.filter((d) => d.id === me); return out; });
      gone.forEach(cut);
      lockKiosk('from a device');
      res.json({ ok: true, removed: gone.length });
    });

    r.post('/api/auth/display', mine, small, (req, res) => {
      if (req.body?.open === false) { lockKiosk('from a device'); return res.json({ ok: true, open: false }); }
      const last = [...waiters.values()].filter((w) => now() - w.seen < WAITER_MS).sort((a, b) => b.seen - a.seen)[0];
      if (!last) return res.status(409).json({ ok: false, error: 'Displej teď o odemčení nežádá.' });
      last.granted = true;
      res.json({ ok: true });
    });

    /* The password and the PIN: always with the present password. */
    r.post('/api/auth/password', mine, small, async (req, res) => {
      const next = text(req.body?.next);
      if (next.length < PASSWORD_MIN) return res.status(400).json({ ok: false, error: `Nové heslo musí mít aspoň ${PASSWORD_MIN} znaků.` });
      const got = await attempt(req, text(req.body?.password), store.get().password);
      if (!got.ok) return res.status(got.wait ? 429 : 401).json({ ok: false, wait: got.wait, error: say(got.wait) || 'Současné heslo nesedí.' });
      const hash = await makeHash(next);
      store.update((s) => { s.password = hash; });
      res.json({ ok: true });
    });

    r.post('/api/auth/pin/set', mine, small, async (req, res) => {
      const pin = text(req.body?.pin, 12);
      if (!PIN_RE.test(pin)) return res.status(400).json({ ok: false, error: 'PIN musí mít 6 až 12 číslic.' });
      const got = await attempt(req, text(req.body?.password), store.get().password);
      if (!got.ok) return res.status(got.wait ? 429 : 401).json({ ok: false, wait: got.wait, error: say(got.wait) || 'Heslo nesedí.' });
      const hash = await makeHash(pin);
      store.update((s) => { s.pin = hash; });
      res.json({ ok: true });
    });

    // eslint-disable-next-line no-unused-vars
    r.use('/api/auth', (err, _req, res, _next) => {
      const status = err.status || 500;
      if (status >= 500) log(`auth: ${err?.stack || err}`);
      if (!res.headersSent) res.status(status).json({ ok: false, error: status >= 500 ? 'Interní chyba serveru.' : 'Neplatný požadavek.' });
    });
    return r;
  }

  return {
    gate, gateUpgrade, identify, router, lockKiosk,
    state: () => store.state(),
    /** The morning would start now and the display is locked: it plays a chime and says nothing else. */
    chime() { if (store.state() === 'on' && !kiosks.size) chimeAt = now(); },
    kioskOpen: () => kiosks.size > 0,
    stop() { clearInterval(sweep); if (guard) clearInterval(guard); guard = null; },
  };
}
