# weather — ported (Kacey 2)

Kacey 1 feature **Weather for the morning** (INVENTORY.md) → plugin `weather` 1.0.0
(from KC 1.0.23). Activated 2026-11-09.

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `weather.js` (Open-Meteo fetch, WMO → Czech words, kv `weather.<date>`) | `plugins/weather/shared/weather.js` (pure: codes, `summarize`, `weatherLine`) + `server/forecast.js` (fetch, keep in `p_weather_day`) |
| kv `weather.<YYYY-MM-DD>` in klaus.db | table `p_weather_day` (kacey.db); `migrations/002_legacy.js` imports the rows read-only (`INSERT OR IGNORE`, idempotent) |
| env `KACEY_WEATHER_LAT/LON/PLACE` | plugin settings `lat`/`lon`/`place` (+ `enabled`); env copied once by 002 |
| env `KACEY_WEATHER=off` | still honoured at call time (tests, selfupdate candidates) |
| `test/weather.mjs` | `plugins/weather/test/weather.mjs` (+ `test/plugin.mjs` via the real PluginHost); removed from `test:night` |
| — | service `weather.v1` (`weatherFor`, `weatherKept`, `weatherLine`, `summarize`, `today`, `config`), routes `GET /p/weather/day`, `POST /p/weather/refresh`, layout block **Počasí** (`weather.now`), describe, health, preview seed |

Kacey 1 had no weather route, WS frame, tool, app section, persona section,
view or static markup, so `server.js` routes, `app-tools.js`, `appstate.js`
(its `injected.weather` toggle belongs to night-and-morning), `config.js`,
`public/*`, `router.js`, `store.js`, `protocol.js` and `persona/core.md` had
nothing to remove.

## Decisions

- Option (a) of the cutover plan (former PORTING.md): root `weather.js` is now
  a **shim** over `weather.v1` (`SHIM until night-and-morning cutover`), bound
  in `server.js` right after `createSkeleton` (`bindWeatherService`).
  `dream.js` (brief input/line) and `morning.js` (date-line fallback) keep
  importing it unchanged; unbound or plugin off → `null`/`''`, as with
  `KACEY_WEATHER=off`.
- No skeleton changes.

## Verification (2026-11-09)

- `node --check` on all changed JS: ok.
- `plugins/weather/test/weather.mjs` 10 passed; `plugin.mjs` 6 passed;
  `core/test/run-all.mjs` 14/14 (includes both plugin tests); `test:night`
  (dream 23, morning 11, …) and the other suites green. `test:storage` hits a
  pre-existing Windows EPERM in its final temp-dir `rmSync`
  (test/storage.mjs:303), unrelated to weather.
- Smoke boot on :18300 with temp DBs; the temp klaus.db had the legacy
  `kacey_kv` row `weather.2026-11-08` → `GET /p/weather/day?date=2026-11-08`
  answered `{"weather":{"temp_c":7,"summary_day":"zataženo",…},"line":"7 °C, zataženo"}`
  (legacy import proven). `/api/plugins`: weather `running`, `error:null`,
  provides `weather.v1`. `POST /p/weather/refresh` fetched live
  ("3 °C, déšť", `fresh:true`). 200 for `/plugins/weather/client/index.js`,
  `view.css`, `/plugins/weather/shared/weather.js`, `/js/sdk/kit.js`,
  `/api/app`; settings and inspect endpoints answer. Client imports (`el`,
  `fill` from kit; `weatherLine` from shared) exist in their modules.

## Open items

- **night-and-morning cutover:** switch `dream.js`/`morning.js` logic to
  `ctx.services.use('weather.v1')` (manifest `"enhances": ["weather.v1"]`):
  `weatherSvc()?.weatherFor(date)`, `weatherSvc()?.weatherLine(w)`,
  `weatherSvc()?.weatherKept(rec.logical_date)`; then delete root
  `weather.js` and the `bindWeatherService` lines in `server.js`.
- Owner: `KACEY_WEATHER_LAT/LON/PLACE` can be removed from the kaceybody
  service unit after the first boot (copied into settings).
- Block design: `[design: pending]` in DESIGN.md.
