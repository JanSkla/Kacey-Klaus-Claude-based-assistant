# voice — ported from Kacey 1 (KC 1.0.23)

## What moved where

| Kacey 1 | Kacey 2 |
|---|---|
| `public/js/voice/recognition.js` (dictation, hands-free loop, the sink) | `client/recognition.js` (the sink is kept in core: `core/voicehooks.js`, `kit.dictation`) |
| `public/js/voice/server-stt.js` (kiosk record-and-post engine, STT status) | `client/server-stt.js` |
| `public/js/voice/barge.js`, `commands.js`, `wake.js`, `wake-panel.js`, `wake-monitor.js` | `client/` (same names) |
| `public/js/ui/voice-picker.js`, `ui/stt-picker.js`, `views/ttsvolume.js` | `client/` (same names) |
| volume part of `public/js/core/store.js` (setVoiceVolume, noteVoiceVolume, the "změnila Kacey" toast) | `client/volume.js` |
| `public/wake-voice.js`, `wake-worklet.js`, `closing.js` (classic scripts) | `client/` — loaded by `client/markup.js`; the worklet URL resolves against wake-voice.js's own URL |
| voice wiring in `public/app.js` (inits, wake long-press, supervisors, SR checks) and `debug.js` (`window.kaceyWake`, voice parts of `window.kacey`) | `client/index.js` |
| Controller Hlas markup (volume, wake row, Přepis řeči, voice select, WAKE WORD readout, `#vwOpen`, `.wakemon`), `#vwPanel`, `#wakeOffChip` in `public/index.html` | `client/view.html` (block `voice.controls` + Controller block slot; settings group `voice.voice`; header chip `voice.wakeoff`) |
| `.sttpick`, `.ttsvol`, `.vw__*`, `.wakemon` rules in `public/styles.css` | `client/view.css` (verbatim; `.vol`, `.srow`, `.seg`, `.sheet` stay shell) |
| `stt.js` | `server/stt.js` (kv/url/preview injected via `configure`) |
| `server.js` `/api/voices`, `/api/voice/volume`, `/api/stt*`, `stt.onEvent` broadcast | `server/index.js` routes (legacy root paths via `manifest.routes`), frame `stt` |
| `appstate.js` `voiceVolume` / `setVoiceVolume` (settings.ttsVolume*) | plugin kv `volume`; `voice.v1` service |
| `app-tools.js` `app_stt`, `app_voice_volume` (+ APP_TOOL_NAMES, instructions) | `ctx.tools.define` (same names, schemas, answers), MCP server `voice` |
| `persona/core.md` (+ kacey.md) "Přepis řeči", "Hlasitost tvého hlasu" | `persona.md` |
| `test/wake-dsp.mjs`, `wake-pipeline.mjs`, `closing.mjs`, `stt.mjs`, `voicevolume.mjs` | `test/` (paths adapted; the appstate/app-tools parts → `test/plugin.mjs` through the real PluginHost) |
| package.json `test:wake`, `test:stt`, `test:voicevolume` | removed (run-all runs `plugins/voice/test`) |

Stays core: `voice/tts.js` (+ `useSpeechVolume`), `sentences.js`, `chime.js`,
`voicecast.js`, the orb, mute and language, `core/voicevolume.js`, i18n strings,
`/api/tts`, the voice bridge routes, `ctx.stt` (now `core/stt.js`, a thin adapter).

## Decisions
- **Seam, not imports.** The shell (mic button, Escape, visibility/pagehide,
  reconnect, language switch, core TTS's barge-in notes and hands-free resume,
  voicecast "Mluv", the night view, kit.dictation) calls `core/voicehooks.js`
  `voiceInput`; the plugin registers itself. No provider = no-ops, the composer's
  `.miczone` hidden. Spoken commands go through a generic core input filter
  (`kit.inputFilter`) instead of protocol.js reading `window.KaceyClosing`.
- **Chimes stay core** (`chime.js`: the shared AudioContext unlock used by TTS, and
  `kit.voice.chime` used by timers); the plugin uses `kit.voice.chime/closeChime`.
- **Mute stays core** (it governs core TTS and chimes; embed forces it). The
  "Číst odpovědi nahlas" row stays in the Controller; its meta line hears the voice
  select through the bus event `voice:picked`.
- **"Vstup z ASR" stays in the core persona**: `core/test/persona-compose.mjs` pins it
  as the last-word rule after `{{PLUGINS}}`, and it is about reading any input.
