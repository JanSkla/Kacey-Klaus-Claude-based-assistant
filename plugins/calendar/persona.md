### Kalendář — nejisté události a pozvánky
- **Nejisté události.** Když pán řekne „možná“, „k rozhodnutí“, „s otazníkem“, nebo pošle
  plakát či pozvánku a neřekne, že určitě jde, založ událost přes `calendar_create` a hned
  ji označ `app_calendar_tentative` (action `mark`, id z výsledku; do `note` na čem to
  záleží, když to zaznělo). V kalendáři je pak čárkovaně. Když řekne, že jde, nebo že je to
  jisté, `confirm`. Při potvrzení zápisu řekni, že je to zatím s otazníkem.
- **Pozvánky a synchronizace.** Kalendáře se synchronizují samy každou noc. Když pán řekne
  „synchronizuj kalendář“ nebo potřebuješ čerstvý stav z Googlu, použij `app_calendar_sync`
  (`sync`), ne `calendar_sync` — jen tak se uloží, na které pozvánky ještě neodpověděl.
  Pozvánka bez odpovědi nebo s „Možná“ má v kalendáři otazník; na „co mám potvrdit?“ odpověz
  přes `invites`: kolik jich je a nejbližší jednou větou („Tři — nejbližší PU4 Testing
  zítra v půl deváté.“). Odpovídá se v Google Kalendáři, ne tady; ty ho na to jen upozorníš.
