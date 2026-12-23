# routine — changelog

## 1.0.5 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.14). Plánovač rutiny je okno: týden po hodinách, vybraný den po čtvrthodinách, blok k pojmenování se vybírá klepnutím.

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12

- The block `routine.today` is composed from `k.ui.card`; no visible change.

## 1.0.0 — 2026-11-09

Ported from Kacey 1 (KC 1.0.23): the routine planner (the default week
painted in 15-minute slots, wake / sleep hours, notes, room / teacher /
class type, the phone's one-day painter, Vrátit / Vymazat vše), the routine
on concrete dates (cancel, sick range, add, move, reset, remove,
keep_overlap; overlaps left pending for Kacey), cementing finished days at
04:00 with catch-up, Kacey-only amends of cemented days,
`GET /api/routine/days` and `POST /api/routine/alter`, Kacey's
`app_routine_paint` / `app_routine_erase` / `app_routine_hours` /
`app_routine_alter`, and the ROUTINE / ROUTINE DAYS part of `app_read`.
New: service `routine.v1`, events `routine.changed` / `routine.cemented`,
the scheduler job `cement` (Kacey 1: the night tick), block **Rutina dnes**
(`routine.today`), client service `routine.v1` (`open()` for the calendar's
"Upravit rutinu"). Data imported from klaus.db by `migrations/002_legacy.js`.
