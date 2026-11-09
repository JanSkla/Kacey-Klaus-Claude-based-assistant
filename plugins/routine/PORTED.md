# routine — ported (Kacey 2)

Kacey 1 features **Weekly routine planner (default week)**, **Routine on
concrete dates (overrides + cemented history)** and **Weekly routine agent
tools** (INVENTORY.md) → plugin `routine` 1.0.0 (from KC 1.0.23).
Activated 2026-11-09. Continues the partial draft an aborted run left in
`plugins/.staging/routine/` (manifest, migrations, `server/days.js`,
`server/corelib.js` — reviewed against routine-days.js / appstate.js and kept,
with `documentFor`'s override range fixed and a `changed` hook added).

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `routine-days.js` (alter + OpSchema, cementDue, dayView, snapshots, historySince, describeDay/Days) | `server/days.js` `createRoutineStore` (same code over `ctx.db` / `ctx.kv`) |
| `appstate.js` routine section (`readRoutine`, `writeRoutine`, `readOverrides`) | `server/days.js` `readWeek` / `writeWeek` / `readOverrides`; app section `routine` (`server/index.js`) |
| `db.js` `kacey_routine_block` (+ room/who/kind migration), `kacey_routine_override`, `kacey_routine_day` | `migrations/001_init.sql` (`p_routine_block`, `p_routine_override`, `p_routine_day`); `002_legacy.js` imports them read-only (older block tables without room/who/kind, override ids kept so "#n" and group ids stay valid) |
| kv `routine.hours`, `routine.history_since`, `routine.cemented_through` | kv `routine:hours`, `routine:history_since`, `routine:cemented_through` |
| `server.js` `GET /api/routine/days`, `POST /api/routine/alter` | `ctx.routes` under the declared legacy prefix `/api/routine` (+ `/p/routine/days`, `/p/routine/alter`) |
| `night.js` tick → `cementDue()` | `ctx.schedule.every(30 s, …, 'cement')` + `ctx.clock.on('day')` + once at start (catch-up) |
| `app-tools.js` `app_routine_paint/erase/hours/alter`, `describeRoutine`, day aliases, APP_TOOL_NAMES + instructions | `server/tools.js` (same names, schemas, answers; MCP server `routine`, legacy names aliased by the skeleton); `ctx.tools.instructions` |
| `app_read` ROUTINE + ROUTINE DAYS | the plugin's `ctx.describe` (`raw: true`); app-tools' `app_read` prints it in the same place (sections `all` / `routine`) |
| `persona/core.md` (+ `kacey.md`) "Rutina na konkrétní den" | `persona.md` |
| `public/js/views/routine.js` | `client/planner.js` (imports only the kit) |
| `index.html` `#routinePanel` sheet | `client/planner.html`, appended to `<body>` by `client/index.js` |
| `styles.css` planner rules (`.grid*`, `.cell*`, `.noteedit*`, `.weektotals`, `.wtrow`, `.daypick*`, `.daypaint*`, `#routinePanel …`, `#brushes …`, `#cancelClearGrid`, `#revertRoutine`) | `client/view.css` (+ the new `.rtoday` block) |
| `app.js` `initRoutine()`; the `#openRoutine` listener inside routine.js | `client/index.js`; calendar.js wires `#openRoutine` to `useService('routine.v1').open()` |
| `test/routine-days.mjs`, `test/routine-info.mjs` | `test/routine-days.mjs`, `test/routine-info.mjs` (in-memory store, `server/standalone.js`; the info test now proves the old-table import) + `test/plugin.mjs` (real PluginHost); removed from `package.json` `test:night` |

`public/js/core/routine-day.js` and `routine-cats.js` stay core (calendar
lane, rules, night run, this plugin); the server loads them through
`server/corelib.js`, the client through the kit (`routineDay`, `routineCats`).
`store.js` keeps the `routine` section default (the calendar still reads
`store.data.routine`); `protocol.js` still refreshes the calendar on
`app_changed { section: 'routine_days' }`, which the plugin sends.
`config.js` had nothing routine-specific; router / sidenav / tab bar had no
routine entry (the planner is a sheet, not a view).

## Shims (remove at the named cutover)

- `routine-shim.js` (root) — **SHIM until night-and-morning / calendar
  cutover**: binds `routine.v1` for Kacey 1 server code (`server.js`
  `bindRoutineService`). `appstate.get().routine` (dream.js, nightstore.js,
  /api/next, the legacy JSON import) reads `read()`; `dream.js`'s brief uses
  `routineDayView`; `/api/calendar` uses `routineHistory(from, to)`
  (cementDue + historySince + snapshots). Unbound (legacy unit tests), it
  answers from a private in-memory store built from the plugin's own
  `server/standalone.js` (`test/dream.mjs` writes its week through it).
- `public/js/ui/calendar.js` `#openRoutine` → `useService('routine.v1').open(true)`
  — **SHIM until calendar cutover** (toast when the plugin is off).
  Notes for the calendar port: `plugins/.staging/calendar/NOTES.md`.

## Decisions

- Data stays behind the legacy app section `routine` (store.js keeps
  working: optimistic patch, offline queue, origin echo-skip, the undo
  toast for Kacey's writes) plus the two frozen routes; no new client API.
- A PUT of the section never writes overrides (they change only through
  `alter`, as in Kacey 1); the answer carries the stored week with them.
- Cementing moved off the night tick onto the plugin's own job and
  `clock.day` (D: "Cementing uses the core scheduler"); a candidate's jobs are
  paused by the skeleton, and it does not cement at start.
- routine-day.js / routine-cats.js stay core libs (task instruction; the
  calendar, rules and night run use them) instead of the plugin's `shared/`.
- The planner remains a modal `.sheet` on `<body>` (sheets are not a
  layout surface; an overlay would sit under the z-25 layer's stacking
  context). The plugin injects its own `<link data-plugin="routine">`.
- The calendar's routine bar (+ Blok, Nemoc / volno, Obnovit výchozí, the
  sick sheet, block cards) is calendar UI and stays in calendar.js until the
  calendar plugin; it already talks to this plugin only via
  `/api/routine/alter` and the app section.
- New glanceable block **Rutina dnes** (`routine.today`): today's blocks as
  the date has them (overrides applied, cancelled ones struck through) with
  "Upravit rutinu". Not placed in any default layout. `design: pending`.
- Events `routine.changed { what, origin, dates? }` and
  `routine.cemented { dates }` are new (Kacey 1 had none); `app_changed`
  frames are unchanged.
- `persona/kacey.md` lost the same section as `core.md` (it is the
  KACEY_PERSONA_PATH default and was a copy).
- `git add` leaves `plugins/.staging/*` (other runs' untracked drafts) out of
  the commit, except the note appended to `plugins/.staging/calendar/NOTES.md`
  (untracked, so not committed either — it stays for the calendar run).

## Skeleton changes

None. (No core/** or client-shell API change; the shell only lost the
routine module and markup and gained the SHIM line in calendar.js.)

## Verification (2026-11-09)

- `node --check` on every changed / new JS file.
- `core/test/run-all.mjs` 23/23, incl. plugins/routine: plugin 9,
  routine-days 14, routine-info 6. `npm test`: test:wake, test:night
  (rules 31, nightstore 9, nightplan 19, dream 23, morning 11, learning 8,
  calsync 14, clock 9, …), notify, upgrade, gallery, whiteboard, stickies,
  web green; stt 18 and voicevolume 16 green run directly; `test:storage`
  hits the pre-existing Windows EPERM in its final temp-dir `rmSync`
  (unrelated, as in the tasks port).
- Smoke boot on :18306 with temp DBs; the temp klaus.db was built with the
  pre-port `db.js` (c9904b6): 166 block rows (one with room + kind), a
  whole-day sick cancel tomorrow, a cemented day, kv routine.hours /
  history_since / cemented_through. Log: "Kacey 1 import: 166 bloků, 1 změn
  na dny, 1 zapsaných dnů", "zapsáno do historie: 2026-11-08".
  `/api/plugins`: routine `running`, no error. `GET /api/routine/days`
  (cemented / live / altered days), `POST /api/routine/alter` (add with the
  overlap ⚠, 409 for a cemented day from the page), `/p/routine/days` 200,
  `GET /api/app` (routine with info + overrides), `PUT /api/app/routine`,
  `/api/calendar?month=` carrying `routine.since/days` through the shim.
  200 for `/plugins/routine/client/{index,planner}.js`, `planner.html`,
  `view.css`; 404 for `/plugins/routine/server/days.js` and the removed
  `/js/views/routine.js`. Static import walk from `/app.js` and the three
  plugin clients: 85 modules, all 200, every named import exported (the
  walker's only reports were regex false positives on comments).
- In the browser (Browser pane on the smoke server): Kalendář → "Upravit
  rutinu" opens the planner sheet from the plugin (on `<body>`, brushes,
  504 cells, week totals, plugin CSS linked); painting a cell saved through
  `PUT /api/app/routine`. No new console errors (lightsd 502 / nowplayingd
  ws are the temp setup).

## Open items

- night-and-morning cutover: `ctx.services.use('routine.v1')`
  (`document()`, `dayView()`) directly, `"requires": ["routine.v1"]`, then
  delete `routine-shim.js` and the shim lines in `appstate.js`, `dream.js`,
  `server.js`.
- calendar cutover: see plugins/.staging/calendar/NOTES.md (routine history
  via the service, `k.use('routine.v1').open()`, CATS from the kit).
- The block `routine.today` and the plugin-owned sheet have no node test
  (DOM); the block was not placed in a layout during the smoke run.
- `design: pending` — DESIGN.md changelog line added; `.rtoday` needs a
  Claude Design pass.
