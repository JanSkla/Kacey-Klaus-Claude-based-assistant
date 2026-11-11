# storage — port from Kacey 1 (KC 1.0.23)

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| storage.js (module state, `kacey_file`, `STORAGE_DIR`) | `server/store.js` — `createStore({ db, dir, readDirs, emit })` over `ctx.db` (`p_storage_file`) |
| server.js `/api/storage*` (6 routes) | `server/routes.js` on `ctx.routes`, same paths via `manifest.routes: ["/api/storage"]`, also `/p/storage/api/storage…` |
| server.js `storage.onEvent → broadcast` | `server/index.js`: `ctx.frames.broadcast({ type: 'storage', … })` + local event `storage.changed` |
| server.js preview `storage.seedSamples()` | `ctx.previewSeed` (candidates) + `config.PREVIEW` at start |
| app-tools.js `makeStorage` / `makeStorageTools`, `APP_TOOL_NAMES` entry, instructions line | `server/tools.js` (`ctx.tools.define('app_storage')`, same schema/texts); MCP server `storage`, alias `mcp__kacey-app__app_storage` |
| db.js `kacey_file` | `migrations/001_init.sql` (`p_storage_file`), `002_legacy.js` imports the rows once (INSERT OR IGNORE) |
| public/js/views/storage.js | `client/view.js` (`createStorageView(k, section, sheet)`, lookups scoped to its section/sheet) + `client/util.js` + `client/index.js` |
| public/js/core/filekind.js (+ kit re-export) | `shared/filekind.js` (server and client) |
| index.html `data-view="storage"`, `#stView`, sidenav/Víc entries | `client/view.html`, `client/sheet.html`; nav generated from the manifest (order 62, badge `k.nav.badge`) |
| styles.css Úložiště block (2292–end) | `client/view.css` (+ the new `.strecent` block rules) |
| net/protocol.js `case 'storage'` → bus | plugin layer: `k.on('storage')` |
| router.js VIEWS/LABELS/TITLES `storage` | `surfaces.views` |
| persona/core.md + kacey.md "### Úložiště" | `persona.md` |
| test/storage.mjs | `test/storage.mjs` (store + tool on an in-memory db; closes the db before rmSync) + `test/plugin.mjs` (real PluginHost) |
| localStorage `kacey.storage.sort` | device setting `sort` (`kacey.p.storage.sort`), taken over once from the old key |

## Decisions
- **Bytes stay where they are.** server.js passes config.js `STORAGE_DIR` (env
  `KACEY_STORAGE_DIR`, default `<repo>/data/storage`) as `ctx.config.STORAGE_DIR`; the plugin
  writes and purges there. Without it (tests, other installs) it uses `ctx.files` →
  `data/plugins/storage/files`. No copying at the port; `health()` counts rows whose bytes
  are missing. config.js `STORAGE_DIR` stays for that reason.
- A **candidate** writes to its own `ctx.files` folder and only reads the live folder — it never
  deletes or purges the owner's bytes. Its client uses `/p/storage@candidate/api/storage…`.
- `requestTimeout = 0` stays on server.js's listeners (Kacey 1); the upload route also lifts it
  on its own socket's server should a listener still have one, and `req.setTimeout(0)`.
- `res.download` / `res.sendFile` get `dotfiles: 'allow'`: the folder may sit under a dot-folder
  (a worktree `.claude/…`, a test `.tmp`); ids never start with a dot. Kacey 1 would 404 there.
- New daily `purge` job 04:10 (Kacey 1 purged only on list).
- New block `storage.recent` and client service `storage.v1` (`open`, `upload`, `snapshot`);
  server service `storage.v1` (README.md).
- `filekind` is no longer re-exported by the kit (only storage used it) — SKELETON-API §5.2
  "v2.0 change (plugin storage)".
- The i18n tool label "Sahám do úložiště…" (core/i18n.js) stays: it keys on the bare tool name.
- app-tools.js `VIEW_NAMES` (app_upgrade_request) keeps `storage` — the view still exists.

## Verification
- `node --check` on every changed JS file.
- `npm test`: core run-all 39/39 (incl. `plugins/storage/test/storage.mjs` 22 passed,
  `plugins/storage/test/plugin.mjs` 9 passed) and every remaining Kacey 1 suite green.
- Smoke boot `PORT=18324` with temp `KLAUS_DB` built from the c9904b6 db.js SCHEMA (17 legacy
  `kacey_*` tables) + 2 `kacey_file` rows and their bytes in a temp `KACEY_STORAGE_DIR`:
  log "storage: z Kacey 1 převzato 2 řádků kacey_file"; `/api/plugins` → storage running, no
  error (all 9 plugins running); `GET /api/storage` lists both rows with free disk;
  `GET /api/storage/fsmoke01/view` 200 `application/pdf`; raw `POST /api/storage` 200;
  `/p/storage/api/storage` 200; `/plugins/storage/client/{index.js,view.js,util.js,view.html,
  sheet.html,view.css}` and `/plugins/storage/shared/filekind.js` 200; `GET /api/app` 200.
- Static module crawl from `/app.js` + every plugin client entry: 94 modules, all 200, every
  named import exists in its target module.

## Open items
- Not opened in a real browser (layout of the view, náhled, block) and not checked on kaceybody.
- `[design: pending]`: the `.strecent` block is new; the view itself is unchanged.
- Generated nav places Úložiště after Galerie / Whiteboardy in DALŠÍ (Kacey 1 had it first).
