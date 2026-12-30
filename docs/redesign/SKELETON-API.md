# Kacey 2 — Skeleton API v2.0 (the plugin contract)

This is the contract every plugin, every porting agent and the self-build agent
works against. Decisions behind it: [DECISIONS.md](DECISIONS.md). If code and this
file disagree, fix one of them in the same change.

Skeleton API version: **2.0.0** (`engines.kacey` in manifests is checked against it
with a caret range). The global app version (`package.json`, "KC x.y.z") covers the
skeleton only; every plugin carries its own semver. KC 2.0.0 is the first release of
the skeleton + plugins architecture (all 18 Kacey 1 features ported, the Kacey 1
core removed — §10).

## 0. Ground rules

- Node ≥ 20, ESM, **no new npm dependencies** (express, ws, zod and the Agent SDK
  are what exists). Frontend: vanilla JS, native ES modules, **no build step**.
- Single tenant: one owner per install. "Other players" exchange `.kpz` packages.
- The skeleton process is **not restarted** to install, enable, disable, upgrade
  or accept a plugin. Plugins hot-load. Anything that genuinely needs a restart
  calls `ctx.restartRequired(reason)`; the app shows an alert with a
  **Restart Kacey** button (`POST /api/system/restart`).
- A plugin never touches another plugin's tables, files, DOM or modules. It
  talks to other plugins only through **services** and **events** brokered by the
  skeleton (§4.6, §4.7).
- UI strings stay Czech (Kacey speaks Czech, feminine). Use DESIGN.md tokens and
  existing component classes; no hardcoded colours/sizes.
- External contracts are frozen and must keep working: `/api/voice`,
  `/api/voice/events`, `/api/wake`, `/api/voice/stop`, `/api/voice/volume`,
  `/api/next`, `/api/presence`, `/api/screen/keep`, `/api/screen/lock`,
  `/api/notify`, `/share-target`, `/?kiosk=1`, `/?embed=1`, `#main`, the Android
  `KaceyNative` bridge, `/lights/` proxy, and every `/api/...` route the current
  frontend or the Android app calls. Plugins keep legacy paths by declaring them
  in `manifest.routes` (§4.9).

## 1. Directory layout

```
server.js                 boot: persona, skeleton, platform services, device routes, http/ws listeners
config.js                 every knob (env + defaults), the tool allow-list, the voice table — constants only
persona/core.md           the core persona with the {{PLUGINS}} slot
core/                     the server skeleton
  skeleton.js             createSkeleton(): wires everything below, mounts the core routes
  db.js                   kacey.db: open, core tables + core migrations (002_legacy_core: the
                          Kacey 1 import), plugin namespaces, plugin migrations, snapshots
  settings.js             the core settings (sources, memory, deniedTools) — §4.12
  chats.js                the conversation history list + /api/chat/sessions*
  bus.js                  server event bus
  services.js             service registry (provides / requires / enhances)
  scheduler.js            the 30 s tick, every(), daily()
  clock.js                logical day (04:00), 'clock.day' event
  calendar-days.js        the calendar day model (pure; also imported by the calendar and night plugins)
  llm.js                  headless LLM runner (ctx.llm)
  session.js              KaceySession: chat turn engine over the Agent SDK; image checks
  persona.js              persona composer (core persona + plugin fragments)
  core-tools.js           the always-on MCP server "kacey-core": app_read, layout_read, layout_edit
  tts.js / stt.js         audio service adapters (XTTS :8790 + POST /api/tts, STT sidecar)
  screen.js               the bedside panel (backlight / xset, idle, lid, lock, holds)
  presence.js             presence + the owner's interactions (presence.changed / .interaction)
  voicebridge.js          the music visual's line to Kacey's voice (/api/voice*, /api/next)
  restart.js              POST /api/system/restart's restart
  kpz.js                  .kpz zip read/write (node:zlib, no deps)
  plugins/manifest.js     manifest schema (zod) + validation + semver check
  plugins/host.js         PluginHost: discover, load, enable, disable, reload, candidates, WS upgrades
  plugins/ctx.js          per-plugin server ctx factory
  plugins/inspect.js      interfaces + data structure report for the Inspect page
  plugins/llm.js          what the enabled plugins contribute to a chat session
  routes/*.js             core HTTP routes: plugins, system, layouts, settings, app (legacy
                          document), device (screen, presence, voice bridge), assets
  test/*.mjs              skeleton tests (run-all.mjs runs them and every plugin's)
plugins/<id>/             one folder per plugin (first-party ones are in git)
  manifest.json
  server/index.js         export async function start(ctx) {...}; export async function stop(ctx) {...} (optional)
  client/index.js         export default function register(k) {...}
  client/*.html *.css *.js
  shared/*.js             isomorphic pure modules imported by this plugin's server AND client
  migrations/NNN_name.sql | NNN_name.js
  persona.md              the plugin's persona fragment (optional)
  test/*.mjs              plain node tests (node:assert), run by `npm test`
  shop/day|evening.mp4|png  its film (square, silent, max ~0.6 MB) and tile picture for Pluginy, both looks (optional)
  README.md CHANGELOG.md
plugins/.candidates/<id>/ self-build candidates (same shape), loaded as `<id>@candidate`
data/plugins/<id>/        ctx.files root (configurable: KACEY_DATA_DIR, default next to kacey.db)
public/                   the client shell
  index.html              shell only: header, nav, views host, chat, overlay + takeover layers
  js/sdk/kit.js           THE ONLY skeleton module plugin clients import (re-exports, §5.2)
  js/core/plugins.js      client plugin registry + loader
  js/core/layout.js       layout mesh host
  js/views/plugins.js     the page Pluginy: the plugin shop (grid, films, on/off, import, inspect, first choice, restart)
  js/views/settings.js    Nastavení (route `controller`): the core settings + this device's voice/hue
```

Served statically: `/plugins/<id>/client/*` and `/plugins/<id>/shared/*` (and the
same under `/plugins/<id>@candidate/...` for candidates), and of `shop/` only
`day|evening.mp4|png|webp`. Server code, tests and
migrations are never served.

## 2. Manifest (`plugins/<id>/manifest.json`)

```jsonc
{
  "id": "tasks",                       // /^[a-z][a-z0-9-]{1,30}$/
  "name": "Úkoly",
  "version": "1.0.0",
  "description": "Úkoly, štítky, termíny, seznam u úkolu.",
  "engines": { "kacey": "^2.0.0" },
  "author": "Kacey",                    // "Kacey" = first-party
  "icon": "check",                      // DESIGN.md icon name
  "shop": {                             // the page Pluginy (optional; without it: description + icon)
    "line": "Řekneš to a je z toho úkol",       // max 90 characters
    "category": "day",                  // day | home | files | self: its filter there
    "does": ["Úkol s termínem a štítkem", "Seznam u úkolu", "Focus"],   // up to 3
    "order": 1                          // place in the grid; others follow by name
  },
  "enabledByDefault": true,
  "core": false,                        // true = part of the base, cannot be disabled (calendar)

  "capabilities": ["db", "kv", "files", "llm", "memory.read", "memory.write",
                   "calendar.write", "notifications.read", "secrets", "audio.speak",
                   "audio.mic", "device.screen", "schedule", "net", "host:lightsd",
                   "host:nowplayingd", "host:python", "process.spawn"],

  "provides":  ["tasks.v1"],            // services this plugin publishes
  "requires":  [],                      // hard: cannot enable without them
  "enhances":  ["calendar.v1"],         // soft: used when present

  "tools":     ["app_task_add", "app_task_update", "app_task_list", "app_task_tags"],
  "builtinTools": [],                   // e.g. ["WebSearch", "WebFetch"]
  "frames":    ["tasks.changed"],       // WS frame types it sends (server → client)
  "clientFrames": [],                   // WS frame types it accepts (client → server)
  "events":    { "emits": ["tasks.changed"], "subscribes": ["clock.day"] },
  "jobs":      [],                      // scheduled job names
  "routes":    ["/api/tasks"],          // legacy ROOT path prefixes it serves (else only /p/<id>/...)
  "appSections": ["tasks", "checklists"],  // legacy /api/app sections it owns (§4.10)
  "settings": {
    "showDone": { "type": "boolean", "default": false, "label": "Ukazovat hotové", "scope": "synced" }
  },
  "surfaces": {
    "views":       [{ "id": "tasks", "title": "Úkoly", "label": "úkoly", "nav": { "order": 20, "icon": "check" } }],
    "blocks":      [{ "id": "today", "title": "Dnešní úkoly", "minSpan": 3, "prefSpan": 4, "rows": 3 }],
    "headerChips": [],
    "chatCards":   [],                  // frame types it renders in the chat log
    "overlays":    [],
    "takeovers":   [],
    "settingsGroups": [{ "id": "tasks", "title": "Úkoly" }]
  },
  "persona": "persona.md",
  "hostServices": [],                   // external daemons it talks to (lightsd, nowplayingd, xtts, stt)
  "sideEffects": [],                    // "lights" | "speak" | "calendar.write" | "notify" | "screen" | "llm" | "external"
  "devices": ["phone", "desktop", "kiosk", "bubble"],
  "design": "pending"                   // "pending" | "synced" — Claude Design status of its UI
}
```

