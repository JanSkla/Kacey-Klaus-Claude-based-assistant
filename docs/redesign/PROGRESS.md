# Kacey 2 — port progress

Branch `claude/kacey-architecture-redesign-67bb78` (not pushed, not deployed).
Paused on 2026-11-11: the weekly usage limit is at 99% (resets 2026-11-12 05:00 UTC).

## Done
- [x] Decisions, inventory, Skeleton API contract (`docs/redesign/`)
- [x] Skeleton: plugin host, kacey.db, services/events/scheduler, per-plugin tool servers, persona composer
- [x] Pluginy page (on/off, Inspect, .kpz import/export, Restart Kacey), layout mesh + edit mode + `layout_edit` tool
- [x] Plugin `weather` (89c88af)
- [x] Plugin `tasks` (a579170)
- [x] Plugin `routine` (ba35e62)
- [x] Plugin `calendar` (6391dd5)
- [x] Plugin `journal` (0236702)

## To do, in this order (one agent per plugin, each ends in a commit)
- [x] Plugin `gallery` (78c77ea)
- [x] Plugin `whiteboards` (c704c4b)
- [x] Plugin `stickies` (2ddd3d5)
- [ ] storage
- [ ] timers
- [ ] notifications
- [ ] web-search
- [ ] lights
- [ ] music
- [ ] voice
- [ ] bedside-kiosk
- [ ] night-and-morning (removes tasks-shim.js, routine-shim.js, weather.js shim, calendar shims)
- [ ] self-build (Kacey 1 whole-app flow as the core lane)
- [ ] Core cleanup: Controller → settings, app-tools.js / appstate.js / db.js removal, persona/kacey.md, docs, KC 2.0.0
- [ ] Self-build plugin lane (strict plugin coding agent, candidates side by side, accept)
- [ ] Parity checklist against INVENTORY.md, browser check, real-host check on kaceybody

## Known gaps so far
- No ported plugin has been checked on kaceybody; calendar and journal were not opened in a browser.
- No real Google/TimeTree sync or write was run.
- `npm test` passes (core run-all 37/37 plus the remaining Kacey 1 suites); the storage test EPERM was fixed during the stickies port.
- Untracked drafts from the aborted parallel run sit in `plugins/.staging/` (lights, music, storage, web-search).
- Every new UI surface is tagged `[design: pending]`.
