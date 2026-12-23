# storage — changelog

## 1.0.6 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.4 — 2026-12-23

- Nový vzhled Signál: stránka a okna ve společném rozložení.

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12

- The block `storage.recent` is composed from `k.ui.card`; no visible change. CSS that
  repeated the shared card is gone.

## 1.0.0 — 2026-11-11
- Ported from Kacey 1 (KC 1.0.23): storage.js, server.js `/api/storage*`, app-tools.js
  `app_storage`, db.js `kacey_file`, public/js/views/storage.js, public/js/core/filekind.js
  (now `shared/filekind.js`), the storage section, `#stView` sheet and styles, persona
  "Úložiště". Behaviour, texts, routes and the tool unchanged.
- New: block `storage.recent` (the newest files) for the layout mesh; service `storage.v1`;
  local event `storage.changed`; daily purge job at 04:10; `health()` reports rows whose
  bytes are missing on disk.
