# Kacey 2 — plugin redesign: open decisions

Status: DECIDED by the owner on 2026-11-08 (see each **Owner decision**). Generated 2026-11-08 from an inventory of Kacey 1 (KC 1.0.23): 143 features in 6 areas.

## Decisions

### D1 · plugin-runtime-hot-load (critical, blocks implementation)

**Where does plugin backend code run, and can a plugin be enabled, disabled, upgraded, imported or accepted without restarting kacey.service?**

Claude can update files on kaceybody but cannot restart the service. Today's accept path (selfupdate.js restartPlan: cmd / exit(1) + systemd Restart=on-failure / manual) needs a restart. If plugin changes need one too, every toggle on the plugins page, every zip import and every accepted self-built feature waits on the owner. The Agent SDK also fixes mcpServers, allowedTools and systemPrompt at query() start (server.js KaceySession), so the runtime choice decides how plugin tools reach a running chat.

Options:
- **A. In-process Node ESM modules in plugins/<id>/, loaded by dynamic import() with a cache-busting ?v=<hash>, each given a ctx object that records every route, timer, subscription and tool it registers so stop() disposes them** — Closest to today (app-tools.js already builds tools from a ctx closure; createSdkMcpServer is in-process). Hot load is possible. There is no isolation: a bad plugin can hang the process, and old module instances leak until the next restart. That is acceptable at hobby scale.
- **B. Each plugin runs as its own child process or worker, and talks to the skeleton over IPC/RPC** — Real crash and capability isolation. The cost is RPC for every store read, event and 4 GB upload stream, a much heavier contract to build first, and many processes on a small 940MX laptop host.
- **C. Plugins are only MCP servers plus static UI bundles** — Reuses the klaus-memory pattern for tools, but MCP has no HTTP routes, scheduled jobs, WS frames or raw streams, and Storage, Night run and Gallery all need those. A second channel would be required anyway.

**Recommendation:** Choose A, as a hard rule: the skeleton process is never restarted to change plugins. The lifecycle is install → migrate → start(ctx) → stop(), and stop must release everything registered through ctx. Plugin tool or persona changes apply by recycling the chat's SDK session at the next turn boundary with resume=<sessionId>. Only skeleton changes need an owner restart, and they should be rare. Existing external processes (XTTS :8790, STT :8791, lightsd, nowplayingd, Moonlight) are declared host services that plugins connect to; no plugin owns or deploys them. Design ctx so a worker-based runtime (B) can be added later for untrusted imports.

**Owner decision:** Accepted, amended (2026-11-08): plugins hot-load in-process (A). Anything that still needs a restart (skeleton changes, some plugin changes) shows an alert "applies after restart" with a **Restart Kacey** button in the app (POST /api/system/restart → graceful shutdown → exit(1) → systemd Restart=on-failure, or KACEY_RESTART_CMD).

### D2 · core-boundary (critical, blocks implementation)

**What exactly is in the main skeleton? Specifically: are voice, the logical-day time model, the scheduler tick, presence/device role, the mic lease, TTS/STT, the screen hold and the headless LLM runner core services or plugins?**

The vision says core = memory + chat, but many features share cross-cutting singletons. One microphone has four holders, arbitrated by polling supervisors in wake.js and barge.js. synthesize() serves chat, the line player and the night brief (dream.js). The 30 s tick in night.js drives cementing, proposal expiry, night runs and morning mode. The 04:00 logical day is shared by due.js, routine-day.js, calendar-days.js and klaus_memory. screen.js holds are used by night, morning, voice, vinyl and monitor. makeSdkRunner is reused by notifications. If these become plugins, disabling one breaks the rest. If core is too fat, the 'everything is a plugin' checklist means nothing.

Options:
- **A. Thin core (chat loop, memory MCP, persona composer, store, bus); everything else, voice included, is a plugin** — The purest model. But it creates hard inter-plugin dependencies everywhere: Brief needs the Voice plugin's TTS, and every planning feature needs the Night plugin's scheduler.
- **B. Service core: thin core plus the platform services every feature consumes. All user-facing features are plugins** — Matches how the code is actually used, and plugins stay small. Core is larger but stable. 'Voice plugin' then means only the voice UX (wake word, barge-in, spoken commands, pickers, volume) on top of core audio services.
- **C. Fat core that also holds Tasks, Calendar and Routine** — Removes the hardest coupling, but those features can never be disabled or replaced, which contradicts 'all functions as plugins'.

**Recommendation:** Choose B. Write it down as 'Skeleton API v1' before any code. The core holds:
- the chat session and turn engine, including reply-stream, pre-send input filter, interrupt and turn-context hooks, image attachments as turn context, history, and error explanation
- the memory MCP and the persona composer
- a namespaced store, the event bus, a scheduler/tick, and the time model (logical day at 04:00)
- presence and device role (phone, desktop, kiosk, bubble, embed), the mic lease with priorities, and screen holds
- TTS and STT service adapters, a headless LLM job runner with tool scoping, the blob/file store, and a vector index service
- the frame proxy, a host-service registry, settings and the plugin manager, toast/sheet/psheet, telemetry, and the shell/router/layout host
Every user-visible feature ships as a first-party plugin.

**Owner decision:** Accepted (B — service core).

### D3 · tenancy-and-players (critical, blocks implementation)

**Who are the 'other players' you import plugins from: other people running their own Kacey (exchanging packages), or other people using your kaceybody instance (multi-user)?**

This decides auth, persona, memory and layouts. Today everything is single-owner. persona/kacey.md bakes in OWNER_PROFILE and feminine Czech self-reference. One klaus.db holds one person's memory, calendars and phone notifications. /ws has no auth: anything that reaches the port gets a logged-in Claude session. Multi-user would rewrite the skeleton (per-user memory, persona, tool lists and layouts), and it conflicts with singletons such as one mic, one screen and one night run.

Options:
- **Separate installs, single owner per host; sharing = exchanging plugin packages** — Keeps the current model. Sharing reduces to a package format plus a trust model. Shared plugins must not assume the importer has your calendars, lightsd, nowplayingd or Czech locale.
- **Multi-user on one host (for example, family on kaceybody)** — Needs real auth, per-user memory DB, persona, settings and tool allow-lists. A very large scope increase.
- **Defer sharing; v1 only exports and imports your own plugins between devices or backups** — Cheapest, but the format may need breaking changes once others use it.

