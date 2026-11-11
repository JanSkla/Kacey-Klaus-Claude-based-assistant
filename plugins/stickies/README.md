# stickies — Lístečky

Sticky notes over every page of the desktop: the header's note button makes
one, it is dragged by its bar, resized from its corner, typed on (autosaved),
deleted one by one (× asks in a strip) or all at once (the header bin asks,
Vrátit brings the batch back). Synced across desktops. At most 12 notes; a
deleted note is kept a day. Kacey writes, rewrites, deletes, clears (only after
a yes) and restores them with `app_sticky`, and reads them in `app_read`
(LÍSTEČKY). Hidden on the phone.

## Surfaces
- header chip `buttons` (order 50): the bin + "Smazat všechny lístečky?" drop, and the note button (`.desk-only`).
- overlay `notes`: the notes' layer (`.stickies[data-overlay="stickies"]`) in `#overlayLayer`.

## HTTP (Kacey 1 paths, also under `/p/stickies/`)
`GET /api/stickies` · `POST /api/stickies` `{text,x,y,w,h,origin}` · `PATCH /api/stickies/:id` `{text?,x?,y?,w?,h?,origin}` (404 when gone) ·
`DELETE /api/stickies/:id?origin=` · `POST /api/stickies/:id/restore` · `DELETE /api/stickies?origin=` (all) · `POST /api/stickies/restore` `{ids,origin}`.

## Frames and events
- WS frame `stickies` `{ event: created|changed|deleted|cleared|restored, id?|ids?, by: user|kacey, origin }` — the page whose `origin` it is skips it.
- local server event `stickies.changed` `{ event, id, ids, by }`.

## Service `stickies.v1`
- `list() -> [{ id, text, x, y, w, h, origin, created_at, updated_at }]` (oldest first)
- `get(id) -> note | null`
- `add(text, { by? = 'kacey' }) -> note` (throws when 12 are there)
- `update(id, { text?, x?, y?, w?, h? }) -> note | null`
- `remove(id) -> note | null` (kept a day)
- `find(ref) -> note | null` (id or words of the text)
- `describe() -> string` (Kacey's one-line-per-note list)

## Settings
None.

## Data
`p_stickies_sticky` (same columns as Kacey 1 `kacey_sticky`). Migration `002_legacy.js` imports Kacey 1's rows and a draft's `settings.stickies` once.
