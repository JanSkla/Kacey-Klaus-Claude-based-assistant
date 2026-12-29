# Kacey 2 — port progress

**State 2026-12-23.** kaceybody runs the new look "Signál", **KC 2.0.18**, since 08:55 (2.0.17 since 08:41; branch `claude/kacey-signal-redesign`, on the host the branch `kacey-signal`); the owner wants it kept. The app 1.2 (downloads) is in the phone since 27 Dec 11:51. 2.0.18 brought the opening animation on every load and the plugins fetched together; on the real phone the last plugin file was in 6.4 s after the start (204 files, about 105 ms per trip). How to go back to 2.0.5: [MIGRATION.md](MIGRATION.md), the last part. The state before it is the tag `kc-2.0.5-pred-redesignem`.

Next: the owner tries it out; then their decisions on the voice conversation ([HLAS-NAVRH.md](HLAS-NAVRH.md), nothing is built).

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
- [x] Core cleanup, KC 2.0.0: app-tools.js / appstate.js / db.js / rules.js / persona/kacey.md deleted;
  `app_read` is kacey-core's; the core settings (`core/settings.js`, `/api/settings`, `ctx.coreSettings`,
  Kacey 1 import in core migration `002_legacy_core`) replace the Controller's settings document and
  `appsettings.v1`; the conversation list moved to kacey.db; `/api/app`, the chat history, TTS, presence
  and the device routes moved from server.js into core/; `voicebridge.js`, `screen.js`,
  `calendar-days.js` and the two Kacey 1 suites moved under core/; `ctx.ws.upgrade` replaced the
  `/lights/` and `/preview/ws` upgrade SHIMs; the Controller became **Nastavení** (route `controller`)
  and Pluginy got the core row (SKELETON-API.md §4.12, §10)

## To do, in this order (one agent per step, each ends in a commit)
- [x] Shared UI building blocks for plugins, `k.ui.*` (decision D7: the DESIGN.md §3 primitives) — `public/js/sdk/ui.js`, reference SKELETON-API §5.5, catalogue `/ui-kit.html`
- [x] Self-build plugin lane (strict plugin coding agent, candidates side by side, accept) — KC 2.0.2, plugin self-build 1.1.0; SKELETON-API §8 as built
- [x] Parity checklist against INVENTORY.md — `docs/redesign/PARITY.md` (2026-11-12): 143 items, none missing
- [x] Browser check (2026-12-22): 17 screens at 875 / 1440 / 375 px without console errors or sideways overflow; tasks, checklists, timers, journal, gallery, boards, settings, layout editing, plugin off/on with dependents, data after a restart. Real model turns: one message used the tasks, checklist and layout tools; another picked the plugin lane by itself and a real build changed timers 1.0.1 → 1.0.2 up to accept and commit (in a scratch copy; a file changed after the check was refused, an unrelated edit stayed out of the commit). Five small flaws found and fixed in KC 2.0.3.
- [x] Migration prepared (2026-12-22, KC 2.0.4): kaceybody read (nothing changed there), its three unpushed commits
  (KC 1.0.24, hlídač zpráv) merged and ported, upgrade and way back rehearsed here on copies, `tools/migration-check.mjs`.
- [x] Migration itself: [MIGRATION.md](MIGRATION.md), kaceybody runs KC 2.0.5 since 2026-12-23 00:09. The way back is the
  branch `kacey1` there. The owner has no physical access: no reboot.
- [x] Tried on the real host by the owner after the switch (2026-12-23): "All works".
- [ ] The first night run on Kacey 2 (04:00 at the latest) and the morning brief; after a few good days `master` on GitHub.
- [x] Data clean-up prepared (2026-12-28, KC 2.0.19): records in tables, files in the plugins' folders, the rules in
  SKELETON-API.md §4.0. Tried on a copy of the real data on kaceybody. Not deployed; steps in [MIGRATION.md](MIGRATION.md).
- [x] KC 2.0.19 live on kaceybody since 2026-12-28 01:36.
- [x] Sign-in built (2026-12-29, KC 2.0.20, app 1.3): password, display PIN, fingerprint, devices in Nastavení, `tools/auth.mjs`; tried in the browser and in the Android emulator. Live on kaceybody since 2026-12-29 03:01 and app 1.3 in the phone; the sign-in is on since 03:04 (checked from outside: everything but /login and /api/health answers 401), steps in [MIGRATION.md](MIGRATION.md).
- [ ] Security, the rest (`ZABEZPECENI-NAVRH.md`): the kiosk's own user (done 2026-12-29, `tools/kiosk-user.sh`, MIGRATION.md last part; the owner's check by eye and ear is open, and from the display's address bar the lights and music pages open without the PIN), SSH key, encrypted volume, all with the owner at the notebook.

## Known gaps so far
- Parity check (PARITY.md): 143 items — 78 ok, 1 fixed, 28 ok-untested, 28 needs-device, 5 changed, 3 dropped (owner decision), 0 missing. The frame proxy's two copies are now one core helper (`ctx.frameProxy`); the five changed items (app-state document, app_read prefix, protocol frame routing, deployment/versioning, layout-driven home) are by design. 28 ok-untested items have no automated test, mostly client UI (shell, router, theme, toast, orb, store) and core device code (screen.js, presence, device routes, TTS).
- Nothing has run on kaceybody. Live microphone paths (dictation, wake word, barge-in), lightsd, nowplayingd and Moonlight were not exercised on a real device.
- No real Google/TimeTree sync or write was run.
- `npm test` passes in full (run-all 76/76: core and plugin tests, the two former Kacey 1 suites included). The flaky tasktags test was a real bug: two tasks added in the same millisecond got the same id and the second was silently dropped (also in Kacey 1). Fixed in 5e0cec0.
- Occasional native crashes (exit 0xC0000409) were seen in the calendar, lights and voice plugin tests on Windows (voice once during the core cleanup); all pass on re-run.
- Every new UI surface is tagged `[design: pending]` (the Nastavení rename and the Pluginy core row too).
- Fixed in the core cleanup, found on the way: editing task tags in the browser was lost on reload since
  the tasks port (saved into the old settings section); the client store dropped the `timers` and `calOn`
  sections on reload (it only took keys it knew); `?mock=1` reloaded in a loop while self-build was on.
- Core cleanup leftovers: the `memory` core setting (Sekce paměti) is stored and shown but nothing filters
  on it (as in Kacey 1); the Pošta / Zdraví source rows are still "zatím není"; the brief view's CSS
  (`.brieflines`, `#briefPlay`, …) still lives in public/styles.css (live, not dead — the markup is the
  night plugin's `brief.html`); `config.js` stays at the repo root (the layout once planned `core/config.js`).
- Nothing in Kacey 2 writes klaus.db any more; Kacey 1's `kacey_*` tables stay there untouched (the
  plugins' legacy migrations read them once). Dropping them is the owner's call after the cut-over.
