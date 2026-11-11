/**
 * bedside-kiosk — server. (Kacey 1: monitor.js, server.js /api/monitor, the
 * monitor.stop('shutdown') in server.js shutdown(), config.js MONITOR_*.)
 *
 * The screen itself (backlight, idle, lid, the lock, /api/screen/lock and
 * /api/screen/keep) is a core device service and stays in the skeleton; this
 * plugin owns the second monitor and the header lock button's UI.
 *
 *   GET  /api/monitor            status (frozen URL)
 *   POST /api/monitor {on}       start / stop; answers with how it went (409 when it did not start)
 *   service monitor.v1           status(), start(reason), stop(reason), onChange(fn)
 *   event bedside-kiosk.monitor  every state change (the settings group repaints)
 */

import express from 'express';
import { createMonitor } from './monitor.js';

export async function start(ctx) {
  const env = (name, dflt) => {
    const c = ctx.config?.[name];
    if (c !== undefined && c !== null) return String(c);
    const v = ctx.env(name);
    return v === undefined ? dflt : v;
  };
  const monitor = createMonitor({
    host: env('KACEY_MONITOR_HOST', ''),
    app: env('KACEY_MONITOR_APP', 'Virtual Display'),
    cmd: env('KACEY_MONITOR_CMD', 'moonlight'),
    args: env('KACEY_MONITOR_ARGS', '--display-mode fullscreen --audio-on-host --resolution 1920x1080').split(/\s+/).filter(Boolean),
    waylandDisplay: env('KACEY_WAYLAND_DISPLAY', 'wayland-0'),
    runtimeDir: env('KACEY_RUNTIME_DIR', ''),
    screen: ctx.screen,
    dryRun: ctx.dryRun('external'),
    log: (...a) => ctx.log('[monitor]', ...a),
  });

  const off = monitor.onChange((s) => ctx.events.emit('bedside-kiosk.monitor', s));
  /* Never leave a Moonlight over the kiosk with nobody owning it. */
  ctx.onStop(() => { off(); monitor.stop('shutdown'); });

  ctx.services.provide('monitor.v1', {
    status: () => monitor.status(),
    start: (reason) => monitor.start(reason),
    stop: (reason) => monitor.stop(reason),
    onChange: (fn) => monitor.onChange(fn),
  });

  ctx.health(() => {
    const s = monitor.status();
    return { ok: true, detail: s.state === 'on' ? 'druhý monitor běží' : s.available ? 'druhý monitor vypnutý' : `druhý monitor nedostupný: ${s.why}` };
  });

  /* Not CORS-open: the settings group is same-origin, a script on the PC can use curl. */
  const r = ctx.routes;
  r.get('/api/monitor', (_req, res) => res.json(monitor.status()));
  r.post('/api/monitor', express.json({ limit: '1kb' }), async (req, res) => {
    const on = req.body && req.body.on;
    if (typeof on !== 'boolean') return res.status(400).json({ error: 'on musí být true nebo false' });
    if (on) monitor.start('switch');
    else monitor.stop('switch');
    /* Answer with how it went, not how it began. */
    const until = Date.now() + (on ? 4000 : 5000);
    while (Date.now() < until && monitor.status().state === 'on') {
      await new Promise((ok) => setTimeout(ok, 200));
    }
    const s = monitor.status();
    res.status(on && s.state !== 'on' ? 409 : 200).json(s);
  });
}
