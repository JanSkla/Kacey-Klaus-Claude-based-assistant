# voice — changelog

## 1.0.5 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.4 — 2026-12-23

- Vzhled Signál: okna a nastavení podle nového návrhu.

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12
- Kacey's persona fragment and the app_stt / app_voice_volume answers name **Nastavení** (the core view that was the Controller, KC 2.0.0).

## 1.0.0 — ported from KC 1.0.23
- Kacey 1's voice UX as a plugin: dictation + hands-free loop, wake word (voice
  templates, transcript fallback, voiceprint sheet, test monitor), barge-in,
  spoken commands, voice / Přepis řeči pickers, Hlasitost Kacey.
- Routes `/api/voices`, `/api/voice/volume` (frozen), `/api/stt`, `/api/stt/health`,
  `/api/stt/model`; tools `app_stt`, `app_voice_volume`; frames `stt`, `voice_volume`;
  service `voice.v1`.
- The volume moved from the settings document (`settings.ttsVolume*`) to the
  plugin's kv `volume`; Kacey's change arrives as `voice_volume` with `was`
  (undo) instead of an `app_changed` settings frame.
- Legacy import (001_legacy.js): kacey_kv `settings.ttsVolume*`, `stt.model`, `stt.last`.
