# self-build — ported from Kacey 1 (KC 1.0.23)

The **core lane** of DECISIONS D9: Kacey 1's whole-app self-update, unchanged
in behaviour, now a plugin. The plugin lane (strict plugin agent, candidates,
hot accept) is the next roadmap step.

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| `selfupdate.js` (module globals, `kvGet/kvSet` on klaus.db `kacey_kv`) | `server/corelane.js` — `createCoreLane(deps)` factory; kv through `ctx.kv` (`job`, `last`, `sessions`) |
| `frameproxy.js` (root; only selfupdate used it — lights has its own copy) | `server/frameproxy.js` (root file deleted) |
| `config.js` `SELFUPDATE`, `UPGRADE_DIR`, `PREVIEW_PORT`, `UPGRADE_MODEL`, `UPGRADE_EFFORT`, `UPGRADE_RESTART_CMD`, `SERVICE_UNIT`, `UPGRADE_REPO` | `server/config.js` `readConfig()` — same env names, read via `ctx.env`. `PREVIEW` stays core (every plugin reads `ctx.config.PREVIEW`) |
| `server.js` `/api/upgrade*` + `upgradeRoute`, `app.use('/preview')` | `server/index.js` routes (manifest routes `/api/upgrade`, `/preview`) |
| `server.js` `/preview/` WS upgrade | `ctx.ws.upgrade('/preview/')` (1.0.1; until the core cleanup a server.js SHIM → `selfbuild.v1.previewUpgrade`) |
| `server.js` `upgrade` frame on connect, `'upgrade'` in `ready.features` | gone: the client fetches `/api/upgrade` at load and on every `net:ready` |
| `server.js` boot `setUpgradeHandler` + `initSelfUpdate`; `shutdown()` → `stopSelfUpdate()` | plugin `start()` (`lane.init()`), `ctx.onStop(lane.stop)` |
| switch → `restart(plan)`: spawn `KACEY_RESTART_CMD` / `shutdown(1)` / log | `cmd` / `exit` → `ctx.system.restart()` (core/restart.js, the same path as `POST /api/system/restart`); `manual` → `ctx.restartRequired(...)` banner with the Restart Kacey button |
| `server.js` history list `upgrade: marked.has(id)` | `ctx.history.tags` → `skeleton.historyTags()` → `tags: [...]`; `ui/history.js` renders them |
| `app-tools.js` `app_upgrade_request`, `setUpgradeHandler`, `VIEW_NAMES`, allow-list + instructions entries | `ctx.tools.define('app_upgrade_request')`; `view` enum = `ctx.registry.views()` minus own views, re-defined on `plugin.enabled/disabled` |
| `persona/core.md` (+ `kacey.md`) "Vylepšení aplikace" | `persona.md` |
| `public/js/views/upgrade.js` | `client/upgrade.js` (+ `client/index.js` registering the surfaces) |
| `public/index.html` `#upChipWrap` | header chip `self-build.job` (markup built in `upgrade.js`, same ids) |
| `public/index.html` `#upModal`, `#upToast`, `#upSwitch` | overlay `self-build.dialogs` (same ids) |
| `public/index.html` `section[data-view=upgrade]` | view `upgrade` (`client/view.html`) |
| `public/styles.css` `.up*` rules | `client/view.css` (the shell keeps `.msg__bubble--act`, `.msg--rule`, `.btn--okfill`, `.link--muted`, history panel) |
| `public/app.js` `initUpgrade()`; `protocol.js` `case 'upgrade'` + `noteVersion` on `ready`; `router.js` static `upgrade` | `k.on('upgrade')`, `k.events.on('net:ready')` (now with `version`); the view is registered by the plugin |
| `test/selfupdate.mjs` (+ `package.json` `test:upgrade`) | `test/corelane.mjs` (+ `test/plugin.mjs` through the real PluginHost) |

No db.js / appstate.js tables were the self-update's (it had only kv rows).

## Decisions
- **Core lane only, room for the plugin lane.** Every job is a whole-app job; the manifest declares
  `plugins.manage` (a known capability now, no ctx member yet) so the plugin lane can land here
  without a manifest/capability change.
- **Restart through the core.** The switch no longer spawns the restart command itself: `cmd`/`exit`
  go through `ctx.system.restart` (v2.0 addition) so there is one restart path. `manual` (no command,
  not under systemd with a restart policy) now raises the core restart banner instead of only a log line.