- **Volume**: kv `volume { percent, by, at }`; Kacey's change is a `voice_volume`
  frame with `was` (the page toasts with "Vrátit na …") instead of an
  `app_changed` settings undo. Without the plugin core TTS speaks at 100 %.
  `appstate.js` strips `ttsVolume*` from the settings document (read and write).
- **No early-load flag**: the plugin loads after boot like the others; what had to
  be early in app.js is handled without it — the voiceprint sheet's Escape listens on
  `window` in the capture phase (runs before theme.js's document handler), the
  dictation sink lives in core, voicecast re-announces on `voiceInput.onChange`.
- **Once per page**: the moved modules keep element references and listeners, and
  the browser caches them across a disable/enable, so `client/markup.js` keeps the
  nodes (rows in a hidden `#voiceHold` when no host holds them, so ids resolve) and
  the inits run once; a dispose suspends the wake engines, the STT polling, the
  supervisors and the provider. A new plugin version's client modules apply after a
  page reload (the same as for every plugin's non-entry modules).
- **Device settings stay under their Kacey 1 localStorage keys** (`kacey.wake`,
  `kacey.wake.mode`, `kacey.wake.voice.v2`, `kacey.voice`) and are not declared as
  manifest `settings` (a declared device setting would be stored under
  `kacey.p.voice.*` and render a second, dead control).
- **STT in a candidate / preview pretends** (`ctx.dryRun('external')`).
- `voice.speaking` (music ducking) stays a core event: the speaking frame is core TTS.
- `PUT /api/voice/volume` is answered by the plugin before the core `voiceCors`
  middleware; only same-origin pages use it (nowplayingd uses `/api/voice`).

## Verification
- `node --check` on every changed / new JS file.
- `npm test`: core run-all 59/59 green in a full run (two later full runs had the
  unrelated flakes below); `test:night` and `test:upgrade` green.
  `plugins/voice/test`: closing 92/92, wake-dsp PASS, wake-pipeline 34/34, stt 14,
  voicevolume 4, plugin 16 (PluginHost: legacy import, volume route + frames + 400,
  both tools, STT routes vs a stand-in sidecar, /api/voices, client files 200,
  disable/enable, reboot without a second import). Core: `voice-input.mjs` (6),
  `kit-dictation.mjs`, `kit-voice-chime.mjs` updated.
- Static import check from `public/app.js` and every `plugins/*/client/index.js`:
  108 modules, every named import exists in its target.
- Smoke boot on :18342 with temp DBs and a temp KLAUS_DB holding Kacey 1's
  `kacey_kv` (settings.ttsVolume 65 by kacey, stt.model parakeet, stt.last):
  `/api/plugins` voice running; `/api/voice/volume` → 65 by kacey (imported);
  `/api/stt/health` → choice parakeet + last (imported, sidecar unreachable);
  `/api/voices`, `/plugins/voice/client/*` (index, view.html/css, wake-voice,
  wake-worklet, closing), `/js/core/voicehooks.js`, `/api/app` (no ttsVolume),
  `/api/voice` all 200.
- Browser (Browser pane, #controller): the rows mount in the Controller slot,
  `#vwPanel` on body, header chip present, voice select filled, volume 65 % with
  "Nastavila Kacey 1. 11. 22:00", Přepis řeči row says the sidecar is down; + raises
  to 70 % via PUT; "ticho" typed in the composer is swallowed (log unchanged, box
  cleared); disabling the plugin hides the mic zone, the slot and the chip and
  removes `window.kaceyWake`; enabling brings them back with 70 %. The pane blocks
  the microphone, so dictation / wake / barge were not exercised live.

## Open items
- Live mic paths (dictation, Whisper, wake word, barge-in) not tested on a real
  device / kaceybody.
- Flaky, unrelated to voice: `plugins/tasks/test/tasktags.mjs` (2 asserts, ~1 in 3
  runs between 00:00 and 04:00) and occasional native crashes (exit 0xC0000409) of
  `plugins/calendar|lights/test/plugin.mjs`; each passes on re-run.
- ARCHITECTURE.md / README.md still describe wake-voice.js / closing.js under
  `public/` (core cleanup).
- The Controller's lang select now sits in its own `.ctrlrow` (the voice select
  moved into the plugin's rows) — Claude Design to redraw the Hlas group.
