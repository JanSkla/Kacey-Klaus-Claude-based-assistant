# Changelog — notifications

## 1.1.4 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.1.3 — 2026-12-23

- Nový vzhled Signál: stránka a okna ve společném rozložení.

## 1.1.2 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.1.1 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.1.0 — 2026-12-22

- Hlídač zpráv (Kacey 1.0.24): "dej vědět, až mi napíše Petr na Instagramu". Screen `watch`, the
  dialog Hlídat zprávy, tool `app_watch`, routes `/api/watchers`, frames `watchers` / `watch_hit` /
  `watch_ask`; `POST /api/notify` answers `alerts` for the phone. Kacey 1's watchers are imported.

## 1.0.0

- Ported from KC 1.0.23 (notifications.js, server.js /api/notify + /api/notifications*,
  app-tools.js app_notifications). Same routes, JSON, tool name/schema/texts, frame.
- Table p_notifications_item (was kacey_notification); Kacey 1 rows imported once.
- Retention is the server setting keepDays (was env KACEY_NOTIFY_KEEP_DAYS).
- Summary runs through ctx.llm.run (was dream.js makeSdkRunner); cache in plugin kv.
- New: service notifications.v1, event notifications.changed, client service notifications.v1.
