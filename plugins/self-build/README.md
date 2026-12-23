# self-build — Vylepšování aplikace

Improving Kacey from the chat, in two lanes (DECISIONS D9/D13).
`app_upgrade_request` says which: `lane: "plugin"` for a new plugin or a change to
one (the default choice), `"core"` for what no plugin can hold. Neither touches the
Python sidecars, the Android app, the PWA manifest or the service worker.

## Plugin lane
How it works, its limits and what they do not cover:
[SKELETON-API §8](../../docs/redesign/SKELETON-API.md). From the owner's side: confirm
the brief in its window → the header chip and the page **Vylepšení** (`#builds`) show
the steps and take remarks → **Porovnání** (`#compare`) shows the old and the new
version, the revisions and what the candidate newly asks for → allow it and
**Přijmout**, or **Zamítnout**. "Upravovat v chatu" pins the build to the chat (chip
"úprava: <název>", × ends it): what is said about it then lands on the page.

| | |
|---|---|
| `server/pluginlane.js` | the jobs: queue, rounds, review, accept, git, restart recovery |
| `server/lane/guard.js` | the paths the agent may read and write |
| `server/lane/agent.js` | its tools and the SDK options |
| `server/lane/check.mjs`, `smoke.mjs`, `gate.js` | the gate |
| `client/builds.js` | chip, the pages Vylepšení and Porovnání, the window Nové vylepšení |
| `client/brief.js` | the window with the brief, for both lanes |

Tools `build_feedback { text, plugin? }` and `build_accept { plugin? }` (opens the
confirmation, never accepts). Frame `builds { enabled, builds }`. Routes
`GET /p/self-build/builds`, `POST /p/self-build/builds/:id/<step>`. Job
`idle-candidates` (04:10). kv `builds`; files `<dataDir>/builds/<job>/r<n>` (kept
rounds) and `<dataDir>/builds/archive/` (rejected code).

## Core lane
Kacey 1's whole-app flow.

1. The owner asks for a feature; Kacey calls `app_upgrade_request`
   (title, short, slug, request, bullets, area, platforms, `view` — one of the
   routable views from `ctx.registry.views()` —, up to 3 questions).
2. The page shows the popup (confirm, or questions first) → **Spustit návrh**.
3. A git worktree `KACEY_UPGRADE_DIR/<slug>` on branch `kaceyFeature/<slug>`;
   a Claude Code agent (Agent SDK `query()`, confined to that folder, a Bash
   allow-list) writes a clickable draft; the host commits "revize 1".
4. A second Kacey runs from the worktree on `KACEY_PREVIEW_PORT` (PORT + 10)
   with `KACEY_PREVIEW=1` and copies of klaus.db and kacey.db; the page
   `#upgrade` frames the running app (`/?embed=1`) and the preview
   (`/preview/?embed=1`, proxied through Kacey's origin) side by side.
5. Refine by prompt (revision N), restore the previous revision, view older
   revisions; **Schválit a dokončit** → the agent finishes it for production,
   the version's patch number goes up, `npm test` runs (one fix pass).
6. **Přepnout teď** → merge into the running checkout, then restart through
   the core (`ctx.system.restart`: `KACEY_RESTART_CMD`, or exit(1) under
   systemd with `Restart=always|on-failure`); otherwise ("manual") the
   "applies after restart" banner with its Restart Kacey button.

One job at a time, kept in kv `job` (a restart mid-step: drafting → failed,
refining / finalizing / switching → review). The plugin lane waits while this lane's
agent works.

## Configuration (env, unchanged from Kacey 1)
`KACEY_SELFUPDATE=off` (always off in a preview), `KACEY_UPGRADE_DIR`
(default `<repo>/../kacey-upgrades`), `KACEY_PREVIEW_PORT` (PORT + 10),
`KACEY_UPGRADE_MODEL` (Kacey's model), `KACEY_UPGRADE_EFFORT` (high),
`KACEY_RESTART_CMD`, `KACEY_UNIT` (kacey), `KACEY_UPGRADE_REPO` (tests only).
Read through `ctx.env` (capability `secrets`). No settings.

## Routes (frozen Kacey 1 paths, also under `/p/self-build/…`)
| | |
|---|---|
| `GET /api/upgrade` | `{ enabled, job, last }` |
| `POST /api/upgrade/start` `{ answers, note }` · `cancel` · `refine { text }` · `restore` · `rev { n }` · `approve` · `discard { keep }` · `switch` | `{ ok, …snapshot }`; 404 when off, 409 in a wrong stage, 400 on a bad body |
| `/preview/*` | the branch's preview through Kacey's origin (frameproxy shim); 503 page "Náhled ještě neběží." |
| `/preview/ws` | WebSocket — server.js SHIM → `selfbuild.v1.previewUpgrade` |

## Tool
`app_upgrade_request` (MCP server `self-build`; Kacey 1 `mcp__kacey-app__app_upgrade_request`
is aliased by the host). The Controller's Kacey 1 switch, if OFF, is carried
over to the host's deny list by the legacy import.

## WebSocket
`/preview/ws` (the preview's own socket) — `ctx.ws.upgrade('/preview/')`; a
socket is refused (destroyed) while self-build is switched off by config.

## Frames / events
- frame `upgrade` `{ enabled, job, last, switching? }` — every change of the job.
- subscribes `plugin.enabled` / `plugin.disabled` (re-defines the tool's view enum).

## Service `selfbuild.v1`
```js
snapshot() -> { enabled, job, last }
sessionsWithUpgrade() -> string[]          // chats that asked for an improvement
```

## Surfaces
- header chip `job` — the core job; header chip `build` — the plugin builds
- overlay `dialogs` — the toasts, the switch screen
- view `builds` — Vylepšení; view `compare` — a plugin's two versions; view `upgrade` — the whole app's (the last two have no nav entry)
- history: `ctx.history.tags` → "vylepšení"

## Data
No tables. kv `job`, `last`, `sessions` (imported once from Kacey 1 kacey_kv
`upgrade.job` / `upgrade.last` / `upgrade.sessions`). On disk: the worktrees
and `.preview/` state under `KACEY_UPGRADE_DIR`.
