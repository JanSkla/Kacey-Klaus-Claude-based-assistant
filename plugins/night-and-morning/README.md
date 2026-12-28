# night-and-morning — Noc a ráno

The night and the morning (docs/DREAM.md): sleep detection and wind-down
(lightsd's Spát button, an hour without interaction, the wake word from bed),
the night run D.R.E.A.M. (calendar sync → rules → generated tasks → a
read-only reasoning pass for proposals and calendar × routine duplicates → the
morning brief, its lines pre-rendered to audio → a report), proposal review
with the learning loop (rule offers), the rules engine and editor, the morning
brief view with the real night timeline and the sunrise ±15, morning mode on
the bedside kiosk with its checklist, and the night view. Ported from Kacey 1
(KC 1.0.23) — see [PORTED.md](PORTED.md).

Requires `tasks.v1` (the night writes tasks **only** through its `generator`),
`calendar.v1` (`range`, `sync`) and `routine.v1` (`read`, `dayView`).
Enhances `weather.v1` (the brief and the morning's date line) and `lights.v1`
(`diff`, `status`, `lastSeen`, `shiftSunrise`). Which calendars the rules see is
the core setting `sources` (Nastavení → Zdroje dat), read through
`ctx.coreSettings`.
Platform: `ctx.llm` (reasoning pass with klaus-memory's two read tools only;
the brief with none), `ctx.tts` (brief audio), `ctx.persona.render` (the brief
in Kacey's voice for 07:00), `ctx.screen` (on/off/wake/status/readLid,
setIdleMinutes), `ctx.schedule` (the 30 s tick, job `night-tick`).

Nothing runs by itself for a candidate, in a preview (`config.PREVIEW`) or
with `config.NIGHT_CLOCK = 'off'` (tests): routes and tools work, the clock
does not.

## Service `night.v1` (server)

| method | |
|---|---|
| `state()` → night_state payload | `{ sleep, screen, lightsd, run: { last, running, next }, pending_proposals, morning, enabled }` |
| `settings()` → `{ night, injected, briefPrompt }` | |
| `startRun(trigger = 'manual', { date?, force? })` → `Promise<run> \| null` | through the one-at-a-time guard; a non-manual trigger honours `night.enabled` |
| `runNight({ date, trigger = 'manual', now?, force? })` → `Promise<run \| null>` | one run now (tests, the self-build lane) |
| `run(date)` → run row \| null | `{ logical_date, status, trigger, attempts, started_at, finished_at, report }` |
| `rulesets()` → `[ruleset & { rules }]` | invalid rules carry `invalid` |
| `upsertRuleset(patch)` / `upsertRule(patch)` → `{ rule, before }` / `deleteRule(id)` / `deleteRuleset(id)` / `getRule(id)` | the zod schema of `server/rules.js` validates; throws a Czech message |
| `preview({ from, to, now?, rules?, withSkipped? })` → items | the same `previewRules` the night executes |
| `proposals({ status?, date?, limit? })` → `[proposal]` | |
| `decideProposal(id, { action: 'accept'\|'edit'\|'reject', label?, due_at? })` → `{ proposal, task }` | accept / edit create a task with origin `dream` (tasks.v1 generator) |
| `morning()` → the morning record | |
| `brief()` → the brief draft \| null | `{ logical_date, lines, audio, made_at, input_hash, trigger, weather, basis }` |

## Client service `night.v1`

`k.use('night.v1')` (the tasks plugin's "why" panel): `{ night, editRule(id), ruleOrigin(rule, setName) }`
— `night` is the live client copy (`state`, `morning`, `proposals`, `rulesets`, `cycle`, `morningRec`, `settings`).

## Routes (frozen Kacey 1 URLs; declared prefixes `/api/night`, `/api/proposals`, `/api/rules`, `/api/morning`, `/api/brief`)

- `GET /api/night` — state; `POST /api/night/run` `{ force?, date?, wait? }` (202, or 200 `{ run }`, 409);
  `POST /api/night/back-to-sleep`; `GET /api/night/runs?limit=`; `GET /api/night/cycle?date=`;
  `POST /api/night/sunrise` `{ minutes }` (lights.v1; 503 without it);
  `GET/PUT /api/night/settings` `{ night?, injected?, briefPrompt? }` (new).
- `GET /api/proposals?status=&limit=`; `GET /api/proposals/offers`; `POST /api/proposals/offers/:kind/close` `{ reason }`;
  `POST /api/proposals/:id` `{ action, label?, due_at? }`.
- `GET /api/rules`; `PUT /api/rules/sets/:id|new`; `DELETE /api/rules/sets/:id`; `PUT /api/rules/:id|new`;
  `DELETE /api/rules/:id`; `POST /api/rules/preview` `{ rule_id | rule, days? }`.
- `GET /api/morning`; `POST /api/morning/tick` `{ key, done }`; `POST /api/morning/today` `{ items }`;
  `POST /api/morning/start`; `POST /api/morning/idle`.
- `GET /api/brief/audio/:date/:n` — the pre-rendered WAVs (`ctx.files`/brief-audio, or `KACEY_BRIEF_AUDIO_DIR`).

## App section `morning` (SKELETON-API §4.10)

The checklist for the coming mornings `{ items: [{ key, label }], once: [{ key, label, date, note }] }`
(kv `morning.checklist`, MORNING_ITEMS until edited). `PUT /api/app/morning`.

## Tools (MCP server `night-and-morning`)

`rules_list`, `ruleset_upsert`, `rule_upsert`, `rule_delete`, `rule_preview`, `app_morning_add` —
the Kacey 1 names, shapes and answers. Writes broadcast `app_changed { section: 'rules' | 'morning', undo? }`.

## Frames and events

- Server → page: `night_state` (every change), `morning` (the morning started: lines, audio, checklist, manual),
  `app_changed` (`rules`, `proposals`, `tasks` quiet, `morning`).
- Page → server: `morning_ack { logical_date }` (the kiosk started playing).
- Emits `night-and-morning.settings` (`{ night, injected, briefPrompt, origin }`) after a settings write.
- Listens to `presence.interaction` (core: a tap, key, wake word, message) and `lights.status` (lights plugin, local).
- Client bus: listens to `app_changed` (rules / proposals reload), `net:ready` (fetch `GET /api/night` again),
  `night-and-morning.settings`, `clock`.

## Settings (synced)

| key | type | default |
|---|---|---|
| `night` | json | `{ enabled: true, sleep_delay_min: 60, fallback_on: true, fallback: '04:00', morning_end: '09:00', screen_idle_min: 3, lid_check: true }` |
| `injected` | json | `{ cal: true, tasks: true, weather: true, mail: false }` |
| `briefPrompt` | string | `Shrň mi den. Mluv, drž se pod třemi minutami, …` |

## Data

kacey.db `p_night_and_morning_ruleset`, `_rule`, `_dream_run`, `_proposal`, `_morning_day` with
`_morning_item` (120 days), `_night_log` (21 nights); kv `rules.seeded`, `night.sleep`, `brief.draft`,
`morning.today`, `morning.checklist`,
`learning.closed_kinds`. Imported once from klaus.db's `kacey_*` (migrations/002_legacy.js).

## Surfaces

Views `brief`, `morning` (full bleed), `rules`, `proposals` (full bleed, no nav entry); takeover `night`
(the night view); blocks `settings` (Noc a ráno), `status` (Stav noci), `checklist` (Ranní checklist) — the
Controller's block slots; settings groups `night`, `checklist`. Nav badges: `morning` ("checklist 3 / 7"),
`rules` ("2 sady").
