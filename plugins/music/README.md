# music (Hudba)

What nowplayingd (lights repo, `tools/nowplaying`, host service `nowplayingd`,
`KACEY_NOWPLAYING_URL`, default `http://127.0.0.1:8081`) plays on kaceybody.

## Surfaces
- header chip `music.mini` — the mini player (desktop header; the phone hides it)
- block `music.now` — "Hraje"
- takeover `music.vinyl` — nowplayingd's visual over the kiosk page (role `kiosk`); holds the screen lit
- settings group `music`

## Service `music.v1`
- `nowPlaying()` → the last nowplayingd status (`{ playing, track{title,artist,duration_ms}, progress_ms, volume_percent, device, vinyl }`) or `null`
- `refresh()` → `Promise<status|null>` (GET /api/now now)
- `duck(reason = 'service')` / `unduck(reason)` → `Promise` — hold the music down by name; back `8 s` after the last holder and the voice let go
- `update({ listening?, speaking? })` → `Promise` — the Kacey 1 ducker input
- `isDucked()` → boolean
- `control('play'|'pause'|'next'|'previous')`, `setVolume(0–100)`, `seek(ms)` → `Promise<status>`

Preview / candidates: no feed, and nothing reaches nowplayingd or the screen (`ctx.dryRun('external')`).

## Events
- emits `music.changed` `{ playing, title, artist, device }` (track or play state changed), `music.ducked` `{ ducked }`
- subscribes `voice.speaking` `{ on }` (the page reads an answer aloud — server.js emits it until the voice plugin cutover), and `ctx.voice.subscribe` for listening

## Frames
- `music.status` `{ show, status }` — every status from the feed and on a settings change

## Routes
- `GET /p/music/status` → `{ ok, show, status, connected, ducked }`
- `POST /p/music/player {action}` · `/p/music/volume {percent}` · `/p/music/seek {position_ms}` → nowplayingd's answer
- `GET /p/music/np/<path>` → nowplayingd's own files (the sprite sheet)
- `/hudba/` → nowplayingd's page, the visual, on Kacey's origin (`ctx.frameProxy`, its `/ws` too); `GET /vinyl/<file>` → the sprite sheet that page asks for
- `POST /p/music/vinyl {on}` and the frozen `POST /api/screen/vinyl {on}` (CORS for loopback, kaceybody, tailnet) → 204; hold `vinyl`, 90 s TTL

## Settings
- `showPlayer` (boolean, true, synced) — Hudba — Spotify. Off: no mini player, no feed.
- `duckPercent` (integer 0–100, 20, synced) — the music level while Kacey listens (was `KACEY_DUCK_PERCENT`, imported once).
