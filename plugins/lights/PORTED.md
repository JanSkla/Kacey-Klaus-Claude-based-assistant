# lights — ported from KC 1.0.23

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| lightsd.js (listener) | server/lightsd.js (poll on ctx.schedule.every, `onMode`, `last()`) + server/diff.js (pure diff) |
| night.js listener + kv `lightsd.last` | plugin owns the listener; kv `last`; `lights.status` local event; night.js keeps a SHIM (`bindLightsService`, `onLightsStatus`) |
| server.js `/lights` frame proxy | server/frameproxy.js (copy; root frameproxy.js stays for selfupdate's /preview), route prefix `/lights` |
| server.js `GET /api/lights/state` | plugin route (frozen URL), server/state.js |
| server.js `POST /api/night/sunrise` body | `lights.v1.shiftSunrise`; the URL stays in server.js as a SHIM |
| server.js upgrade `/lights/` | `ctx.ws.upgrade('/lights/')` (1.0.1; until the core cleanup a server.js SHIM → `lights.v1.proxyUpgrade`) |
| public/js/views/lights.js + index.html section | client/lights.js + client/view.html (view `lights`, nav order 90) |
| sidenav.js paintLights/loadLights + index.html `#lightChip` | client/index.js header chip `lights.room`, shared/format.js |
| styles.css `.lightchip*`, phone lights rules | client/view.css |
| Controller source row `settings.sources.lights` | plugin setting `show` (+ settings group, event `lights.settings`); migration imports an explicit `false` |
| test/lightsd-diff.mjs | test/diff.mjs |
| router.js VIEWS/LABELS/TITLES, Víc row `moreLightsMeta` | generated from manifest |

No tools, no persona section and no tables existed for lights in Kacey 1 (no persona.md).
`app-tools.js` VIEW_NAMES keeps `lights` (the view still exists, now the plugin's).
morning.js `#mLights` keeps reading the frozen `/api/lights/state`.

## Decisions
- `lights.status` stays local (≈5/s); browsers get `lights.changed` throttled to 2 s.
- The switch is a synced plugin setting; the skeleton broadcasts no settings change, so the plugin emits `lights.settings`.
- New block `lights.room` (glanceable room light). Design pending.

## Verification
- `npm test` green (incl. plugins/lights/test/diff.mjs 10 passed, plugin.mjs 8 passed — real PluginHost, fake lightsd, kv import, routes, proxy, sunrise, settings, disable, reboot).
- Smoke boot :18336 with temp DBs and a legacy `kacey_kv.lightsd.last` row: /api/plugins → lights running, no error;
  `/api/lights/status` 200 with imported lastSeen 06:10/06:40; `/api/night/cycle` wake_at 06:10 (via shim);
  `/lights` 302, `/lights/` 503 waiting page (lightsd down), `/api/lights/state` 502 (down, as Kacey 1);
  `/api/night/sunrise` 502 with Czech error; client modules (index, lights, show, format, view.html/css, kit, app.js, sidenav, router, controller) 200; `/api/app` 200. Imports checked statically.

## Open items
- WebSocket upgrade for `/lights/`: a server.js shim until the core cleanup; since lights 1.0.1 the plugin registers it with `ctx.ws.upgrade`.
- night.js shims until the night-and-morning cutover (notes in plugins/.staging/night-and-morning/NOTES.md).
- Not checked in a real browser / against a real lightsd.
