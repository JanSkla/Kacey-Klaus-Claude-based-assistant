# night-and-morning — ported from Kacey 1 (KC 1.0.23)

INVENTORY.md "routine-night": sleep detection and wind-down, night view, night
planning rules (engine + editor + tools), the night run (D.R.E.A.M.), proposal
review, learning loop, morning brief (+ pre-rendered audio), Brief view, morning
mode, morning checklist (+ app_morning_add), night & morning settings and
readout, the night API client. All of them are here and active.

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `sleep.js`, `nightplan.js`, `morningplan.js`, `rules.js` (pure) | `server/sleep.js`, `server/nightplan.js`, `server/morningplan.js`, `server/rules.js` — unchanged code; core libs (`due.js`, `routine-day.js`, `routine-cats.js`, `checklist.js`, `calendar-days.js`) through `server/corelib.js` |
| `nightstore.js` (module over klaus.db `kacey_*`) | `server/store.js` `createNightStore({ db, kv, services })` — kacey.db `p_night_and_morning_*`; tasks through `tasks.v1.generator`, the calendar through `calendar.v1.range`, the routine through `routine.v1.read`, the calendar switches through the core setting `sources` (`ctx.coreSettings`; `appsettings.v1` until the core cleanup) |
| `dream.js` (`runNight`, `writeBrief`, `makeSdkRunner`, `BRIEF_AUDIO_DIR`) | `server/dream.js` `createDream({ store, deps })` — the model is `ctx.llm.run` (reasoning: `mcp: 'memory'` = klaus-memory's two read tools; brief: `mcp: 'none'`), the voice `ctx.persona.render(07:00)`, audio `ctx.tts.synthesize`, weather `weather.v1`, the sunrise `lights.v1.lastSeen()`, the sync `calendar.v1.sync('night')` |
| `night.js` (30 s `setInterval`, kv `night.sleep`, lightsd via server.js shim) | `server/night.js` `createNight()` — `ctx.schedule.every(30000, …, 'night-tick')`; lightsd statuses from the lights plugin's `lights.status` event + `lights.v1.diff()`; interactions from the core event `presence.interaction`; the panel through `ctx.screen` |
| `morning.js` | `server/morning.js` `createMorning()` — + the checklist for the coming mornings (Kacey 1 `appstate.morningChecklist` / section `morning`) |
| `persona/dream-planner.md` | `server/dream-planner.md` |
| `appstate.js` section `morning`, `settings.night` / `.injected` / `.briefPrompt` | app section `morning` (`ctx.appSection`); plugin settings `night`, `injected`, `briefPrompt` (+ `GET/PUT /api/night/settings`) |
| `server.js` `/api/night*`, `/api/proposals*`, `/api/rules*`, `/api/morning*`, `/api/brief/audio/:date/:n`, `night_state` on connect, `morning_ack` frame | `server/index.js` routes on the declared prefixes (same URLs and answers); `morning_ack` is a declared client frame; the page fetches `GET /api/night` on load and on the client bus `net:ready` |
| `app-tools.js` `rules_list`, `ruleset_upsert`, `rule_upsert`, `rule_delete`, `rule_preview`, `app_morning_add` | `server/tools.js` — same names / schemas / texts, MCP server `night-and-morning` (old transcripts aliased by the skeleton) |
| `config.js` `NIGHT_DEFAULTS`, `NIGHT_TICK_MS`, `DREAM_STUCK_HOURS`, `DREAM_PLANNER_PATH`, `MORNING_ITEMS` | `server/night.js` / `server/morning.js` / `server/index.js` constants. `BRIEF_AUDIO_DIR` stays in config.js and is passed as `ctx.config.BRIEF_AUDIO_DIR` (Kacey 1's folder keeps serving); `DREAM_EFFORT` stays (core/llm.js uses it) |
| `db.js` `kacey_ruleset`, `kacey_rule`, `kacey_dream_run`, `kacey_proposal` (+ `about_start` migration) | `migrations/001_init.sql` (same columns) + `migrations/002_legacy.js` (copies rows; a `running` run comes over `failed`; kv `rules.seeded`, `night.sleep`, `night.log`, `brief.draft`, `morning.today`, `morning.history`, `morning.checklist`, `learning.closed_kinds`; settings night / injected / briefPrompt; a switched-off tool → `ctx.tools.deny`) |
| `persona/core.md` + `persona/kacey.md` "### Pravidla" | `persona.md` |
| `public/js/views/brief.js`, `morning.js`, `proposals.js`, `rules.js`, `nightview.js`, `net/nightapi.js`, `ui/checkedit.js`, `core/rulewords.js` | `client/brief.js`, `morning.js`, `proposals.js`, `rules.js`, `nightview.js`, `nightapi.js`, `checkedit.js`, `shared/rulewords.js` (`makeRuleWords(CATS)`, isomorphic); imports only `/js/sdk/kit.js` + own files; `client/host.js` holds `k` |
| `public/index.html` `data-view` brief / morning / proposals / rules (incl. the 1f sheet), sidenav + Víc entries | `client/brief.html`, `morning.html`, `proposals.html`, `rules.html`; nav entries generated from `surfaces.views` (badges `k.nav.badge`) |
| Controller groups Noc a ráno, Stav noci (+ run now), Ranní checklist (`views/controller.js`, index.html) | `client/controls.js` — blocks `settings` / `status` / `checklist` in the Controller's block slots + settings groups `night` / `checklist` |
| `public/styles.css` night rules | `client/view.css` (checkedit, morning, proposals, rules, timeline, night look, nightview, phone variants) |
| `protocol.js` `night_state` / `morning` cases, `refreshNight` | the plugin's `k.on('night_state' / 'morning')`; client bus `app_changed` |
| `app.js` `initBrief/initMorning/initNightView/initProposals/initRules`, shell `provideService('night.v1')` | `client/index.js` `register(k)`; `k.provide('night.v1', { night, editRule, ruleOrigin })` (the tasks plugin's "why" panel) |
| `test/sleep`, `rules`, `nightplan`, `morning`, `learning` | `test/` (paths only) |
| `test/nightstore`, `test/dream`, `test/checklist` | `test/` on the real tasks / routine / calendar plugins in a skeleton (`_rig.mjs`), + `test/plugin.mjs` (the PluginHost, the Kacey 1 import, routes, tools, frames) |
| root `tasks-shim.js`, `routine-shim.js`, `weather.js` shim, the lights / calendar shims in server.js | deleted: the plugin uses `tasks.v1`, `routine.v1`, `weather.v1`, `lights.v1`, `calendar.v1` through `ctx.services` |

Behaviour kept: 409 revision conflicts (every generated-task change bumps
`tasks.v1` rev; a page's stale whole-list save is refused), suppression on
delete, generated tasks only through the generator, undo toasts (Kacey's
`app_changed` with `undo` for `morning`, the toast for `rules`), origin echo-skip
(app section `morning` through the skeleton), the 04:00 logical day,
`local_only` never reaching the model (counts only), the T−5 rewrite, the
morning's ack / no_page / lid / missed / 09:00 timeout, the night timeline,
the learning loop's closed kinds, the frozen URLs.

## Decisions

- **Morning and proposals stay routed full-bleed views** (`#morning`,
  `#proposals`), not takeovers: the kiosk opens them by route, the morning's
  link from the Controller and the proposals ← back all route; a takeover would
  have changed how they are reached. **The night view is a takeover** (`night`,
  priority 90) — it was always a layer over everything.
- **The screen is the core's**: interactions light the panel in server.js
  (`noteInteraction` → `screen.wake` / `noteActivity`, then the core event
  `presence.interaction`); the night only moves its sleep state. server.js
  starts the idle check (not in a preview); the plugin sets its timeout with
  `ctx.screen.setIdleMinutes` (Noc a ráno → Uspání obrazovky).
- **`settings.sources`** (the Controller's Zdroje dat) is a core setting
  (`sources`, Nastavení → Zdroje dat); the plugin reads it through
  `ctx.coreSettings.get('sources')` (until the core cleanup: the core-provided
  `appsettings.v1`).
- **`briefPrompt` / `injected` / `night`** are the plugin's settings (json);
  the Brief view and the controls write them with `PUT /api/night/settings`
  (other pages follow the event `night-and-morning.settings`).
- `enhances` lists weather.v1 and lights.v1; **music.v1 is not
  used** by the night (nothing in Kacey 1's night code touched the player), so
  it is not declared.
- Nothing runs by itself for a candidate / preview / `config.NIGHT_CLOCK = 'off'`
  (the Kacey 1 preview did not start the night either).
- A Kacey 1 pre-SQLite `app-state.json` (imported once, long ago on kaceybody)
  no longer pushes tasks / routine into the plugins on a fresh import; they stay
  in the `.migrated` file (appstate.js logs it).
- Kacey 1 bug fixed on the way: the morning peak (`peakFor`) and the run's
  "přečte se v" read kv `lightsd.last`, which moved to the lights plugin in its
  port — now `lights.v1.lastSeen()`.
- `res.sendFile(…, { dotfiles: 'allow' })` for the brief audio (a folder under a
  dot directory — tests, a preview copy — would otherwise 404).

## Skeleton changes (v2.0 additions, SKELETON-API.md)

`ctx.persona.render(at)`; `ctx.screen` passes on / off / wake / status / readLid /
setIdleMinutes; core event `presence.interaction`; core service `appsettings.v1` (gone with the core cleanup: `ctx.coreSettings`);
client bus events `net:ready` and `app_changed`; kit `linePlayer`; night_state is
no longer sent on connect. Test `core/test/night-additions.mjs`;
`core/test/voice-input.mjs` no longer reads the deleted `views/nightview.js`.

## Verification

- `npm test` green: run-all 69/69 (night-and-morning: sleep 35, rules 31,
  nightplan 19, morning 11, learning 8, checklist 6, nightstore 11, dream 24,
  plugin 14; core night-additions 4), test:legacy (voicebridge 8, clock 9),
  test:upgrade 11.
- Smoke boot (`PORT=18348`, temp KLAUS_DB built with the c9904b6 SCHEMA + rows):
  `[night-and-morning] Kacey 1 import: 1 sad, 1 pravidel, 1 nočních běhů, 1 návrhů, 2 kv klíčů`;
  `/api/plugins` → running, no error; `/api/night`, `/night/runs`, `/night/cycle`,
  `/night/settings` (night.sleep_delay_min 30 and briefPrompt "Krátce." imported),
  `/api/rules`, `/api/rules/preview` (the imported rule against the calendar),
  `/api/proposals`, `/proposals/offers`, `/api/morning`, `/api/app` (section
  `morning` from the plugin) all 200; `/plugins/night-and-morning/client/index.js`,
  `view.css`, `shared/rulewords.js` 200; WS `morning_ack` handled by the plugin
  (answered with `night_state`); `POST /api/presence` 204.
- Static import check over every module the browser loads from `app.js` and the
  plugins' client entries (111 modules): every imported name exists in its target
  (the only hits are false positives of the checker in untouched files).

## Open items

- Not exercised on kaceybody: lightsd's Spát button / sunrise, the backlight,
  the lid, XTTS brief audio, a real headless model run, the kiosk morning.
- ~~Root `rules.js` re-export for `plugins/routine/test/routine-days.mjs`~~ — gone in
  the core cleanup (the test imports `server/rules.js` from here); the stale
  standalone.js comments in tasks / routine are fixed too.
- A few residual night selectors stay in `public/styles.css` inside shared
  phone / residual blocks (`#briefPlay`, `#briefRegen`, `#briefInjected`,
  `.injected`, `.brief__hint`, `#pWhenTime`, `#rAt` desktop, `.morning__check`):
  the brief view's markup still uses them (checked in the core cleanup).
- `appsettings.v1` and `settings.sources` moved with the Controller in the core
  cleanup: the core setting `sources`, read through `ctx.coreSettings` (1.0.1).
- Every UI surface is `[design: pending]`.
