# calendar — changelog

## 1.1.1 — 2026-12-30

- Kalendář patří k základu Kacey a nejde vypnout.
- Ukázka a texty pro stránku Pluginy.

## 1.1.0 — 2026-12-29

- Přesuny z pluginu Lokace v rozvrhu: naplánovaný, měl bys vyrazit, vyrazil, dorazil dřív nebo
  později, bez plánu, neproběhl, skončil jinde, bez cíle a změna světové lokace. Blok rutiny
  „Cesta“ se vedle přesunu, který zabírá aspoň půlku jeho času, nekreslí.
- Tlačítko „Přidat přesun“, místo události na jejím bloku a v jejím okně, v bočním sloupci „Kde budu“.
- Naplánovaný přesun je i v blocích Dnes a Další v kalendáři a v panelu Další na řadě.
- Bez pluginu Lokace, nebo když neodpovídá, vypadá kalendář jako dřív.

## 1.0.7 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.6 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“, krok 4: ráno, noc, brief, návrhy a pravidla (KC 2.0.9).

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.3 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.2 — 2026-12-22

- When the calendar cannot be read, the home card and the blocks say "Kalendář teď nejde
  načíst." instead of "Načítám kalendář…" for ever.
- With the tasks plugin off, the day no longer shows the last tasks it knew; it repaints
  when a plugin is switched on or off.

## 1.0.1 — 2026-11-12

- The blocks `calendar.today` and `calendar.next` and the agenda rows are composed from
  `k.ui` (card, row, button); no visible change. `.field__cap` moved to the shared
  styles.css.

## 1.0.0 — 2026-11-09

Ported from Kacey 1 (KC 1.0.23): the calendar view (month grid, week strip,
1–7 day lane with the routine on concrete dates, timed tasks and the now
line, the event editor with edit / delete through klaus_memory, Zdroje, months
with events), unsure events, the sync with Google / TimeTree and the open
invitations, the sick-days sheet, the home rail's "Dnes" card, the frozen
routes under `/api/calendar`, Kacey's `app_calendar_tentative` /
`app_calendar_sync`, the preview's sample invitations and seeded sync.
New: service `calendar.v1` (server and client), events `calendar.changed` /
`calendar.synced`, blocks **Dnes** (`calendar.today`) and **Další v
kalendáři** (`calendar.next`). Data imported from klaus.db by
`migrations/002_legacy.js`.
