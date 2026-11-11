/**
 * bedside-kiosk — the second monitor (Kacey 1: ./monitor.js).
 *
 * kaceybody's panel can stand in as a second monitor for the desktop PC. The
 * PC runs Apollo (a Sunshine fork), which adds a virtual display when a stream
 * starts and removes it when the stream ends; this starts Moonlight inside the
 * kiosk's compositor (cage on Wayland) to show that display. cage puts the new
 * window on top, so Moonlight covers the Kacey page while it runs and the page
 * is back the moment it exits — however the stream ends.
 *
 * While the stream is up the screen is held lit (core screen service, hold
 * 'monitor'): keys and the touchpad go to Moonlight, so the page sees no
 * presence and the idle fade would otherwise darken a monitor in use.
 *
 * ONE Moonlight at a time, owned by one createMonitor(). Off Linux, or without
 * a host, the switch reports itself unavailable instead of failing.
 */

import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/* Moonlight exiting this soon after the start is a failure (not paired, the
   PC asleep, no decoder), not somebody ending the stream. */
const EARLY_EXIT_MS = 8000;
const TAIL_LINES = 6;

/**
 * opts: { host, app, cmd, args[], waylandDisplay, runtimeDir, screen, log,
 *         platform?, spawn?, exists?, dryRun? }
 */
export function createMonitor(opts) {
  const o = {
    host: '', app: 'Virtual Display', cmd: 'moonlight', args: [], waylandDisplay: 'wayland-0', runtimeDir: '',
    platform: process.platform, spawn: nodeSpawn, exists: existsSync, log: () => {}, screen: null, dryRun: false,
    ...opts,
  };
  const log = o.log;
  let child = null;
  let current = { state: 'off', since: null, error: null };
  const listeners = new Set();

  const hold = (on) => {
    try { if (on) o.screen?.hold('monitor', 0); else o.screen?.release('monitor'); } catch { /* the screen service is optional */ }
  };

  function runtimeDir() {
    if (o.runtimeDir) return o.runtimeDir;
    return typeof process.getuid === 'function' ? `/run/user/${process.getuid()}` : null;
  }

  function moonlight(...args) {
    const [cmd, ...pre] = String(o.cmd).split(/\s+/).filter(Boolean);
    return { cmd, args: [...pre, ...args] };
  }

  function moonlightEnv(extra = {}) {
    return {
      ...process.env,
      WAYLAND_DISPLAY: o.waylandDisplay,
      XDG_RUNTIME_DIR: runtimeDir(),
      QT_QPA_PLATFORM: 'wayland',
      /* SDL would draw the window frame with libdecor's GTK plugin, which
         aborts inside the snap (no icon theme): cage draws no frames. */
      SDL_VIDEO_WAYLAND_ALLOW_LIBDECOR: '0',
      PKGSYSTEM_ENABLE_FSYNC: '0',
      ...extra,
    };
  }

  /* Close the app on the PC, so Apollo removes the virtual display. Killing
     Moonlight only drops the connection; the next start would first spend
     ~30 s quitting the old session. */
  function quitOnHost() {
    const { cmd, args } = moonlight('quit', o.host);
    try {
      const q = o.spawn(cmd, args, { env: moonlightEnv({ QT_QPA_PLATFORM: 'offscreen' }), stdio: 'ignore' });
      const timer = setTimeout(() => q.kill('SIGKILL'), 60000);
      timer.unref?.();
      q.on('exit', (code) => { clearTimeout(timer); log(`quit on ${o.host}: ${code === 0 ? 'done' : `code ${code}`}`); });
      q.on('error', () => clearTimeout(timer));
    } catch { /* nothing to quit with: the next start quits it instead */ }
  }

  /** Why the switch cannot work here, or null when it can. */
  function unavailable() {
    if (o.dryRun) return 'Náhled verze — druhý monitor se tu nezapíná.';
    if (o.platform !== 'linux') return 'Druhý monitor jde jen na kaceybody (Linux s kioskem).';
    if (!o.host) return 'Chybí KACEY_MONITOR_HOST — jméno počítače, který se má rozšířit.';
    const sock = path.join(runtimeDir() || '', o.waylandDisplay);
    if (!o.exists(sock)) return `Kiosk neběží nebo k němu Kacey nemá přístup (${sock}).`;
    return null;
  }

  function set(state, error = null) {
    current = { state, since: new Date().toISOString(), error };
    const s = status();
    for (const fn of listeners) {
      try { fn(s); } catch { /* one bad listener must not stop the rest */ }
    }
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function status() {
    const why = child ? null : unavailable();
    const { stopping, ...rest } = current;
    return { ...rest, available: !why, why, host: o.host || null, app: o.app };
  }

  function start(reason = 'switch') {
    if (child) return status();
    const why = unavailable();
    if (why) { set('off', why); return status(); }

    const { cmd, args } = moonlight('stream', o.host, o.app, ...o.args);
    log(`start (${reason}): ${cmd} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);

    const startedAt = Date.now();
    const tail = [];
    let critical = null;
    const keep = (buf) => {
      for (const line of String(buf).split('\n')) {
        if (!line.trim()) continue;
        tail.push(line.trim());
        if (tail.length > TAIL_LINES) tail.shift();
        /* Moonlight does not exit on an error: it puts a dialog over the kiosk
           and waits for OK. Nobody can press it, so a critical line ends it. */
        const m = /Qt Critical:\s*(.*)/.exec(line);
        if (m && !critical && child) {
          critical = m[1].trim();
          child.kill('SIGTERM');
        }
      }
    };

    try {
      child = o.spawn(cmd, args, { env: moonlightEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      child = null;
      set('off', `Moonlight nejde spustit: ${err.message}`);
      return status();
    }

    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    hold(true);
    set('on');

    const done = (code, signal, spawnErr) => {
      if (!child) return;
      child = null;
      hold(false);
      const early = Date.now() - startedAt < EARLY_EXIT_MS && !current.stopping;
      let error = null;
      if (spawnErr) error = spawnErr.code === 'ENOENT'
        ? `Moonlight není nainstalovaný (${cmd}).`
        : `Moonlight nejde spustit: ${spawnErr.message}`;
      else if (critical) error = `Moonlight: ${critical}`;
      else if (early && (code !== 0 || signal)) error = `Moonlight hned skončil: ${tail.at(-1) || `kód ${code ?? signal}`}`;
      log(`ended (${spawnErr ? spawnErr.code : signal || `code ${code}`})${error ? ` — ${error}` : ''}${tail.length ? `\n  ${tail.join('\n  ')}` : ''}`);
      set('off', error);
      if (!spawnErr && !critical) quitOnHost();
    };
    child.on('exit', (code, signal) => done(code, signal));
    child.on('error', (err) => done(null, null, err));
    return status();
  }

  /** End the stream: Moonlight exits, cage shows Kacey, Apollo drops the virtual display. */
  function stop(reason = 'switch') {
    if (!child) return status();
    log(`stop (${reason})`);
    current = { ...current, stopping: true };
    const proc = child;
    proc.kill('SIGTERM');
    const t = setTimeout(() => { if (child === proc) proc.kill('SIGKILL'); }, 4000);
    t.unref?.();
    return status();
  }

  return { status, start, stop, onChange };
}
