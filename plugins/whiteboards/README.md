# whiteboards — Whiteboardy

Named free-form boards for sorting thoughts: text cards (with an optional
kicker), coloured rectangles (areas: what lies inside belongs to them), gallery
images, dropped documents and arrows between them. The owner edits a board on
the full-window **board** view (pan/zoom dot grid, marquee select, move/resize,
undo, paste, drop files, revision-conflict handling, Kacey's line at the
bottom); the **boards** view is the gallery of boards (tile with a mini
drawing, rename in place, duplicate, two-tap delete with Vrátit). Kacey reads
and edits boards from the chat; her edits flash on an open board and show as a
chat card.

## Where the data is

- Rows: kacey.db `p_whiteboards_board` (`board_id, name, doc JSON, rev,
  deleted_at, created_at, updated_at`), imported once from Kacey 1's
  `kacey_whiteboard` in klaus.db by `migrations/002_legacy.js` (deleted rows
  too, so Vrátit still works within the week).
- Document shape and limits: `shared/board.js` (`normalizeDoc`, colours,
  sizes, geometry) — imported by the server and the client.
- Dropped files: `KACEY_WHITEBOARD_DIR` when set; else Kacey 1's
  `<repo>/data/whiteboard` when it exists (the port moves no files); else
  `data/plugins/whiteboards/`. A candidate writes to its own folder and reads
  the live one too. `health()` says which folder is used.
- Deleted boards are kept 7 days (purged when the list is read).

## HTTP

| Route | Kacey 1 path (kept) | |
|---|---|---|
| `GET /p/whiteboards/boards` | `GET /api/whiteboards` | `{ ok, boards: [summary] }` newest change first |
| `POST /p/whiteboards/boards` | `POST /api/whiteboards` | `{ name?, doc? }` → `{ ok, board }` |
| `GET /p/whiteboards/boards/:id` | `GET /api/whiteboards/:id` | `{ ok, board }` / 404 |
| `PUT /p/whiteboards/boards/:id` | `PUT /api/whiteboards/:id` | `{ doc, rev, origin? }` → `{ ok, board }`; stale `rev` → **409** `{ conflict: true, board }` |
| `PATCH /p/whiteboards/boards/:id` | `PATCH /api/whiteboards/:id` | `{ name }` rename (keeps "upraveno") |
| `POST /p/whiteboards/boards/:id/duplicate` | `POST /api/whiteboards/:id/duplicate` | `{ name? }` |
| `DELETE /p/whiteboards/boards/:id` | `DELETE /api/whiteboards/:id` | soft delete |
| `POST /p/whiteboards/boards/:id/restore` | `POST /api/whiteboards/:id/restore` | Vrátit |
| `POST /p/whiteboards/files` | `POST /api/whiteboard-files` | `{ name, type, data (base64) }` (40 MB JSON) → `{ ok, file: { name, type, bytes, url, excerpt? } }` |
| `GET /p/whiteboards/files/<file>` | `GET /whiteboard-files/<file>` | 30 days immutable, `Content-Security-Policy: sandbox`, `nosniff` |

## Frames and events

- WS frame `whiteboard` (broadcast): `{ event: 'created' | 'changed' |
  'renamed' | 'removed' | 'restored', board?, summary?, origin?, by? }` — the
  saving page skips its own `changed` echo by `origin`.
- WS frame `whiteboard` to the asking chat only (`turn.send`):
  `{ event: 'edited_chat', board, counts }` (the chat card) and
  `{ event: 'open', id }` (open that board on this page).
- Server event `whiteboards.changed { event, id }` (local, not forwarded).

## Kacey's tools (MCP server `whiteboards`)

`app_whiteboard_read { board? }`, `app_whiteboard_edit { board?, ops[] }`
(add / update / delete / connect / disconnect / tidy / clear),
`app_whiteboard_manage { action: list | create | duplicate | rename | delete |
open, board?, name? }` — same names, schemas and answers as Kacey 1. No
`board` = the board the owner has open: the client's `k.turnContext` sends
`{ id, view, selected }` as `uiContext.whiteboards`; `ctx.turn.context` adds
the "open board" sentence to the turn note (Kacey 1 `boardNote`). Legacy
transcript names `mcp__kacey-app__app_whiteboard_*` are aliased.

## Services

### Server `whiteboards.v1`
```js
list()                  // -> [{ id, name, rev, counts: { items, links, … }, preview, created_at, updated_at }]
get(ref)                // id or name -> { id, name, rev, doc, … } | null
create({ name?, doc? }) // -> board
describe(ref)           // -> the board in words (what app_whiteboard_read says) | null
edit(ref, ops)          // -> { board, done, errors, changes, counts }  (ops as app_whiteboard_edit)
```

### Used: `gallery.v1` (enhances)
Image items look the photo up with `gallery.v1.get(id)` → `{ url, title,
width, height }`. Without the gallery plugin an image op fails with a message;
everything else works.

### Client `whiteboards.v1` (`k.use('whiteboards.v1')`)
`open(id)`, `create()`, `current()` (id of the board on screen or null).

## Client surfaces

- view `boards` (Whiteboardy, nav order 45, badge = number of boards)
- view `board` (full window: hides the header, sidebar and tab bar)
- chat card for `whiteboard` / `edited_chat`
- block `whiteboards.recent` (four newest boards as drawings, Nový whiteboard, Všechny)

## Settings

None.

## Preview

`ctx.previewSeed` and `config.PREVIEW` seed two sample boards when there are none.
