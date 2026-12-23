# journal — changelog

## 1.0.7 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.6 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“, krok 4: ráno, noc, brief, návrhy a pravidla (KC 2.0.9).

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12

- The block `journal.today` is composed from `k.ui.card`; no visible change. CSS that
  repeated the shared card is gone.

## 1.0.0 — 2026-11-09

Ported from Kacey 1 (KC 1.0.23): the Deník view (typing, continuous dictation
ending on "konec", autosave, tags, unfinished entries, the KC side chat through
the aside API, the phone layout with the chat as a bottom sheet), the Knihovna
deníku view (cards, search, tag filters, delete with undo, Markdown export, the
month note), the app section `journal` (`GET /api/app`, `PUT /api/app/journal`),
Kacey's `app_journal_add` and the JOURNAL part of `app_read`.
New: per-entry routes under `/p/journal/entries`, service `notes.v1` (server
and client), event `journal.changed`, block **Deník** (`journal.today`). Data
imported from klaus.db (`kacey_journal_entry`) by `migrations/002_legacy.js`.
