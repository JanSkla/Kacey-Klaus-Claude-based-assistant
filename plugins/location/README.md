# location — Lokace a přesuny

Where the owner is, on two levels: the **world location** (where they sleep and keep their things) and the
**current** one (flat, school, gym…). Trips between known places are transfers: planned, under way, done, with the
plan kept beside what really happened. The brief and every decision: [LOKACE-NAVRH.md](../../docs/redesign/LOKACE-NAVRH.md).

Switched **off** by default (`enabled`); until then a position from the phone is thrown away.

## Privacy

- Transfers and places live in this plugin's tables only. Nothing is written to klaus.db, so nothing reaches Google or TimeTree.
- The only position kept is the last one, inside `core_kv location:state`, overwritten each time and dropped when tracking is switched off.
- Tools, `location.v1` and the events carry names and ids, never coordinates. Only the pages' routes (`/p/location/places`, `/state`) do.

## Rules

`shared/engine.js` is pure (no database, no clock): `onFix` (a position), `onTime` (the 30 s tick), `worldProposal`
(the evening question). Leaving and arriving both take two positions in a row and count from the first one.
Tags: `place`, `on_way`, `away` (mimo známou lokaci), `unknown` (nothing seen yet).

## The phone: `POST /api/location`

`Authorization: Bearer <relay key>`, body `{ device, name?, fixes: [{ lat, lon, accuracy, at }], got?: [alert ids already rung] }`.
Answer `{ ok, track, alerts: [{ id, title, text }] }`: `track: false` = stop watching the position. An alert is
repeated until it comes back in `got` or is an hour old. The first phone seen is the primary one; others are ignored.

## Pages: `/p/location/…`

`GET state` · `GET|POST places`, `PATCH|DELETE places/:id` · `GET transfers?from&to`, `POST transfers`,
`PATCH|DELETE transfers/:id` (a planned one) · `GET|POST reminders`, `DELETE reminders/:id` ·
`POST world { place_id | null, temporary? { name, until? } }` · `GET devices`, `POST devices/:id/primary`

Frame `location_alert { id, title, text }`, event `location.changed { tag, place, world, proposal, origin }`.

## Service `location.v1`

`view()`, `places()`, `transfers(from, to)`, `plan(raw, { origin, transfer_id })`, `cancel(id)`, `reminders()`,
`addReminder(raw)`, `removeReminder(id)`, `chooseWorld({ place_id | temporary })`.

## Tools

`app_location`, `app_transfer`, `app_location_reminder`, `app_world_location`.

## Not here yet

The screens (map, the transfer block in the calendar, the evening question) and the phone's side.
