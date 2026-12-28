# Changelog — night-and-morning

## 1.0.8 — 2026-12-28

- Historie rán a časy usínání mají vlastní tabulky (`_morning_day`, `_morning_item`, `_night_log`).
- Zvuk briefu leží ve složce pluginu, z `data/brief-audio` se zkopíruje při prvním startu.

## 1.0.7 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.6 — 2026-12-23

- Vzhled Signál: okna a nastavení podle nového návrhu.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“, krok 4: ráno, noc, brief, návrhy a pravidla (KC 2.0.9).

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.3 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.2

- The controls Noc a ráno, Stav noci and Ranní checklist are composed from `k.ui`
  (section, setting, switch, stepper, readout); no visible change, switches are now real
  `role="switch"`. The setting row, readout and field rules moved to the shared
  styles.css.

## 1.0.1
- The night's calendar switches are the core setting `sources` (`ctx.coreSettings`, Nastavení → Zdroje dat); the core-provided `appsettings.v1` is gone (core cleanup, KC 2.0.0).

## 1.0.0
- Ported from KC 1.0.23 (dream.js, night.js, nightplan.js, nightstore.js, morning.js, morningplan.js, sleep.js, rules.js, persona/dream-planner.md, the /api/night*, /api/proposals*, /api/rules*, /api/morning*, /api/brief/audio routes, the rules_* / app_morning_add tools, views brief / morning / proposals / rules / nightview, net/nightapi.js, ui/checkedit.js, core/rulewords.js, the Controller's Noc a ráno / Stav noci / Ranní checklist).
- New: service `night.v1` (server and client), `GET/PUT /api/night/settings`, event `night-and-morning.settings`, the night view as the takeover `night`, blocks `settings` / `status` / `checklist`.
- Fixed on the way: the morning peak and the brief's "přečte se v" read lights.v1 `lastSeen()` (Kacey 1 still read its old kv `lightsd.last`, gone since the lights port).
