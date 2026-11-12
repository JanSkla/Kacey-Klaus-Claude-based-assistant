# Kacey 2 — port progress

Branch `claude/kacey-architecture-redesign-67bb78` (not pushed, not deployed).
Paused on 2026-11-12 at the owner's 70% stop on the 5-hour usage window (88% after the night-and-morning and self-build ports; resets 13:50 UTC).

## Done
- [x] Decisions, inventory, Skeleton API contract (`docs/redesign/`)
- [x] Skeleton: plugin host, kacey.db, services/events/scheduler, per-plugin tool servers, persona composer
- [x] Pluginy page (on/off, Inspect, .kpz import/export, Restart Kacey), layout mesh + edit mode + `layout_edit` tool
- [x] Plugin `weather` (89c88af)
- [x] Plugin `tasks` (a579170; same-millisecond id fix 5e0cec0)
- [x] Plugin `routine` (ba35e62)
- [x] Plugin `calendar` (6391dd5)
- [x] Plugin `journal` (0236702)
- [x] Plugin `gallery` (78c77ea)
- [x] Plugin `whiteboards` (c704c4b)
- [x] Plugin `stickies` (2ddd3d5)
- [x] Plugin `storage` (673b0d5)
- [x] Plugin `timers` (065f324)
- [x] Plugin `notifications` (079cd34)
- [x] Plugin `web-search` (75d729e)
- [x] Plugin `lights` (02ba8f3)
- [x] Plugin `music` (efc4f27)
- [x] Plugin `bedside-kiosk` (cdd290f)
- [x] Plugin `voice` (91ba2b8)
- [x] Plugin `night-and-morning` (b02a64f; removed tasks-shim.js, routine-shim.js, the weather.js shim and the calendar / lights shims in server.js)
- [x] Plugin `self-build` (beac3fa) — the core lane (Kacey 1 selfupdate.js whole-app flow; switch = merge + core restart)

## To do, in this order (one agent per step, each ends in a commit)
- [ ] Core cleanup: Controller → settings, app-tools.js / appstate.js / db.js removal, persona/kacey.md, docs, KC 2.0.0
- [ ] Self-build plugin lane (strict plugin coding agent, candidates side by side, accept)
- [ ] Parity checklist against INVENTORY.md, browser check, real-host check on kaceybody

## Known gaps so far
- Nothing has run on kaceybody. Live microphone paths (dictation, wake word, barge-in), lightsd, nowplayingd and Moonlight were not exercised on a real device.
- No real Google/TimeTree sync or write was run.
- `npm test` passes in full (core run-all 72/72 plus the remaining Kacey 1 suites). The flaky tasktags test was a real bug: two tasks added in the same millisecond got the same id and the second was silently dropped (also in Kacey 1). Fixed in 5e0cec0.
- Occasional native crashes (exit 0xC0000409) were seen once in the calendar and lights plugin tests on Windows; both pass on re-run.
- Every new UI surface is tagged `[design: pending]`.
