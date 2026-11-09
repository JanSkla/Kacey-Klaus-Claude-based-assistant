# weather — Počasí

The logical day's forecast from Open-Meteo (no API key), summarised in a few
Czech words: "11 °C, odpoledne přeháňky". Kacey 1's `weather.js`, as a small
provider plugin (DECISIONS: "weather — a small provider plugin (weather.v1)").

Consumers: the night run's brief input and the morning screen's date line
(both in the `night-and-morning` plugin, which **enhances** `weather.v1`), and
this plugin's own layout block **Počasí** (`weather.now`).

One fetch per logical date (04:00 day) is kept in `p_weather_day`; a newer
forecast for the same date replaces it (the night run fetches, the T−5
rewrite fetches again). Everything fails quietly: no weather is a missing
half-line, never an error in the morning.

## Service `weather.v1`

```js
const w = ctx.services.has('weather.v1') ? ctx.services.use('weather.v1') : null;
```

| Method | Returns |
|---|---|
| `weatherFor(date, { fetchImpl }?)` async | Fetches the forecast for `'YYYY-MM-DD'`, keeps it, emits `weather.changed`, returns `{ temp_c, summary_day, summary_short, place, at }`. When the network fails or the answer has no data: the kept one, else `null`. When off (setting `enabled: false` or env `KACEY_WEATHER=off`): `null`. In a dry run (preview / candidate): the kept one, never the network. `fetchImpl` is for tests. |
| `weatherKept(date)` | The kept forecast for `date` or `null`. Never fetches. |
| `weatherLine(w)` | `"11 °C, odpoledne přeháňky"`; `''` for `null`. |
| `summarize(hourly, date)` | Pure: Open-Meteo hourly arrays → `{ temp_c, summary_day, summary_short }` or `null`. |
| `today()` async | `weatherFor(<logical today>)`. |
| `config()` | `{ lat, lon, place, enabled }` (effective, after settings + env + dry run). |

Weather object: `temp_c` (integer at 08:00 or `null`), `summary_day`
("odpoledne přeháňky" — rain or worse in only one part of the day says when),
`summary_short` ("přeháňky"), `place` (the place name at fetch time), `at`
(ISO time of the fetch).

## Events

- `weather.changed` `{ date, weather }` — after every successful fetch (also
  reaches browsers as an `event` frame; the block reloads on it).

## HTTP (only under `/p/weather/`; Kacey 1 had no weather routes)

- `GET /p/weather/day?date=YYYY-MM-DD` (default: logical today) →
  `{ ok, date, weather, line, place, enabled }`. Fetches once when nothing is
  kept and fetching is on (at most once per 10 min per date).
- `POST /p/weather/refresh` `{ date? }` → `{ ok, date, weather, line, place, fresh }`;
  `409` when fetching is off, `400` on a bad date.

## Settings (server-scoped, Pluginy page)

| Key | Type | Default | |
|---|---|---|---|
| `enabled` | boolean | `true` | Stahovat předpověď (off = only kept forecasts) |
| `place` | string | `Praha` | Name shown in the Brief and the block |
| `lat` | number −90…90 | `50.08` | |
| `lon` | number −180…180 | `14.42` | |

Kacey 1's env `KACEY_WEATHER_LAT` / `_LON` / `_PLACE` are imported into these
settings once by migration `002_legacy.js`. `KACEY_WEATHER=off` stays an env
kill switch read at call time (test runners and self-update set it) — that is
why the plugin declares the `secrets` capability (`ctx.env`).

## Data

- `p_weather_day (date PK, temp_c, summary_day, summary_short, place, at)`.
- Migration `002_legacy.js` copies Kacey 1's `kacey_kv` rows `weather.<date>`
  (idempotent, `INSERT OR IGNORE`; skipped without klaus.db / `kacey_kv`).

## UI

- Block `weather.now` "Počasí": temperature (`.big.num`), the day in words,
  place, **Obnovit**. Built from existing components; `design: pending`.
- No view, no tools, no persona fragment (Kacey 1 had no weather tool or
  persona section; the brief's persona belongs to night-and-morning).

## Tests

`node plugins/weather/test/weather.mjs` (Kacey 1 tests on the forecast module)
and `node plugins/weather/test/plugin.mjs` (the whole plugin through the real
PluginHost: migrations + legacy import, service, routes, event, settings,
disable, reboot). Never the real network.
