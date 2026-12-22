# notifications — Oznámení z telefonu

Server side of the Android relay: the APK posts a copy of every phone
notification to the frozen `POST /api/notify`; rows are stored deduplicated
(one row per message of a MessagingStyle notification), login codes and
secret notifications are `local_only` (shown, never given to any model).

## Routes (Kacey 1 paths, unchanged)

- `POST /api/notify` `{ device?, items?: [...], removed?: [...] }` -> `{ ok, stored, duplicate, removed, alerts: [{ id, title, text }] }` (FROZEN; `alerts` since Kacey 1.0.24, the phone rings for them)
- `GET /api/notifications?package&kind&unread&since&before&limit` -> `{ notifications, unread }`
- `GET /api/notifications/apps?since` -> `{ apps, unread }`
- `GET /api/notifications/threads?package&limit` -> `{ package, threads }`
- `GET /api/notifications/thread?package&conversation&limit` -> `{ package, conversation, messages }`
- `POST /api/notifications/read` `{ ids? | package? conversation? | all?, origin? }` -> `{ ok, changed, unread }`
- `POST /api/notifications/summary` `{ scope: 'all'|'dm', force? }` -> `{ ok, scope, count, text, generated_at, cached }`

- `GET /api/watchers` -> `{ watchers, apps }`; `POST` `{ who, app }`; `PATCH /api/watchers/:id` `{ active }`; `DELETE /api/watchers/:id` -> `{ ok, watcher?, watchers }`

## Hlídač zpráv (server/watch.js, client/watch.js)

A watcher is a name and an app (or any). The first matching message fires it and ends it; the row
stays a day. In a known messenger only a `message` row counts, the owner's own replies never fire,
a `local_only` row fires without its text. Frames: `watchers { watchers }`, `watch_hit { watcher }`,
`watch_ask { who, app }` (to the page that asked). Tool `app_watch`: `add | list | pause | resume | remove`.

## Service `notifications.v1` (server)

- `INSTAGRAM` — 'com.instagram.android'
- `ingest(body) -> { fresh, duplicate, removed }` (also broadcasts/emits)
- `list({ package?, kind?, unread?, since?, before?, limit? }) -> [row]`
- `apps({ since? }) -> [{ package, app, total, unread, messages, last_at }]`
- `threads(pkg?, { limit? }) -> [{ conversation, group, total, unread, last_at, last }]`
- `thread(pkg, conversation, { limit? }) -> [row]` (oldest first)
- `unreadCounts() -> { all, dm }`
- `markRead({ ids? | package?, conversation? | all? }, { origin? }) -> changed`
- `summary({ scope?, force?, runner? }) -> Promise<{ scope, count, text, generated_at, cached }>`
- `describe(row) -> string` — the model's line; local_only rows without their text
- `purgeOld(at?) -> deleted` (at most once an hour)

## Client service `notifications.v1`

`unread() -> { all, dm } | null`, `refresh() -> Promise`, `onChange(fn) -> off`.

## Frames / events

- frame `notifications` `{ fresh: [{ id, package, app, kind, conversation, sender, posted_at, sensitive }], removed, unread }`
- event `notifications.changed` `{ fresh, removed, unread, origin }` (local)

## Settings

- `keepDays` (integer, 30) — retention in days.

## Tool

`app_notifications` — `action: unread | apps | dm | mark_read`, `conversation?`, `app_package?`, `limit?`.
