# calendar — Kalendář

The calendar of klaus_memory (table `calendar_event` in klaus.db: Google
"osobní" / "práce", TimeTree "rodina", Kacey's own events) as a month grid, a
day lane with the routine and the timed tasks, an event editor (edit / delete
through klaus_memory), unsure events ("?"), the sync with the external
calendars and the invitations still waiting for an answer. Ported from
Kacey 1 (KC 1.0.23) — see [PORTED.md](PORTED.md).

Reads go straight to klaus.db through `ctx.memoryDb` (read only). Writes and
the sync spawn klaus_memory's Python (`server/py/calendar_write.py`,
`calendar_sync.py`; capabilities `calendar.write`, `process.spawn`), because
klaus_memory owns the real logic there (conflicts, `updated_at`, the push to
Google / TimeTree). In a preview or a candidate nothing is written and the
sync is a sample. Kacey's memory MCP tools `calendar_*` stay core — she keeps
write access to the calendar through the conversation.

Days follow the logical day (04:00), `calendar-days.js` (core lib, loaded
through `server/corelib.js`).

## Service `calendar.v1` (server)

`ctx.services.use('calendar.v1')`. Dates are `'YYYY-MM-DD'` (logical days);
an event is klaus_memory's row plus `all_day`, `span`, `tentative`,
`tentative_note`, `response` (`needsAction`·`tentative`·`accepted`·`declined`
or null) and a parsed `source_meta`.

| method | |
|---|---|
| `today()` → `date` | the logical today |
| `month(month?)` → payload | what `GET /api/calendar` answers: `{ today, month, monthEvents, total, monthsWithEvents, days: [{ date, events }], routine, sync }` |
| `day(date)` → `[event]` | the events of one logical date |
| `range(from, to)` → `[event]` | events touching `[from, to)` (ISO or Date) — `/api/next`, the night run |
| `nextUp({ at?, horizonDays? })` → `{ at, title, event_id, source, tentative, response } \| null` | the next timed event |
| `tentative()` → `[{ event_id, title, starts_at, ends_at, source, note }]` | the unsure events |
| `setTentative(id, on, note?)` → event | throws on an unknown id |
| `openInvites({ at?, limit? })` → `[invitation]` | invitations without an answer / "Možná" |
| `syncState()` → `{ last, running }` | |
| `sync(by: 'night'\|'user')` → `Promise<last>` | one at a time; a second caller joins the running one |
| `sources()` → `[{ source, count }]` | |
| `update(id, { title?, starts_at?, ends_at?, sensitivity? })` → `Promise<{ ok, error? }>` | through klaus_memory |
| `remove(id)` → `Promise<{ ok, error? }>` | through klaus_memory; drops the flag and the answer |

Enhances `routine.v1` (the month carries the routine's cemented days; without
the plugin the lane has no routine) and `tasks.v1` (the lane's tasks, client
side). Enhances `location.v1`, client side only (below).

## Transfers and places (`location.v1` of the page)

`client/transfers.js` is pure: `dayShapes(rows, { date, now, tracked })` says what each transfer
is on one day (state, parts, words; minutes from the date's midnight, a day is 04:00 to 04:00),
`place(shape, lane)` where its parts lie in pixels, `covers(shapes, block)` whether the routine's
„Cesta“ gives way, `worldChanges(rows, now)` what "Kde budu" lists. `calendar.js` draws it (`.lway`).

Used of the service: `transfers`, `eventPlaces`, `state`, `onChange`, `openTransfer({ id } | { date })`,
`mountEventPlace` (its answer is called, or its `destroy()`, when the window closes). A call that fails
is asked again with the next repaint (every minute); until then the calendar is as without the plugin.
With tracking off (`state().enabled === false`) a plan never turns late or missed. A trip under way
more than an hour past its limit (two hours, or its plan) is drawn as one that never arrived.

## Client service `calendar.v1`

`k.use('calendar.v1')` / the shell's `useService('calendar.v1')`:
`openDay(date, eventId?)`, `nextUp()`, `todayEvents()`, `todaySummary()`,
`renderDayTimeline(host, opts)`, `refresh()`.

Client bus events: listens to `calendar:refresh` (the shell: one of Kacey's
calendar tools finished, a cemented routine day changed), `day`, `clock`;
emits `calendar:painted` after every redraw with fresh data.

## Routes (frozen, declared prefix `/api/calendar`; also under `/p/calendar/`)

- `GET /api/calendar?month=YYYY-MM` — the month
- `GET /api/calendar/sources` — events per source
- `GET /api/calendar/sync` — `{ last, running }`; `POST /api/calendar/sync` — sync now (200 / 502)
- `POST /api/calendar/:id/update` — `{ title?, starts_at?, ends_at? (null clears), sensitivity? }`
- `POST /api/calendar/:id/delete`
- `POST /api/calendar/:id/tentative` — `{ tentative?: boolean, note? }`

## Tools

`app_calendar_tentative` (`mark` / `confirm` / `list`), `app_calendar_sync`
(`sync` / `status` / `invites`) — same names, schemas and answers as Kacey 1.

## Frames and events

- frame `calendar_sync` `{ last, running }` — a sync started / ended
- event `calendar.synced` `{ last }`
- event `calendar.changed` `{ what: 'tentative'|'update'|'delete', event_id, … }`

## Settings and data

No settings. App section `calOn` (which sources the view draws; legacy
`/api/app` document, kv `calOn`). Tables `p_calendar_event_flag`,
`p_calendar_event_response`; kv `sync` (the last sync run). Server config
used: `PYTHON_BIN`, `KLAUS_MEMORY_PYTHONPATH`, `KLAUS_CALENDARS`,
`KLAUS_ENV_FILE`, `PREVIEW`.

## Surfaces

View `calendar` (nav Kalendář, order 10, primary, badge = day of the month);
blocks `calendar.today` (Dnes — agenda on a phone, day lane on a desktop) and
`calendar.next` (Další v kalendáři); the sick-days window (`openSick`).
