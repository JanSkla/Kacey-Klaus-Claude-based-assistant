# gallery — changelog

## 1.0.8 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.7 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.6 — 2026-12-23

- Nový vzhled Signál: stránka a okna ve společném rozložení.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“, krok 4: ráno, noc, brief, návrhy a pravidla (KC 2.0.9).

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12

- The block `gallery.recent` and the chat card of a saved photo are composed from `k.ui`
  (card, chatCard); no visible change. Three CSS rules that repeated the shared card are
  gone.

## 1.0.0 — 2026-11-11

Ported from Kacey 1 (KC 1.0.23): the Galerie view (grid of square tiles,
search by meaning with five-bar match strength, tag chips, upload with local
previews and retry, the camera sheet on a computer / the phone's camera app,
drag and drop, offline handling), the photo sheet (‹ › stepping, tags as
filters, retry the description, download, two-tap delete, "Zeptat se Kacey"
into the composer), the chat cards (a photo Kacey saved, the strip of search
hits with "Ukázat hledání v galerii"), Kacey's `app_gallery_save` and
`app_gallery_search`, the background description by the model, the hashed
512-d vectors (or an Ollama `/api/embed`), resuming photos left "describing"
after a restart, and the eight painted preview samples.
Kacey 1 paths keep working: `/api/gallery`, `/api/gallery/:id/retry`,
`DELETE /api/gallery/:id`, `/gallery-files/<file>`.
New: the plugin routes under `/p/gallery/` (`photos`, `photos/:id`,
`photos/:id/retry`, `files/<file>`, `?limit=` on the list), service
`gallery.v1` (server and client), local event `gallery.changed`, block
**Nejnovější fotky** (`gallery.recent`), settings `embedUrl` / `embedModel`
(they apply without a restart). Rows imported from klaus.db (`kacey_photo`) by
`migrations/002_legacy.js`; the files stay in Kacey 1's folder.
