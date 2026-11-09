# calendar — ported (Kacey 2)

Kacey 1 features **Calendar view**, **Calendar event writes**, **Unsure
events**, **Calendar sync + invitations** and the home rail's **Dnes** card
(INVENTORY.md) → plugin `calendar` 1.0.0 (from KC 1.0.23). Activated
2026-11-09. The build and the server-side activation were done by an earlier
run that was cut off; this run reviewed that work, finished the client-side
activation, removed the legacy files and verified.

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `server.js` `GET /api/calendar` (month payload, spans, monthsWithEvents, `parseSourceMeta`) | `server/month.js` + `server/store.js`; route in `server/index.js` (declared legacy prefix `/api/calendar`, also `/p/calendar/…`) |
| `server.js` `GET /api/calendar/sources`, `GET/POST /api/calendar/sync`, `POST /api/calendar/:id/update\|delete\|tentative` | `server/index.js` routes (same bodies, statuses and Czech errors) |
| `server.js` `calendarWrite()` (spawn of `tools/calendar_write.py`) | `server/python.js` `runPython` + `server/py/calendar_write.py`; a preview / candidate answers "Náhled do kalendáře nezapisuje." |
| `calsync.js` (runSync, syncState, responseMap/responseOf, sampleRows, seedPreview, listOpen) + `tools/calendar_sync.py` | `server/store.js` + `server/py/calendar_sync.py`; frame `calendar_sync`, event `calendar.synced` |
| `eventflags.js` (tentativeMap, setTentative, dropFlag, list) | `server/store.js`; event `calendar.changed` |
| `db.js` `kacey_event_flag`, `kacey_event_response` | `migrations/001_init.sql` (`p_calendar_event_flag`, `p_calendar_event_response`); `002_legacy.js` imports the rows read-only |
| kv `calendar.sync`; `settings.calOn` | kv `sync`; kv `calOn` = legacy app section `calOn` |
| `app-tools.js` `app_calendar_tentative`, `app_calendar_sync` (+ APP_TOOL_NAMES, instructions) | `server/tools.js` (same names, schemas, answers) |
| `persona/core.md` + `kacey.md` "Nejisté události", "Pozvánky a synchronizace" | `persona.md` |
| `server.js` startup log about `calendars.json` | `server/index.js` start + `ctx.health` |
| `public/js/ui/calendar.js` | `client/calendar.js` (imports only `/js/sdk/kit.js`) |
| `index.html` `data-view="calendar"`, `#sickPanel`, the home "Dnes" card, static sidenav / tab-bar Kalendář | `client/view.html`, `client/sick.html`, block `calendar.today` in `data-block-slot="calendar.today"`, nav generated from the view (order 10, primary, badge via `k.nav.badge`) |
| `styles.css` calendar rules (month grid, week strip, lane, rblock, eventedit, calsync, routinebar, daytl, sickform, phone today agenda) | `client/view.css` |
| `app.js` `initCalendar({ ask })`, `provideService('calendar.v1', { openDay })` | `client/index.js` (`k.provide('calendar.v1', …)`; the question goes through the kit's `submit`) |
| `router.js` VIEWS / LABELS / TITLES `calendar`; `sidenav.js` `#navBadgeCal` | the plugin's view registration |
| `protocol.js` `refreshCalendar()` import, `case 'calendar_sync'` | bus event `calendar:refresh`; the frame reaches the plugin through `dispatchFrame` (`k.on('calendar_sync')`) |
| `test/calsync.mjs`, `test/eventflags.mjs` | `test/calsync.mjs`, `test/eventflags.mjs` (in-memory rig `_rig.mjs`) + `test/plugin.mjs` (real PluginHost); removed from `package.json` `test:night` |

`calendar-days.js` stays a core lib (nightplan.js uses it too); the plugin
loads it through `server/corelib.js`. Memory MCP `calendar_*` tools stay in
`config.js` (Kacey keeps write access).

## Consumers switched

- `server.js` `/api/next` (frozen): `calendar.v1.range()` + `tasks.v1.list()`;
  either plugin off contributes nothing.
- `server.js` night deps `syncCalendar` → `calendar.v1.sync(by)` — **SHIM until
  night-and-morning cutover**.
- `views/main.js` `nextUp()`, `views/brief.js` `todaySummary()`,
  `views/morning.js` `renderDayTimeline()` / `todayEvents()` →
  `useService('calendar.v1')` — **SHIM until home / night-and-morning cutover**
  (empty answers when the plugin is off). main.js repaints "next up" on the
  plugin's `calendar:painted`.
- `views/controller.js` keeps calling `GET /api/calendar/sources` (now the plugin's route).
- tasks plugin's "Otevřít událost" uses the client service `calendar.v1.openDay`
  (was a shell shim in app.js).

## Decisions

- The sick-days sheet stays with the calendar (it is opened from the calendar's
  routine bar) and writes through `POST /api/routine/alter`.
- `settings.sources` (the Controller's calendar switches the night rules read)
  stays in the core settings section; only `calOn` moved.
- Python helpers live inside the plugin (`server/py/`); root `tools/` is gone.
- `routine-shim.js` `routineHistory` is no longer called by anything (the
  plugin asks `routine.v1` itself); the file stays until the night-and-morning
  cutover.
- No settings group: the plugin has nothing to configure beyond server env.

## Verification (2026-11-09)

- `node --check` on every changed / new JS file.
- `npm test`: 26/26 (core + plugins, incl. `plugins/calendar/test/*`: calsync
  14, eventflags 6, plugin 12). `npm run test:night` green.
- Static import check over `public/**` and `plugins/*/client/**`: 88 files,
  413 imports, every file exists and every imported name is exported.
- Smoke boot on port 18309 with a temp klaus.db holding `calendar_event` (2
  events), `kacey_event_flag` (1), `kacey_event_response` (1), kv
  `calendar.sync` and `settings.calOn`: `/api/plugins` → calendar, routine,
  tasks, weather all `running`, no error; `GET /api/calendar?month=…` shows the
  imported flag (`tentative: true`, note) and answer (`response: needsAction`)
  and the imported last sync; `/api/calendar/sources`, `/api/calendar/sync`
  200; `POST /api/calendar/:id/tentative` ok; bad id → 400 "neplatné
  event_id"; `/api/next` returns the event from `calendar.v1`; `/api/app` 200
  with `calOn: { rodina: false }` (imported); `/plugins/calendar/client/
  index.js|calendar.js|view.html|view.css|sick.html` 200; every
  `public/js/**/*.js` 200; `/js/ui/calendar.js` 404 (gone).

## Open items

- Not checked in a real browser (no UI run in this session): the view, the
  blocks in the home rail and the phone layout were verified statically only.
- A real sync / write against Google and TimeTree was not run (no
  `calendars.json` here); the Python scripts are unchanged apart from their path.
- `nightstore.readCalendar()` (dream.js, rules preview) still reads
  `calendar_event` directly — moves to `calendar.v1.range()` at the
  night-and-morning cutover.
- ARCHITECTURE.md's calendar chapters still describe the Kacey 1 layout apart
  from the corrected file links.
- `design: pending` — blocks `.cal-today` / `.cal-next` are not in Claude Design yet.
