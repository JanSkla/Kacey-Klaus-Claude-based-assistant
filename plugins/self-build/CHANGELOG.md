# Changelog — self-build

## 1.1.8 — 2026-12-30

- Plugin, který se teprve staví, má dlaždici na stránce Pluginy (služba `builds.v1`).
- Agent vyplňuje texty pro stránku Pluginy (`shop` v manifestu); kontrola pustí film a obrázek ve složce `shop/`.
- Ukázka a texty pro stránku Pluginy.

## 1.1.7 — 2026-12-29

- Náhled celé aplikace má vlastní klíč a jde otevřít jen přes Kacey, takže funguje i se zapnutým přihlášením a mimo ni ne.

## 1.1.6 — 2026-12-28

- Agent, který staví pluginy, má v pravidlech, kam patří záznamy, drobný stav a soubory (SKELETON-API §4.0).

## 1.1.5 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.1.4 — 2026-12-23

- Nový vzhled Signál: stránky Vylepšení a Porovnání, okna a štítek v liště.

## 1.1.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.1.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.1.1
- A file whose name differs from an existing one only in case is refused on Linux too (`server/INDEX.js` next to `server/index.js`).

## 1.1.0
- **The plugin lane** (SKELETON-API §8): a new plugin or a change to one, written by a strict agent, checked by a gate, run beside the live version, refined in rounds, accepted without a restart or rejected into an archive. View Sestavení, header chip, popup, tools `build_feedback` and `build_accept`.
- `app_upgrade_request` gained `lane`, `plugin` and `new_plugin`; the core lane's popup says it changes the core.
- The core lane's agent can no longer write the Python sidecars, the Android app, the PWA manifest or the service worker.

## 1.0.1
- The `/preview/ws` WebSocket goes through `ctx.ws.upgrade` (core cleanup, KC 2.0.0); `selfbuild.v1.previewUpgrade` and the server.js shim are gone.
- Fixed: with `?mock=1` the page reloaded in a loop (the mock transport's made-up `ready` version differed from `/api/system`'s); the version check is off in mock mode.

## 1.0.0
- Ported from KC 1.0.23 as the **core lane** (selfupdate.js, frameproxy.js, server.js `/api/upgrade*` + `/preview/` + the `upgrade` frame on connect + the history's upgrade marks, app-tools.js `app_upgrade_request`, config.js `SELFUPDATE` / `UPGRADE_*` / `PREVIEW_PORT`, public/js/views/upgrade.js with its markup and rules, the persona section "Vylepšení aplikace", test/selfupdate.mjs).
- `app_upgrade_request`'s `view` target comes from the view registry (`ctx.registry.views()`), not a fixed list; the job keeps the view's title (`viewTitle`) for "Otevřít …".
- The preview process also gets a copy of kacey.db (`KACEY_DB`) and its own `KACEY_DATA_DIR`.
- The switch restarts through the core (`ctx.system.restart`, i.e. `POST /api/system/restart`'s path) for plans `cmd` / `exit`; plan `manual` raises the "applies after restart" banner (Restart Kacey button) instead of only a log line.
- The history tag "vylepšení" comes through `ctx.history.tags`.
- New: service `selfbuild.v1`, health line.
