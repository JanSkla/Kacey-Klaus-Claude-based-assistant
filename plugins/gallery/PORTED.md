# gallery — ported from Kacey 1 (KC 1.0.23)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `gallery.js` (module with globals, GALLERY_DIR, own SDK `query()` describer) | `server/gallery.js` (`createGallery({ db, dir, readDirs, embedder, describe, onEvent, filesUrl })`, one instance per start) + `server/describe.js` (`ctx.llm.run({ images, maxTurns: 1, effort: 'low', mcp: 'none' })`) |
| `vectors.js` (EMBED_URL / EMBED_MODEL from config at import) | `server/vectors.js` (`createEmbedder(() => ({ url, model }))`, read per call from the settings `embedUrl` / `embedModel`, else env `KACEY_EMBED_URL` / `KACEY_EMBED_MODEL`) |
| `gallery-samples.js` + server.js PREVIEW branch | `server/samples.js` via `ctx.previewSeed` (candidates) and `config.PREVIEW` at start |
| server.js `/api/gallery*`, `/gallery-files`, `gallery.onEvent` broadcast, `resumeInterrupted()` at start | `server/index.js` (`ctx.routes` on the legacy prefixes `/api/gallery`, `/gallery-files` and under `/p/gallery/`; `ctx.frames.broadcast` `gallery`; resume at plugin start) |
| app-tools.js `app_gallery_save`, `app_gallery_search`, APP_TOOL_NAMES, server instructions | `ctx.tools.define` (same names, schemas, answers; MCP server `gallery`, aliases from `mcp__kacey-app__…`); the save reads `turn.images` |
| db.js `kacey_photo` | `migrations/001_init.sql` (`p_gallery_photo`, same columns) + `002_legacy.js` (INSERT OR IGNORE from klaus.db) |
| config.js `GALLERY_DIR`, `EMBED_URL`, `EMBED_MODEL` | removed; `KACEY_GALLERY_DIR` read via `ctx.env` (capability `secrets`) |
| `public/js/views/gallery.js` | `client/gallery.js` (kit imports only; `k.on('gallery')`, chat card renderer, `k.nav.badge`, `kit.composer` for "Zeptat se Kacey") |
| index.html `data-view="gallery"` section | `client/view.html` |
| index.html `#galSheet`, `#galCamera` | `client/sheets.html`, appended to `<body>` by `client/index.js` |
| index.html sidenav "Galerie" + `navBadgeGallery`, Víc row + `moreGalleryMeta` | generated from the manifest (nav order 40) with `k.nav.badge` |
| styles.css gallery rules | `client/view.css` (shared pieces stay, see below) |
| protocol.js `case 'gallery'` → bus | default branch → `dispatchFrame` → `k.on` + chat card |
| router.js VIEWS / LABELS / TITLES `gallery` | registered by the plugin view |
| app.js `initGallery()` | `client/index.js` |
| persona/core.md + kacey.md "Galerie fotek" | `persona.md` |
| test/gallery.mjs (+ package.json `test:gallery`) | `test/gallery.mjs` (same cases on createGallery) + `test/plugin.mjs` (PluginHost) |

New: `gallery.v1` (server + client), event `gallery.changed` (local), block
`gallery.recent`, `?limit=` on the list, `GET /p/gallery/photos/:id`.

## Decisions

- **Files stay where Kacey 1 put them.** Live plugin: `KACEY_GALLERY_DIR`, else
  `<repo>/data/gallery` when it exists, else `data/plugins/gallery/`. Moving
  gigabytes of photos in a migration was not worth the risk; `health()` reports
  the folder. A candidate writes to its own folder, reads the live one, never
  deletes there.
- **Vectors stay inside the plugin** (DECISIONS listed a core vector service;
  only the gallery uses it, so it is `server/vectors.js` here). Promote it to
  core when a second user appears.
- **The describer uses the core LLM service** with images (v2.0 addition to
  `core/llm.js`, made by the first cut-off attempt of this port and kept): same
  model, no tools, no MCP, built-ins disallowed — what Kacey 1's own query asked
  for. A candidate never calls the model (photo ends `failed` with retry).
- **Client requests use `/p/gallery/…`** (k.api); the Kacey 1 `/api/gallery…`
  paths still answer for anything else (Android, old tabs).
- **Chat cards** go through the skeleton's chat-card sink (`li.msg--card`);
  Kacey 1 drew `li.msg--notice.msg--gallery`. Visual difference is tagged
  `[design: pending]`. Cards are not replayed in a resumed history (Kacey 1
  did not either; the server does not store plugin frames yet).
- Shared CSS (`.galempty`, `.galdrop`, `.galacts`, `.chip__count`,
  `.msg--gallery`, base `.gchat`) stays in public/styles.css: the Úložiště and
  the whiteboards use them.
- The nav entry now sits after the static "Další" items (generated entries are
  placed before Pluginy). Generated smaller entries got a badge span (generic
  shell change) so the photo count shows again.
- Capabilities: `db`, `files`, `llm`, `secrets` (env `KACEY_GALLERY_DIR` /
  embed env), `net` (the optional embed service). Side effects `llm`, `external`.

## Verification

- `node --check` on every changed JS file.
- `npm test`: core/test/run-all.mjs 32/33 in the first full run — the one
  failure was `plugins/tasks/test/tasktags.mjs` "falls back to the guess"
  (flaky ordering of `tasks.at(-1)`, passed 4/4 on re-runs, unrelated); all
  gallery (23 + 12), core (incl. new `sidenav-badges`, `kit-composer`,
  `session-llm-runner` with images) green. Legacy chains: wake, night, notify,
  upgrade, whiteboard (23), stickies, web, stt, voicevolume green; storage has
  its known Windows EPERM cleanup failure (pre-existing).
- Smoke boot on :18315 with temp KLAUS_DB holding a Kacey 1 `kacey_photo` row
  and a temp `KACEY_GALLERY_DIR`: log "Kacey 1: převzato 1 fotek z kacey_photo";
  `/api/plugins` all six plugins `running`; 200 for `/api/gallery`,
  `/p/gallery/photos`, `/gallery-files/pold1.png`, `/p/gallery/files/pold1.png`,
  `/plugins/gallery/client/{index.js,gallery.js,view.html,view.css,sheets.html}`,
  `/api/app`, `/js/sdk/kit.js`, `/js/ui/sidenav.js`, `/js/net/protocol.js`,
  `/js/ui/router.js`, `/app.js`, `/index.html`.
- Static import check: every name the plugin client imports from
  `/js/sdk/kit.js` and `./gallery.js` is exported there.

## Open items

- Not opened in a browser (grid, sheets, camera, drag-and-drop, chat cards,
  block) and not checked on kaceybody; no real model description was run.
- SHIM until whiteboards cutover: `app-tools.js` `bindGalleryService` /
  `galleryPhoto` (bound in server.js) for `app_whiteboard_edit` image items.
- `.msg--gallery` / base `.gchat` remain in styles.css for the whiteboards.
- History replay of gallery chat cards needs the server to store plugin frames.
- `plugins/tasks/test/tasktags.mjs` is flaky on the order of same-millisecond
  tasks (tasks plugin, not touched here).
