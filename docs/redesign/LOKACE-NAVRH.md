# Lokace a přesuny: zadání a plán stavby

Stav 29. 12. 2026: majitel návrh odsouhlasil a řekl „pustil bych se do implementace“. Zadání vzniklo na tabuli
„Kacey — poloha a cesty“ (https://claude.ai/artifact/UrZtjCq215URWSLSe2caWR); tenhle soubor je jeho přepis pro stavbu.
Větev: `claude/kacey-lokace` (z `claude/kacey-signal-redesign`).

## Co rozhodl majitel

| Věc | Rozhodnutí |
|---|---|
| Dvě úrovně | **Světová** lokace = kde přespávám a mám věci (Praha / Byt, Lázně Bohdaneč / Doma). **Aktuální** = kde jsem přes den (byt, škola, práce, gym). |
| Hranice | Bod s poloměrem 100 m, nebo štětec 50 m na mapě. |
| Zdroj | GPS hlavního telefonu. Víc telefonů později, jeden je hlavní. |
| Tagy | **Na cestě** po opuštění známé lokace. **Mimo známou lokaci** až po 2 hodinách cesty bez plánu, ne po zastavení. Naplánovaný přesun zůstává „na cestě“ do konce plánu, i když trvá déle. |
| Přesun v kalendáři | Odkud a kam, jde zapsat předem. Vývoj bloku: naplánovaný → měl bys vyrazit → vyrazil → skutečný průběh a konec původního plánu. |
| Automatický zápis | Opuštění známé lokace se do kalendáře zapíše samo. |
| Změna světové lokace | Událostí v kalendáři, nebo večerním návrhem 30 minut před spaním: Doma, dočasná, neznámá. Bez reakce se uloží neznámá. |
| Čas spánku | Ten z rutiny (`routine.v1` `hours().sleep`, dnes 22:30). Když se posune tam, posune se i návrh. |
| Upozornění | Váže se na příchod do známé lokace nebo odchod z ní („cestou ze školy nakoupit“). Obchody jako lokace ne. |
| Historie | Nedrží se. Kacey zná jen stav teď a poslední polohu; změny jsou v kalendáři. |
| Soukromí | Přesuny a tagy jen v Kacey, nikdy do Googlu a TimeTree. Přesná poloha smí na mapu. |

## Co jsem doplnil sám (majitel může změnit)

- Poloha s přesností horší než 200 m se nepočítá. Odchod platí až po dvou polohách venku za sebou, čas odchodu je ta první. Když už leží v jiné známé lokaci, odchod je poslední poloha v té staré, nejvýš 45 minut před příchodem.
- Krátká vycházka bez plánu, která skončí tam, kde začala, do 10 minut, se nezapisuje.
- Návrh změny světové lokace přijde, když je blíž jiná světová lokace, nebo když jsem dál než 30 km od té platné
  (jinak by hory nikdy návrh nedostaly).
- „Bez reakce“ se vyhodnotí ve 4:00, kdy Kacey začíná nový den.
- Upozornění „za 10 minut vyraz“ přijde 10 minut předem, „měl bys vyrazit“ v čas plánu.
- Když se po večerním návrhu přece jen vrátím do světové lokace, návrh se sám zruší.
- Naplánovaný přesun, který se protáhne přes konec plánu, změní tag na „mimo“, ale příchod se pořád zapíše k němu.
- Do kalendáře se zapíše i změna světové lokace.
- Model (Claude) dostává jen názvy lokací, nikdy souřadnice.
- Sledování je po instalaci **vypnuté** (nastavení `enabled`).

## Kde co leží

Nový plugin `plugins/location` (`location.v1`), vlastní tabulky v kacey.db:

- `p_location_place`: známá lokace: název, světová ano/ne, pod kterou světovou patří, tvar (bod / štětec), dočasná do kdy
- `p_location_transfer`: přesun: odkud, kam, plán od–do, skutečný odchod a příchod, stav
- `p_location_reminder`: upozornění při příchodu nebo odchodu
- `p_location_device`: telefony, jeden hlavní
- `core_kv` `location:state`: stav teď a poslední poloha (přepisuje se, žádná historie), `location:proposal`: večerní návrh

Rozhodovací pravidla jsou čistý modul `shared/engine.js` bez databáze a hodin, aby šla celá vyzkoušet.
Telefon posílá `POST /api/location` stejným klíčem, kterým posílá oznámení; klíč umí jen tyhle dva zápisy. Odpověď
nese `alerts`, které telefon zazvoní jako u hlídače zpráv.

## Části

1. **Server:** plugin, pravidla, API, nástroje pro Kacey, testy.
2. **Návrh obrazovek v Claude Design** (DESIGN.md §0, nová obrazovka a nový blok): zadání je v
   [design-brief-location.md](../design-brief-location.md).
3. **Obrazovky:** mapa s kreslením lokací, značka stavu, blok přesunu v kalendáři, večerní návrh. Bloky rutiny „Cesta“
   se nesmí ukázat vedle stejného přesunu dvakrát.
4. **Aplikace v telefonu:** poloha na pozadí, upozornění, nové APK.
5. **Nasazení na kaceybody:** až po souhlasu majitele. Doporučení: napřed zašifrovat data
   ([ZABEZPECENI-NAVRH.md](ZABEZPECENI-NAVRH.md), část B), teprve potom sledování zapnout.

**Stav 29. 12. 2026 večer:** části 1–4 jsou hotové (KC 2.0.23, aplikace 1.4), server běží na kaceybody od 22:58, aplikace 1.4 je v telefonu a posílá polohu od 30. 12. Postup je
v [MIGRATION.md](MIGRATION.md), „Locations and transfers“. Automatická světla a monitor s vinylem zatím nejsou; událost
`location.changed` je na ně připravená.

## Návrh obrazovek

Claude Design „Kacey, lokace a přesuny“: https://claude.ai/artifact/Sh1PviSksQmSehS3tM1R8s (29. 12. 2026).

## Rozhraní mezi pluginy v prohlížeči

Kalendář nezná plugin location jinak než přes klientskou službu `location.v1` (`k.use`), a bez něj funguje jako dřív.

- `transfers(fromIso, toIso)` → Promise pole přesunů (řádek z `GET /p/location/transfers`, s `from_name`, `to_name`, `reached_name`)
- `eventPlaces(eventIds)` → Promise `{ [eventId]: { place_id, name } }`
- `state()` → poslední známý `view()` ze serveru (tag, place, world, transfer, proposal, enabled) nebo null
- `onChange(fn)` → zavolá fn po každé změně, vrací odhlášení
- `openTransfer({ id?, date?, start?, from_id?, to_id? })` → otevře okno přesunu (nový, plán k úpravě, nebo hotový ke čtení)
- `mountEventPlace(host, event)` → vykreslí do okna události pole Lokace a připomenutí, vrací `destroy()`
