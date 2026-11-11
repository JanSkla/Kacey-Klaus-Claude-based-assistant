# Changelog — notifications

## 1.0.0

- Ported from KC 1.0.23 (notifications.js, server.js /api/notify + /api/notifications*,
  app-tools.js app_notifications). Same routes, JSON, tool name/schema/texts, frame.
- Table p_notifications_item (was kacey_notification); Kacey 1 rows imported once.
- Retention is the server setting keepDays (was env KACEY_NOTIFY_KEEP_DAYS).
- Summary runs through ctx.llm.run (was dream.js makeSdkRunner); cache in plugin kv.
- New: service notifications.v1, event notifications.changed, client service notifications.v1.
