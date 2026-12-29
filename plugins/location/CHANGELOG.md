# location — changelog

## 0.2.0 — 2026-12-29

- Odpověď telefonu nese `next_at`, kdy se má ozvat znovu, i když leží; časová pravidla se vyhodnotí ještě před odpovědí.
- Událost z kalendáře může mít známou lokaci. Zůstává v Kacey, do kalendáře se nic nezapisuje. Nástroj `app_event_place`.
- Upozornění může ukazovat na úkol: hotový už nepřipomene, se smazaným zmizí.
- Mapové podklady z OpenStreetMap stahuje a ukládá Kacey, prohlížeč s dodavatelem nemluví.
- Mapa bez knihovny (`client/map.js`): posun, přiblížení, bod, štětec a guma prstem i myší. Štětec může mít víc tahů.

## 0.1.0 — 2026-12-29

- Serverová část: známé lokace (bod, štětec), stav na cestě / mimo známou lokaci, přesuny od plánu po skutečný průběh,
  upozornění při odchodu a příchodu, večerní návrh světové lokace, víc telefonů. Bez obrazovek; sledování je vypnuté.
