# weather — cutover instructions (for the activation agent)

Kacey 1 feature: **Weather for the morning** (INVENTORY.md). Kacey 1 code:
`weather.js` (root) + `test/weather.mjs`. Consumers in other legacy code:
`dream.js` (brief input + draft.weather) and `morning.js` (date line
fallback). Kacey 1 had **no** weather HTTP route, WS frame, agent tool,
app-document section, persona section, view or static markup — so there is
nothing to remove from `server.js`, `app-tools.js`, `appstate.js`,
`config.js`, `public/index.html`, `public/styles.css`, `public/app.js`,
`router.js`, sidenav, `store.js`, `protocol.js` or `persona/core.md` for this
plugin. (`appstate.js` `injected: { … weather: true … }` is the brief's data
toggle and belongs to **night-and-morning** — leave it to that porter.)

## 1. Activate

1. `git mv plugins/.staging/weather plugins/weather` (or move the folder).
2. Delete any leftover `plugins/weather/test/.tmp/` (test workspace; should not exist).
3. Run the plugin tests:
   ```
   node plugins/weather/test/weather.mjs
   node plugins/weather/test/plugin.mjs
   ```
   Both must print `… passed` without `SOME FAILED`. Then `npm run test:core`
   (run-all picks up `plugins/*/test/*.mjs`).

## 2. Switch the consumers (until night-and-morning is ported)

The night-and-morning plugin must use the service, never import this
plugin's files: in its manifest `"enhances": ["weather.v1"]`, and

```js
const weatherSvc = () => (ctx.services.has('weather.v1') ? ctx.services.use('weather.v1') : null);
// brief input (was dream.js): null when the plugin is off
const weather = injected.weather !== false ? (await weatherSvc()?.weatherFor(date)) ?? null : null;
const line = weatherSvc()?.weatherLine(weather) || '';
// morning date line fallback (was morning.js):
weather: (draft && draft.logical_date === rec.logical_date && draft.weather) || weatherSvc()?.weatherKept(rec.logical_date) || null,
```

If night-and-morning is **not yet** a plugin when weather is activated, the
legacy root files still import `./weather.js`. Two options, pick (a):

(a) **Keep `weather.js` until night-and-morning activates**, but make it a
thin shim over the service so both sides share one store. Replace the body
of `weather.js` with:

```js
// Kacey 2 cutover shim: the weather plugin owns this now. Deleted when
// night-and-morning is a plugin.
let svc = null;
export function bindWeatherService(get) { svc = get; }
const s = () => { try { return svc ? svc() : null; } catch { return null; } };
export const weatherKept = (date) => s()?.weatherKept(date) ?? null;
export const weatherFor = async (date, opts) => (await s()?.weatherFor(date, opts)) ?? null;
export const weatherLine = (w) => (w ? [w.temp_c != null ? `${w.temp_c} °C` : null, w.summary_day].filter(Boolean).join(', ') : '');
```

and in `server.js`, right after `const skeleton = await createSkeleton({ … });`
(~line 101), add
`bindWeatherService(() => (skeleton.services.has('weather.v1') ? skeleton.services.use('weather.v1') : null));`
with `import { bindWeatherService } from './weather.js';` next to the
`import { createSkeleton } from './core/skeleton.js';` line. Keep `test/weather.mjs` out of `test:night` (step 3) — the shim
has no logic worth testing; dream/morning tests set `KACEY_WEATHER=off` and
get `null` from the unbound shim, as before.

(b) If night-and-morning activates in the same batch: skip the shim and do
step 3 directly.

## 3. Delete (when nothing imports `./weather.js` any more)

- `weather.js` (root) — check first: `grep -rn "from './weather.js'" --include=*.js .`
  must list nothing outside `plugins/`. Today: `dream.js:36`
  `import { weatherFor, weatherLine } from './weather.js';` and `morning.js:22`
  `import { weatherKept } from './weather.js';`.
- `test/weather.mjs` (moved to `plugins/weather/test/weather.mjs`).
- `package.json` → `scripts["test:night"]`: remove the segment
  ` && node test/weather.mjs` (it sits between `node test/checklist.mjs` and
  `&& node test/clock.mjs`). Do this together with deleting `test/weather.mjs`,
  even if `weather.js` stays as the shim.

Keep (they are env knobs, still honoured):
- `selfupdate.js` lines setting `KACEY_WEATHER: 'off'` (two places, ~682 and
  ~721) — the plugin still reads `KACEY_WEATHER=off` at call time.
- `test/dream.mjs` `process.env.KACEY_WEATHER = 'off';`.

## 4. Data

- Migration `002_legacy.js` imports `kacey_kv` keys `weather.<YYYY-MM-DD>`
  from klaus.db into `p_weather_day` (read-only; klaus.db rows are left in
  place) and copies env `KACEY_WEATHER_LAT/LON/PLACE` into the plugin
  settings once. After activation the env vars can be removed from the
  kaceybody service unit (tell the owner; do not edit the unit).

## 5. DESIGN.md (same commit as activation)

- §6 Screens inventory, `morning` row: the date line's weather now comes from
  `weather.v1` (`morning.weather`, unchanged shape) — no visual change.
- Add the block to the components/screens list: **Počasí** block
  (`weather.now`, plugin weather): `.card` + `.card__head` (`.card__title`
  "Počasí" + `.card__meta` " · Praha", `.btn.btn--sm.push` "Obnovit"/"Stahuji…"),
  `.card__body.weather__body` with `.big.num` "11 °C" and `.muted` "odpoledne
  přeháňky"; empty "Předpověď na dnešek zatím nemám.", off "Předpověď je
  vypnutá.", offline "Jsem offline — předpověď se nenačetla." (`.muted-3`).
- §8 Changelog: `- <date> — **Počasí jako plugin** (Kacey 2): weather.js →
  plugin weather (weather.v1, p_weather_day, settings místo/šířka/délka);
  new layout block "Počasí". [design: pending]`

## 6. Verify after activation (PORT = your port)

```
curl -s localhost:$PORT/api/plugins | grep -o '"id":"weather"[^}]*'        # status running
curl -s "localhost:$PORT/p/weather/day?date=$(date +%F)"                     # {ok:true, date, weather|null, line, place, enabled}
curl -s -XPOST -H 'content-type: application/json' -d '{}' localhost:$PORT/p/weather/refresh   # 200 (or 409 with KACEY_WEATHER=off)
curl -s localhost:$PORT/api/plugins/weather/inspect                          # p_weather_day, settings, service weather.v1
curl -s localhost:$PORT/api/plugins/weather/settings                         # enabled/place/lat/lon
```

UI: Pluginy → Počasí shows the four settings and health
("Praha (50.08, 14.42) · stahuje · uložených dnů N"); Upravit rozložení →
add block "Počasí" → it shows the temperature and words, Obnovit fetches
(toast when the network fails). The morning screen's date line
("Středa 24. září · 11 °C, odpoledne přeháňky") and the Brief's weather row
("neosobní · Praha") still show after the consumers are switched. Disable
the plugin → the brief simply has no weather line (no error), the block
shows "Plugin je vypnutý".
