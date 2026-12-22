# Changelog — timers

## 1.0.1 — 2026-11-12

- The block `timers.running` is composed from `k.ui.card`; no visible change.

## 1.0.0 — 2026-11-11

- Ported from KC 1.0.23 (public/js/views/timers.js, appstate.js `timers` section, the index.html timer view, styles.css rules).
- New: block `timers.running`; server service `timers.v1`; client service `timers.v1`.
- The UI no longer promises the voice command „KC, deset minut“ (it was never wired).