Everything a plugin registers in code must be declared here; the host rejects an
undeclared tool, route prefix, frame, event emit, service or surface (it logs and
skips the registration). The Inspect page shows the manifest declarations next to
the live registrations.

## 3. Lifecycle

`installed` → (`enable`) → migrate → `start(ctx)` → **running** → (`disable`) →
`stop(ctx)` + automatic disposal → `installed` → (`uninstall`) → removed (data kept
unless "delete data" is ticked).

- **Load**: `import(fileUrl + '?v=' + contentHash)` so a changed plugin re-imports.
- **Disposal**: everything registered through ctx (routes, tools, timers, event
  subscriptions, services, frames handlers, turn hooks, persona fragments,
  watchers) is released by the host after `stop()`; plugins do not need to undo
  registrations themselves. `ctx.onStop(fn)` for own resources (sockets, child
  processes).
- **Errors**: an exception in `start()` marks the plugin `failed` (shown on the
  Plugins page with the message); route/tool/handler exceptions are caught per
  call and logged with the plugin id; 3 consecutive start failures auto-disable.
- **Dependencies**: enabling requires every `requires` service to be provided by
  an enabled plugin. Disabling a provider with enabled hard dependents is refused
  unless `cascade: true` (the page offers "vypnout i závislé").
- **Order**: start in topological order of `requires`; stop in reverse.
- **Chat sessions**: when the set of enabled plugins (and so tools/persona)
  changes, every open chat session is **recycled at the next turn boundary**
  (`resume: sessionId`), so the change applies without a restart.
- **State**: `core_plugin` table: id, enabled, version, status, error, installed_at,
  source ('bundled' | 'imported' | 'built'), candidate_of.

## 4. Server ctx (`start(ctx)`)

```js
ctx.id, ctx.version, ctx.manifest, ctx.dir        // plugin folder (absolute)
ctx.candidate                                     // true for <id>@candidate
ctx.log(...a)                                     // prefixed [<id>]
ctx.config                                        // read-only: { LOGICAL_DAY_START_HOUR, PREVIEW, MODEL, EFFORT, PORT, HOST, KLAUS_DB, ... }
ctx.env(name)                                     // process.env access; capability "secrets"
ctx.onStop(fn)
ctx.restartRequired(reason)                       // raises the "applies after restart" banner
ctx.health(fn)                                    // fn() -> { ok, detail } for Inspect / debug
ctx.dryRun(sideEffect) -> boolean                 // true when this effect must be simulated (candidates, preview)
```

### 4.0 What is stored where

One question decides: what is it?

| What | Where | Example |
|---|---|---|
| **Records**: anything there can be more of, or that grows | the plugin's own tables, `p_<id>_<thing>` (singular), one column per fact | a task, a checklist item, a finished morning |
| **Small state and settings**: one value, replaced whole | `ctx.kv` / `ctx.settings` (`core_kv`), at most 16 384 characters of JSON per key | the volume, today's morning, the brief's draft |
| **Files**: bytes that are no database value | `ctx.files` = `<data>/plugins/<id>/`, with a row per file (name, type, size) in the plugin's table | a stored file, a photo |
| **Memory and calendar events** | klaus.db, through klaus_memory only | a fact, an event |
| **One device's look** | that browser's localStorage | muted, theme |

- `<data>` is `KACEY_DATA_DIR` (default: the folder of kacey.db; `/var/lib/kacey` on kaceybody). The
  app's own folder holds code only.
- JSON in a column is for a value nobody searches or edits in parts (a whiteboard's drawing, a run's report).
- Core tables are `core_*`: `core_plugin`, `core_migration`, `core_layout`, `core_secret`, `core_kv`, `core_chat`.
- A candidate that puts more than the limit into one `ctx.kv` key gets an error; a running plugin a line in the log.

### 4.1 Data: `ctx.db` (capability `db`)
kacey.db (env `KACEY_DB`, default `<dir of KLAUS_DB>/kacey.db`), node:sqlite,
WAL, busy_timeout 5000.

```js
ctx.db.t('task')            // -> 'p_tasks_task'  (always build table names with t())
ctx.db.exec(sql)            // multi-statement
ctx.db.prepare(sql)         // node:sqlite StatementSync
ctx.db.get(sql, ...p) / ctx.db.all(sql, ...p) / ctx.db.run(sql, ...p)
ctx.db.transaction(fn)      // BEGIN IMMEDIATE … COMMIT/ROLLBACK; nests via SAVEPOINT
```
Guard: any SQL naming a table that matches `/\b(kacey_\w+|core_\w+|p_(?!<id>_)\w+)/`
throws. Tables are `p_<id>_<name>`; index names `p_<id>_...` too.

**Migrations**: `migrations/NNN_name.sql` (run with `{{t:name}}` → `p_<id>_name`
substitution) or `NNN_name.js` exporting `async function up(ctx, { legacy })`.
Forward-only, ordered by NNN, each in a transaction, recorded in `core_migration`
(plugin, name, applied_at). A snapshot (`VACUUM INTO data/backups/kacey-<ts>.db`)
is taken before the first pending migration of a boot/enable.

**Legacy import** (Kacey 1 data): `legacy` is a read-only `DatabaseSync` on
klaus.db (or null). A port's first `.js` migration copies rows from its old
`kacey_*` tables (if they exist) into its new `p_<id>_*` tables. klaus.db is never
written by the skeleton or plugins (klaus_memory owns it).

### 4.2 `ctx.kv` (capability `kv`)
`get(key, fallback)`, `set(key, value)` (JSON), `delete(key)`, `keys(prefix?)` —
stored in `core_kv` under `<id>:<key>`. For small state only (§4.0).

### 4.3 `ctx.settings`
`get(key)`, `all()`, `set(key, value)` (validated against the manifest schema),
`onChange(fn)`. Stored in `core_kv` `settings:<id>`. Settings with
`"scope": "device"` are NOT stored server side: the client keeps them in
localStorage `kacey.p.<id>.<key>` (k.settings, §5).

### 4.4 `ctx.files` (capability `files`)
`ctx.files.dir` = `<data>/plugins/<id>/` (created on demand), `ctx.files.path(...rel)`
(throws on escaping the dir). The one place a plugin keeps files (§4.0). An env variable may move a
folder elsewhere (`KACEY_STORAGE_DIR`, `KACEY_BRIEF_AUDIO_DIR`, …); `health()` then says so.