**Recommendation:** Separate installs, one owner per host. Write 'Kacey is single-tenant' into ARCHITECTURE.md as an invariant. Design the package format now (see the manifest decision), but treat sharing as file exchange with no marketplace or signing service in v1.

**Owner decision:** Separate installs: other people run their own Kacey on their own devices and exchange plugin packages. Kacey stays single-tenant.

### D4 · data-storage-ownership (critical, blocks implementation)

**Where do plugins persist data (keep klaus.db, a separate Kacey DB, or per-plugin files), and how are namespaces, migrations and the existing data handled?**

Today about 18 kacey_* tables live inside klaus-memory's klaus.db and are defined centrally in db.js. kacey_kv's 'settings' blob mixes tags, tool switches, ttsVolume, night, sources and injected settings. There are cross-feature joins (kacey_task LEFT JOIN kacey_proposal). Night-generated tasks rely on server-owned columns, kacey_dream_suppress and tasks.rev (409). The calendar is read directly from klaus_memory's calendar_event with node:sqlite. The preview copies the whole DB with VACUUM INTO. 'Exactly defined data pathways centralized via the skeleton' cannot be defined until storage ownership is fixed.

Options:
- **A. Keep one klaus.db; plugin tables prefixed p_<id>_ with per-plugin versioned migrations** — Easiest migration (rename tables), and the preview still copies one file. Kacey and the Python klaus_memory keep sharing one file and its write locks, and the skeleton cannot centralise data it does not own.
- **B. A new kacey.db owned by the skeleton, with per-plugin namespaces inside it; klaus.db reached only through the memory MCP or the klaus_memory API** — Clean ownership, and transactions across plugins still work (night run: tasks + suppress + proposals). It needs a tested one-time migration with backups, and the calendar's direct read moves behind a calendar/memory service.
- **C. A SQLite file per plugin** — Trivial export and uninstall, but no transactions across plugins, so the night run's task + suppression writes become two-phase.
- **D. A generic document/KV store only** — The simplest contract, but it cannot carry gallery vectors, whiteboard revisions, storage metadata or notification dedupe efficiently.

**Recommendation:** Choose B. ctx.db is restricted (by convention plus a lint/test) to p_<id>_* tables, with forward-only migrations declared in the manifest. ctx.kv and ctx.settings are namespaced; settings use a manifest schema that the core settings page renders, and each setting is labelled 'this device' or 'synced'. ctx.files gives a blob dir per plugin, and soft-delete/undo helpers are generalised from today's 1-day and 1-week purges. Before each migration, a snapshot is taken for rollback. klaus.db stays owned by klaus_memory. Per-device settings (wake templates, voice, mute, lang, runwin positions) stay in localStorage but are declared in the manifest.

**Owner decision:** Accepted (B — new kacey.db owned by Kacey). Added: the plugins page gets an **Inspect** option per plugin showing its interfaces (UI surfaces/blocks, agent tools, services, routes, events, frames) AND its data structure (tables with columns and row counts, kv keys, settings schema, files).

### D5 · plugin-cut-and-cross-plugin-pathways (critical, blocks implementation)

**How are the tightly coupled features cut into plugins, and how does one plugin read, write or react to another's data (published services, events, actions)? This applies both on the server and from UI blocks.**

Coupling is dense across features:
- Rules read calendar and routine and write tasks.
- The night run reads calendar, routine, weather, memory and tasks, and writes tasks and proposals.
- Proposals open the rules editor.
- app_read aggregates routine, tasks, journal and stickies.
- /api/next mixes calendar and tasks for nowplayingd.
- Whiteboard items reference gallery photo ids.
Today there are four overlapping pathways: store.js sections plus app_changed, about 20 WS frame types switch-dispatched in protocol.js, per-feature REST, and the global bus/state bag. The mini player even talks from the browser straight to nowplayingd :8081. There are also two journals (kacey_journal_entry and klaus-memory journal_day/search).

Options:
- **A. Fine-grained (~25 plugins) with ~15 service contracts** — The most flexible toggles, but a lot of contract work, and toggles cascade.
- **B. Domain bundles (~20 plugins) with ~5 published services (tasks.v1, calendar.v1, routine.v1, weather.v1, notes/describe), typed '<plugin>.changed' events, and named actions shared by UI blocks and agent tools** — Coupling stays inside a bundle. Toggles are coarser: you cannot keep rules without the night run, which is fine because the night run is what executes rules and previewRules must equal execution.
- **C. Keep the planning domain in core and pluginise only peripheral content** — The least work, but 'all functions as plugins' is only half true.

**Recommendation:** Choose B.
- The manifest declares provides (for example tasks.v1: list, add, update with base_rev, keeping the 409 contract) and requires/enhances (for example, Calendar draws timed tasks only if tasks.v1 exists). Plugins never touch another plugin's tables.
- A plugin's backend actions are the single write path for both its UI blocks (ctx.action over the one /ws) and its agent tools, so undo, broadcast ('změnila Kacey'), permissions and preview suppression come from one place.
- Raw routes are allowed only under /p/<id>/ for streams and files (storage, gallery-files, brief audio, whiteboard-files).
- Browser-direct calls to external services are proxied through the plugin backend.
- The plugins page refuses to disable a plugin with enabled hard dependents, or offers a cascade.
- app_read becomes a core 'describe' aggregator fed by each plugin. /api/next becomes a core compatibility endpoint fed by providers.
- The Journal plugin owns kacey_journal_entry, and memory's journal_day/search stay core memory tools.

**Owner decision:** Accepted as B with an explicit inner communication interface: plugins publish services through the skeleton (e.g. calendar calls tasks.v1 to show tasks in the calendar). No direct table access across plugins.

### D6 · manifest-contract-and-versioning (critical, blocks implementation)

**What exactly is a plugin package (manifest fields, extension points, lifecycle), and how do plugin versions relate to the skeleton API version and the global 'KC x.y.z'?**

