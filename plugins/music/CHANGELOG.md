# music — changelog

## 1.0.2 — 2026-12-22

- The header player's "Otevřít" is no longer cut off (`.mini__play` grows with its label).

## 1.0.1

- The block `music.now` is composed from `k.ui` (card, button); no visible change, its
  title is now a heading.

## 1.0.0 — ported from KC 1.0.23

- The header mini player, the vinyl visual over the kiosk page and the ducker
  move out of the monolith into this plugin (see PORTED.md).
- nowplayingd's status feed is read once by the server and handed to pages as
  `music.status` frames; the controls and the turntable sprite go through
  `/p/music/…` instead of each browser talking to `:8081`.
- New: the "Hraje" layout block; music.v1 lets other plugins duck the music by name.
- `POST /api/screen/vinyl` (frozen) is served by the plugin.
