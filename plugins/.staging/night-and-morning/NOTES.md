# Notes from the lights port (2026-11-11)
- night.js no longer owns a lightsd listener. server.js subscribes `skeleton.bus.on('lights.status')` and feeds
  `night.onLightsStatus(status, first)`; night.js runs `lights.v1.diff()` itself (SHIM until night-and-morning cutover).
  In the plugin: `ctx.events.on('lights.status', ...)` + `ctx.services.use('lights.v1').diff(...)`.
- kv `lightsd.last` is now the lights plugin's kv `last` → read `lights.v1.lastSeen()` (catchUp peak, /api/night/cycle).
- `POST /api/night/sunrise` is a server.js shim calling `lights.v1.shiftSunrise(minutes)`; keep the URL.
- night_state.lightsd = `lights.v1.status()`.
