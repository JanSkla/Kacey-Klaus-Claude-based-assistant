# plugins/

Kacey 2 plugins: one folder per plugin. The contract is
[docs/redesign/SKELETON-API.md](../docs/redesign/SKELETON-API.md); the owner
decisions behind it are in [docs/redesign/DECISIONS.md](../docs/redesign/DECISIONS.md).

```
plugins/<id>/
  manifest.json        id, version, capabilities, tools, routes, surfaces … (§2)
  server/index.js      export async function start(ctx) {…}; export async function stop(ctx) {…}
  client/index.js      export default function register(k) {…}
  client/*             the plugin's own html/css/js (served at /plugins/<id>/client/)
  shared/*.js          pure modules for server AND client (served at /plugins/<id>/shared/)
  migrations/NNN_*.sql | NNN_*.js
  persona.md           the plugin's persona fragment (optional)
  test/*.mjs           plain node tests, run by `npm test` (core/test/run-all.mjs)
  README.md  CHANGELOG.md
plugins/.candidates/<id>/   self-build candidates, loaded as <id>@candidate
```

- The skeleton (`core/skeleton.js`, started by `server.js`) discovers every
  folder here at boot. First-party plugins live in git; imported `.kpz`
  packages are unpacked here too and start **disabled** until the owner ticks
  their capabilities on the Pluginy page.
- Enabling, disabling, importing, upgrading and accepting a candidate never
  restart the server: plugins hot-load, and open chat sessions pick up the
  new tools at their next turn.
- Server code, tests and migrations are never served over HTTP; only
  `client/` and `shared/` are.
- A plugin's data lives in kacey.db tables `p_<id>_*` and in
  `data/plugins/<id>/` (next to kacey.db), not in this folder.

The folder is empty until the Kacey 1 features are ported (strangler: the
Kacey 1 code in the repo root keeps serving every feature that has no plugin
yet). `.gitkeep` keeps it in git meanwhile. Example plugins for tests are in
`core/test/fixtures/plugins/`, not here.
