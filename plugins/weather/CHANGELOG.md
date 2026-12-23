# weather — changelog

## 1.0.3 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.2 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.1

- The block `weather.now` is composed from `k.ui` (card, text, loading, empty); no
  visible change. CSS that repeated the shared card is gone.

## 1.0.0 — ported from KC 1.0.23

- Kacey 1 `weather.js` moved into the plugin: `shared/weather.js` (WMO codes in
  Czech, `summarize`, `weatherLine` — unchanged) and `server/forecast.js`
  (`weatherFor` / `weatherKept` on `ctx`).
- Kept forecasts move from `kacey_kv` `weather.<date>` to `p_weather_day`
  (migration `002_legacy.js` imports them).
- Location: plugin settings `lat` / `lon` / `place` (+ `enabled`) instead of
  env `KACEY_WEATHER_LAT/LON/PLACE`; the env values are imported once.
  `KACEY_WEATHER=off` still turns fetching off.
- New: service `weather.v1` (`weatherFor`, `weatherKept`, `weatherLine`,
  `summarize`, `today`, `config`), event `weather.changed`, routes
  `GET /p/weather/day`, `POST /p/weather/refresh`, layout block "Počasí"
  (`weather.now`, design: pending), describe line, health, preview seed.
- Dry run (preview / candidate) never touches the network but still answers
  kept forecasts.
