# notifications — ported from Kacey 1 (KC 1.0.23)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| notifications.js (schema/classify/dedupe/ingest/markRead/purge/list/apps/threads/thread/unreadCounts/describe/summarize) | server/store.js (`makeStore({ db, kv, keepDays })`, pure helpers unchanged) — legacy file deleted |
| server.js POST /api/notify (FROZEN), GET /api/notifications, /apps, /threads, /thread, POST /read, /summary | server/index.js on `ctx.routes`, manifest routes `/api/notify`, `/api/notifications` — same paths, queries, JSON |
| server.js `broadcast({ type: 'notifications', … })` | `ctx.frames.broadcast` (frame declared) + event `notifications.changed` |
| server.js summaryRunner = dream.js makeSdkRunner | `ctx.llm.run({ system, prompt, mcp: 'none' })` (capability `llm`); in-flight sharing kept |
| app-tools.js app_notifications (+ APP_TOOLS / APP_TOOL_NAMES / instructions line) | server/tool.js via `ctx.tools.define`, same name/schema/texts; instructions via `ctx.tools.instructions` |
| db.js kacey_notification (+3 indexes) | migrations/001_init.sql → p_notifications_item (same columns/indexes); klaus.db untouched |
| kacey_notification rows | migrations/002_legacy.js — INSERT OR IGNORE of every column (read/removed/sensitivity kept) |
| kacey_kv notify.summary.{all,dm} | plugin kv summary.{all,dm} — not imported (a cache; first request rebuilds it) |
| config.js NOTIFY_KEEP_DAYS (env KACEY_NOTIFY_KEEP_DAYS) | setting `keepDays` (integer, default 30) — legacy constant deleted |
| test/notifications.mjs (+ package.json test:notify) | test/plugin.mjs through the real PluginHost — legacy test deleted |
| (no client) | client/index.js — client service notifications.v1 (unread counts from the frame) |
| (no persona section) | persona.md (new, short) |

## Decisions

- local_only rows never reach a model: the only model paths (tool output and the summary prompt) go through `describe()`, which blanks them; the frame carries `sensitive` but no text. Tested.
- The env override KACEY_NOTIFY_KEEP_DAYS is dropped in favour of the plugin setting (reading env needs the `secrets` capability; a setting is visible in Pluginy).
- The summary error answer is now the raw error message (Kacey 1 ran it through core/session.js explainError, which plugins do not import).
- POST /api/notifications/read accepts an optional `origin`, passed on the `notifications.changed` event (echo-skip for a future screen).
- ready.features still lists `notifications` (server.js) — the flag means "the server has the relay", which the plugin provides.
- A candidate never spends a model call on a summary.
- No view/block/chip: the screens are out of scope (DECISIONS.md).

## Verification

- `node --check` on all changed JS; `npm test` green (run-all 43/43 incl. plugins/notifications/test/plugin.mjs 19/19; legacy suites green).
- Smoke boot on :18330 with temp DBs and a temp KLAUS_DB holding Kacey 1's kacey_notification + 1 row: log "z Kacey 1 převzato 1 z 1 řádků"; /api/plugins → notifications running, no error; GET /api/notifications/apps returned the imported row; POST /api/notify → `{ ok: true, stored: 1, … }`; GET /plugins/notifications/client/index.js 200; GET /api/app 200; GET / 200.
- The client entry imports nothing (no kit names to check).

## Open items

- Oznámení / DMs screens and a sidenav badge (design first; docs/design-brief-notifications.md) — use client service notifications.v1.

## KC 1.0.24 — hlídač zpráv (2026-12-22)

| Kacey 1.0.24 | Kacey 2 |
|---|---|
| watchers.js, kacey_watcher | server/watch.js, migrations/003_watch.sql, 004_watch_legacy.js (rows as they were; the draft's kv entry `notify.watchers` is not read, 1.0.24 had already moved it) |
| server.js /api/watchers*, `alerts` in /api/notify, frames | server/index.js |
| app-tools.js makeWatch | server/tool.js defineWatchTool (`turn.send`) |
| public/js/ui/watchers.js, index.html, styles.css, chime.js playWatchChime | client/watch.js, watch.html, watch-sheet.html, watch.css |
| persona/kacey.md "Hlídač zpráv" | persona.md |
| test/watchers.mjs | test/watch.mjs |
| android NotificationRelay.kt, Watch.kt | taken over (one comment changed) |
