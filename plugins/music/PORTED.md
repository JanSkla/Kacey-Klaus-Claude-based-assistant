# music — ported from Kacey 1 (KC 1.0.23)

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| public/js/views/miniplayer.js | client/miniplayer.js (state per instance, controls via `k.api`) + client/index.js |
| public/index.html `#mini` | client/mini.html (header chip `music.mini`, ids kept) |
| public/index.html `#visualOverlay` | takeover `music.vinyl` (role kiosk), built in client/index.js |
| public/styles.css `.mini*`, `.visualover*`, phone rule `.top__end .mini` | client/view.css |
| voicebridge.js `createDucker` (+ test/voicebridge.mjs ducking tests) | server/ducker.js (+ test/ducker.mjs), with named holders for music.v1 |
| server.js ducker wiring (`voice.subscribe`, `speaking` frame) | server/index.js: `ctx.voice.subscribe` + core event `voice.speaking` |
| server.js `POST /api/screen/vinyl` (+ CORS) | plugin route (frozen URL kept) and `/p/music/vinyl` |
| browser → nowplayingd :8081 /ws, /api/player, /api/seek, /api/volume, sprite | server/feed.js (one server-side ws) → `music.status` frames; `/p/music/player|seek|volume`, `/p/music/np/*` |
| config.js `DUCK_PERCENT` | setting `duckPercent` (env imported once by migrations/001_legacy_settings.js) |
| Controller "Hudba — Spotify" (`kacey_kv settings.sources.music`) | setting `showPlayer` (imported once), settings group `music` |

## Decisions
- The status feed is read once by the server instead of in every browser: pages behind https / without :8081 still see what plays. The full-screen visual itself stays nowplayingd's own page on its port (proxying a whole ws page is out of scope); the port comes from `/p/music/status`.
- `voice.speaking` is emitted on the skeleton bus by server.js — `// SHIM until voice cutover`.
- `config.NOWPLAYING_URL` stays in config.js: it feeds `hostServices.nowplayingd`.
- `appstate.js` default `sources.music` left in place (inert, as lights did); the migration reads it.
- No tools, no persona section (Kacey 1 had none for music); new "Hraje" block for layouts.
- ctx.onStop is not awaited by the host: the ducker's restore on disable is fire-and-forget (test waits for it).

## Verification
- `npm test` green (core run-all 50/50 incl. plugins/music/test/ducker.mjs 6 and plugin.mjs 8: kv import, feed→frames/music.changed, proxied controls, sprite proxy, vinyl hold + CORS, duck/unduck + voice.speaking, disable/enable, reboot); voicebridge 8.
- Smoke boot :18339 with temp DBs and a legacy kacey_kv `sources.music=false`: /api/plugins music running, no error; `/p/music/status` show=false (import proven); `/api/plugins/music/settings`; `/plugins/music/client/{index.js,miniplayer.js,mini.html,view.css}` 200; `/js/sdk/kit.js`, `/app.js`, `/`, `/api/app` 200; `POST /api/screen/vinyl` 204; `/p/music/player` 400 on a bad action.
- Static imports: index.js imports `el, fill, KIOSK` (all exported by kit.js) and `createMiniPlayer` (miniplayer.js).

## Open
- Visual design for the "Hraje" block and the settings number field: `[design: pending]`.
- Not checked in a real browser against a live nowplayingd.
