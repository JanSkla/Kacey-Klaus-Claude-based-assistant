# Changelog — timers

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

- The block `timers.running` is composed from `k.ui.card`; no visible change.

## 1.0.0 — 2026-11-11

- Ported from KC 1.0.23 (public/js/views/timers.js, appstate.js `timers` section, the index.html timer view, styles.css rules).
- New: block `timers.running`; server service `timers.v1`; client service `timers.v1`.
- The UI no longer promises the voice command „KC, deset minut“ (it was never wired).
