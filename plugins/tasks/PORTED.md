# tasks — ported (Kacey 2)

Kacey 1 features **Task agent tools**, **Tasks (list, tags, due, focus, dock)**,
**Task checklist (Seznam u úkolu) and runner** and **Floating task-list
windows (runwins)** (INVENTORY.md) → plugin `tasks` 1.0.0 (from KC 1.0.23).
Activated 2026-11-09.

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `appstate.js` sections `tasks`, `checklists`, `tasksRev`, `ConflictError`, `bumpTasksRev`, `writeTasks`/`readTasks` (+ proposal join) | `server/store.js` (`createTaskStore`), `server/index.js` (app sections `tasks`, `tasksRev`, `checklists`, `taskTags`; service `tasks.v1`) |
| `settings.taskTags` (in the legacy settings section) | app section `taskTags` (kv `tasks:tags`); appstate drops `taskTags` from settings |
| `db.js` `kacey_task` (+ generation columns, tag, task_group migrations), `kacey_dream_suppress` | `migrations/001_init.sql` (`p_tasks_task` with a `proposal` JSON column, `p_tasks_suppress`); `002_legacy.js` imports every historical shape read-only |
| kv `tasks.rev`, `checklists` | kv `tasks:rev`, `tasks:checklists` |
| `app-tools.js` `app_task_add/update/list/tags`, `describeTask`, `describeList`, APP_TOOL_NAMES + instructions entries | `server/tools.js` (same names, schemas, answers; MCP server `tasks`, legacy names aliased by the skeleton) |
| `app_read` TASKS/ŠTÍTKY part | the plugin's `ctx.describe` (`raw: true`); app-tools' `app_read` prints it in the same place |
| `nightstore.js` `insertGeneratedTask`, `generatedTasks`, `withdrawTask`, `moveTask`, `setTaskNote`, `suppress`, `taskBySourceKey`, `existingKeys`, `suppressedKeys` | `tasks.v1.generator`; nightstore keeps its function names as thin wrappers over it (SHIM) |
| `persona/core.md` (+ `kacey.md`) "Štítky úkolů", "Seznam u úkolu" | `persona.md` |
| `public/js/views/tasks.js` | `client/tasks.js` (imports only kit + own files) |
| `public/js/ui/runwins.js` | `client/runwins.js` (overlay `runwins`) |
| `public/js/core/tasklist.js` | `shared/tasklist.js` |
| `index.html` views `tasks`, `task`, `focus`, `#whenSheet`, the dock | `client/view.html`, `task.html`, `focus.html` |
| `index.html` main rail card "Dnešní úkoly" (`#todayTasks`, `#todayTaskForm`) | block `tasks.today` mounted in `<section class="card" data-block-slot="tasks.today">` |
| static sidenav / tab bar Úkoly + `#navBadgeTasks` (sidenav.js paintBadges) | generated from the view's nav (`primary`, icon, order 20) + `k.nav.badge` |
| `styles.css` task/runner/focus/runwin/dock/whensheet rules (~250 lines) | `client/view.css` (moved by selector; `#todayTasks`/`#todayTaskForm` → `.tasks-today__list`/`__form`) |
| `router.js` VIEWS/LABELS/TITLES `tasks`, `task`, `focus` | registered by the plugin (`k.view`) |
| `app.js` `initTasks()` | `client/index.js` |
| `test/tasklist.mjs`, `test/tasktags.mjs`, `test/tasks-write.mjs` | `test/tasklist.mjs`, `test/tasktags.mjs`, `test/tasks-write.mjs` (on an in-memory store, `test/_rig.mjs`) + `test/generator.mjs` + `test/plugin.mjs` (real PluginHost); removed from `package.json` |

`public/js/core/tasktags.js` and `due.js` stay core (shared by the store, the
calendar, the night run); the plugin's server loads them via `server/corelib.js`.
`public/js/ui/checkedit.js` is not a tasks module (the morning checklist
editor: controller + morning) and stays in the shell. `config.js` had nothing
for tasks; `/api/next` keeps reading tasks through `appstate.get()`.

## Shims (remove at the named cutover)

- `tasks-shim.js` (root) — **SHIM until night-and-morning cutover**: binds
  `tasks.v1` for Kacey 1 server code (`server.js` `bindTasksService`).
  `appstate.get()` lists `tasks` / `checklists` through it (dream.js, app_read,
  /api/next); `nightstore.js` generated-task functions and `dream.js`
  `bumpTasksRev` / `present` go through `generator`. Unbound (legacy unit
  tests), it uses a private in-memory store built from the plugin's own
  `server/standalone.js`. `decideProposal` now inserts the task last inside its
  klaus.db transaction and hands the proposal's details over (`proposal`).
- `public/app.js` `provideService('night.v1', { night, editRule, ruleOrigin })`
  and `provideService('calendar.v1', { openDay })` — **SHIM until
  night-and-morning / calendar cutover** (the "why" panel of a generated task).
