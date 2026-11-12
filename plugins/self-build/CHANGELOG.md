# Changelog — self-build

## 1.0.0
- Ported from KC 1.0.23 as the **core lane** (selfupdate.js, frameproxy.js, server.js `/api/upgrade*` + `/preview/` + the `upgrade` frame on connect + the history's upgrade marks, app-tools.js `app_upgrade_request`, config.js `SELFUPDATE` / `UPGRADE_*` / `PREVIEW_PORT`, public/js/views/upgrade.js with its markup and rules, the persona section "Vylepšení aplikace", test/selfupdate.mjs).
- `app_upgrade_request`'s `view` target comes from the view registry (`ctx.registry.views()`), not a fixed list; the job keeps the view's title (`viewTitle`) for "Otevřít …".
- The preview process also gets a copy of kacey.db (`KACEY_DB`) and its own `KACEY_DATA_DIR`.
- The switch restarts through the core (`ctx.system.restart`, i.e. `POST /api/system/restart`'s path) for plans `cmd` / `exit`; plan `manual` raises the "applies after restart" banner (Restart Kacey button) instead of only a log line.
- The history tag "vylepšení" comes through `ctx.history.tags`.
- New: service `selfbuild.v1`, health line.
