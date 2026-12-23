# whiteboards — changelog

## 1.0.8 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.7 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.6 — 2026-12-23

- Nový vzhled Signál: stránka a okna ve společném rozložení.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.3 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.2 — 2026-11-12

- The block `whiteboards.recent` and the chat card of an edited board are composed from
  `k.ui` (card, chatCard); no visible change. Three CSS rules that repeated the shared
  card are gone.

## 1.0.1 — 2026-11-12

The board's menu names the core settings view **Nastavení** (was Controller, KC 2.0.0).

## 1.0.0 — 2026-11-11

Ported from Kacey 1 (KC 1.0.23): the full-window board editor (pan/zoom dot
grid, text cards with kickers, coloured rectangles as areas, gallery images,
dropped documents, arrows to objects or to empty space, marquee select,
move/resize, undo/redo, paste, revision-conflict handling, offline save retry,
Kacey's line at the bottom), the Whiteboardy gallery (tiles with a mini
drawing, rename in place, duplicate, two-tap delete with Vrátit), the chat card
of Kacey's board edit, Kacey's `app_whiteboard_read`, `app_whiteboard_edit`,
`app_whiteboard_manage`, and the preview samples.
Kacey 1 paths keep working: `/api/whiteboards…`, `/api/whiteboard-files`,
`/whiteboard-files/<file>`.
New: routes under `/p/whiteboards/` (`boards…`, `files`, `files/<file>`),
service `whiteboards.v1` (server and client), local event
`whiteboards.changed`, block **Whiteboardy** (`whiteboards.recent`). The open
board reaches Kacey through the plugin's turn context instead of the core's
`boardNote`. Rows imported from klaus.db (`kacey_whiteboard`) by
`migrations/002_legacy.js`; the files stay in Kacey 1's folder.