- **The preview gets kacey.db too.** Kacey 2 data lives in kacey.db, so the preview process gets
  `KACEY_DB` = a `VACUUM INTO` copy per job and its own `KACEY_DATA_DIR`, next to the klaus.db copy.
- **View target from the registry.** `ctx.registry.views()` (core `main`, `controller`, `plugins` +
  running plugins' views). An unknown view falls back to `main`. The job carries `viewTitle`, so the
  "Otevřít …" button after a switch names the view without the old fixed name list.
- **The agent's rules mention the skeleton contract** (SKELETON-API.md, plugins/README.md, plugin
  tables via `ctx.db`/migrations, tests in the plugin's `test/`) and its Bash allow-list also permits
  `node core/test/…` / `node plugins/…` test runs. Otherwise the agent, its confinement and prompts are Kacey 1's.
- **Chat log / composer through the kit** (`chatLog.append`, `composer.text/setText` — v2.0 additions)
  instead of reaching into `dom.log` / `dom.input`.
- **Overlay stacking**: the popup, toasts and switch screen now live in `#overlayLayer` (z 25), so
  their own z-index (35/40/60) only orders them inside that layer; a psheet/scrim (z 30) or a takeover
  (z 55) would sit above them. Accepted (rare); noted in DESIGN.md.
- **Legacy import** (`migrations/001_legacy.js`): kacey_kv `upgrade.job` / `upgrade.last` /
  `upgrade.sessions` → kv `job` / `last` / `sessions` (only while empty); the Controller's switch
  `mcp__kacey-app__app_upgrade_request = false` → `ctx.tools.deny`.

## Skeleton changes (v2.0 additions, SKELETON-API.md)
`core/restart.js` (shared by `/api/system/restart` and `ctx.system.restart`), `ctx.system.restart`
(capability `system.restart`), `ctx.registry.views()` (`host.viewRegistry()`), `ctx.history.tags` +
`skeleton.historyTags()`, known capabilities `system.restart` / `plugins.manage`, kit
`chatLog.append` / `composer.text` / `composer.setText`, `net:ready.version`; server.js history route
sends `tags`. Test: `core/test/self-build-additions.mjs`.

## Verification
- `node --check` on every changed JS file.
- `npm test`: run-all 72/72 after syncing `persona/kacey.md` (the first run failed only
  `persona-compose` because kacey.md still had the moved section) + legacy suites green;
  `plugins/self-build/test/corelane.mjs` 15 passed (scratch git repo, stand-in agent: request →
  questions → drafting → review → refine → restore → approve → ready → switch/merge with the
  restart banner; `cmd` plan restarting through the core; discard keep/delete; failed draft;
  restart-mid-step recovery; the /preview/ proxy), `test/plugin.mjs` ok (through PluginHost).
- Smoke boot on :18351 with temp DBs and a temp klaus.db built from the old SCHEMA
  (`git show c9904b6:db.js`, all 18 `kacey_*` tables) plus `upgrade.job` / `.last` / `.sessions`
  rows: `/api/plugins` → all 18 plugins running, self-build without error; `GET /api/upgrade` → the
  imported confirm job (with `viewTitle`) and `last`; `POST /api/upgrade/cancel` 200; `/p/self-build/api/upgrade`
  200; `/preview/` 503 waiting page; `/plugins/self-build/client/{index.js,upgrade.js,view.html,view.css}`
  200; `/api/app`, `/api/system`, `/api/chat/sessions`, `/` 200.
- Browser module graph crawled from `/` and every plugin's `client/index.js`: 112 modules, all 200,
  every imported name exported by its target (the only reports were the crawler's own `$` regex
  false positives).

## Open items
- Not run against the real Agent SDK / a real coding run, a real preview process or a real
  merge + restart on kaceybody (the tests use a stand-in agent and a scratch repo).
- `/preview/ws` still goes through the server.js SHIM until the skeleton routes WebSocket upgrades.
- The plugin lane (DECISIONS D9/D13: strict agent in `plugins/.candidates/<id>/`, build-context chip,
  `build_feedback` tool, FIFO queue, accept = tests → snapshot → hot swap → commit) — next roadmap step.
- No browser check of the chip / popup / comparison after the move (static checks only); the UI is
  `[design: pending]`.
