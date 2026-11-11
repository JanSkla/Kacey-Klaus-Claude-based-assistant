# storage — Úložiště

Files moved between the owner's devices: upload anything (up to 4 GB, streamed to
disk, one at a time with real progress, drag-and-drop on a computer), list sorted by
date / name / size with the device it came from, the náhled (pictures, video, sound,
PDF, text, CSV) with ‹ ›, download, multi-select, delete with Vrátit (kept one day).
Kacey lists, writes a text or a chat photo as a file, deletes, restores and opens it
(`app_storage`).

## Data
- `p_storage_file` (kacey.db): `file_id, name, media_type, bytes, device, deleted_at, created_at`.
- Bytes: `config.STORAGE_DIR` (server.js passes Kacey 1's `KACEY_STORAGE_DIR`, default
  `<repo>/data/storage`, so the existing files stay put); without it
  `data/plugins/storage/files/`. A candidate writes to its own folder and only reads the live one.
- Migration `002_legacy.js` imports Kacey 1's `kacey_file` rows (incl. those deleted within the day) once.

## Routes (frozen Kacey 1 paths, also under `/p/storage/`)
| | |
|---|---|
| `GET /api/storage` | `{ ok, files[], total_bytes, free_bytes, max_file_bytes }` (purges first) |
| `POST /api/storage` | raw body = the file; headers `X-File-Name`, `X-File-Type` (URI-encoded), `X-Device`, `X-Origin`; 413 over 4 GB |
| `POST /api/storage/delete` | `{ ids, origin }` → `{ ok, files }`, 404 when none |
| `POST /api/storage/restore` | `{ ids, origin }` → `{ ok, files }`, 404 when none |
| `GET /api/storage/:id/download` | attachment, `CSP: sandbox`, `nosniff` |
| `GET /api/storage/:id/view` | the náhled: only `shared/filekind.js` kinds, inline, ranges; sandboxed except a real PDF |

Uploads need `requestTimeout = 0` on the listeners (server.js sets it; the route lifts it
itself should a listener still have one).

## Frames and events
- WS frame `storage` `{ event: 'added' | 'removed' | 'restored', file | ids | files, origin }`
  to every page (the writing page skips its own `origin`); `{ event: 'open', id }` to the
  chat that asked (app_storage open).
- Server event `storage.changed` (local) with the same payload.

## Service `storage.v1`
- `list() -> { files, total_bytes, free_bytes, max_file_bytes }`
- `totals() -> { count, total_bytes }`
- `get(id) -> file | null`, `find(ref) -> file | null` (id, exact name or words of the name)
- `pathOf(id) -> string | null`
- `write({ name, type?, data: Buffer|string, device? = 'kacey', origin? }) -> file`
- `remove(ids, { origin? }) -> file[]`, `restore(ids, { origin? }) -> file[]` (throws when none)
- `maxFileBytes() -> number`

A file is `{ id, name, type, bytes, device: 'desktop'|'phone'|'kacey', created_at }`.

Client service (`k.use('storage.v1')`): `open(id?)`, `upload()`, `snapshot()`.

## Settings
- `sort` (device scope, localStorage `kacey.p.storage.sort`): `new` · `name` · `size`
  (taken over once from Kacey 1's `kacey.storage.sort`).

## Surfaces
- view `storage` (Úložiště, nav order 62, badge = file count), sheet `#stView` (the náhled)
- block `recent` (the newest five files, Nahrát soubory, Úložiště)

## Jobs
- `purge` daily 04:10: files deleted more than a day ago and stale `.part` uploads go.
