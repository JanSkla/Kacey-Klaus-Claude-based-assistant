# web-search — Internet

Kacey's read-only web: the SDK built-ins **WebSearch** and **WebFetch**
(`manifest.builtinTools`) and the quiet sources card under an answer that used
them — live and again when a conversation is reopened from Historie konverzací.
Addresses are never spoken (the persona fragment, and the core `forSpeech`).

No tables, no settings: the sources are rebuilt from the SDK's stored session.

## Server
- `ctx.turn.onToolResult` — every finished WebSearch / WebFetch becomes one
  `web` frame to the session that ran it:
  `{ type: 'web', tool: 'search' | 'fetch', ok, query?, sources: [{ title, url }] }`
  (http(s) only, at most 4 hits per search, titles ≤ 160 chars).
- `ctx.history.cards` — per stored turn `[]` or one `{ type: 'web', frames }` card.
- `GET /p/web-search/status` → `{ ok, tools, seen: { search, fetch, failed, last }, legacyToolSwitches }`.
- Switching a tool off: the plugin's Inspect panel on Pluginy (host deny list).

## Service `web-search.v1`
| method | |
|---|---|
| `tools() -> string[]` | the built-ins this plugin turns on |
| `frameOf(evt) -> frame \| null` | `evt` as `ctx.turn.onToolResult` gets it |
| `framesOfTranscript(messages) -> frame[][]` | the `web` frames of each turn of a stored SDK session |
| `transcriptCards(messages) -> card[][]` | per turn `[]` or `[{ type: 'web', frames }]` |

## Events
- emits `web-search.lookup` `{ tool, ok, query, count, sessionId }` — local only
  (not forwarded to browsers).

## Client
- `k.on('web')` collects a turn's frames; on the core bus event `chat.turnEnd`
  they become one card via `k.showChatCard({ type: 'web', frames })` (dropped
  after an error or a side question).
- chat card `web` (`client/websources.js` `.webchat`), also for history replay.

## Data / migration
`001_legacy_tool_switches.js` copies Kacey 1's Controller switches for the two
tools (klaus.db `kacey_kv` 'settings' → `.tools`) to kv `legacy.toolSwitches`
and puts a switched-off tool on the deny list (`ctx.tools.deny`).

## Shared
`shared/web.js` (frames from tool results, transcript replay; isomorphic, pure;
its `isTurnStart` mirrors `core/session.js isTurnStart`), `shared/websrc.js`
(merging a turn's frames into the card's list).
