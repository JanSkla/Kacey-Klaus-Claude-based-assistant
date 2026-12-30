# location — changelog

## 0.4.1 — 2026-12-31

- Spojené verze 0.3.1 a 0.4.0, které vznikly vedle sebe; ukázka a texty pro stránku Pluginy.

## 0.4.0 — 2026-12-30

- Nástroj `app_place`: „zapiš moji lokaci jako práci“ založí lokaci kolem polohy z telefonu a pán je v ní hned (přesun na cestě tam
  skončí). Lokaci bez hranic dá sem, s hranicí jinde ji přesune jen na potvrzení. Dál založení jen podle názvu, přejmenování, smazání.
- Názvy lokací se nepletou: dvě stejně pojmenované (bez ohledu na velikost písmen) Kacey nezaloží.
- Nová lokace uložená na obrazovce kolem místa, kde pán právě je, ho do ní hned zapíše, bez čekání na další polohy.
- Obrazovka: „Uložit jako lokaci“ na štítku stavu, když je pán mimo známou lokaci; formulář má bod rovnou na místě, kde je.
- Server: `POST places/here`, `DELETE places/:id` vrací, co s lokací zmizelo. Služba `location.v1`: `placeHere`, `addPlace`,
  `renamePlace`, `removePlace`.

## 0.3.1 — 2026-12-30

- Přesun mezi sousedními lokacemi už nemá nulovou délku: když je první poloha venku rovnou v jiné známé lokaci, odchod je čas
  poslední polohy v té staré, nejvýš 45 minut před příchodem. Jinak se čas odchodu nemění.

## 0.3.0 — 2026-12-29

- Stránka Lokace: mapa, stav, známé lokace, kde bydlím, připomenutí a telefony. Na webu vedle sebe, v telefonu pod sebou.
- Lokace se přidává a upravuje přímo na mapě, bodem nebo štětcem. Rozdělaná úprava se neztratí.
- Okna: „Kde dnes spíš?“, přesun (nový, plán, hotový s porovnáním plánu a skutečnosti), připomenutí.
- Značka stavu v záhlaví, upozornění i na otevřené stránce. V aplikaci v telefonu stránka nezvoní, zvoní aplikace.
- Služba `location.v1` v prohlížeči pro kalendář, včetně pole Lokace v okně události.
- Server: `GET transfers/:id`, zpráva `location_seen` po každém ohlášení telefonu, se smazanou lokací zmizí i plány, které k ní vedou.

## 0.2.0 — 2026-12-29

- Odpověď telefonu nese `next_at`, kdy se má ozvat znovu, i když leží; časová pravidla se vyhodnotí ještě před odpovědí.
- Událost z kalendáře může mít známou lokaci. Zůstává v Kacey, do kalendáře se nic nezapisuje. Nástroj `app_event_place`.
- Upozornění může ukazovat na úkol: hotový už nepřipomene, se smazaným zmizí.
- Mapové podklady z OpenStreetMap stahuje a ukládá Kacey, prohlížeč s dodavatelem nemluví.
- Mapa bez knihovny (`client/map.js`): posun, přiblížení, bod, štětec a guma prstem i myší. Štětec může mít víc tahů.

## 0.1.0 — 2026-12-29

- Serverová část: známé lokace (bod, štětec), stav na cestě / mimo známou lokaci, přesuny od plánu po skutečný průběh,
  upozornění při odchodu a příchodu, večerní návrh světové lokace, víc telefonů. Bez obrazovek; sledování je vypnuté.