### 4.5 `ctx.secrets`
`get(name)` from `core_secret` (set on the plugin's settings group), falling back to
`process.env[name]` for first-party plugins. Capability `secrets`.

### 4.6 Events: `ctx.events`
`emit(name, payload)` — name must start with `<id>.` and be declared in
`events.emits`. `on(name, fn)` — any name. Core events:
`clock.tick` (every 30 s, `{ now }`), `clock.day` (logical day rolled, `{ day }`),
`presence.changed`, `plugin.enabled` / `plugin.disabled` (`{ id }`),
`session.turnStart` / `session.turnEnd` (`{ sessionId }`),
`app.changed` (`{ section, origin }`, legacy sections),
`settings.changed` (`{ keys, values }`, the core settings — §4.12; forwarded to browsers). Every `emit` is also
forwarded to browsers as WS frame `{ type: 'event', name, payload }` unless
`{ local: true }` is passed.

### 4.7 Services — the inner communication interface: `ctx.services`
```js
ctx.services.provide('tasks.v1', { list, add, update, ... })   // must be in manifest.provides
const tasks = ctx.services.use('tasks.v1')                    // proxy; throws ServiceUnavailable if provider disabled
ctx.services.has('calendar.v1')                               // for "enhances"
```
Service methods are plain (sync or async) functions. Services are how calendar
reads tasks, how the night run writes tasks/proposals, how rules read routine.
Clients reach services only through the provider's own routes/actions.
Defined services (v1): `tasks.v1`, `calendar.v1`, `routine.v1`, `weather.v1`,
`gallery.v1` (photo lookup for whiteboard images), `notes.v1` (journal, for
describe), `lights.v1` (sunrise/state, wraps lightsd), `music.v1` (nowplayingd
duck/now playing), `night.v1` (the night run, rules, proposals, morning — v2.0 addition),
`selfbuild.v1` (the core lane's job snapshot, the /preview/ws upgrade — v2.0 addition). A provider documents its service methods in its README.

### 4.8 LLM side: `ctx.tools`, `ctx.persona`, `ctx.turn`
```js
ctx.tools.define({ name, description, schema /* zod raw shape */, handler: async (args, turn) => result })
//   result: string | { content: [...] } (MCP CallToolResult); turn = { sessionId, images, uiContext, send(frame) }
ctx.tools.instructions(text)            // MCP server "instructions" for this plugin's tools
ctx.persona.fragment(text | () => text) // added to the system prompt (persona.md is auto-loaded)
ctx.turn.context((turn) => string)      // one line appended to the per-turn system note
ctx.turn.onToolResult(({ name, input, result, isError, send }) => {})  // observe any tool (e.g. WebSearch)
```
Each enabled plugin with tools becomes its own in-process MCP server
(`createSdkMcpServer`) named `<id>`: tools are `mcp__<id>__<name>`. A per-tool
allow switch lives on the plugin's Inspect panel (`core_kv tools.denied`).
History replay maps legacy `mcp__kacey-app__X` names through an alias table.
Client turn context: the browser sends `user_message.context = { <id>: data }`
collected from `k.turnContext()` providers; it reaches `turn.uiContext[<id>]`.

**v2.0 additions (plugin web-search):**
- `ctx.turn.onToolResult` events carry `{ name, fullName, input, result, content,
  structured, isError, sessionId, send }` — `content` is the raw tool_result
  content, `structured` the SDK's `tool_use_result` (when the message held one result).
- `ctx.history.cards((messages) => cards[][])` — decorate a conversation reopened
  from Historie konverzací: gets the SDK's stored messages, returns per turn (index
  = the turn's place among the owner's own messages, `core/session.js isTurnStart`)
  the chat-card frames to show after that turn's answer. Frame types must be in
  `manifest.frames` or `surfaces.chatCards`. `skeleton.historyCards(messages)`
  merges the live plugins; the history route (`GET /api/chat/sessions/:id`) sends
  each as `{ role: 'card', frame }` (Kacey 1 `{ role: 'web', frames }` is gone).
  Test: `core/test/history-cards.mjs`.
- `ctx.tools.deny(names)` — put some of the plugin's OWN tools / builtinTools on the
  host deny list (only narrows; not for a candidate). For carrying over a Kacey 1
  switch in a legacy import.
- Built-in tools: the core no longer turns any on by itself (Kacey 1 `WEB_TOOLS` in
  `ALLOWED_TOOLS`). `config.js CHAT_BUILTIN_TOOLS` (`WebSearch`, `WebFetch`) is the
  list a plugin's `builtinTools` may open for the chat; everything else in
  `DISALLOWED_TOOLS` stays refused. `KaceySession` lost `webTracking` / `webTools`.

### 4.9 HTTP and WS: `ctx.routes`, `ctx.frames`, `ctx.ws`
- `ctx.routes` is an `express.Router` mounted at `/p/<id>/` and, for each prefix in
  `manifest.routes`, at that root prefix (legacy compatibility). A gate returns 404
  when the plugin is disabled. Body parsers are per-route (the plugin adds
  `express.json({limit})` itself); raw streams are allowed.
- `ctx.frames.broadcast(frame)`, `ctx.frames.send(sessionId, frame)` — `frame.type`
  must be declared in `manifest.frames` (core frame types are always allowed:
  `toast`, `event`, `app_changed`).
- `ctx.ws.on(type, (frame, conn) => {})` — client → server frames declared in
  `clientFrames`.
- `ctx.ws.upgrade(prefix, (req, socket, head) => {})` *(v2.0 addition, core cleanup)* —
  take WebSocket upgrades under a path prefix (a proxy's `upgrade`, or the plugin's own
  `WebSocketServer({ noServer: true }).handleUpgrade`). The prefix must lie under
  `/p/<id>/` or under a declared `manifest.routes` prefix (a candidate: `/p/<id>@candidate/`
  only); anything else is logged and skipped. The server's `upgrade` handler asks
  `skeleton.handleUpgrade(req, socket, head)` first (the first running plugin with a
  matching prefix gets the socket; a throwing handler gets it destroyed), then `/ws` is
  the chat, everything else is destroyed. Released on stop; Inspect lists them as
  `WS <prefix>` among the live routes. The lights plugin's `/lights/` and the self-build
  plugin's `/preview/` use it. Test: `core/test/ws-upgrade.mjs`.
- `ctx.frameProxy({ prefix, target, waiting, headers, own }) -> { http, upgrade }` *(v2.0 addition)* —
  another local app on its own port, served under a path of Kacey's origin (`core/frameproxy.js`):
  `target()` returns its loopback URL, `waiting` is the 503 HTML page while it does not answer.
  Mount `http` with `ctx.routes.use(prefix, …)` and `upgrade` with `ctx.ws.upgrade(prefix + '/', …)`.
  The prefix rule is the one of `ws.upgrade`; a refused prefix throws. Used by lights and
  self-build and music. `own` lists Kacey's own paths that the app's page calls (`['/api/voice']`); they are not moved
  under the prefix (KC 2.0.21). Kacey's own session cookie and `Authorization` never reach the other app; `headers()` may add some
  (KC 2.0.20). Test: `core/test/frameproxy.mjs`.

### 4.10 Legacy app sections (compat adapter)
Kacey 1's client store loads `GET /api/app` and writes `PUT /api/app/:section`
(with `rev`, 409 conflict, `origin` echo-skip, `app_changed` broadcast). The
skeleton keeps that endpoint as an aggregator (`core/routes/app.js`; every section
is a plugin's — Kacey 1's own `settings` section is gone, §4.12; an unknown section
is 404; the browser store takes every section the server sends):
```js
ctx.appSection('tasks', { read: () => value, write: (value, { origin, rev }) => result })
```
`GET /api/app` merges `read()` of every enabled owner; `PUT` dispatches to the
owner and broadcasts `app_changed { section, origin }`. This lets ported views keep
`store.js` while ownership moves into plugins. New plugins should prefer their own
routes + events.

**v2.0 addition (plugin tasks):** `write()` may return `{ value, ...extra }`; the
HTTP answer is `{ ok, section, value, ...extra }` (tasks: `tasksRev`). A throw with
`code: 'CONFLICT'` and `rev` answers 409 `{ error, tasksRev: rev, rev }`. A section
without `write` is read-only (400). The browser store sends `origin` (its
`store.ORIGIN`) with every PUT; on the `app_changed` frame the writing page skips
its own echo and other pages reload quietly when idle (`net/protocol.js`).
Kacey's tools announce their writes with `ctx.frames.broadcast({ type: 'app_changed', section, undo })`
(no origin: the page offers Vrátit zpět).

### 4.11 Platform services
```js
ctx.schedule.every(ms, fn, name) / ctx.schedule.daily('HH:MM', fn, name) / ctx.schedule.onTick(fn)
ctx.clock.now() / ctx.clock.logicalDay(date?) / ctx.clock.on('day', fn)
ctx.llm.run({ prompt, system?, tools?: [names], mcp?: 'memory'|'none', model?, effort?, timeoutMs? }) -> { text, ... }
ctx.tts.synthesize(text, voice?) -> Buffer|null   ctx.tts.voices()      // capability audio.speak
ctx.stt.transcribe(buffer, { lang }) -> text      ctx.stt.health()       // capability audio.mic
ctx.screen.hold(reason, ms) / release(reason) / isLocked()               // capability device.screen
ctx.presence.get() / ctx.presence.on(fn)
ctx.memoryDb                                     // read-only handle on klaus.db (capability memory.read)
ctx.voice                                        // voice bridge (status/speak events) — core
ctx.hostServices.url('lightsd')                  // configured URLs of declared host services
ctx.describe(() => ({ title, text, raw? }))      // contributes to the core app_read aggregator; raw: true (v2.0 addition) = text carries its own heads
ctx.previewSeed(async () => {})                  // seeds sample data for candidates / previews
ctx.ui.toast(text, { sessionId? })               // toast frame to browsers
ctx.persona.render(at) -> string|null            // v2.0 addition (night-and-morning), §5.2 notes
```
**v2.0 addition (plugin gallery):** `ctx.llm.run` also takes `maxTurns` and `images` —
`[{ media_type, data }]` (base64 png/jpeg/webp/gif, at most 4, each at most 5 MB decoded;
a wrong one throws) sent with the prompt as one user message of image blocks + the text;
`ctx.llm.supports.images === true`. Test: `core/test/session-llm-runner.mjs`.

**v2.0 additions (plugin self-build):**
- `ctx.system.restart(reason) -> { how }` — capability `system.restart`: restarts the whole process
  exactly like `POST /api/system/restart` (`core/restart.js restartProcess`: `KACEY_RESTART_CMD`, else
  the graceful shutdown that ends in exit(1) for systemd). A candidate only logs it (dry run). The core
  lane's switch uses it after merging a new version.
- `ctx.registry.views()` — the routable views now: `[{ id, title, plugin }]`, the core ones (`main`,
  `controller` — titled Nastavení since the core cleanup —, `plugins`) and every running live
  plugin's `manifest.surfaces.views`. Kacey 1's
  hard-coded `VIEW_NAMES` of `app_upgrade_request` comes from here (the tool is re-defined on
  `plugin.enabled` / `plugin.disabled`).
- `ctx.history.tags(() => ({ [sessionId]: label }))` — a tag beside a conversation in Historie
  konverzací; `skeleton.historyTags()` merges them (`{ [sessionId]: [labels] }`), the history route
  (`GET /api/chat/sessions`) sends `tags: [...]` per chat (Kacey 1's `upgrade: true` is gone).
- `ctx.plugins` — capability `plugins.manage`, and only for a plugin that came with Kacey (never a
  candidate, an imported or a built one): `root, pluginsDir, candidatesDir, dataDir`, `list()`,
  `get(key)` (summary + manifest + dir), `clash(id)`, `treeHash(dir)`, `entry(id)` (the approval),
  `hold(id)` (stop the candidate; nothing of its folder is loaded), `load(id, { hash, withhold, reseed })`,
  `accept(id, { hash })`, `reject(id)`, `jobs(id)` / `runJob(id, name)`, `onChange(fn)`. Used by the
  plugin lane (§8). Test: `core/test/candidates.mjs`.
- kit `surfaces` — `blocks(key)`, `views(key)`, `record(key)`, `onChange(fn)`, and `show(entry, host)
  -> release()`: a block of any plugin or candidate mounted in `host`. A copy on a page is taken off
  meanwhile and put back on release (many blocks keep one copy).
- Client files of a candidate, and of a plugin reloaded on an open page, are served and imported under
  `/plugins/<key>/~<rev>/client/…` so a new round never meets modules of the old one.
- kit `chatLog.append(node)` (a plugin's own `<li>` at the end of the chat log, scrolled to) and
  `composer.text()` / `composer.setText(text)`; the client bus event `net:ready` also carries `version`
  (the server's release — the self-build client reloads into a switched version).
- WebSocket upgrades for `/preview/ws` went through a server.js SHIM (`selfbuild.v1.previewUpgrade`),
  like `/lights/` — gone with the core cleanup: `ctx.ws.upgrade` (§4.9).
- Test: `core/test/self-build-additions.mjs`.

### 4.12 Core settings: `ctx.coreSettings` *(v2.0 addition, core cleanup)*
What Kacey 1's Controller stored in its settings document and is no single plugin's
(`core/settings.js`; core_kv `settings:core`):

| key | type | meaning |
|---|---|---|
| `sources` | `{ cal_<source>: boolean }` | which calendars the night's rules see; `cal_` + the source name without diacritics (`osobní` → `cal_osobni`); a missing key = on |
| `memory` | `{ people, work, health, journal, dreams: boolean }` | which parts of the memory Kacey should use (the owner's preference; nothing filters on it yet) |
| `deniedTools` | `string[]` | full names of **core** tools the chat does not get (`mcp__klaus-memory__*`, `mcp__kacey-core__*`); a plugin's own tools are switched on its Inspect panel (core_kv `tools.denied`) |

```js
ctx.coreSettings.get('sources')            // read only, no capability needed
ctx.coreSettings.all()
ctx.coreSettings.onChange(({ keys, values }) => {})   // released on stop
```
Server side: `skeleton.settings` `{ schema, get, all, set(patch) -> { ok, values, errors? },
toolAllowed(fullName), onChange }`; `KaceySession`'s `toolAllowed` is
`skeleton.settings.toolAllowed`. Every change is the core event `settings.changed`.
HTTP: `GET /api/settings` → `{ ok, schema, values, tools: [{ name, fullName, server, allowed }],
refused }` (`tools` = `config.coreTools`, `refused` = `config.refusedTools`, both passed by
server.js); `PUT /api/settings { values: { key: value } }` → `{ ok, values }` or 400
`{ ok: false, errors }` (a bad patch stores nothing). The owner edits them on **Nastavení**
(the core view `controller`) and on Pluginy → Kacey (jádro) → Podrobnosti.
The night-and-morning plugin reads `sources` here (the core-provided `appsettings.v1`
SHIM is gone). Kacey 1's values are imported once by core migration `002_legacy_core`
(klaus.db `kacey_kv` 'settings': `sources` without lights/music — those plugins import
their own —, `memory`, and the `tools` switches that are core tools now;
`mcp__kacey-app__app_read` → `mcp__kacey-core__app_read`). Test: `core/test/core-settings.mjs`.

## 5. Client

### 5.1 Plugin client entry
`plugins/<id>/client/index.js`:
```js
import { kit } from '/js/sdk/kit.js';
export default function register(k) {
  k.view({ id: 'tasks', template: './view.html', css: './view.css', mount(el) {...}, enter(params) {...}, leave() {...} });
  k.block({ id: 'today', mount(el, { size }) {...}, unmount() {...} });
}
```
The loader fetches `/api/plugins/client` (enabled plugins + manifests), imports each
`client/index.js`, calls `register(k)` in dependency order, then starts the router.
`template`/`css` are resolved relative to the plugin's client folder; css is
injected as `<link data-plugin="<id>">`, template HTML is inserted into the view's
`<section class="view" data-view="<id>">` (classes from `className`) **before**
`mount` runs, so ported code can keep its element ids (ids must stay unique; new
ids should be prefixed `<id>-`).

### 5.2 `k` (client ctx) and `/js/sdk/kit.js`
```js
k.id, k.manifest, k.base                        // '/plugins/<id>/client/'
k.view(def)  k.block(def)  k.headerChip({ id, order, mount(el) })
k.chatCard(frameType, (frame) => Element|null)  // rendered into the chat log
k.overlay({ id, mount(layerEl) })               // the floating layer (stickies, runwins)
k.takeover({ id, priority, roles, mount(el), enter?, leave? }); k.takeovers.show(id) / hide(id)
k.settingsGroup({ id, mount(el) })              // rendered on the plugin's settings / Plugins page
k.on(frameType, fn)  k.send(frame)              // WS frames (declared types)
k.events.on(name, fn)  k.events.emit(name, p)   // client bus incl. server events
k.api(path, init)                               // fetch: 'x' -> /p/<id>/x ; '/api/..' absolute
k.turnContext(() => data)                       // sent with each user message under context[<id>]
k.provide(name, api)  k.use(name)               // client-side services between plugin UIs
k.settings.get/set(key)                         // device-scoped settings (localStorage)
k.nav.go(viewId, params)  k.nav.current()  k.nav.onEnter(view, fn)  k.nav.onLeave(view, fn)
k.ui.card({...})  k.ui.list({...})  k.ui.setting({...}) ...   // the building blocks, §5.5
k.ui.toast(text, opts)  k.ui.psheet  k.ui.sheet  k.ui.confirm(text)  k.ui.linePlayer
k.voice.speak(text)  k.voice.lease(priority) ... (re-exports of the core voice services)
```
**v2.0 additions (plugin tasks):**
- `k.alive()` — false once the plugin is disposed on this page (for listeners on
  the store/bus that cannot be unsubscribed); `k.onDispose(fn)`.
- `k.nav.badge(viewId, text)` — the small text beside the view's nav entry ('' clears).
- `k.viewNote(viewId, text)` — a few words beside the page's title in the header (the web only; '' clears).
- `k.ui.sheet({ …, actions: [{ label, kind, run(close) }] })` — `kind`: '' · 'accent' · 'danger' · 'dangerghost'; with `run` the window stays open until `close()`.
- `<div data-group-slot="<plugin>.<group>">` on a core page shows that plugin's settings group (heading + rows), like `data-block-slot` does a block.
- `k.view({ …, actions: [{ icon, label, onClick }] })` — icon buttons in the phone's header while the view is open.
  `className` `view--fit` = on a phone the page fills the screen, its first column scrolls and a `.pagedock` in it stays.
- `k.ui.sheet({ …, loud: true })` — the window in the main colour, for one thing worth stopping for.
- `surfaces.views[].nav` = `{ order, icon, group, label?, badge? }`: `group` is `day` (Ráno a noc), `files` (Soubory),
  `home` (Doma a venku) or `kacey`; without one the entry goes under Další. `icon` is a name from `core/icons.js`,
  `label` a menu name other than the view's `title`.
- `surfaces.views[].nav` may say `primary: true` (+ `icon`, `order`): a big item in
  the sidebar's top group and on the phone's tab bar, placed by `order` among the
  static ones (Chat 0, Kalendář 10, Deník 30 — `data-nav-order`).
- Block slots: shell markup `<section class="card" data-block-slot="<plugin>.<block>" hidden>`
  gets that block mounted into it while it is registered (the host element is the
  slot itself, `opts.size = 'slot'`), and is emptied and hidden when it goes
  (`core/plugins.js syncBlockSlots`). The home rail keeps "Dnešní úkoly" this way.
- Shell ↔ plugin client services: `useService(name)` / `provideService(name, api)`
  exported by `core/plugins.js` for shell code (a plugin's own `k.provide` wins).
  Since the core cleanup the only user is the home rail (`views/main.js`: `tasks.v1`
  for the count under "Další na řadě", `calendar.v1` for what is next — null while
  that plugin is off); nothing in the shell provides a service.
- kit re-exports `submit(text)` (send a chat turn as the owner) and `orbState()`.

**v2.0 addition (plugin journal):** kit exports `dictation` — the core dictation
sink: `dictation.available()`, `dictation.setSink(fn(text, isFinal) | null)` (while a
sink is set, what the microphone hears goes to it instead of the composer; one
sink at a time, `null` gives the composer back), `dictation.hasSink()`,
`dictation.start()` (one utterance; a continuous dictation re-opens it itself),
`dictation.stop(hard = true)`. Test: `core/test/kit-dictation.mjs`. The sidenav
knows the manifest icon `book`.

**v2.0 additions (plugin gallery):** kit exports `composer` — the chat composer:
`composer.attach(files)` puts image Files into the composer's attachments (the paperclip's
checks and downscale; resolves when they are in), `composer.focus()` puts the caret in
the input (test `core/test/kit-composer.mjs`); `kit.dictation` / `kit.composer` are on the
`kit` object too. A plugin view's smaller (non-primary) generated nav entries — the
sidebar's groups and the phone's page Víc — carry a `[data-nav-badge]` span, so
`k.nav.badge` shows there as well (test `core/test/sidenav-badges.mjs`).

**v2.0 addition (plugin timers):** `kit.voice.chime()` plays the short two-note
chime (Kacey 1 voice/chime.js `playWakeChime`; silent while muted) — a finished
timer's sound (test `core/test/kit-voice-chime.mjs`).

**v2.0 additions (plugin voice):** the microphone is the voice plugin's; the shell
reaches it through `public/js/core/voicehooks.js` (pure, no imports):
- kit `voiceInput` — `register(api) -> unregister` makes a plugin the owner of
  dictation; the shell calls `available() blocked() start() stop(hard) toggle()
  resumeLoop() clearBaseText() noteSpoken(text) clearSpoken() restart()` (the
  composer's mic button, Escape, a hidden tab / pagehide, the reconnect, the language
  switch, core TTS's barge-in notes and hands-free resume, voicecast's "Mluv", the
  night view, `kit.dictation`). Without a provider every call is a no-op and
  `available()` is false; `app.js` hides the composer's `.miczone` (`voiceInput.onChange`).
- `kit.dictation.sink()` — the sink itself (it is kept in core, so the journal may
  set it before the voice plugin registers).
- kit `inputFilter(fn(text) -> true = handled)` — `protocol.js submit()` runs the
  filters before the transport and the log (the voice plugin's spoken commands
  "ticho" / "počkej" / "to je vše"; Kacey 1 read `window.KaceyClosing` there).
- kit `orb { state, sync, setMicLevel }`, `chatLog { showAlert, flashHint,
  endAssistant }`, `sendInterrupt()`, `noteInteraction(kind)`, `castTranscript(text)`.
- `kit.voice` gains `feed`, `flush`, `hasSynth`, `mediaVolumeWorks`,
  `useVolume(percent|null)` (core TTS: `useSpeechVolume`, the stored Hlasitost Kacey
  both engines use; the default 100 without the plugin), `closeChime`, `uiAudio`,
  `WAKE_CHIME_MS`.
- Core keeps TTS playback, sentences, the chimes, the orb, mute and language, the
  voice bridge (voicecast). `ctx.stt` is a thin stateless adapter (`core/stt.js`:
  `health()`, `transcribe()`); the model choice and `/api/stt*` are the plugin's.
  `ctx.config.DEFAULT_VOICE` is passed by server.js.
- Test: `core/test/voice-input.mjs`.

**v2.0 additions (plugin night-and-morning):**
- `ctx.persona.render(at)` — Kacey's whole system prompt (core persona + the enabled
  plugins' fragments) rendered as if it were `at` (`config.services.persona.render`,
  server.js: `composePersonaFor(skeleton.llm().persona, at)`); null without a renderer.
  The morning brief is written at night in her voice for 07:00.
- `ctx.screen` also carries the core panel calls server.js injects: `on(reason)`,
  `off(reason, { release })`, `wake(reason)`, `status()`, `readLid()`,
  `setIdleMinutes(fn)` (the idle timeout the core screen check reads; 3 min by default).
  server.js starts the screen's idle check itself (not in a preview) and lights the panel
  for interactions; dry-run stubs for a candidate as before.
- Core event `presence.interaction` `{ kind, at }` (local) — every owner interaction
  (`pointer`, `key`, `touch`, `wake`, `message`: the WS `interaction` / `user_message`
  frames, `POST /api/wake`), unthrottled (`presence.changed` stays once a minute).
- ~~Core-provided service `appsettings.v1` `{ get() }`~~ — the Controller's settings document
  (`settings.sources`). Removed in the core cleanup: `ctx.coreSettings` (§4.12).
- server.js no longer sends `night_state` on connect; client bus event `net:ready`
  `{ features }` (protocol.js, every `ready` frame) lets a plugin fetch its state again.
- Client bus event `app_changed` (the frame, for Kacey's writes — no origin): sections
  outside the app document (the night's `rules`, `proposals`) reload where they live.
- kit `linePlayer` `{ make(onChange), clockText(secs), secondsFor(text) }` — the line
  player (`views/lineplayer.js`) stays a core UI kit piece; the Brief view and the
  morning screen use it.
- Test: `core/test/night-additions.mjs`.

`/js/sdk/kit.js` re-exports the core client modules a plugin may use: `el`, `$`,
`$$`, `t`, `state`, `store` (legacy sections), `bus`, `toast`, `psheet`, `router`
helpers, `due`, `tasktags`, `checklist`, `routine-day`, `routine-cats`,
`clock`, voice helpers, `protocol.askAside`. Plugin clients import
**only** from `/js/sdk/kit.js`, their own `client/` and `shared/` folders.
Pure helpers used by ≥ 2 plugins stay in `public/js/core/` and are re-exported by
the kit.

**v2.0 change (plugin whiteboards):** `board` is no longer re-exported by the kit —
`public/js/core/board.js` moved to `plugins/whiteboards/shared/board.js` (only the
whiteboards plugin used it). `core/session.js` lost its `boardNote` option, `pageBoard`
and the `board` turn getter: the open board is the plugin's `k.turnContext` →
`turn.uiContext.whiteboards` and its `ctx.turn.context` line; the browser no longer sends
`user_message.board`.

**v2.0 change (plugin storage):** `filekind` is no longer re-exported by the kit —
`public/js/core/filekind.js` moved to `plugins/storage/shared/filekind.js` (only the
storage plugin used it). Its bytes are in `ctx.files` since KC 2.0.19 (before: `<app>/data/storage`),
unless `KACEY_STORAGE_DIR` names a folder.

**v2.0 additions (plugin web-search):**
- `k.showChatCard(frame)` — put one of the plugin's own chat cards into the log now
  (through its `k.chatCard` renderer, like a replayed one); true when shown.
- The chat-card `li.msg--card` carries `data-card="<frame type>"` for the plugin's CSS.
- Client bus event `chat.turnEnd` `{ ok, aside }` — protocol.js on every `done` /
  `error` (aside = a side question, `askAside`). Plugins listen with `k.events.on`.
- Test: `core/test/history-cards.mjs` (static checks).

### 5.3 Surfaces
| Surface | Where | Notes |
|---|---|---|
| view | routed full screen `#<viewId>` | nav entry generated from `surfaces.views[].nav` |
| block | a cell in a layout page | `minSpan`, `prefSpan` (of 12), `rows` (at most; 1 row = 96 px, `"fill"` = stretch), `home` (`[wide, phone]`: its place on the default page) |
| headerChip | right side of the top bar | ordered by `order` |
| chatCard | chat log, keyed by frame type | also used when replaying history |
| overlay | `#overlayLayer` (z 25) | stickies, checklist runwins; skeleton owns drag/positions |
| takeover | `#takeoverLayer` (above everything) | morning, night view, vinyl, proposals; `priority`, `roles` |
| settingsGroup | plugin's panel on the Plugins page (Podrobnosti → Na tomhle zařízení) | the core view Nastavení (`controller`) hosts block slots instead: `voice.controls`, `night-and-morning.settings` / `.status` / `.checklist` |

### 5.4 Layout mesh
- Stored server side in `core_layout` per **device role**: `phone` (≤ 760 px),
  `desktop`, `kiosk` (`?kiosk=1`), `bubble` (Android bubble / `?bubble=1`);
  override with `?role=`.
- A layout = ordered list of **pages**: `{ id, title, icon, nav: true, blocks: [{ block: '<plugin>.<blockId>', span, rows }] }`.
  Pages appear in the nav next to plugin views; route `#page/<id>`. `home` is the
  default page (the chat is the core block `core.chat`).
- Mesh: 12 columns desktop/kiosk, 4 phone; spans clamp to the column count. Blocks
  of the same width stand under each other (`layoutOps.columns`); between 761 and
  1100 px the page is two columns (`layoutOps.narrow`). A block is as high as what
  it holds, `rows` is the most it may take, then it scrolls; `"fill"` = the rest of
  the page. A block draws `k.ui.card({ host, title, bare: true, body })`: the mesh
  shows it without a frame, as a heading over lines (`el('div.lines', rows)`).
- Default page: the blocks whose manifest entry has `"home": [wide, phone]` (their
  order on a wide page and on the phone), with their `prefSpan` and `rows`. The
  bubble starts with the chat. A saved layout is never changed.
- A view can be placed as a block (`<plugin>.view:<viewId>`, maximised).
- Placing ≠ enabling: an enabled plugin's tools, jobs, chat cards and takeovers run
  even when none of its blocks are placed. A disabled plugin's placed block shows
  a muted "Plugin je vypnutý" placeholder.
- Editing: the window "Stránky a rozložení" (button "Upravit rozložení" on the page,
  Otevřít in Nastavení, `openLayoutWindow()`): add block, Výš/Níž, width, height,
  remove, add/rename/remove page, reset to default, undo; and the core agent tool
  `layout_edit` (same operations, undoable).
- API: `GET /api/layouts/:role`, `PUT /api/layouts/:role`, `POST /api/layouts/:role/reset`.

### 5.5 Building blocks: `k.ui`
`public/js/sdk/ui.js` (also `import { ui } from '/js/sdk/kit.js'`, the same object).
Compose a plugin's UI from these first; write CSS only for something they cannot say.
They draw the components of DESIGN.md §3 with the shell's classes, so a block made of
them looks right, works on a phone (44px targets) and with a keyboard without any CSS.
See them all at `/ui-kit.html` (no session needed, not in the nav).

Rules:
- One plain object of props in, one element out. Text is always set as text. A child is
  a node, a string, or an array of them.
- Common props: `class`, `id`, `data: { key: value }` (→ `data-key`), `tip` (tooltip).
- Callbacks are `on*`; a changed control passes its new value: `onChange(value)`.
- The change is drawn at once. If `onChange` returns a promise that rejects or resolves
  to `false`, the control goes back (a `switch` is busy meanwhile). Say why with a toast.
- Where the table says *update*, `element.update({ …props })` changes only those props in
  place and keeps the focus. Prefer it to building the block again.

| Builder | Props |
|---|---|
| `card` *update* | `title`, `titleMeta`, `meta` (text on the right, or a node), `action` (button props; a link by default), `head` (instead of those), `sub`, `body` / `children`, `pad` (padding for text and controls; leave it out for lists, `stats`, `empty`), `scroll`, `center`, `bare`, `bodyClass`, `foot` (array of button props / nodes, or one node), `footClass`, `fill` (as high as the cell), `host` (the block's mount point; works in a shell slot too) |
| `section` | `title`, `meta`, `action`, `children` — a titled group in settings or a long card |
| `list` *update* | `items` (row props or nodes), `row(item, i)` → row props / node, `empty`. Give rows a `key` (or, with `row`, the items an `id`) |
| `row` | `title`, `time` (above), `meta` (below), `leading`, `trailing`, `now`, `past`, `done`, `onClick(ev)`, `key`; with `color` it is a line of the day: time, title and meta side by side behind an edge of that colour |
| `check` *update* | `on`, `label`, `disabled`, `onChange(on)` — a task's square, usually a row's `leading` |
| `setting` *update* | `title`, `meta`, `state` (a word), `tone`: `on` · `acc` · `planned`, `control`, `wide`, `live` |
| `switch` *update* | `on`, `label`, `disabled`, `busy`, `onChange(on)` |
| `seg` *update* | `options` (values or `{ value, label, tip, disabled }`), `value`, `label`, `disabled`, `onChange(value)` |
| `chips` *update* | as `seg` + `multi` (value is an array), `kind`: `filter` · `tool`, an option's `count` and `color` (a swatch). A single choice can be cleared (`null`) |
| `stepper` *update* | `value`, `min`, `max`, `step`, `format(v)`, `label`, `disabled`, `onChange(v)`; or `text` + `onStep(-1 / 1)` with your own arithmetic |
| `slider` *update* | `value`, `min`, `max`, `step`, `unit` / `format(v)`, `label`, `disabled`, `onInput(v)` while moving, `onChange(v)` when let go |
| `select` *update* | `options`, `value`, `label`, `disabled`, `onChange(value)` |
| `input` *update* | `kind`: `text` · `number` · `date` · `time` · `search` · … · `area` (`rows`), `value`, `placeholder`, `label`, `min`, `max`, `step`, `maxlength`, `required`, `disabled`, `onInput`, `onChange`, `onEnter`. A number is a number, or `null` when empty |
| `field` *update* | `label`, `hint`, `error` + the props of `input`, or `control` (any control above). `.control` is the control |
| `quickAdd` | `placeholder`, `label`, `button`, `kind`, `maxlength`, `onAdd(text)` — return `false` to keep the text. `.input` is the field |
| `button` *update* | `label`, `kind`: `accent` · `outline` · `ghost` · `ok` · `danger` · `dangerghost` · `dangerfill` · `fn` · `plain` · `link` · `muted`, `size`: `sm` · `lg`, `block`, `disabled`, `busy`, `pressed`, `submit`, `ariaLabel`, `href`, `onClick(ev)` |
| `actions` | `items` (button props or nodes), `size` — a row that wraps |
| `stack` | `children` — things under each other with a gap (in a sheet, a section; a `pad` body is one already) |
| `text` *update* | `text`, `kind`: `muted` · `small` · `strong` · `big` · `clock` · `body` (a paragraph under settings) · `last` (what happened last) · `rule` |
| `readout` *update* | `rows`: `{ label, value, tone }` or `[label, value, tone]`; tone `ok` · `warn` · `bad` |
| `stats` *update* | `items`: `{ label, value, meta, tone }` — big numbers; tone `ok` · `bad` |
| `bar` *update* | `value`, `max`, `label`, `grow` (inside a row), `boxes` (`max` squares, `value` of them full) |
| `empty` | `text`, `inline` (in a padded body); with `title` (+ `actions`, `error`) the big empty state of a view |
| `loading` | `text`, `inline` |
| `error` | `text`, `inline`, `onRetry`, `retryLabel` |
| `panel` *update* | the panel in the main colour: `number` (big, pixel), `title`, `text`, `value` + `max` (squares), `sky` (px of the sun or the moon in the corner), `children`, `actions`, `label` |
| `chatCard` | what a `k.chatCard` renderer returns, a window in the chat: `kicker` (its bar), `title`, `text`, `image: { src, alt }` or `thumb`, `onOpen`, `thumbLabel`, `chips`, `children`, `actions` |
| `sky` | the pixel sun by day, the moon in the evening: `size` (px, 196). For a panel in `--acc` |
| `wave` | the listening wave |
| `icon`, `iconHtml` | `icon(name, size)` → an 18px `<svg>`; `iconHtml` the same as markup. Names: `public/js/core/icons.js` (`chat`, `cal`, `list`, `book`, `bulb`, `clock`, `plus`, `x`, `play`, `pause`, `find`, …) |
| `render` | `render(spec, { on })` — the blocks from data, below |

Beside them: `k.ui.toast(text, { action: { label, run }, open })`, `k.ui.sheet({ title, mount(body, close), actions, onClose, wide, danger })`,
`k.ui.confirm(text, { title, ok, cancel, danger })` → promise of a boolean, `k.ui.psheet.open(el, onClose)` / `.close()`,
`k.ui.linePlayer`. A day as a list (events, routine, tasks) is the calendar's client service (`calendar.v1` `renderAgenda(host, { tasks, ruleName })`), not a building block.

A complete block:
```js
export default function register(k) {
  var card = null, glasses = [];

  function paint() {
    if (!card) return;
    var ml = glasses.reduce(function (sum, g) { return sum + g.ml; }, 0);
    card.update({
      meta: (ml / 1000).toFixed(1).replace('.', ',') + ' l',
      body: k.ui.list({
        items: glasses, empty: 'Dnes ještě nic.',
        row: function (g) {
          return { title: g.ml + ' ml', time: g.at,
            trailing: k.ui.button({ label: 'Smazat', kind: 'muted', onClick: function () { save('DELETE', g.id); } }) };
        }
      })
    });
  }
  function save(method, path, body) {
    return k.api.json(path, { method: method, body: body }).then(function (r) {
      if (!r.ok) { k.ui.toast('Neuložilo se — ' + r.error); return; }
      glasses = r.glasses; paint();
    }, function () { k.ui.toast('Jsem offline — neuložilo se.'); });
  }

  k.block({
    id: 'today',
    mount: function (host) {
      card = k.ui.card({
        host: host, fill: true, scroll: true, title: 'Voda', body: k.ui.loading(),
        foot: [{ label: '+ 250 ml', kind: 'accent', onClick: function () { save('POST', 'glasses', { ml: 250 }); } }]
      });
      k.api.json('glasses').then(function (r) { glasses = r.glasses || []; paint(); }, function () {
        if (card) card.update({ body: k.ui.error({ text: 'Nenačetlo se.' }) });
      });
    },
    unmount: function () { card = null; }
  });
}
```
(One copy at a time; a block that may be placed twice keeps its cards in a `Set`, as `plugins/timers` does.)

The same from data, for a block that is only a layout of values. `type` names the
builder; a callback is the name of a function in `on`, which gets the new value, or the
object's own `arg`. An unknown type shows a muted line instead of failing:
```js
host.appendChild(k.ui.render({
  type: 'card', title: 'Voda', pad: true,
  children: [{ type: 'bar', value: 1.2, max: 2, label: 'Voda' }, { type: 'setting', title: 'Připomínat', control: { type: 'switch', on: true, onChange: 'remind' } }],
  foot: [{ label: '+ 250 ml', kind: 'accent', onClick: 'drink', arg: 250 }]
}, { on: { drink: drink, remind: remind } }));
```
Test: `core/test/ui-kit.mjs` (it fails when a block emits a class styles.css does not have, or
is missing from the catalogue or this table).

## 6. Core HTTP API (new)
```
GET  /api/plugins                         list: manifest summary + enabled/status/error/source/candidate, shop { line, category, does, order, film, picture: { day, evening } | null }, needs (what enabling turns on with it), usedBy
GET  /api/plugins/client                  enabled plugins for the browser loader (incl. candidates in compare mode)
POST /api/plugins/choose                  { on: [...], off: [...] } the first choice of a new installation; once, then 409
POST /api/plugins/:id/enable              { cascade? } cascade turns on what it needs too
POST /api/plugins/:id/disable             { cascade? }
GET  /api/plugins/:id/inspect             interfaces (declared + live) + data structure (tables, columns, row counts, kv keys, settings, files)
GET  /api/plugins/:id/settings  PUT ...   server-scoped settings
POST /api/plugins/:id/tools               { denied: [...] }
GET  /api/plugins/:id/export              .kpz download
POST /api/plugins/import                  body = .kpz bytes (application/zip) -> installs DISABLED, returns review report
DELETE /api/plugins/:id                   { deleteData? } uninstall (not for bundled)
GET  /api/system                          { version, api, restartRequired: [{plugin, reason}], firstChoice }
POST /api/system/restart                  graceful shutdown then exit(1) (systemd Restart=on-failure) or KACEY_RESTART_CMD
GET/PUT /api/layouts/:role, POST /api/layouts/:role/reset
GET  /api/app, PUT /api/app/:section      legacy aggregator (§4.10)
GET/PUT /api/settings                     the core settings (§4.12)
GET  /api/chat/sessions[/:id]             the conversation history (core/chats.js; tags from ctx.history.tags, cards from ctx.history.cards)
GET  /api/health                          { ok, version, model, effort, mcpServers, preview }
POST /api/tts                             one sentence through XTTS (core/tts.js)
GET/POST /api/screen/lock, /api/screen/keep, POST /api/presence,
GET /api/next, /api/voice, /api/voice/events, POST /api/wake, /api/voice/stop
                                          frozen device routes (core/routes/device.js, CORS for the music visual)
```

## 7. `.kpz` package
A zip (store or deflate) of the plugin folder: `manifest.json` at the root,
`server/ client/ shared/ shop/ migrations/ test/ persona.md README.md CHANGELOG.md`.
No `node_modules`, no symlinks, no absolute paths, no `..`. Max 20 MB.
Import: validate manifest + engines, refuse an id that exists unless it is an
upgrade from the same author (then keep the old version for rollback), unpack to
`plugins/<id>/`, install **disabled**, return a review report: capabilities,
side effects, tools, routes, file list with sizes. Enabling an imported plugin
needs the owner's yes: Pluginy lists what it wants (`capabilities`, `sideEffects`) and
sends the list with the enable request. The list is what the plugin says about itself;
its server code runs inside Kacey.

## 8. Self-build (plugin lane) — as built
DECISIONS D9, D12–D14. Code: `plugins/self-build/server/pluginlane.js` (jobs, rounds, accept, git),
`server/lane/` (`guard.js`, `agent.js`, `check.mjs`, `smoke.mjs`, `gate.js`), `client/builds.js`, `client/brief.js`; in the
skeleton `core/plugins/candidates.js` and the candidate part of `host.js`.

**The way of a build** (kv `builds`, stage in brackets). `app_upgrade_request` with `lane: "plugin"`
(the default choice; `core` = the whole-app flow) opens a popup [confirm / questions]. The owner's click
puts it in a FIFO queue [queued]; one agent runs at a time, the core lane's included. The agent writes in
`plugins/.candidates/<id>/` [building] — a copy of the live plugin, or a bare manifest — while the
candidate is **held**. The gate [checking]; its failures go back to the agent at most 3 times, then
[failed]. The approved files load as `<id>@candidate` [review]: own namespace `p_<id>__cand_*` seeded from
the live tables, side effects dry-run, jobs paused except "Spustit teď". The owner compares, writes a
remark on the card or says it in the chat (`build_feedback` only puts it on the card; the button starts the
round), goes back a round, rejects or accepts. [needs_hook]: the agent stopped because the skeleton lacks
something; one click makes a core-lane request of it. [paused]: untouched for 14 days, data kept.

**Approval.** core_kv `candidates` = `{ [id]: { hash, withhold } }`; `hash: null` = held. The host loads a
candidate folder only when its files hash to the approved value — at boot, on a rescan, on a reload — so
half-written or changed files never run. `withhold` lists capabilities a candidate does not get before
it is accepted (`secrets` and `memory.read`, when they are new). `KACEY_CANDIDATES=any` switches approval off.

**The agent's limits, in code.** No built-in tool of the SDK is on (`tools: []`); a PreToolUse hook and
`canUseTool` refuse everything but the lane's own MCP tools: `list read search write edit remove check
progress need_hook`. No settings, hooks or MCP servers are inherited, the env is filtered. 120 turns, 30
minutes and 8 USD a run. Paths go through `guard.js`: no `..`, dot names, device names, streams, other
spellings of an existing name; every step on the way is `lstat`ed and a link (or a hard link when writing)
is refused; writing only the kinds of file a plugin is made of, inside its own candidate folder; reading
only this document, DESIGN.md, plugins/README.md, the client kit and styles, the manifest rules, the test
helpers and plugin sources. Ids follow the manifest rule; a taken, reserved or look-alike id and
`self-build` itself are refused.

**The gate**, on a copy whose hash is what gets approved: (1) `check.mjs` parses every file (acorn from
Node) and refuses imports outside the short list, computed `import()`, `process.*`, `eval` / `Function` /
`constructor`, network globals without `net`, `sendFile`, remote or inline scripts, calls to Kacey's own
management routes, `core: true`, the capabilities `plugins.manage` / `system.restart` / `process.spawn`, a
changed live migration, a version that is not higher; a finding the live version has in the same file is
kept and shown, one more is refused; (2) clashes of tools, services, routes and views with the running
plugins; (3) the plugin's own tests; (4) `smoke.mjs`: the candidate through the real PluginHost, accepted
and stopped. 1, 3 and 4 run in separate node processes with a scrubbed env, temp databases and Node's
`--permission` (reads: the copy and node_modules; writes: the temp folder; no child processes).

**Accept** — only the button; `build_accept` in the chat opens the card and asks for it. Added
capabilities have to be ticked. Copy aside → hash compared with the approved one → snapshot → the old folder
to the backup → swap → migrate → start. A version that does not start, or a Kacey killed in the
middle, ends with the old folder and the plugin's part of the snapshot back. Then the chat sessions
recycle and `git commit --only -- plugins/<id>` runs in the checkout; nothing else is staged or
committed, nothing is pushed. When the folder had uncommitted changes before, or git fails, the
accept stands and the card says it is not committed. **Reject** archives the code in
`<dataDir>/builds/archive/` (the last 20), then removes the folder and the namespace.

**What this does not protect against.** The check is a guard rail, not a sandbox: a candidate is
JavaScript in Kacey's own process, and code written to hide what it does can get past a static check.
Read an exception the live version already has (`fs`, `child_process`, …) as "the agent may use it in that
file", before acceptance too. An endless loop in a candidate stops Kacey as well. `ctx.llm` and speech
synthesis are real for a candidate. Node's permission model does not cover the network, so a test can
connect somewhere (it has nothing of the owner's to send). Files a plugin keeps under
`data/plugins/<id>/` are not in the snapshot, so a rolled-back accept does not restore them.

**Core lane.** The whole-app flow from Kacey 1 stays for the skeleton, the shell and shared styles; it ends
with a restart. Both lanes refuse the Python sidecars, the Android app, the PWA manifest and the service worker.

Routes: `GET /p/self-build/builds`, `POST /p/self-build/builds/:id/{start,cancel,feedback,refine,retry,back,
restart,run-job,accept,reject,dismiss,core}`; frame `builds`. The generic
`POST /api/plugins/:id/accept` and `DELETE` of a candidate answer 409 for one the lane owns.
Tests: `plugins/self-build/test/{guard,pluginlane,corelane,plugin}.mjs`, `core/test/candidates.mjs`.

## 9. Tests
- `core/test/*.mjs` — skeleton tests; `plugins/*/test/*.mjs` — plugin tests.
- `npm test` runs `node core/test/run-all.mjs`, which runs every core and plugin
  test file (each in its own node process, env scrubbed, temp `KACEY_DB`). The two
  remaining Kacey 1 suites moved in with the core cleanup (`core/test/voicebridge.mjs`,
  `core/test/client-clock.mjs`); there is no separate `test:legacy` any more.
- Every plugin port moves its Kacey 1 tests into its own `test/` and keeps them
  passing.

## 10. The core cleanup (KC 2.0.0) — what of Kacey 1's core is gone
- `app-tools.js` (the `kacey-app` MCP server): its last tool `app_read` is kacey-core's
  (`mcp__kacey-core__app_read`, `core/core-tools.js appReadText` over `skeleton.describe()`;
  the server's instructions list each running plugin's server and tools). `KaceySession`
  lost its `legacyServer` option; `setWriteListener` / `setDescribeSource` are gone (plugins
  broadcast their own `app_changed`).
- `appstate.js` (the settings section, `seedTools` / `toolAllowed`, the app-state.json
  import): the core settings (§4.12). The pre-SQLite `data/app-state.json` import is gone
  (every install past KC 1.0 had already taken it in).
- `db.js` (klaus.db `kacey_kv` read/write): nothing in Kacey 2 writes klaus.db. The
  conversation list moved to kacey.db core_kv `chat.sessions` (imported once by
  `002_legacy_core`); the plugins' `00x_legacy` migrations keep reading klaus.db read-only.
- `rules.js` (root re-export): the routine test imports the night plugin's `server/rules.js`.
- `persona/kacey.md`: `persona/core.md` is the persona (it was kacey.md + `{{PLUGINS}}`).
- `voicebridge.js`, `screen.js`, `calendar-days.js` → `core/`; `test/` → `core/test/`.
- server.js's `/api/app`, `/api/chat/sessions*`, TTS, presence and device routes →
  `core/routes/app.js`, `core/chats.js`, `core/tts.js`, `core/presence.js`,
  `core/routes/device.js`; the `/lights/` and `/preview/ws` upgrade SHIMs → `ctx.ws.upgrade`.
- The Controller view → **Nastavení** (same route `controller`; the core settings groups,
  this device's voice / language / hue, the plugins' block slots); Pluginy shows Kacey
  herself as the first row with the core settings under Podrobnosti.
