# bedside-kiosk — ported from KC 1.0.23

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| monitor.js (module singleton, config.js imports) | plugins/bedside-kiosk/server/monitor.js — `createMonitor(opts)` factory, same behaviour (early-exit error, Qt Critical kill, quit on the PC, SIGKILL after 4 s, screen hold `monitor`) |
| server.js `GET/POST /api/monitor` | plugin route (manifest `routes: ["/api/monitor"]`), same answers (400 / 409 / waits 4–5 s); also `/p/bedside-kiosk/api/monitor` |
| server.js shutdown `monitor.stop('shutdown')` | `ctx.onStop` (skeleton.stop() runs at shutdown) |
| config.js MONITOR_HOST/APP/CMD/ARGS, KIOSK_WAYLAND_DISPLAY, KIOSK_RUNTIME_DIR | read in server/index.js from the same env vars (`ctx.config` first, then `ctx.env`, capability `secrets`); removed from config.js |
| public/js/ui/screenlock.js + `#screenLock` in index.html + `initScreenLock()` in app.js | header chip `lock` in client/index.js (markup/labels in client/monitor.js), same ids, `/api/screen/lock`, `screen_lock` via `k.events.on` (protocol.js still puts the frame on the bus) |
| controller.js "Druhý monitor" (loadMonitor/setMonitor/renderMonitor, 5 s poll) + index.html `#ctrlMonitor` group | settings group `monitor` (Pluginy page), client/monitor.js `monitorView`/`whenWord`; also repaints on the new event `bedside-kiosk.monitor` |

## Decisions
- **Screen control stays core**: screen.js, `/api/screen/lock`, `/api/screen/keep` (frozen, CORS for nowplayingd), the `screen_lock` frame and the lock state remain in server.js. The plugin only owns the button UI.
- **Voicecast stays core**: public/js/voice/voicecast.js is woven into recognition.js / protocol.js / the orb (state, startRecognition) and feeds the frozen `/api/voice*` routes, which DECISIONS.md lists as core compatibility routes; kit.js does not expose recognition internals. It moves with the voice plugin/stack if ever. No change made.
- No migrations: the monitor has no stored data (state is in-memory, as in Kacey 1).
- No persona fragment: persona/core.md had no section about the lock or the monitor.
- No tools: Kacey 1 had none for this feature.
- No layout block: nothing glanceable (the lock is already in the header; the monitor is a setting).
- In a preview/candidate (`ctx.dryRun('external')`) the switch reports itself unavailable instead of spawning Moonlight (Kacey 1 relied on selfupdate setting KACEY_MONITOR_HOST='', which still works too).
- The settings group lives on the Pluginy page (like lights/music), not in the Controller.
- Header chip order 90 (after the other chips, nearest the Controller gear as before).

## Verification
- `node --check` on every changed JS file.
- `npm test` green; `node core/test/run-all.mjs` 52/52 incl. plugins/bedside-kiosk/test/monitor.mjs (fake spawn) and test/plugin.mjs (real PluginHost: running, monitor.v1, /api/monitor 200/400/409, /p/… route, 404 after disable).
- Smoke boot on :18345 with temp DBs: /api/plugins → bedside-kiosk running, no error; GET /api/monitor 200 (unavailable on Windows), POST {on:true} 409 with reason; /plugins/bedside-kiosk/client/index.js and client/monitor.js 200; /api/app, /api/screen/lock, /app.js, /js/views/controller.js, /js/net/protocol.js 200. Imports checked statically: kit `el, fill, say`; ./monitor.js `lockSvg, lockLabels, monitorView`.

## Open items
- Not tested on kaceybody (Linux/cage/Moonlight); behaviour is a line-for-line port.
- Design for the settings group on the Pluginy page: [design: pending].
