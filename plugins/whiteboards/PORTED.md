# whiteboards — ported from Kacey 1 (KC 1.0.23)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `whiteboard.js` (module globals, WHITEBOARD_DIR, `onEvent`) | `server/boards.js` (`createBoards({ db, filesDir, emit })`, one instance per start; same normalise / describe / applyOps / auto-placement / saveFile / seedSamples) |
| server.js `/api/whiteboards*`, `/api/whiteboard-files`, `express.static('/whiteboard-files')`, `whiteboard.onEvent` broadcast | `server/index.js`: `ctx.routes` on the legacy prefixes `/api/whiteboards`, `/api/whiteboard-files`, `/whiteboard-files` and under `/p/whiteboards/` (`boards…`, `files`, `files/<file>`); `ctx.frames.broadcast` `whiteboard`; files served with `sendFile` + CSP sandbox + nosniff (30 d, immutable) |
| server.js `pageBoardOf`, `boardNote` + core/session.js `boardNote` option, `pageBoard`, `board` turn getter; client `state.pageBoard` sent as `user_message.board` | client `k.turnContext` → `{ id, view, selected }` as `uiContext.whiteboards`; server `ctx.turn.context` (the same sentence); tools read `turn.uiContext.whiteboards` (`server/tools.js pageBoardOf`) |
| server.js PREVIEW `whiteboard.seedSamples()` | `ctx.previewSeed` (candidates) and `config.PREVIEW` at start |
| app-tools.js `app_whiteboard_read/_edit/_manage`, APP_TOOL_NAMES, instructions, `bindGalleryService`/`galleryPhoto` shim | `server/tools.js` via `ctx.tools.define` (same names, schemas, answers; MCP server `whiteboards`, aliases from `mcp__kacey-app__…`); image items through `gallery.v1` (`enhances`) |
| db.js `kacey_whiteboard` | `migrations/001_init.sql` (`p_whiteboards_board`, same columns) + `002_legacy.js` (INSERT OR IGNORE from klaus.db, deleted rows too) |
| config.js `WHITEBOARD_DIR` | removed; `KACEY_WHITEBOARD_DIR` read via `ctx.env` (capability `secrets`) |
| `public/js/core/board.js` (+ kit re-export `board`) | `shared/board.js` (kit export removed — no other user) |
| `public/js/views/whiteboard.js`, `public/js/views/boards.js` | `client/whiteboard.js`, `client/boards.js` (kit imports only; `k.on('whiteboard')`, chat card renderer, `k.nav.badge`, `k.alive()` guards, disposers) |
| index.html `data-view="boards"` / `data-view="board"` sections | `client/boards.html`, `client/board.html` |
| index.html sidenav "Whiteboardy" + `navBadgeBoards`, Víc row + `moreBoardsMeta` | generated from the manifest (nav order 45) with `k.nav.badge` |
| styles.css whiteboard block (2026-10-20, ~320 lines) | `client/view.css` (identical rules) + `.wbchat` / `.wb-recent` |
| protocol.js `case 'whiteboard'` → bus | default branch → plugin layer (`k.on` + chat card) |
| router.js VIEWS / LABELS / TITLES `boards`, `board` | registered by the plugin views |
| app.js `initWhiteboard()`, `initBoards()` | `client/index.js` |
| persona/core.md + kacey.md "Whiteboardy" | `persona.md` (verbatim) |
| test/whiteboard.mjs (+ package.json `test:whiteboard`) | `test/whiteboard.mjs` (same 24 cases on createBoards / toolDefs) + `test/plugin.mjs` (PluginHost, 14 cases) |

New: `whiteboards.v1` (server: list/get/create/describe/edit; client: open/create/current),
local event `whiteboards.changed`, block `whiteboards.recent`, `/p/whiteboards/…` routes.

## Decisions

- **Files stay where Kacey 1 put them.** Live plugin: `KACEY_WHITEBOARD_DIR`,
  else `<repo>/data/whiteboard` when it exists, else `data/plugins/whiteboards/`.
  `health()` reports the folder. Same choice as the gallery.
- **Deleted boards are imported too**, so a board deleted just before the
  upgrade can still be put back within its week; the 7-day purge applies as before.
- **board.js left the kit** (`kit.board` removed, SKELETON-API §5.2 "v2.0
  change"): the whiteboards plugin was its only user; it now lives in `shared/`.
- **boardNote removed from core/session.js** (no shim needed): the plugin's
  `ctx.turn.context` line replaces it, and the browser no longer sends `user_message.board`.
- **`.gchat` base rules and `--wb-bg` / `--wb-dot` stay in styles.css**: the
  gallery plugin's chat cards use `.gchat`, the stickies use the whiteboard
  palette. `.msg--gallery` (no user left) was deleted. The chat card of a board
  edit renders through the skeleton's chat-card sink (`li.msg--card > .wbchat`).
- The MCP instructions sentence "Když pán chce něco ujasnit… rozlož je na
  whiteboard" moved from the kacey-app instructions into the plugin's.
- i18n tool status lines (`Prohlížím whiteboard…` etc.) stay in core i18n.js,
  as the gallery did.

## Verification (2026-11-11)

- `node --check` on every changed JS file; `npm test`: `core/test/run-all.mjs`
  35/35 (incl. `plugins/whiteboards/test/plugin.mjs` 14 and `whiteboard.mjs`
  24, `core/test/session-turns.mjs` 13); wake / night / notify / upgrade /
  stickies / web / stt / voicevolume pass; `test/storage.mjs` still fails only
  at its Windows cleanup (EPERM, known, storage port).
- Smoke boot on :18318 with temp DBs; temp klaus.db had `kacey_whiteboard`
  (c9904b6 SCHEMA) + one row → log "Kacey 1: převzato 1 whiteboardů";
  `/api/plugins` all 7 running, no error; `GET /api/whiteboards` lists the
  imported board; `/p/whiteboards/boards` 200; `POST /api/whiteboard-files`
  saved and `/whiteboard-files/<file>` 200; stale `PUT` → 409;
  `/plugins/whiteboards/client/index.js` (+ html/css/js, shared) 200; `/api/app`
  200; old `/js/core/board.js` 404. Static crawl of the browser's module graph
  (shell + every enabled plugin client, 90 modules): all 200, every named import exists.
- Browser pane: `#boards` shows the imported board with badge 1; clicking it
  opens `#board` full window with its card (no new console errors; the
  remaining ones are lightsd / nowplayingd / calendar sources absent in the temp setup).

## Open items

- Not checked on kaceybody; the full board editor (drag, arrows, drop files,
  Kacey's line) was only opened, not exercised, in a browser.
- `plugins/gallery/client/view.css` header comment still says `.msg--gallery`
  stays in styles.css (stale; gallery folder not edited by this port).
- Block `whiteboards.recent` is not placed in any default layout.
- DESIGN.md: whiteboard screens remain `[design: pending]` (never through Claude Design).