Today the glue a feature needs is scattered across hardcoded places:
- APP_TOOL_NAMES and the instructions string in app-tools.js, and persona sections
- the db.js schema and the server.js routes
- the protocol.js switch
- router.js VIEWS/LABELS/TITLES, VIEW_NAMES in two files, and the nav list in three copies
- index.html markup and styles.css
The global KC 1.0.N is bumped per feature by selfupdate.js, and the Android APK is versioned separately. Without a fixed contract, every port, every self-built plugin and every import invents its own glue, and shared plugins break silently on skeleton changes.

Options:
- **Manifest v1 with explicit extension points plus a separate skeleton API semver (engines: {kacey: '^1'})** — More upfront work, but checkable, importable and targetable by the build agent.
- **Minimal manifest, grown while porting** — Faster start, but each of the first ports bends the API differently.
- **MCP as the plugin boundary plus a UI bundle** — Standard on the tool side, but it misses routes, scheduler, frames, migrations and UI slots.

**Recommendation:** Write manifest v1 with these fields: id, version, engines, capabilities, provides/requires/enhances, tools, personaFragment, turnContext, onToolResult observers, routes, frame types, scheduled jobs, event subscriptions, migrations, settings schema (with device/synced scope), surfaces (views, blocks, header chips, chat cards, overlays, takeovers, settings groups), i18n string table, hostServices (optional flags), sideEffects, devices, previewSeed, and isomorphic shared/ code importable by both server and client with no build step. Package format: .kpz zip containing manifest.json, server/, client/, shared/, persona.md, migrations/, test/, CHANGELOG.md, with no npm dependencies. Plugins carry their own semver and changelog. KC x.y.z covers the skeleton only. Keep the last 3 accepted versions of each plugin plus a data snapshot for one-click rollback. Freeze v1 after porting three diverse plugins (Tasks, Night & Morning, Voice).

**Owner decision:** Accepted.

### D7 · ui-block-form-and-surfaces (critical, blocks implementation)

**What is a 'building block' technically (declarative schema, custom component, or hybrid; how it is isolated), and which surface types may a plugin contribute?**

A pure schema cannot express the whiteboard canvas, the routine 15-minute painter, the calendar day lane, wake-word enrollment, gallery upload tiles, the line player or the vinyl visual. Pure custom code brings back today's coupling: global camelCase ids, one 3772-line styles.css, about 1600 lines of index.html, roughly 40 hand-ordered init calls, and main.js importing calendar.nextUp. Many surfaces are not grid cells: header chips (lock, lights, mini player, upgrade chip, stickies button), the z-25 overlay layer (stickies plus runwins), chat-log cards (web sources, gallery, board edits, upgrade progress), takeovers (morning, night view, vinyl at z 50, proposals, focus), modals and psheets, and Controller settings groups. Without enumerated surfaces, the parity checklist cannot pass.

Options:
- **Pure declarative JSON blocks rendered by the core** — Safe and consistent, but cannot port the heavy editors.
- **Custom Web Components only (Shadow DOM, tokens through CSS custom properties)** — Everything ports and ids/CSS are isolated, but imported code runs unsandboxed and consistency depends on discipline.
- **Hybrid: about 12 core primitives from DESIGN.md §3 plus a 'custom' Web Component block that receives only ctx** — Small plugins need no JS UI, and heavy ones get freedom. There are two render paths to maintain.
- **An iframe per block** — Strongest isolation, but heavy on the kiosk and WebView, and it breaks the shared mic and TTS. Use iframes only for external apps (lightsd) and previews.

**Recommendation:** Choose the hybrid. The primitives are card, list card, srow+switch, readout, seg, chips, bar, timeline/line player, toast, psheet, sheet and chat card. Custom blocks are Web Components with Shadow DOM, receive only ctx (data, actions, events, tokens, ui.toast/sheet/psheet, leases), and may not import skeleton internals. First-party plugins may use a light-DOM prefixed-class mode (.p-<id>) temporarily during the port. Surface types are fixed and enumerated: view, block, headerChip, chatCard (keyed by frame type), overlayWindow (the skeleton owns the floating layer and drag), takeover (with priority and a device-role filter, always above the mesh), settingsGroup, modal/psheet through ctx.ui, and a voiceOnly flag for no UI.

**Owner decision:** Accepted.

### D8 · layout-model (critical, blocks implementation)

**What does the layout mesh compose: whole pages that replace navigation, or dashboards alongside routed full views? Is a layout per device role, what are the grid mechanics, and does placing a block also enable its plugin?**

