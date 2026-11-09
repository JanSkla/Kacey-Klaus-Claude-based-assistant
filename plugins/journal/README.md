# journal — Deník

The owner's journal: one entry at a time, typed or dictated ("konec" ends the
dictation), autosaved; unfinished entries, a side chat with Kacey about the
entry (aside API), the library of every entry (search, tag filters, delete with
undo, Markdown export). Kacey saves an entry only when asked.

Canonical store: `p_journal_entry` in kacey.db (Kacey 1: `kacey_journal_entry`
in klaus.db, imported once, read-only). klaus-memory's `journal_day` /
`journal_search` are a different (memory) journal and stay core.

## Data

Entry: `{ id, created, updated, title, text, tags: string[], unfinished, sensitivity }`,
`sensitivity` is `local_only` (default) or `cloud_safe`.

## HTTP

| Route | What |
|---|---|
| `GET /api/app` → `journal: { entries }` | legacy app section (frozen) |
| `PUT /api/app/journal { value: { entries }, origin }` | replaces the whole journal (frozen); `app_changed { section: 'journal', origin }` |
| `GET /p/journal/entries` | `{ ok, entries }` |
| `GET /p/journal/entries/:id` | `{ ok, entry }` / 404 |
| `PUT /p/journal/entries/:id { entry, origin? }` | upsert one entry |
| `DELETE /p/journal/entries/:id?origin=` | remove one entry / 404 |

## Tool

`app_journal_add { text, title?, tags? }` — same name, schema and answer as
Kacey 1 (`Zápis uložen: "<title>" (<n> slov).`). Broadcasts
`app_changed { section: 'journal', undo: <journal before> }` so pages offer
"Vrátit zpět".

## Service `notes.v1` (server, `ctx.services.use('notes.v1')`)

- `list({ limit?, unfinished? }) → meta[]` — oldest first, no text;
  meta = `{ id, created, updated, title, tags, unfinished, sensitivity, words }`
- `get(id, { includeLocal? }) → entry | null` — `text` is `null` for a
  `local_only` entry unless `includeLocal: true` (only for readers that stay on
  this machine; never hand a local_only text to a model)
- `count() → number`
- `search(query, { limit?, includeLocal? }) → (meta & { excerpt })[]` — newest
  first; `excerpt` is `null` for local_only entries unless `includeLocal`
- `add({ text, title?, tags?, origin? }) → entry` — a finished entry; throws on empty text
- `describe() → string` — the JOURNAL lines of `app_read` (id, time, title, `[rozepsané]`)

## Client service `notes.v1` (`k.use('notes.v1')`)

- `entries() → entry[]`
- `open(id)`, `newEntry()`, `startDictation()` — each goes to the Deník view

## Events

- emits `journal.changed { origin, op: 'add'|'update'|'remove'|'replace', id, title?, count }`

## Surfaces

- views `journal` (Deník, primary nav, order 30), `library` (Knihovna deníku)
- block `journal.today` (Deník — the unfinished / last entry, Nový zápis, Knihovna)

## Settings

None.
