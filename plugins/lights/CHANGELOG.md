# Changelog — lights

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

## 1.0.1
- The `/lights/` WebSocket goes through `ctx.ws.upgrade` (core cleanup, KC 2.0.0); `lights.v1.proxyUpgrade` and the server.js shim are gone.

## 1.0.0
- Ported from KC 1.0.23 (lightsd.js listener, public/js/views/lights.js, the header chip, /lights frame proxy, /api/lights/state, the sunrise shift).
- New: service `lights.v1`, events `lights.status` / `lights.changed` / `lights.settings`, block `lights.room`, routes `/api/lights/status`, `/api/lights/sunrise`.
