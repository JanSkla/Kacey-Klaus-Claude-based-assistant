# timers — PORTED (Kacey 1.0.23 -> Kacey 2)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| public/js/views/timers.js | client/timers.js (+ client/index.js registration) |
| public/index.html `data-view="timer"` section | client/view.html (view `timer`, `view--split`) |
| styles.css presetgrid / savedgrid / customtimer / timercard / timers__empty* / preset__time + phone overrides + `.view[data-view="timer"]` phone order | client/view.css (`.view[data-plugin="timers"]`) |
| appstate.js SECTIONS `timers`, DEFAULT_PRESETS, get()/setSection | server/index.js (appSection `timers`, kv `presets`), shared/presets.js |
| kacey_kv `timers.presets` (klaus.db) | migrations/001_legacy.js -> plugin kv `presets` (only when unset) |
| static sidenav / more-sheet entries, router VIEWS/LABELS/TITLES `timer` | generated from manifest (nav order 55) |
| store.js default `timers: { presets: [] }` | removed; client reads `store.data.timers` defensively |
| voice/chime.js playWakeChime (direct import) | kit `voice.chime()` (v2.0 skeleton addition) |

Kept untouched: `view--split`, `clock--sm`, `btn--step` (shared shell classes); the app_changed label `timers: 'Časovače'` in store.js (generic); 'timer' in app-tools VIEW_NAMES and brief/morning/upgrade view lists (they name the route, which is unchanged).

## Decisions

- Route/view id stays `timer` (Kacey 1 hash `#timer`), plugin id `timers`.
- The voice timer is NOT wired (NEXT_IDEAS). The header hint „Řekni „KC, deset minut“ pro totéž“ and the empty-state promise were removed because nothing implements them; persona.md tells Kacey she cannot start a timer.
- No tools, no routes: Kacey 1 had none for timers.
- A pre-SQLite app-state.json's `timers` are no longer imported by appstate.js (same decision as the journal: they stay in the `.migrated` file).
- Presets are normalized (unique non-empty label, 1..36059 s, max 100).
- New glanceable block `timers.running` (not placed on any page by default; the owner adds it via the layout).

## Verification

- `node --check` on all changed JS; `npm test` green (incl. plugins/timers/test/plugin.mjs 5 passed, presets.mjs, core/test/kit-voice-chime.mjs).
- Smoke boot on :18327 with temp DBs and a temp klaus.db holding `kacey_kv['timers.presets']`: /api/plugins timers `running`, error null; GET /api/app `timers` = the imported list; PUT /api/app/timers ok; client/index.js, timers.js, view.html, view.css, shared/presets.js, kit.js, core/plugins.js, app.js, router.js, store.js all 200. Imported names statically checked against kit.js / timers.js exports.

## Open items

- Design pass for the block `.tmblock` ([design: pending]).
- Voice timer (NEXT_IDEAS) — out of scope.
