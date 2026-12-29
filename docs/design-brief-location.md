# Design brief — lokace a přesuny

For Claude Design. One new screen (map), one new calendar block and three small pieces, on desktop and on the phone.
The server part is built: [plugins/location](../plugins/location/README.md); the owner's decisions are in
[LOKACE-NAVRH.md](redesign/LOKACE-NAVRH.md). This brief gives the data and what each piece has to do, not the look.
Read [DESIGN.md](../DESIGN.md) first and pick up its `[design: pending]` entries. Czech copy, existing tokens.

## 1. Screen „Lokace“ (map)

- The map with every known place: a point with its circle (100 m), a brush stroke with its width (50 m on each side),
  the owner's position with its time, and the line of a transfer under way (from → to, not the travelled route: that is not kept).
- Add and edit a place: name, světová ano/ne, the world location it belongs to, border by **bod** (tap, drag, radius) or
  **štětec** (draw, erase). Drawing must work with a finger without moving the map.
- The two levels must be readable at a glance: which places belong to Praha (Byt) and which to Lázně Bohdaneč (Doma).
- A temporary world location has an end date, and may have no border yet.
- States: tracking switched off (the default), no position yet, position older than an hour, no known place, map tiles
  not loading (places and position still have to be readable), a second phone and choosing the primary one.

## 2. Transfer block in the calendar

Lives in the timeline among events and is told apart from them at a glance; shows from → to. One block, five states:

| State | Data | What has to be seen |
|---|---|---|
| naplánovaný | `planned_start`, `planned_end` | the plan, still ahead |
| měl bys vyrazit | now > `planned_start`, no `departed_at` | the delay so far, dashed |
| vyrazil | `departed_at` | a strong line at the real departure, filled up to now, the plan's end |
| dorazil dřív | `arrived_at` < `planned_end` | the real trip solid, the rest of the plan dashed |
| dorazil později | `arrived_at` > `planned_end` | the real trip solid, the original end as a dashed line inside it |

Also: a trip nobody planned (no plan, real times only), one that did not happen (`missed`), one that ended somewhere
else than planned (`reached_id` ≠ `to_id`), one that left a known place and never reached another (no `arrived_at`),
and a change of the world location (`level: world`; possibly to „neznámá“). It must work at 10 minutes and at 5 hours,
and next to overlapping events. The routine's own „Cesta“ block is not drawn when a transfer covers the same time.

## 3. Small pieces

- **State tag:** the current place, „na cestě“, „mimo známou lokaci“, „poloha neznámá“. On the board the owner picked blue for
  na cestě and purple for mimo and for an unknown world location; find the tokens that carry the same difference.
- **Evening question** (30 minutes before sleep): „Kde dnes spíš?“ with the suggested world location, a new temporary one
  (name, until when) and unknown. It also has to say what happens without an answer: by 4:00 it becomes unknown.
- **Event / transfer form:** an optional place, or from and to with a planned time.
