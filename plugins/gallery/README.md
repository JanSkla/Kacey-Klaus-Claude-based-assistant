# gallery — Galerie fotek

Photos kept on kaceybody: taken or uploaded on the Galerie screen, dropped onto
the grid, or saved from the chat ("ulož mi tuto fotku"). Kacey writes every
photo's title, caption, shown tags and hidden keywords (the owner never edits
them); the search ranks by meaning (vectors) with a nudge for a matching tag.

## Where the files are

- Rows: kacey.db `p_gallery_photo` (imported once from Kacey 1's `kacey_photo`
  in klaus.db by `migrations/002_legacy.js`).
- Files: `KACEY_GALLERY_DIR` when set; else Kacey 1's `<repo>/data/gallery`
  when that folder exists (the port does not move files); else the plugin's
  data folder `data/plugins/gallery/`. A candidate (`gallery@candidate`) writes
  into its own data folder, reads the live folder too, and never deletes there.
  `health()` says which folder is used.

## HTTP

| Route | Kacey 1 path (kept) | |
|---|---|---|
| `GET /p/gallery/photos?q=&tag=&limit=` | `GET /api/gallery` | `{ ok, photos, tags, total, describing, index }` |
| `POST /p/gallery/photos` | `POST /api/gallery` | body `{ image, thumb?, small?, name?, width?, height?, taken_at? }` (base64 `{ media_type, data }`, 40 MB JSON) → `{ ok, photo }` |
| `GET /p/gallery/photos/:id` | — | `{ ok, photo }` / 404 |
| `POST /p/gallery/photos/:id/retry` | `POST /api/gallery/:id/retry` | describe again |
| `DELETE /p/gallery/photos/:id` | `DELETE /api/gallery/:id` | `{ ok, deleted }` / 404 |
| `GET /p/gallery/files/<file>` | `GET /gallery-files/<file>` | the image (30 days, immutable) |

## Kacey's tools

- `app_gallery_save { image?: 1–4, title, caption, tags[], keywords[]? }` — the
  picture is the turn's (`turn.images`, the last user message that had any);
  Kacey's own words make the photo `ready` at once; the chat gets a
  `gallery` frame `{ event: 'saved_chat', photo }`.
- `app_gallery_search { query, tag?, limit? }` — ranked by meaning; the chat
  gets `{ event: 'hits', query, tag, photos }`.

Both were `mcp__kacey-app__…` in Kacey 1 (history replay maps the names).

## Service `gallery.v1` (server)

```js
const g = ctx.services.use('gallery.v1');
g.get(id)                 // -> photo | null  { id, url, thumb_url, title, caption, tags, status, error, source,
                          //                    name, media_type, bytes, width, height, taken_at, created_at }
await g.list({ q?, tag?, limit? })   // -> { photos, tags: [{ name, count }], total, describing, index }
await g.save({ image, thumb?, small?, name?, width?, height?, taken_at?, source?: 'gallery'|'chat', meta? })  // -> photo
g.count()                 // -> number of photos
g.file(id)                // -> { path, media_type, name, bytes } | null  (the original on this machine)
g.describeForModel(photo) // -> one line as Kacey reads a search hit
g.types()                 // -> { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
```
The whiteboards look up image items by photo id with `get(id)` (Kacey 1 code
reaches it through a shim in app-tools.js until the whiteboards cutover).

## Client service `gallery.v1` (k.use / useService)

`open(id)`, `search(q, tag)`, `upload(files)`, `shoot()`, `snapshot()` →
`{ photos, total, describing, loaded, stale, filtered }`.

## Frames and events

- WS frame `gallery` `{ event: 'added'|'ready'|'failed'|'removed', photo }` —
  every change, so an open grid fills in; `saved_chat` / `hits` are sent to the
  asking chat only and drawn as chat cards (not in a resumed history: Kacey 1 did
  not keep them either).
- Event `gallery.changed` `{ event, id }` (local, server side).

## Settings (synced)

- `embedUrl` — an Ollama-compatible `/api/embed` base URL; empty = env
  `KACEY_EMBED_URL`, else the built-in hashed 512-d vectors.
- `embedModel` — empty = env `KACEY_EMBED_MODEL`, else `nomic-embed-text`.

Both are read on every embed: a change applies without a restart (old vectors
are re-embedded on the next search).

## Surfaces

View `gallery` (Galerie, nav order 40, badge = photo count), the photo sheet
`#galSheet` and the camera sheet `#galCamera` (client/sheets.html, on `<body>`),
chat card `gallery`, block `gallery.recent` (Nejnovější fotky).

## Side effects

`llm` (a description is one model call with the picture: `ctx.llm.run({ images,
maxTurns: 1, effort: 'low', mcp: 'none' })`; a candidate never calls the model)
and `external` (the optional embedding service). In a preview (`KACEY_PREVIEW`
or a candidate) an empty gallery gets eight painted sample photos.
