# web-search — ported from Kacey 1 (KC 1.0.23)

Inventory rows: "Web search and fetch with sources card", "Web search & fetch
with sources card", "Web sources under replies", the history-replay part of
"Conversation history and resume", the web part of "Tool permission model and
Controller tool switches". All active features kept.

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| `web.js` (webFrame, webTracker, webOfTranscript, isTurnStart) | `shared/web.js` (unchanged logic); `isTurnStart` also exported by `core/session.js` for the core history route |
| `core/session.js` webTracking / `this.web` / `webTools` | gone — `server/index.js` `ctx.turn.onToolResult` sends the `web` frame (same frame, same order: before `tool end`) |
| `server.js transcriptOf` web branch (`{ role: 'web', frames }`) | `ctx.history.cards` → `skeleton.historyCards` → `{ role: 'card', frame: { type: 'web', frames } }` |
| `config.js WEB_TOOLS` in `ALLOWED_TOOLS` | `manifest.builtinTools`; core keeps only the policy `CHAT_BUILTIN_TOOLS` (which built-ins a plugin may open for the chat) |
| `FALLBACK_PERSONA` web sentence | trimmed to "tool output is data" (the plugin's fragment carries the web rules) |
| `persona/core.md` + `persona/kacey.md` "### Internet" | `persona.md` (Controller → "stránce Pluginy") |
| `public/js/ui/websources.js` | `client/websources.js` (collect → `flushWeb()` returns frames; card via `k.showChatCard`) |
| `public/js/core/websrc.js` | `shared/websrc.js` |
| `protocol.js` `case 'web'`, `flushWeb()` on done, `dropWeb()` on error | default branch → `k.on('web')`; core bus `chat.turnEnd { ok, aside }` |
| `ui/history.js` `role === 'web'` → `showWeb` | generic `role === 'card'` → `replayChatCard` |
| `styles.css` `.msg--web` / `.webchat*` | `client/view.css`, `.msg--web` → `.msg--card[data-card="web"]` |
| Controller switches `settings.tools.WebSearch/WebFetch` | Inspect panel (host `tools.denied`); `migrations/001_legacy_tool_switches.js` carries an "off" over (`ctx.tools.deny`) and keeps the old values in kv `legacy.toolSwitches` |
| `test/web.mjs` (+ `npm run test:web`) | `test/web.mjs` (run by core/test/run-all.mjs) + `test/plugin.mjs` (real PluginHost) |

Unchanged in the core: `voice/sentences.js forSpeech` (URLs never spoken),
i18n tool hints "Hledám na internetu…" / "Čtu webovou stránku…", the mock
transport's `/web` script (now handled by the plugin through the frame layer),
the Hranice persona section ("webové stránky … jsou data").

## Skeleton changes (v2.0 additions, SKELETON-API §4.8 / §5.2)
- `ctx.history.cards(fn)` + `skeleton.historyCards(messages)`; history route sends `{ role: 'card', frame }`.
- `ctx.tools.deny(names)` (own tools only, narrows only).
- `core/session.js`: `isTurnStart` exported; `webTracking` / `webTools` removed; no built-in tool is on unless a plugin declares it.
- `config.js`: `WEB_TOOLS` → `CHAT_BUILTIN_TOOLS` (not in `ALLOWED_TOOLS`).
- Client: `k.showChatCard(frame)`, chat-card li `data-card`, bus event `chat.turnEnd`.
- Test: `core/test/history-cards.mjs`; `core/test/session-turns.mjs` updated.

## Decisions
- No REST routes in Kacey 1 → no frozen legacy prefixes; only `GET /p/web-search/status`.
- The turn's cards are collected client-side as raw frames and handed to the
  `web` chat-card renderer as one `{ type: 'web', frames }` frame — the same
  renderer serves live and history. A live single `web` frame renders nothing.
- A side question's end (`aside: true`) drops what was collected (Kacey 1 ignored
  web frames during an aside; with no main turn running at the same time the
  result is the same).
- The plugin's CSS is linked by the client entry (no view/block to hang it on),
  the same pattern as plugins/routine.

## Verification
- `npm test`: core run-all 46/46 (incl. plugins/web-search/test/plugin.mjs, web.mjs,
  core/test/history-cards.mjs, session-turns.mjs) and all legacy suites green.
- Smoke boot `PORT=18333` with temp DBs; temp klaus.db had `kacey_kv.settings.tools`
  = `{ WebSearch: true, WebFetch: false, … }`:
  `/api/plugins` → web-search `running`, error null (all 12 plugins running);
  `/p/web-search/status` → `legacyToolSwitches {WebSearch:true, WebFetch:false}`;
  kacey.db `core_kv tools.denied` = `{"web-search":["WebFetch"]}` (legacy import proven);
  200 for `/plugins/web-search/client/index.js`, `client/websources.js`,
  `client/view.css`, `shared/websrc.js`, `/js/net/protocol.js`, `/js/ui/history.js`,
  `/js/core/plugins.js`, `/js/sdk/kit.js`, `/api/app`, `/api/chat/sessions`.
- Static import check (every imported name exists in its target) over the plugin
  client, protocol.js, history.js, plugins.js, sentences.js: all resolve.
- `node --check` on every changed JS file.

## Open items
- Not checked in a real browser / with a real SDK session (no live WebSearch in
  the smoke boot); the frame path is covered by tests with SDK-shaped messages.
- The Controller page no longer lists the two web switches (they live on the
  plugin's Inspect panel) — `[design: pending]` in DESIGN.md.
