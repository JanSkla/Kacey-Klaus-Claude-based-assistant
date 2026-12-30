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
  shop/                day|evening.mp4 and .png: its film and picture on the page Pluginy (tools/plugin-films)
  README.md  CHANGELOG.md
plugins/.candidates/<id>/   self-build candidates, loaded as <id>@candidate (not in git)
```

- The skeleton (`core/skeleton.js`, started by `server.js`) discovers every
  folder here at boot. First-party plugins live in git; imported `.kpz`
  packages are unpacked here too and start **disabled** until the owner allows
  what they want on the page Pluginy.
- Enabling, disabling, importing, upgrading and accepting a candidate never
  restart the server: plugins hot-load, and open chat sessions pick up the
  new tools at their next turn.
- Server code, tests and migrations are never served over HTTP; only
  `client/`, `shared/` and the film and picture in `shop/` are.
- A plugin's data lives in kacey.db tables `p_<id>_*` and in
  `data/plugins/<id>/` (next to kacey.db), not in this folder.

## Plugins written by self-build

Ask for a plugin in the chat and the self-build plugin's agent writes it here
([SKELETON-API §8](../docs/redesign/SKELETON-API.md)). What its gate wants from a
candidate, and what is good to keep in a plugin written by hand:

- server code imports only its own files, `express`, `zod`, `ws` and the harmless
  `node:` modules (`path`, `url`, `crypto`, `util`, `events`, `buffer`, …);
  everything else goes through `ctx`. No `fs`, no `process.env`, no `eval`;
- client code imports the kit, its own `client/` and `shared/`, nothing remote;
- at least one `test/*.mjs`; every tool in the manifest is really defined;
- a change raises `version`, and never edits a migration that is already live.

A plugin that already has an exception (`fs` in `gallery`, say) keeps it when it is
changed this way, but cannot get another one. A candidate folder made by hand is not
loaded until the lane approves it; start Kacey with `KACEY_CANDIDATES=any` to load it
anyway while developing.

## The UI: `k.ui` first

Build a block, a settings group or a chat card from the `k.ui` building blocks
([SKELETON-API §5.5](../docs/redesign/SKELETON-API.md), all of them on
`/ui-kit.html`). They carry the look, the states, the labels and the touch
targets of [DESIGN.md §3](../DESIGN.md):

```js
export default function register(k) {
  k.block('today', {
    title: 'Voda dnes',
    mount: function (host) {
      k.ui.card({
        host: host, title: 'Voda', meta: '1,2 l',
        body: k.ui.bar({ value: 60, label: 'Vypito' }), pad: true,
        foot: [{ label: 'Přidat sklenici', kind: 'accent', onClick: add }]
      });
    }
  });
}
```

- Keep what a builder returned and call `.update({ … })` when the data changes;
  it keeps the focus. Do not rebuild the card.
- Write your own DOM (`el()` from the kit) and CSS only for custom UI: a lane, a
  canvas, a player. Use the tokens of DESIGN.md §2, never a literal colour or
  size, and prefix your classes with something of your own.
- A piece that two plugins need belongs in `k.ui`, not in both plugins.

Example plugins for tests are in `core/test/fixtures/plugins/`, not here.
