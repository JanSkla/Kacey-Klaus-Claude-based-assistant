# Notes from the night-and-morning port (2026-11-12)
- server/standalone.js says it serves the root tasks-shim.js — that shim is gone (night-and-morning
  cutover: the night writes through tasks.v1 `generator` via ctx.services). standalone.js is still used
  by the plugin's own tests (_rig.mjs), so only its comment is stale.
