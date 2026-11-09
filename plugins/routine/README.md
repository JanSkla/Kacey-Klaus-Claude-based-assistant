# routine — Rutina

The shape of a normal week, painted rather than typed (the planner sheet:
days down, hours across, 15-minute slots by category; sleep hours hatched and
not paintable), and the routine on concrete dates layered on it
(docs/routine-divergence.drawio): a change for one date only (cancel, sick
range, add, move — overlaps with a default block stay pending until Kacey
decides), and the history: every finished logical day (04:00) is cemented
once and only Kacey may amend it from the conversation. Ported from Kacey 1
(KC 1.0.23) — see [PORTED.md](PORTED.md).

Which blocks a date has is decided by the core library
`public/js/core/routine-day.js` (browser and server alike); the categories
are `public/js/core/routine-cats.js`. Both stay core (the calendar lane, the
night run's rules and this plugin resolve a date the same way); the server
loads them through `server/corelib.js`.

## Service `routine.v1`

`ctx.services.use('routine.v1')` (server). Times are minutes from midnight,
dates `'YYYY-MM-DD'` (the grid's clock days; "today" is the logical day).
A week is `{ grid: { '<day>-<slot>': category }, notes, info: { key: { room?, who?, kind? } }, wake, sleep, overrides }`
(day 0 = Monday, slot 0..95); an override and a resolved block are
`routine-day.js`'s shapes.

| method | |
|---|---|
| `today()` → `date` | the logical today (04:00) |
| `read()` → `week` | the default week + the overrides from a week ago on |
| `write(week, { origin? })` → `week` | replace the default week (overrides are not written here) |
| `hours()` → `{ wake, sleep }` | |
| `overrides(since, until?)` → `[override]` | |
| `document({ from?, to? })` → `week & { since, days }` | what `routine-day.js dayOf()` reads, with the cemented days in the range |
| `dayView(date)` → `{ date, kind: 'live'\|'cemented'\|'unrecorded', blocks, stale, altered, … }` | |
| `days(from, to)` → `{ today, since, days }` | at most 62 dates (`GET /api/routine/days`) |
| `snapshot(date)` / `snapshots(from, to)` | cemented days |
| `historySince()` → `date` | the first date with a history (set on first ask) |
| `cementDue()` → `[date]` | cement every finished day not cemented yet (idempotent) |
| `alter(op, { origin: 'user'\|'kacey' })` → `{ dates, summary, warnings[, id] }` | one operation (below). Throws `AlterError` (`status` 400, or 409 for a cemented day the owner tried to change) and then nothing was written |
| `describeDay(view)` / `describeDays({ back?, ahead? })` / `describeText()` | Kacey's text (app_read) |

`alter` operations (`server/days.js` `OpSchema`, the same for the HTTP route
and `app_routine_alter`): `cancel` (date, from?, to?, category?, reason?),
`cancel_range` (from_date, to_date, categories?, reason?), `add` (date, from,
to, category, note?, room?, who?, reason?), `move` (date, from, to,
category?, to_date? in the same week, new_from, new_to?, reason?), `reset`
(dates | from_date–to_date | group_id), `remove` (id), `keep_overlap` (id).

## Routes (legacy prefix `/api/routine`, also under `/p/routine/`)

- `GET /api/routine/days?from=&to=` → `days(from, to)`; 400 on bad dates.
- `POST /api/routine/alter` body = one operation → `{ ok, dates, summary, warnings[, id] }`
  (origin `user`); broadcasts `app_changed { section: 'routine_days', quiet: true }`.

## App section `routine` (SKELETON-API §4.10)

`GET /api/app` → `routine` = `read()`; `PUT /api/app/routine` = `write()`
(the skeleton broadcasts `app_changed { section, origin }`).

## Events

- `routine.changed` `{ what: 'week' | 'days', origin, dates? }` after a write.
- `routine.cemented` `{ dates }` when finished days were cemented.

Subscribes to `clock.day` (cement right away); the scheduler job `cement`
runs every 30 s (a no-op until a day has ended).

## Tools

`app_routine_paint`, `app_routine_erase`, `app_routine_hours`,
`app_routine_alter` (MCP server `routine`; the Kacey 1 names
`mcp__kacey-app__app_routine_*` are aliased). Writes broadcast
`app_changed { section: 'routine', undo }` (the week before: Vrátit zpět) or
`{ section: 'routine_days' }`.

## Client

- The planner sheet (`client/planner.html`, `planner.js`), on `<body>`.
- Block `routine.today` — **Rutina dnes**: today's blocks as the date has them.
- Client service `routine.v1`: `open(show?)`, `blocksFor(day)`,
  `dayIndexOfDate(date)`, `CATS`.

## Settings

None. kv: `hours`, `history_since`, `cemented_through`.
