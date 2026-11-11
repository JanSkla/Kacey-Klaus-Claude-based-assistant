# stickies — ported from Kacey 1 (KC 1.0.23)

## What moved where
| Kacey 1 | Kacey 2 |
|---|---|
| stickies.js | server/stickies.js (createStickies over ctx.db), shared/stickies.js (MAX, SIZE, int, cleanText, count) |
| server.js /api/stickies* (7 routes), preview seedSample | server/index.js (ctx.routes, legacy prefix /api/stickies + /p/stickies/), ctx.previewSeed + config.PREVIEW |
| app-tools.js app_sticky | ctx.tools.define app_sticky (MCP server `stickies`; alias from mcp__kacey-app__) |
| app-tools.js app_read LÍSTEČKY | ctx.describe (raw, same head); app_read now reads it from the core describe aggregator |
| db.js kacey_sticky | migrations/001_init.sql p_stickies_sticky; 002_legacy.js imports kacey_sticky (deleted rows too) |
| appstate.js importFromSettings (settings.stickies) | 002_legacy.js reads kacey_kv 'settings'.stickies once (read-only); appstate still drops `stickies` from saved settings |
| public/js/ui/stickies.js | client/stickies.js (imports only kit + own shared), client/index.js (headerChip `buttons`, overlay `notes`, k.on('stickies')) |
| index.html #stickyAll/#stickyBtn | header chip markup (CHIP_HTML) in client/stickies.js |
| styles.css note-only rules | client/view.css (generic floating-window rules stay in styles.css — runwins use them) |
| protocol.js case 'stickies', app.js initStickies | removed; default branch dispatches to the plugin |
| persona/core.md + kacey.md "### Lístečky" | persona.md |
| test/stickies.mjs, package.json test:stickies | test/stickies.mjs (store) + test/plugin.mjs (PluginHost, routes, tools, app_read, import, reboot) |

## Decisions
- Header chip order 50 in #headerChips: the buttons now sit left of the upgrade/lights chips (shell placement), not right.
- The plugin's layer carries `data-overlay="stickies"` so tasks' runwins (`.stickies:not([data-overlay])`) never attach to it.
- The draft settings.stickies are imported but not removed from klaus.db (read-only for plugins).
- Service stickies.v1 added (list/get/add/update/remove/find/describe).
- test/storage.mjs: db.close() before rmSync (Windows EPERM made npm test red).

## Verification
- node --check on all changed JS; npm test green (run-all 37/37, legacy suites pass).
- Smoke boot on :18321 with temp DBs and a legacy kacey_sticky (2 rows): log "Kacey 1: převzato 2 lístečků"; /api/plugins stickies:running; /api/stickies returns both; /p/stickies, client/index.js, client/stickies.js, view.css, shared/stickies.js, /js/sdk/kit.js, /api/app all 200. Imports checked: kit exports $, el, bus, say.

## Open items
- Not checked in a real browser (drag/resize/offline paths unchanged in code).
- tasks runwins still rely on the shell's .stickies/.sticky rules (fine; shell owns them).