There are 19 hardcoded hash routes, and the nav is triplicated (sidenav, tabbar, #moreSheet). Deep links from tools (app_storage open, whiteboard open, VIEW_NAMES in app_upgrade_request) depend on the route model. The whiteboard needs the full window, and the rules editor has a phone step-through. The phone design is one DOM reordered at 760px or below; the kiosk is only a ?kiosk=1 flag, and the bubble needs a compact size. Morning and night takeovers must fire even when no block is placed. The constraints are: no build step, no npm deps, body never scrolls, and touch targets of 44px or more.

Options:
- **Two tiers from one registry: plugin-owned routed views plus user-composed pages of blocks; per-device-role layouts stored server-side; CSS-grid column mesh** — Matches today's code and keeps the heavy editors intact. You arrange dashboards and pages, not the inside of the whiteboard.
- **Everything is a cell in one big page per device, and full views are maximised blocks** — One uniform model, but every screen gets redesigned, and full-window editors need a maximise mode and deep links that target page+block.
- **Only the home screen is composable** — Cheapest, but it barely meets the vision.

**Recommendation:** Choose two tiers from one registry. Plugins register views (route id plus internal template) and blocks. You compose any number of named pages from blocks, and a view can be placed as a maximised block. The nav (sidebar, tab bar, Víc) is generated from one pages/views list with badge providers. Tool deep links target registry ids, not an enum.

Layouts are stored server-side per device role: phone, desktop, kiosk/wall and bubble, chosen automatically by width and overridable with ?role=. Each role gets a generated default layout so the app works before any editing.

The mesh is a vanilla-JS CSS grid of 12, 8 or 4 columns with integer spans. Blocks declare minSpan, preferred size, a fills-height flag and internal scroll. The phone falls back to a single ordered column derived from the desktop order unless you override it.

Enablement is separate from placement. An enabled plugin runs its tools, jobs, chat cards and takeovers even if none of its blocks are placed. Every plugin also gets an auto-generated fallback view (its settings plus primary block), reachable from the plugins page.

The home page (state strip, agenda, today's tasks, chat) is the first composable page.

**Owner decision:** Accepted.

### D9 · self-build-scope-parallel-accept (critical, blocks implementation)

**What may a self-implement build change, what exactly is the 'new version running in parallel', what data does the candidate use, and what does 'accept' do?**

selfupdate.js already runs a whole-app loop: a kaceyFeature/<slug> worktree, a coding agent confined by canUseTool, a second server on PORT+10 with KACEY_PREVIEW=1 and a VACUUM INTO DB copy, ?embed=1 vs /preview/ iframes, and accept = git merge + exit(1). This loop has several problems for the new vision:
- Builds would keep editing core files, so the plugin system would give no isolation.
- The second process tests against stale copied data with no real voice or night routine.
- It doubles the Claude session and memory MCP processes, and its SDK history is keyed by a different cwd.
- It fights over the single mic, the STT model, the screen and lightsd.
- Accepting still needs a restart Claude cannot do.

Options:
- **A. Two lanes. Plugin lane (default): the agent writes only plugins/<id>/**; the candidate is side-loaded in the live process as <id>@candidate with its own data namespace and side effects dry-run; accept = migrate + hot swap. Core lane: the existing whole-app selfupdate flow, with an owner restart** — You try the feature with real data, real voice and the same history, there is no restart, and it is exportable as a zip. A buggy candidate can hurt the live process, so it needs a try/catch boundary and auto-disable. There are two pipelines to maintain.
- **B. Plugin-only builds, but keep the whole-process preview with a DB copy for the candidate** — Reuses proven machinery and isolates crashes. Data is stale, the host is heavier, voice and night cannot be tested, and history is not shared.
- **C. Keep whole-app builds (today)** — Can change anything, but it defeats the plugin architecture and needs a restart on every accept.

**Recommendation:** Choose A.
- The intake (app_upgrade_request, with its view target taken from the registry) classifies the lane. A plugin build that needs a missing skeleton hook stops and files a core-lane request.
- The candidate namespace is seeded with a copy of that plugin's own tables. Other plugins' data is reachable only through their services. Cross-plugin writes are recorded and undoable.
- Candidate scheduled hooks (night tick, morning) never fire unless you press 'run once now'.
- Comparison is old and candidate blocks side by side in the layout, or an A/B toggle on the phone. The existing /preview iframe page is kept for core-lane builds.
- Accept requires the plugin's tests plus a skeleton contract test to pass. It snapshots data, applies migrations, swaps the version, recycles the chat session, and commits the plugin to the repo so kaceybody's git sync keeps it.
- Python sidecars, the Android APK and the PWA manifest/service worker are out of bounds for both lanes and are escalated to you.

**Owner decision:** Accepted (A). The plugin coding agent is strict: it can only write inside its plugin/candidate folder and cannot reach outside the skeleton API. An ULTRA coding agent able to alter the host device is deferred to NEXT_IDEAS.md (its own page, not implemented now).

### D10 · migration-and-parity-dod (critical, blocks implementation)

**How is the rebuild done (big-bang rewrite vs strangler), what counts as 'feature preserved' on the checklist, and which drift items get decided first?**

Kacey is in daily use: nightly runs, the morning kiosk, the Android relay posting to /api/notify, and nowplayingd consuming /api/voice, /api/voice/events SSE, /api/wake, /api/voice/stop, /api/next and /api/screen/keep with CORS. kiosk.service loads /?kiosk=1. The APK uses KaceyNative.takeShare/isBubble and #main. A long-lived rewrite branch would diverge while master keeps getting KC 1.0.x fixes, and kaceybody may hold newer commits. The cutover would be an owner-attended, high-risk restart. There are also hidden behaviours to preserve: 409 rebase, undo toasts, origin echo-skip, the 04:00 logical day, preview seeding and local_only notifications.

Drift and open items to settle first:
- The README forbids calendar_create/calendar_sync, but config.js allows them.
- seedTools skips app tools.
- 'KC, deset minut' voice timers are not wired (commands.js has no timer hook; startTimer is only called inside timers.js).
- The dead hue dial.
- Unbuilt notification screens.

Options:
- **Strangler on the new branch/worktree: land the skeleton (loader, bus, namespaced store, slots, layout host) inside the existing server, then move one feature bundle per PR into plugins behind the same URLs and frames, deploying after each** — Always deployable and verifiable on kaceybody, external contracts kept, and the checklist ticks progressively. Legacy shims (app_changed sections, /api/app) persist for a while.
- **Big-bang: a new app on a branch, cut over once with a data migration** — A clean design, but a long stretch with nothing deployable and two apps fighting over the mic, screen, night run and STT sidecar.
- **A fresh skeleton with existing modules (dream.js, gallery.js, whiteboard.js...) wrapped mostly verbatim behind ctx adapters** — Faster than rewriting, but adapters may fossilise the old coupling. It combines well with the strangler approach.

**Recommendation:** Use a strangler with adapters. Work on the new branch and worktree, as you asked. Sync kaceybody with origin first. Merge to master in increments, not in one cutover. Freeze the external contracts (nowplayingd, Android, kiosk URL, lightsd) as core compatibility routes.

The definition of done is a full row mapping: every inventory row is marked skeleton, plugin id, native/external, dev-only or dropped. Each row has a parity test covering the same agent tool behaviour (all 29 kacey-app tools plus 2 web tools; the 18 memory tools stay core), WS frames, REST routes, scheduled jobs, localStorage keys and UI surface, plus a smoke test on kaceybody.

Resolve these drift items as explicit owner decisions before writing the checklist: the calendar_create/sync policy, wiring or removing voice timers, dropping the hue dial, building the notifications screens later as a plugin, and keeping Voice Lab out as a dev tool.

**Owner decision:** Accepted (strangler on the new branch/worktree).

### D11 · llm-integration-contract (high, blocks implementation)

**How does a plugin contribute to the LLM side (tools, persona fragments, per-turn context, tool-result observers, chat cards, headless jobs), and what happens to old transcripts when tool names change?**

persona/kacey.md is monolithic, with per-feature sections, and it is also rendered for the night brief with a synthetic 07:00 date. The kacey-app MCP 'instructions' is a hand-written summary of all 29 tools. permissionMode 'dontAsk' needs every tool pre-listed. boardNote is a hardcoded whiteboard hook in the turn nudge. Web sources come from parsing tool_use/tool_result in the turn handler, and stored transcripts reference mcp__kacey-app__* names (used by history replay and upgrade markers).

Options:
- **A. One in-process MCP server per plugin (mcp__<id>__*), allowed by wildcard; persona composed from core plus plugin fragments; session recycled with resume when the plugin set changes** — Clean namespaces, and plugin on/off maps directly onto the allow-list. Tool names change, so history replay needs an alias map. Each recycle costs one prompt-cache round.
- **B. A single aggregated kacey-app server that gates disabled tools in the handler** — No session restarts, but disabled tools stay visible to the model, and imported plugins can clash on names.
- **C. A meta 'plugin_call' tool** — Dynamic, but weaker schemas and worse model behaviour.

**Recommendation:** Choose A. The manifest declares:
- tools as zod schemas that call the plugin's actions (the same path as the UI)
- a personaFragment with a placeholder whitelist, ordered by priority and shown on the plugin page; imported fragments stay off until approved
- turnContext(ctx, uiContext), which returns a note line and replaces boardNote; the client sends a generic {plugin, data} turn context instead of the board field
- onToolResult observers, for built-ins such as WebSearch
- chatCard renderers keyed by frame type
- headless jobs through the core LLM runner with declared tool scope
Keep a legacy alias table (mcp__kacey-app__X → mcp__<plugin>__X) for history replay.

**Owner decision:** Accepted (owner did not object; going with the recommendation).

### D12 · capabilities-trust-and-import (high)

**What may a plugin do (memory, notifications, secrets, devices, external writes, LLM spend), how is that enforced, and what does importing a zip from another player require?**

Every feature runs in-process today. A plugin can read klaus.db (all memory and notifications, including local_only login codes), the Google creds in .env and the Claude auth, control lights, the screen and Moonlight, and spawn processes. There is no auth on /ws or HTTP, only Tailscale reachability. The preview avoids side effects only because each subsystem checks KACEY_PREVIEW by hand. That will not scale to candidate plugins (for example duplicate night runs, Google writes, lamp changes or speaking at night).

Options:
- **Capability manifest enforced by ctx (memory read/write, notifications.read, calendar.write, device.screen, audio.speak/mic, schedule.night, net hosts, llm.headless, secrets); dry-run by default for candidates; imports disabled by default until review** — One model covers preview suppression, self-built candidates and imports. It is not real isolation for in-process JS (raw imports of fs can bypass it), so imports rely on review.
- **Additionally run imported plugins in a worker with RPC only, and their UI in sandboxed frames** — Capabilities become enforceable, but roughly double the platform work.
- **Trust everything** — Zero cost, but one bad zip compromises the home host.

**Recommendation:** Choose the capability manifest enforced by ctx, so compliant code is enforceable, and design it so worker isolation can be added later.
- Secrets move from process.env into a skeleton secret store with a per-plugin settings schema.
- Self-built plugins are trusted, but candidates get capabilities stubbed until you grant each one.
- Imported .kpz packages install disabled. They show their capability list, an agent-written code review summary and a diff. They get no memory write, secrets, devices or custom JS UI until you approve.
- Add a token on WS and REST before import is enabled at all. Local_only notification rows never reach any LLM path.

**Owner decision:** Accepted (owner did not object; going with the recommendation).

### D13 · build-feedback-runtime-lifecycle (high)

**How does feedback on a build flow (chat and voice vs a comparison page), where and how does the coding agent run, and how many builds and candidates can exist at once?**

The vision wants feedback through chat or other interfaces until you accept. Today refine works only through the #upgrade text box, and a misrouted utterance either triggers an expensive Opus run (maxTurns 150, effort high) or loses feedback. The agent runs on kaceybody next to the live assistant (940MX already used by XTTS), and npm test runs repo code with the server's env (Google creds, klaus.db path). Only one job exists (kv upgrade.job), and boot recovery maps stages to failed or review.

Options:
- **Feedback in main chat with an explicit build context: a 'build: <name>' chip, a turn note, and a build_feedback tool, with a confirmation before each refine run; plus a thread view on the build card** — Natural and works by voice. Adds model judgement and a confirmation step.
- **Feedback only on the comparison or plugin page (today)** — Unambiguous, but breaks 'via chat' and voice from the kiosk or phone.
- **A separate builder conversation thread where every message is feedback** — Clear, but a second chat UX that requires switching threads.

**Recommendation:** Use main chat with an explicit build context plus the build-card thread. A refine starts only after you confirm, and acceptance is an explicit button or phrase, never inferred.

The agent stays on kaceybody through the SDK, with these limits:
- writes go only to plugins/<id>/
- plugin tests and a smoke-load run in a spawned node process with a scrubbed env and a temp DB, with no whole-suite npm test for plugin builds
- a turn and time budget, run under nice

One running agent at a time with a FIFO queue. Many candidates can sit in review, at most one per plugin, and a candidate that depends on another candidate is blocked until that one is accepted. Candidates idle for N days become paused (unloaded, data kept). Reject deletes the candidate code and namespace and archives the branch. State lives in kv so a reboot resumes in review or failed.

**Owner decision:** Accepted (owner did not object; going with the recommendation).

### D14 · design-loop-and-layout-editing (high)

**How do the CLAUDE.md/DESIGN.md rules (new screen or component → Claude Design first; every UI change updates DESIGN.md) apply when users compose layouts at runtime and the build loop generates plugin UI? And who edits layouts: a drag editor, chat, or both?**

If the rule is not redefined, every self-built plugin and every runtime layout breaks the project rule, or the rule silently dies. DESIGN.md's fixed screens inventory stops being meaningful. Voice-first means you will expect 'dej počasí vedle kalendáře' to work. A swarm of low-effort agents implementing the plugin page, layout grid and block primitives directly would also bypass the loop.

Options:
- **DESIGN.md governs the skeleton primitives, tokens, shell, plugins page and layout editor (Claude Design loop). Plugin UIs and layouts are runtime data that must use primitives and tokens, and a new primitive escalates to Claude Design. Layouts are edited by a core layout_edit agent tool (with undo) in v1, and a drag editor follows in v2** — Fast and personal. The quality of custom blocks relies on token discipline and agent review.
- **Every plugin UI goes through Claude Design before acceptance** — Consistent, but blocks the automatic build loop.
- **Drag editor only; chat can only switch saved layouts** — Simpler, but weak for a voice-first app.

**Recommendation:** Choose the first option. Rewrite DESIGN.md §0 accordingly. Send the skeleton's new surfaces (plugins page, import review, layout host, block primitives catalogue, build card) through Claude Design before the swarm implements them. Each plugin manifest records its own [design: pending|synced] status. DESIGN.md gets a generated plugin and block inventory instead of a hand-kept screens list.

**Owner decision:** Accepted (presented together with D13; owner did not object). Owner asked not to be asked further questions tonight, so new skeleton surfaces are implemented directly from DESIGN.md tokens/components and tagged `[design: pending]` for a later Claude Design pass.

## Owner answers to the small items

- Calendar: **Kacey has write access** (calendar_create / calendar_sync stay allowed; the README was wrong).
- "KC, deset minut" voice timer: moved to NEXT_IDEAS.md, not part of the port.
- Hue dial dead code, Voice Lab, unbuilt notifications screens: **out of the checklist**.
- Journal: the canonical journal is the one the Kacey app writes (kacey_journal_entry) → owned by the Journal plugin. klaus-memory journal_day/journal_search stay core memory tools.

## Contradictions and risks

- Restart constraint: Claude cannot restart kacey.service on kaceybody, but today's accept path (selfupdate.js restartPlan: cmd/exit(1)/manual) needs a restart. Hot-loading plugins is effectively mandatory. Skeleton changes, the Python sidecars (XTTS, STT) and the Android APK stay owner-deployed.
- Agent SDK constraint: mcpServers, allowedTools and systemPrompt are fixed at query() start. Every plugin toggle, accept or import needs a session recycle with resume. History is keyed by process cwd, so a parallel version running from another worktree (today's /preview process) does not see the same transcripts.
- 'Main skeleton = memory + chat' is too thin for the real code. TTS, mic arbitration (four holders), the scheduler tick, the 04:00 logical day, presence and device role, screen holds, the headless LLM runner and the vector index are shared by many features. Either core grows into a service core, or plugins hard-depend on each other.
- 'All data centralized via the skeleton' conflicts with today's reality. kacey_* tables live inside klaus_memory's klaus.db. calendar_event is read directly with node:sqlite. Calendar writes and sync spawn tools/calendar_write.py and calendar_sync.py against the klaus_memory package. The mini player talks from the browser straight to nowplayingd :8081. lightsd is iframed via frameproxy. Each of these needs a gateway/proxy exception or a rewrite.
- 'All Kacey 1 functions as plugins' only partly holds. Calendar CRUD/sync and the journal tools live inside the klaus-memory MCP. XTTS and STT are Python systemd sidecars. Android relay, bubble, share and mic permission are compiled into the APK. The PWA manifest and service worker share_target are global. For these, the checklist must say 'wrapped' or 'native/external', not 're-implemented'.
- Cross-domain orchestrators (night run DREAM, rules, proposals, morning, app_read, /api/next, the voicecast payload that mixes voice, screen lock and calendar 'next') cause dependency cascades. Disabling Tasks or Calendar breaks half the app unless requires/cascade rules exist.
- Single physical resources cannot be duplicated for a parallel version: one microphone, one STT model loaded at a time, one screen and backlight, one lightsd listener, and one nightly run. The global KACEY_PREVIEW flag that each subsystem checks by hand does not scale. Plugins must declare side effects so the skeleton can dry-run them for candidates.
- Importing zips from other players inside today's trust boundary is remote code execution by design. There is no WS/HTTP auth, and a single process has the full memory DB, Claude credentials, Google write access and phone notifications, including local_only login codes. Auth plus a capability model must come before import.
- The CLAUDE.md/DESIGN.md loop (new screens and components go through Claude Design first) conflicts with runtime layouts, automatically built plugin UIs and a swarm of low-effort agents implementing UI. §0 must be rewritten, and the skeleton UI must be designed first.
- Many surfaces are not grid cells: header chips, the stickies/runwin overlay layer, chat cards, the morning, night, vinyl and proposals takeovers, modals and settings groups. So 'layout = mesh of blocks' does not describe the whole UI. Takeovers must also sit above any user layout so a layout can never hide morning mode.
- Universal building blocks cannot express the heaviest current UIs (whiteboard canvas, routine painter, calendar lane, wake-word enrollment, vinyl visual) without a custom-component escape hatch. That weakens the declarative and sandbox story for imported plugins.
- Two journals exist (kacey_journal_entry and klaus-memory journal_day/search), so a canonical owner must be picked.
- Doc/code drift: the README says calendar_create and calendar_sync are disallowed, but config.js MEMORY_TOOLS allows them. seedTools ignores APP_TOOL_NAMES, so app tools get an off switch for the first time under per-plugin toggles. The timers empty state promises 'KC, deset minut', but commands.js has no timer hook and startTimer is only called inside timers.js. The checklist must follow the code.
- Renaming tool namespaces (mcp__kacey-app__* to per-plugin servers) affects stored transcripts, history replay of web sources and the upgrade markers. An alias map is needed.
- Per-device state in localStorage (wake templates kacey.wake.voice.v2, voice, mute, lang, hue, runwin positions, tasks view, storage sort) does not sync or export with plugins. Settings need an explicit device or synced scope.
- i18n is about 50 t() calls, and almost all view strings are hardcoded Czech. Shareable plugins need per-plugin string tables, which multiplies porting effort. The persona's Czech, feminine rule also covers block copy.
- Shared isomorphic modules (due.js, routine-day.js, routine-cats.js, board.js, tasklist.js, checklist.js, filekind.js, voicevolume.js, closing.js) are imported by both server and browser with no build step. Plugin packaging must support a shared/ folder.
- Scope and big-bang risk: about 70 features, a 2216-line server.js, about 1600 lines of index.html, 3772 lines of styles.css and a hand-ordered boot. A long rewrite branch diverges from master (KC 1.0.23 and newer fixes keep landing, and kaceybody may hold newer commits that must be synced first) and leaves the kiosk, voice and night routine broken on the only host. A strangler migration is safer than the literal 'rebuild on a new branch'.
- In a voice-first, chat-routed build loop, intent detection is ambiguous. Ordinary requests may be mistaken for build feedback or new builds, and each misfire is an expensive Opus run (maxTurns 150, effort high).

## Gaps found by the completeness check

- Aside channel (protocol.js 'asides': askKacey captures a reply on the live session) is used by the journal side chat ('ask Kacey about an entry') and the Brief regeneration. It is only mentioned in passing and needs to be a core API ('ask the session a side question').
- Day-rollover reload and toast, plus the 'ask about the next event' button on home. These are listed inside the home view, but they are cross-plugin behaviours: clock 'day' event → every plugin reloads.
- Graceful shutdown and startup diagnostics in server.js: startup warnings for missing calendars, the memory MCP status check that triggers ERR_NO_MEMORY, stopping the monitor, preview and self-update on shutdown, and resetStuckRuns at start. The skeleton needs plugin start/stop ordering and health reporting.
- POST /api/presence (CORS, used by the nowplayingd visual and mouse-over-visual wake) is a separate external contract from the WS presence frame. It is not listed among the frozen external routes.
- The test suite: 31 test/*.mjs files registered in package.json (calsync, clock, closing, dream, learning, lightsd-diff, nightplan, routine-info, tasks-write, wake-dsp, wake-pipeline, web, ...). These are the natural seed of the parity tests and must be split per plugin.
- PWA install basics (manifest icons 180/192/512, service worker beyond the share target) are part of the shell, not just the share-target feature.
- Echo-skip by 'origin' on feature frames, and soft-delete/undo purge-on-list, are cross-cutting conventions to formalise in the skeleton. They are mentioned in notes but not as features.
- Design docs and diagrams (docs/conversation-states.drawio, interface-communication.drawio, routine-divergence.drawio, design-brief-notifications.md, DREAM.md) define behaviour the parity checklist should cite.
- Kiosk session script: the inventory references tools/kiosk/kiosk-session.sh, but there is no tools/kiosk directory in this worktree (only calendar_sync.py and calendar_write.py). Check whether it lives only on kaceybody, which would mean kaceybody must be synced before starting.
- Legacy stickies import from settings (stickies.importFromSettings) and the one-time app-state.json import are migration code paths that the new kacey.db migration must account for.
- Whiteboard/stickies/storage preview seedSamples, alongside gallery-samples, show that a per-plugin 'previewSeed' hook is needed for all four, not only the gallery.

## Draft plugin checklist (proposed cut)

| Plugin | Features | Notes |
|---|---|---|
| core | Chat turn engine (WebSocket session over Agent SDK)<br>Persona and per-turn system nudge (becomes persona composer + turnContext hooks)<br>Long-term memory (klaus-memory MCP) incl. memory journal read tools journal_day/journal_search<br>Interrupt / stop a turn<br>Human-readable error explanation<br>Conversation history and resume (+ upgrade/session badge extension point)<br>Image attachments in chat (composer, downscale, server validation, lastImages turn context)<br>Android/PWA share target landing in composer (sw.js, manifest, share.js; Android side is native)<br>Tool permission model and Controller tool switches (becomes plugin manager + per-plugin tool toggles)<br>App state document and shared KV/SQLite store (becomes namespaced store + kacey.db migration)<br>Live change broadcast with undo (becomes typed '<plugin>.changed' events + undo)<br>Read app state app_read (becomes core describe aggregator fed by plugins)<br>Connection handshake, feature flags, embed/preview modes (ready.features advertises enabled plugins)<br>Client protocol pipeline + transports (socket, mock); mock transport<br>Presence/interaction signalling (core presence service)<br>Orb (derived app state indicator)<br>Telemetry rails and header stats<br>App shell and boot sequence<br>Router (hash routes, now generated from registry)<br>Desktop sidebar navigation with badges (generated)<br>Phone tab bar and Víc sheet (generated)<br>Header bar (.top) with headerChip slots<br>Home / main view (becomes default composable page)<br>Chat transcript, status line and alert strip<br>Toast<br>Phone bottom sheets (psheet)<br>Modal sheets (.sheet → ctx.ui.openModal)<br>Theme: single accent hue<br>Language switch and i18n<br>Event bus and logical-day clock (time model, 04:00)<br>DOM builder el()<br>Responsive phone layout (becomes per-device-role layout host)<br>Run modes: mock, embed, kiosk (device-role service)<br>Debug surface (plugins register status())<br>Microphone arbitration (mic-lease service)<br>TTS playback with sentence streaming (core TTS service + XTTS adapter)<br>Server STT sidecar adapter + kiosk record-and-post engine (core STT service; picker UI is in voice plugin)<br>Line player (UI kit building block)<br>Frame proxy (generic)<br>lightsd listener (host-service event producer)<br>Bedside screen control backlight/idle/lid (device hold service)<br>Controller settings hub (becomes plugins page + per-plugin settings groups)<br>Deployment & versioning on kaceybody (KC version = skeleton only)<br>External compatibility routes frozen: /api/voice, /api/voice/events, /api/wake, /api/voice/stop, /api/next, /api/presence, /api/screen/keep, /api/notify | This follows the 'service core' cut. The memory MCP's 18 tools stay core, except that the calendar_* tools are surfaced through the Calendar plugin as wrapped tools. Controller disappears as a monolith: each of its groups moves into its owning plugin's settingsGroup. The pending decisions are: kacey.db split, mic lease, scheduler, headless LLM runner (from dream.js makeSdkRunner) and vector index (from vectors.js). |
| voice | Dictation (push-to-talk mic, uses core STT and mic lease)<br>Hands-free conversation loop<br>STT model picker UI + app_stt tool (Přepis řeči row)<br>Voice picker + XTTS voice list endpoint<br>Kacey voice volume (Hlasitost Kacey) + app_voice_volume<br>Wake word KC — voice template engine + enrollment panel<br>Wake word — transcript fallback<br>Wake word test monitor<br>Barge-in<br>Spoken commands (počkej / ticho / to je vše) via core pre-send filter<br>Confirmation chimes<br>Mute switch (language is core) | This is the voice UX on top of core audio services. Wake templates are a per-device setting. The Android mic permission is native/external. |
| web-search | Web search and fetch with sources card (WebSearch/WebFetch, web frame, transcript replay) | Built-in SDK tools enabled by the plugin. It needs the core onToolResult observer and the chatCard renderer. |
| tasks | Task agent tools (app_task_add/update/list/tags)<br>Tasks view (list, tags, due, focus, phone dock, why panel)<br>Task checklist (Seznam u úkolu) runner and floating runwins | Provides tasks.v1 with the base_rev/409 contract and the generated-task columns for night-and-morning. Runwins use the core overlayWindow layer. |
| calendar | Calendar via memory (wraps calendar_day/conflicts/create/update/delete/sync/sources memory tools)<br>Calendar view (month grid, day lane, Today panel)<br>Calendar event edit/delete (calendar_write.py)<br>Calendar sync and invitation answers + app_calendar_sync<br>Tentative (unsure) events + app_calendar_tentative | Provides calendar.v1. It enhances tasks.v1 (timed tasks in the lane) and routine.v1 (lane underlay). Decide the calendar_create/sync policy (drift). |
| routine | Weekly routine planner and agent tools (app_routine_paint/erase/hours)<br>Routine on concrete dates (overrides + cemented history) + app_routine_alter | Provides routine.v1. Cementing uses the core scheduler. routine-day.js and routine-cats.js go in the plugin's shared/ folder. |
| night-and-morning | Sleep detection and wind-down<br>Night view (wake word from bed) takeover<br>Night planning rules engine, editor and agent tools (rules_list, ruleset_upsert, rule_upsert, rule_delete, rule_preview)<br>Night run (D.R.E.A.M.)<br>Proposal review<br>Learning loop (rule offers)<br>Morning brief generation + pre-rendered audio<br>Brief view (incl. sunrise shift via lightsd)<br>Morning mode (kiosk morning takeover)<br>Morning checklist + app_morning_add<br>Night & morning settings and readout<br>Night API client (nightapi.js) | The largest bundle. Requires tasks.v1, calendar.v1 and routine.v1. Enhances weather.v1 and lights. Uses core TTS, the LLM runner, the scheduler, screen holds and presence. |
| weather | Weather for the morning (Open-Meteo) | A small provider plugin (weather.v1). |
| journal | Journal view + app_journal_add (continuous dictation via core dictation sink, ask Kacey via aside API)<br>Journal library (Knihovna) | Owns kacey_journal_entry. klaus-memory journal tools stay core. |
| gallery | Photo gallery + app_gallery_save/app_gallery_search (semantic vectors via core vector service)<br>Gallery preview samples (previewSeed hook) | Needs the core turn-context images and the chatCard renderer. |
| whiteboards | Whiteboard board editor + app_whiteboard_read/edit/manage (turnContext replaces boardNote)<br>Whiteboards gallery (Boards list) | Enhances gallery (image items). board.js goes in shared/. |
| stickies | Sticky notes (Lístečky) overlay + app_sticky | Uses the overlayWindow surface plus a headerChip. Contributes a describe section. |
| storage | File storage (Úložiště) + app_storage | Needs raw streaming routes under /p/storage/ and a requestTimeout override. |
| timers | Timers | Decide whether to wire the promised voice command ('KC, deset minut') or remove it. |
| notifications | Phone notifications relay server side (/api/notify, list/threads/summary, retention) + app_notifications | The native producer is the Android APK, behind the frozen /api/notify route. local_only must never reach the LLM. The notifications/DMs screens are a future part of this plugin. |
| lights | Lights view (lightsd frame) + lights header chip | lightsd listener events are core host-service events. The sunrise shift lives in night-and-morning. |
| music | Mini player (now playing / vinyl visual)<br>Music ducking | Browser-direct nowplayingd calls must be proxied through the plugin backend. Vinyl uses a core screen hold and a takeover overlay. |
| bedside-kiosk | Screen lock button<br>Second monitor (Moonlight)<br>Voice bridge to music visual (voicecast) | Screen control itself is a core device service. The voicecast routes are frozen compatibility routes fed by this plugin and the providers. |
| self-build | Self-update request from chat (app_upgrade_request)<br>Drafting by coding agent in git worktree<br>Parallel live preview and side-by-side comparison<br>Refine by prompt, revisions, restore, view older<br>Approve → finalize, tests, version bump<br>Switch (merge + restart) and discard<br>Conversation history marks upgrade sessions (via core badge extension) | Re-scoped into a plugin lane (hot-loaded candidates) and a core lane (today's whole-app flow). It is a first-party privileged plugin. |
| native/external (not pluginised) | Android app: WebView host (full screen + bubble)<br>Android app: floating Bubble, QS tile, boot restore<br>Android app: Share → Kacey (native side)<br>Android app: phone notification relay (NotificationRelay.kt)<br>Android mic permission bridge<br>XTTS and STT Python systemd sidecars (voicelab/*.service) | Kept as-is behind stable routes and the KaceyNative bridge. These are declared as hostServices or devices in plugin manifests. |
| dev-only (outside plugin system) | Voice Lab (standalone TTS bench) | Dropped or inactive, so not counted: the hue dial settings sheet (dead code, drop it), the planned mail/health/dreams sources (future plugins), and the notifications/DMs screens (future notifications plugin UI). |
