# Changelog — lights

## 1.0.1
- The `/lights/` WebSocket goes through `ctx.ws.upgrade` (core cleanup, KC 2.0.0); `lights.v1.proxyUpgrade` and the server.js shim are gone.

## 1.0.0
- Ported from KC 1.0.23 (lightsd.js listener, public/js/views/lights.js, the header chip, /lights frame proxy, /api/lights/state, the sunrise shift).
- New: service `lights.v1`, events `lights.status` / `lights.changed` / `lights.settings`, block `lights.room`, routes `/api/lights/status`, `/api/lights/sunrise`.
