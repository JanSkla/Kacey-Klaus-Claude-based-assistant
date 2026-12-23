# web-search — changelog

## 1.0.3 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.2 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.1 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.0 — 2026-11-11
- Ported from KC 1.0.23 (Kacey 1: web.js, the web tracking in KaceySession,
  webOfTranscript in the history route, public/js/ui/websources.js,
  public/js/core/websrc.js, config.js WEB_TOOLS, persona section "Internet",
  test/web.mjs). Behaviour unchanged.
- The WebSearch / WebFetch switches move from the Controller to the Inspect panel;
  a Kacey 1 "off" is carried over by the legacy import.
