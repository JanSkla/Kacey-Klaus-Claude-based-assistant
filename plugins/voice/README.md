# voice — Hlas

The voice UX on top of the core audio services: dictation (Whisper / Parakeet on
kaceybody, or the browser's engine), the hands-free conversation loop, the wake
word „KC“ (voice templates + the transcript fallback, the voiceprint sheet, the
Controller's test monitor), barge-in („ticho“ / „počkej“ while she talks), the
spoken commands („počkej“ / „ticho“ / „to je vše“ — never sent to Kacey), the
voice and Přepis řeči pickers, and Hlasitost Kacey.

The core keeps: TTS playback and sentence streaming (`public/js/voice/tts.js`,
`/api/tts`, XTTS), the chimes and the shared AudioContext (`voice/chime.js`), the
orb, the mute switch („Číst odpovědi nahlas“) and the language, the voice bridge
for the music visual (`voicecast.js`, `/api/voice*`, `/api/wake`), the
`voicevolume.js` lib, and `ctx.stt` (a thin sidecar adapter, `core/stt.js`). The
shell reaches this plugin through `public/js/core/voicehooks.js` (SKELETON-API
§5.2, "v2.0 additions (plugin voice)").

## Service `voice.v1`
- `volume() -> { percent, by: 'owner'|'kacey'|null, at }` — how loud Kacey speaks (0–100)
- `setVolume(percent, { by = 'owner' }) -> { percent, by, at }` — validated (0–100, put on the 5 % grid); broadcasts `voice_volume`
- `sttHealth() -> Promise<{ ok, loading, model, choice, error, unreachable, last, preview? }>`
- `sttChoice() -> 'small' | 'parakeet' | 'large-v3' | 'turbo'`
- `transcribe(buffer, { lang, type, partial }) -> Promise<{ text, model, seconds, audio_seconds, … }>`

## Routes (legacy root paths, `manifest.routes`)
- `GET /api/voices` — `{ voices, defaultVoice, xtts }` (XTTS speakers from `ctx.tts.voices()`)
- `GET /api/voice/volume` — `{ percent, by, at }`; `PUT /api/voice/volume {percent}` (frozen path) — 400 on junk
- `POST /api/stt[?lang=&partial=1]` — raw WAV → `{ text, … }`; 503 `{loading}` while a model loads, 409 for a partial without Parakeet
- `GET /api/stt/health`; `POST /api/stt/model {model, origin}` → 202 `{ choice, loading }`

## Frames (server → browser)
- `stt` `{ event: 'switch', choice, by, origin, preview? }` — every page follows (the writer skips its own `origin`)
- `voice_volume` `{ percent, by, at, was? }` — `was` when Kacey changed it: the page toasts „Hlasitost Kacey · 45 % — změnila Kacey.“ with „Vrátit na 60 %“

No bus events.

## Tools (MCP server `voice`)
- `app_stt` `{ action: 'status' | 'switch', model? }`
- `app_voice_volume` `{ action: 'status' | 'set' | 'louder' | 'quieter', percent?, by? }`

## Settings
Server-side (kv): `volume`, `stt.model`, `stt.last` — not manifest settings (they
have their own doors and frames). Per device, in localStorage under the Kacey 1
keys (kept so nothing is lost): `kacey.wake` (wake word on/off),
`kacey.wake.mode` ('voice' | 'asr'), `kacey.wake.voice.v2` (the enrolled
templates — they do not sync or export), `kacey.voice` (the speaker; read by
core TTS as `state.voice`). URL `?stt=native` forces the browser engine.

## Client surfaces
- block `voice.controls` — the Controller's Hlas rows; the Controller holds a
  block slot for it; one node, lent to whichever host mounted last
- settings group `voice.voice` — the same rows on the Pluginy page
- header chip `voice.wakeoff` — „KC neposlouchá“
- `#vwPanel` — the voiceprint sheet, on `<body>`
- `window.kaceyWake` and the voice entries of `window.kacey` (console / automation)

## Host services
`stt` (voicelab/stt_server.py, :8791) and `xtts` (:8790, only its `/health` for
`/api/voices`). Owner-deployed; the plugin cannot restart them.
