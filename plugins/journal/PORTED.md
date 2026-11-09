# journal — ported from Kacey 1 (KC 1.0.23)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `db.js` SCHEMA `kacey_journal_entry` (+ index) | `migrations/001_init.sql` → `p_journal_entry` (same columns); rows copied once by `migrations/002_legacy.js` (read-only legacy handle, `INSERT OR IGNORE`). klaus.db is not touched; db.js no longer creates the table |
| `appstate.js` `readJournal` / `writeJournal`, section `journal` in `SECTIONS`, `get()`, `setSection()` | `server/store.js` (`list`, `replaceAll`, plus per-entry `get` / `upsert` / `remove` / `add`); `ctx.appSection('journal')` in `server/index.js` serves `GET /api/app` → `journal` and `PUT /api/app/journal` |
| `app-tools.js` `app_journal_add` (tool, `APP_TOOLS`, `APP_TOOL_NAMES`, instructions) | `ctx.tools.define('app_journal_add')` — same name, schema, answers; `app_changed { section: 'journal', undo }` as before |
| `app-tools.js` `app_read` JOURNAL block | `ctx.describe()` (titles only); `app_read` section `journal` reads it from the describe aggregator |
| `public/js/views/journal.js` | `client/journal.js` (imports only the kit; dictation through the kit's `dictation`, side chat through `askAside`) |
| `public/js/views/library.js` | `client/library.js` |
| `public/index.html` journal + library sections, static nav / tab bar / "Víc" entries | `client/view.html`, `client/library.html`; nav generated from the manifest (`journal`: primary, order 30, icon `book`; `library`: order 45) |
| `public/styles.css` JOURNAL section, `.cards` / `.entry*` / `.bubbles`, journal + library phone overrides | `client/view.css` (`.tag` / `.tagstrip` stay in styles.css: the rules screen uses them) |
| `public/app.js` `initJournal(askAside)` / `initLibrary()`, `router.js` VIEWS / LABELS / TITLES | `client/index.js` (`k.view` × 2, `k.block('today')`, `k.provide('notes.v1')`) |
| pure helpers scattered in the two views (title from the first words, word count, excerpt, month note, Markdown export) | `shared/journal.js` (used by server and client) |
| — | `persona.md` (Kacey 1's persona/core.md had no journal section; the tool description's rule — save only when asked — is spelled out) |

## Decisions

- **The legacy section stays the views' write path.** The ported views write
  the whole `journal` section through the kit's store (optimistic patch,
  offline queue, origin echo-skip, undo toast), exactly as Kacey 1. The
  per-entry routes `/p/journal/entries[/:id]` are new and additive.
- **`sensitivity` survives a whole-section write.** Kacey 1 reset every entry
  to `local_only` on each save unless the client sent the field; `replaceAll`
  now keeps the stored value when the client omits it (default `local_only`).
- **local_only never reaches the LLM.** `describe()` (→ `app_read`) gives id,
  time, title and `[rozepsané]` only — as Kacey 1. `notes.v1.get/search`
  return `text` / `excerpt` = `null` for local_only entries unless the caller
  passes `includeLocal: true`. The side chat (KC chat) still sends what the
  owner is writing with his question — that is his explicit act, as in Kacey 1.
- **Service name `notes.v1`** as named in SKELETON-API §3 (journal provides it
  for describe / other plugins).
- **Dictation sink in the kit** (skeleton, generic): `dictation` in
  `/js/sdk/kit.js` wraps voice/recognition.js's sink so a plugin never imports
  shell modules.
- **Block `journal.today`** — the unfinished / last entry, Nový zápis /
  Pokračovat, Knihovna. `design: pending`.
- A pre-SQLite `data/app-state.json` import (appstate.js `importLegacyOnce`)
  no longer writes `doc.journal`; the file is kept as `.migrated`. Every real
  install migrated to SQLite long ago, so the SQLite import covers it.

## Skeleton changes (v2.0 additions, noted in SKELETON-API.md)

- `public/js/sdk/kit.js`: export `dictation { available, setSink, hasSink, start, stop }`.
  Test: `core/test/kit-dictation.mjs`.
- `public/js/ui/sidenav.js`: icon `book`.

## Verification (2026-11-09)

- `node --check` on every changed / new JS file.
- `npm run test:core`: 29/29 (core + plugins, incl. `plugins/journal/test/journal.mjs`
  6 and `plugin.mjs` 8 through the real PluginHost: import, legacy section with
  origin, per-entry routes, tool + undo frame, persona, describe / local_only,
  client files served and server code not, disable / enable, reboot without a
  second import). The legacy suites (wake, night, notify, upgrade, gallery,
  whiteboard, stickies, web, stt, voicevolume) pass.
- Static import check over `public/app.js` and every plugin client entry: 88
  modules, every file exists and every imported name is exported.
- Smoke boot on port 18312 with a temp klaus.db holding `kacey_journal_entry`
  (3 rows, one unfinished, one cloud_safe): log "deník: převzato 3 z 3 zápisů";
  `/api/plugins` → calendar, journal, routine, tasks, weather all `running`,
  no error; `GET /api/app` has `journal.entries` (3, with `sensitivity`);
  `PUT /api/app/journal` replaces and answers `{ ok, section, value }`;
  `GET/PUT/DELETE /p/journal/entries[/:id]` 200, DELETE of a missing id 404;
  `/plugins/journal/client/{index,journal,library}.js`, `shared/journal.js`,
  `view.html`, `library.html`, `view.css`, `/js/sdk/kit.js`, `/app.js`, `/`
  200; `/plugins/journal/server/index.js` and `manifest.json` 404.

## Open items

- Not checked in a browser: the views were moved without visual change, but
  dictation and the phone sheet were only verified statically.
- `test/storage.mjs` ends with `EPERM` on Windows when it removes its temp
  dir (open SQLite handle) after all its assertions ran — an existing problem
  of the storage test, not of this plugin; left for the storage port. It makes
  the chained `npm test` stop there on Windows.
- The views still save the whole journal (last writer wins between two
  devices, as Kacey 1). Moving them to the per-entry routes is a follow-up.
- No UI yet for marking an entry `cloud_safe`.
- Design: `journal.today` block and the `book` icon are `[design: pending]`.
