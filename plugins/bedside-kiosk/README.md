# bedside-kiosk — Obrazovka u postele

The bedside panel's own UI on top of the core screen service: the screen lock
button in the header and the second monitor (Moonlight over the kiosk).

The screen itself — backlight, idle fade, lid, holds, the lock state and the
frozen routes `/api/screen/lock`, `/api/screen/keep`, the `screen_lock` frame
and the voicecast bridge (`/api/voice*`, `voice_page`/`listening` frames,
`public/js/voice/voicecast.js`) — stays in the skeleton (DECISIONS.md: device
services are core). This plugin only adds UI and the Moonlight process.

## Service `monitor.v1`
- `status() -> { state: 'on'|'off', since, error, available, why, host, app }`
- `start(reason = 'switch') -> status` — spawns Moonlight, holds the screen (`monitor`)
- `stop(reason = 'switch') -> status` — SIGTERM (SIGKILL after 4 s), quits the app on the PC
- `onChange(fn) -> off`

## Routes
- `GET /api/monitor` — status (frozen URL)
- `POST /api/monitor {on: boolean}` — waits up to 4–5 s for the outcome; 409 when it did not start, 400 on a bad body

## Events
- `bedside-kiosk.monitor` — the status on every change (browsers get it too)

## Surfaces
- header chip `lock` (order 90) — `#screenLock`, follows the core `screen_lock` frame
- settings group `monitor` — "Druhý monitor" switch, polled every 5 s while shown

## Settings / config
No plugin settings. Configured by env (first-party, capability `secrets`):
`KACEY_MONITOR_HOST`, `KACEY_MONITOR_APP` (Virtual Display), `KACEY_MONITOR_CMD`
(moonlight), `KACEY_MONITOR_ARGS`, `KACEY_WAYLAND_DISPLAY` (wayland-0),
`KACEY_RUNTIME_DIR`. In a preview / candidate (`ctx.dryRun`) the switch is unavailable.
