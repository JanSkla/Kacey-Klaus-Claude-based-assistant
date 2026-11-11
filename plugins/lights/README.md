# lights (Světla) — Kacey 2 plugin

Kacey's only door to **lightsd** (the separate lights app on the home server,
declared host service `lightsd`, default `http://127.0.0.1:8080`). Read-only,
except the sunrise shift (side effect `lights`, simulated under `ctx.dryRun('lights')`).

## Service `lights.v1`
| method | returns |
|---|---|
| `status()` | listener state `{ mode: 'ws'\|'poll'\|'down', seen_at, sleeping, wake_at, morning_peak_at }` |
| `last()` | the last raw lightsd status or `null` |
| `lastSeen()` | the last sunrise clock lightsd published, persisted `{ wake_at, morning_peak_at, at }` or `null` |
| `state()` | async — the room lamp now (same body as `GET /api/lights/state`); never throws |
| `current()` | the last `lights.changed` payload (no network) |
| `shiftSunrise(minutes)` | async — move lightsd's "morning" routine on every lamp by ±1…180 min → `{ ok, moved, wake_at, morning_peak_at }`; throws Error with `.status` 400/409/502 |
| `diff(prev, next, { now, sleep })` | pure — two lightsd statuses → sleep events (`sleep_start`, `awake_early`, `sunrise`, …) |
| `url()` | lightsd base URL |
| `proxyUpgrade(req, socket, head)` | the `/lights/` WebSocket proxy (server.js shim until the skeleton routes upgrades) |

## Events
- `lights.status` *(local, server only)* `{ status, first, at }` — every lightsd status; the night routine diffs these.
- `lights.changed` `{ mode, state, sleeping, wake_at, morning_peak_at, at }` — what the room shows changed (≤ every 2 s).
- `lights.settings` `{ show }` — the switch changed (every page hides/shows the chip and frame).

## Routes
Frozen: `GET /api/lights/state`, `/lights` → `/lights/` (frame proxy of lightsd). New: `GET /api/lights/status`,
`POST /api/lights/sunrise` (also `/p/lights/state|status|sunrise`). `POST /api/night/sunrise` stays server.js's
(night routine) and calls `lights.v1.shiftSunrise`.

## Settings
- `show` (boolean, default true, synced) — „Světla v místnosti“: off = Kacey does not load lightsd's page and hides the chip.

## Client
View `lights`, header chip `lights.room`, block `lights.room`, settings group `lights`.