- `public/js/ui/calendar.js`, `views/brief.js`, `views/main.js`,
  `views/morning.js` read tasks via `useService('tasks.v1')` (falling back to
  the store's copy) — marked SHIM.
- `client/runwins.js` still prefers the lístečky's `.stickies` layer when it
  exists (shared z-order with the notes) — **SHIM until stickies cutover**; it
  also reuses the `.sticky__*` classes that stay in styles.css.

## Decisions

- Data stays behind the legacy app sections (store.js keeps working,
  §4.10) rather than new `/p/tasks/*` routes: every client path (optimistic
  patch, offline queue, 409 rebase, undo) is unchanged. No `manifest.routes`
  (Kacey 1 had no task routes besides `/api/app`).
- Tags moved out of the settings section into their own section `taskTags`;
  `store.data.taskTags` is read with `tagsFrom(store.data)`.
- Origin echo-skip: the store sends `origin` with every PUT; the writing page
  skips the skeleton's `app_changed { origin }`, other pages reload quietly
  when idle (Kacey 1 had no cross-page refresh for page saves).
- The accepted proposal's "decided at / about" is stored on the task
  (`proposal` JSON) instead of joining `kacey_proposal` (another plugin's
  table) at read time; the import fills it for existing tasks.
- Deleting a task does not drop its checklist (Kacey 1 parity: Vrátit zpět
  brings both back).
- `app_read` keeps listing local_only tasks as Kacey 1 did (parity; the night
  run's own filtering is unchanged).
- Tag remove with affected tasks broadcasts one `app_changed` (tasks), as
  Kacey 1 did; the page reloads the whole document.
- The runwin positions keep Kacey 1's localStorage key `kacey.tasks.runwins`
  (no manifest setting); the list view mode is the device setting `view`
  (`kacey.p.tasks.view`, reading `kacey.tasks.view` once).
- `git add` leaves `plugins/.staging/*` (other runs' untracked drafts) out of
  the commit.

## Skeleton changes (v2.0 additions, SKELETON-API.md)

- server: `skeleton.describe()` passes `raw` (core/test/describe-raw.mjs).
- client `core/plugins.js`: block slots (`data-block-slot`, `syncBlockSlots`),
  `useService` / `provideService`, `k.alive()`, `k.onDispose()`,
  `k.nav.badge()` (`navBadges`, bus `nav:badge`).
- `ui/sidenav.js`: primary nav items (sidebar top group + phone tab bar,
  ordered by `data-nav-order`), plugin badges.
- `sdk/kit.js`: `submit`, `orbState`.
- `core/store.js`: `ORIGIN`, `origin` on PUT, `taskTags` default;
  `net/protocol.js`: echo-skip.

## Verification (2026-11-09)

- `node --check` on every changed JS; a static import walk from `public/app.js`,
  both plugin clients, `server.js` and the plugin server: 84 + 69 modules, every
  imported name exported.
- `core/test/run-all.mjs` 19/19 (+ `describe-raw.mjs`), incl. plugins/tasks:
  tasklist 13, tasktags 22, tasks-write 8, generator 7, plugin 7. `npm test`:
  test:wake, test:night (dream 23, nightstore 9, morning 11, learning 8, …),
  notify, upgrade, gallery, whiteboard, stickies, web green; stt 18 and
  voicevolume 16 green run directly; `test:storage` hits the pre-existing
  Windows EPERM in its final temp-dir `rmSync` (unrelated).
- Smoke boot on :18303 with temp DBs; the temp klaus.db was built with the
  pre-port `db.js` (c9904b6) and 2 tasks (one rule task), a suppress row, kv
  `tasks.rev` 17, a checklist and `settings.taskTags`. `/api/plugins`: tasks
  `running`, error null, provides `tasks.v1`. `GET /api/app`: both tasks with
  origin and tags, `tasksRev` 17, `taskTags`, `checklists` imported, no
  `settings.taskTags`. `PUT /api/app/tasks` stale `base_rev` → 409
  `{tasksRev:17}`; current → 200 with `tasksRev`; `PUT /api/app/tasksRev` → 400
  (read only); `/api/next` names the rule task. 200 for
  `/plugins/tasks/client/{index,tasks,runwins}.js`, the three templates,
  `view.css`, `shared/tasklist.js`, kit and every changed shell module; 404 for
  `/plugins/tasks/server/store.js` and the removed `/js/views/tasks.js`.
- In the browser (Browser pane on the smoke server): Úkoly in the sidebar
  between Kalendář and Deník and in the tab bar; the tasks view renders both
  groups; the home rail slot shows Dnešní úkoly; ticking a task saved
  (rev 19), no echo toast; the nav badge reads 1; Spustit opened a runwin in
  the lístečky layer. No new console errors (calendar 500/lightsd 502 are the
  temp setup).

## Open items

- night-and-morning cutover: use `ctx.services.use('tasks.v1')` (`generator`,
  `list`, `bump`) directly, `"requires": ["tasks.v1"]`, then delete
  `tasks-shim.js`, the shim lines in `appstate.js`, `nightstore.js`,
  `dream.js`, `server.js`, `public/app.js` (`night.v1`), brief/morning views.
- calendar cutover: see plugins/.staging/calendar/NOTES.md (`calendar.v1`
  client service `openDay`, read tasks via `tasks.v1`).
- stickies cutover: runwins and notes should share one overlay with
  skeleton-owned z-order; move the `.sticky__*` styles the runwins reuse.
- The phone dock still clicks the shell's `#mic` and reads the last
  assistant bubble from `#log` (shell DOM) — candidates for a kit API.
- Client-side skeleton additions (block slots, nav badge, primary nav) have
  no node test (they need a DOM); verified in the browser only.
- `design: pending` — DESIGN.md changelog line added.
