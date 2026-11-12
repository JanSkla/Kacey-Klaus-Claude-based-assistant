# Notes from the night-and-morning port (2026-11-12)
- test/routine-days.mjs imports the repo root's `rules.js` (`previewRules`). The rules engine moved to
  plugins/night-and-morning/server/rules.js; the root `rules.js` is now a one-line re-export kept only for
  this test ("SHIM until routine test cutover"). When the routine plugin is touched next: import
  `previewRules` from the night plugin's file (or drop that one cross-plugin case) and delete the root shim.
- server/standalone.js says it serves routine-shim.js — that shim is gone (night-and-morning cutover);
  standalone.js is still used by the plugin's own tests, so only its comment is stale.
