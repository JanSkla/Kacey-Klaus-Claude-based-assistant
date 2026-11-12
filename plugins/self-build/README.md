# self-build — Vylepšování aplikace

Improving Kacey from the chat. Today this is the **core lane** only
(DECISIONS D9/D13, SKELETON-API §8): Kacey 1's whole-app flow.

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
refining / finalizing / switching → review). **Plugin lane** (a strict agent
writing `plugins/.candidates/<id>/`, the candidate side by side in the live
process, hot accept) is the next step; the manifest already declares
`plugins.manage` for it.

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
- header chip `job` — the job chip + step dropdown
- overlay `dialogs` — the popup, the toasts, the switch screen
- view `upgrade` — the comparison (no nav entry)
- history: `ctx.history.tags` → "vylepšení"

## Data
No tables. kv `job`, `last`, `sessions` (imported once from Kacey 1 kacey_kv
`upgrade.job` / `upgrade.last` / `upgrade.sessions`). On disk: the worktrees
and `.preview/` state under `KACEY_UPGRADE_DIR`.
