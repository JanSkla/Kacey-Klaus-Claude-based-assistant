# location — Lokace a přesuny

Where the owner is, on two levels: the **world location** (where they sleep and keep their things) and the
**current** one (flat, school, gym…). Trips between known places are transfers: planned, under way, done, with the
plan kept beside what really happened. The brief and every decision: [LOKACE-NAVRH.md](../../docs/redesign/LOKACE-NAVRH.md).

Switched **off** by default (`enabled`); until then a position from the phone is thrown away.

## Privacy

- Transfers and places live in this plugin's tables only. Nothing is written to klaus.db, so nothing reaches Google or TimeTree.
- The only position kept is the last one, inside `core_kv location:state`, overwritten each time and dropped when tracking is switched off.
- An event's place is kept here too (`event_id` → `place_id`); the calendar is never written.
- The map comes through Kacey: a page asks `/p/location/tiles`, only the server talks to OpenStreetMap, with no name, address or
  host of the owner. What was looked at stays as files in `ctx.files` `tiles/` until it is over 200 MB.
- Tools, `location.v1` and the events carry names and ids, never coordinates. Only the pages' routes (`/p/location/places`, `/state`) do.

## Rules

`shared/engine.js` is pure (no database, no clock): `onFix` (a position), `onTime` (the 30 s tick), `worldProposal`
(the evening question). Leaving and arriving both take two positions in a row and count from the first one.
Tags: `place`, `on_way`, `away` (mimo známou lokaci), `unknown` (nothing seen yet).

## The phone: `POST /api/location`

`Authorization: Bearer <relay key>`, body `{ device, name?, fixes: [{ lat, lon, accuracy, at }], got?: [alert ids already rung] }`.
Answer `{ ok, track, next_at, alerts: [{ id, title, text }] }`: `track: false` = stop watching the position. An alert is
repeated until it comes back in `got` or is an hour old. The time rules run before the answer, so nothing waits for the 30 s tick.
`next_at` (ISO, always ahead, or null) = the nearest lead or due time of a plan, or the evening question: ask again then even when
lying still (`fixes: []` rings plans; the evening question needs a position younger than 3 hours). A plan made after the answer is
not in it, so the phone should also ask now and then by itself. The first phone seen is the primary one; others are ignored.

## Pages: `/p/location/…`

A place: `{ place_id, name, is_world, city, parent_id, shape, points, radius_m, until }`. `shape: 'point'` has `points: [[lat, lon]]`
(100 m unless said otherwise), `'brush'` a list of strokes `[[[lat, lon], …], …]`, one per finger lift (50 m to each side; at most
200 strokes and 2000 positions together), `null` no borders.

`GET state` · `GET|POST places`, `PATCH|DELETE places/:id` · `GET transfers?from&to`, `POST transfers`,
`PATCH|DELETE transfers/:id` (a planned one) · `GET|POST reminders { place_id, moment, text?, task_id?, repeats? }`, `DELETE reminders/:id` ·
`GET event-places?ids=a,b` (without `ids` all) → `{ places: { [event_id]: { place_id, name } } }`,
`PUT event-places/:eventId { place_id }`, `DELETE event-places/:eventId` · `GET tiles/:z/:x/:y.png` (404 no such tile, 502 no map now) ·
`POST world { place_id | null, temporary? { name, until? } }` · `GET devices`, `POST devices/:id/primary`

Frame `location_alert { id, title, text }`, event `location.changed { tag, place, world, proposal, origin }`.

## Service `location.v1`

`view()`, `places()`, `transfers(from, to)`, `plan(raw, { origin, transfer_id })`, `cancel(id)`, `reminders()`,
`addReminder(raw)`, `removeReminder(id)`, `chooseWorld({ place_id | temporary })`, `eventPlaces(ids?)`,
`setEventPlace(event_id, place_id, { origin })`, `removeEventPlace(event_id, { origin })`.

A reminder may point at a task of `tasks.v1`. It is named by its present label, a finished one does not ring, a deleted one takes
its reminder along; with the tasks plugin off the label from the day it was set is used. `task` is `{ id, label, done }` or null,
`active` says whether it can still ring.

A repeating event has one `event_id` per occurrence (klaus_memory stores each as its own row), so a place belongs to that
occurrence only. An event deleted through Kacey loses its place at once (`calendar.changed`), one deleted elsewhere after the next
successful sync (`calendar.synced`).

## Tools

`app_location`, `app_transfer`, `app_location_reminder`, `app_world_location`, `app_event_place`.

## Map tiles

`server/tiles.js` follows the [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/): nothing is fetched ahead,
two at a time, one fetch per tile, kept 7 days or longer if the supplier says so, then asked with its etag. After an error the
supplier gets 30 s of peace (or its `Retry-After`) and the kept tile is served however old. A tile whose page has gone is dropped
from the queue. `config.LOCATION_TILE_URL` points it elsewhere (the tests). The policy wants a proxy's User-Agent to be contactable;
ours names Kacey but no contact, on the owner's wish.

## The map: `client/map.js`, `client/map.css`

```js
const map = createMap(host, { center, zoom, tileUrl, label, onView, onTileError });
```

`host` needs a height. `onView({ center, zoom, bounds })` comes at most once a frame, `onTileError(true | false)` when tiles stop and
start coming. The page draws the buttons, and `ATTRIBUTION` as a link to `ATTRIBUTION_URL`, always visible on the map.

| method | |
|---|---|
| `setView(center, zoom?)`, `panBy(dx, dy)`, `zoomBy(±1)`, `view()` | zoom 3–19, may be a fraction |
| `fit(what, padding)` | bounds, or a list of positions and places; padding a number or `{ top, right, bottom, left }`; waits while the host is hidden |
| `project([lat, lon])` → `{ x, y }`, `unproject({ x, y })` → `[lat, lon]`, `metresPerPixel()` | pixels of the map |
| `setPlaces(list)`, `setSelected(id \| null)`, `onPlace(cb(id \| null))` | the server's places; null = tapped beside all |
| `setPosition({ lat, lon, accuracy, at } \| null)` | older than 15 minutes gets `.is-old` |
| `setLine(from, to)`, `setLine(null)` | positions or places |
| `setMode('pan' \| 'point' \| 'brush' \| 'erase')` | one finger moves / draws, two always move and zoom |
| `setDraft({ shape, points, radius_m } \| null)`, `draft()`, `onDraft(cb(draft \| null))` | called after each finished stroke, move or erasing, simplified and ready to be saved; not after `setDraft` |
| `resize()`, `destroy()`, `el` | the size is watched by itself |

Drawing in the other shape's mode replaces the draft. Keys when focused: arrows, `+`, `−`, Enter puts the point in the middle.
Colours are custom properties: `--lmap-bg`, `--lmap-tile-filter`, `--lmap-place`, `--lmap-world`, `--lmap-selected`, `--lmap-draft`,
`--lmap-area-opacity`, `--lmap-label`, `--lmap-halo`, `--lmap-line`, `--lmap-me`. The maths are in `shared/geo.js`.

## Not here yet

The screens (map page, the transfer block in the calendar, the evening question) and the phone's side.
