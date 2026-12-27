# Signál: co se liší od návrhu, co je potřeba rozhodnout a co ověřit

Stav KC 2.0.18, aplikace v telefonu 1.2 (27. 12. 2026).

## Otázky

1. **Přepnout teď** ve Vylepšení pořád přepne celou aplikaci bez posledního potvrzení. Má se zeptat?
2. **Focus** počítá čas nahoru. Návrh kreslí odpočet. Má odpočítávat, a od kolika minut?
3. **Focus a oznámení:** návrh slibuje, že upozornění počkají do konce. Aplikace to neumí. Chceš to?
4. **Vyraz ve 14:30:** aplikace nezná dobu cesty ani místo události. Chceš to doplnit?
5. **Historie konverzací** hledá jen v názvech. Má hledat i v textu?
6. **Projít znovu** u rozhodnutých návrhů aplikace neumí. Chceš to?
7. **Příloha u nového úkolu na telefonu** je nakreslená, ale úkoly přílohy nemají. Chceš je?

## Šířky mezi telefonem a 1440 px

- Do 760 px je telefon.
- Od 761 do 1100 px má menu jen ikony. Stránky se třemi sloupci je mají užší, do 940 px jde třetí sloupec pod ně. Domů má dva sloupce.
- Od 1101 px je všechno jako na obrázku, prostřední sloupec se roztahuje.

## Co se liší a proč

**Zůstalo, i když to v návrhu není,** protože žádná funkce nesměla zmizet:
- Kalendář: měsíc se šipkami, barvy podle zdroje a kategorie, úkoly bez času nad hodinami.
- Časovače: víc časovačů najednou, +1 min, všech 12 rychlých časů.
- Úložiště a Whiteboardy: stahování z řádku, osm barev karet, menu uvnitř plochy.
- Nastavení: stav noci, údaje o modelu a relaci, další kalendáře.
- Pluginy: popis, vše, co plugin nabízí, náhled bloku, sekce Ke zkoušce.
- Vylepšení: pohled Vedle sebe, název větve, úlohy na zkoušku.
- Hudba: otáčející se gramofon v okně Hraje.

**Jinak než na obrázku:**
- Chat a Ráno ukazují den jako seznam, ne jako časovou osu, protože se tam vejde i rutina.
- Pořadí v ranním checklistu mění tlačítka Výš a Níž, ne tažení.
- Nový úkol nemá předvyplněné datum. Datum a čas vybírá okno prohlížeče.
- KC, model a počet tahů jsou jen v Nastavení.
- Text na whiteboardu se píše přímo na kartu, ne v okně.
- Světla ukazují svou vlastní stránku. Ta patří jiné aplikaci a vzhled se jí netýká.
- Úvodní animace běží při každém načtení, dokud nejsou pluginy na místě (tvoje rozhodnutí z 23. 12.), klepnutím ji přeskočíš.
- Křížek na lístečku se nejdřív zeptá.
- Rutina se pojmenovává výběrem štítku, názvy bloků už nejsou v týdenní mřížce.

**Ubylo jako drobnost:** řádek „Rutina pokrývá X h“, tlačítka − a + u hlasitosti (je posuvník po 5), velký nápis Idle v chatu a dlaždice u briefu. Odstín zmizel podle zadání.

**Přibylo:** Vrátit po smazání zápisu v deníku a vzorku hlasu, Odložit u úkolu, ovládání plánovače rutiny klávesnicí.

## Co nešlo ověřit tady

- Mikrofon, slovo KC a mluvená odpověď.
- Světla a hudba s běžící službou, displej u postele.
- Skutečná synchronizace kalendáře.
- Vylepšení celé aplikace od začátku do konce.
- Tahání prstem v plánovači a na whiteboardu.
- Tahle verze na Node 22, který je na kaceybody.
- Skutečný telefon, TalkBack, sdílení do Kacey a oznámení. V emulátoru jsem viděl úvodní obrazovku, bublinu, stránku bez spojení a přepnutí vzhledu.

## Co zkontrolovat v telefonu po instalaci

1. Ikona a bublina mají hvězdičku.
2. Bublina jde zobrazit, skrýt a vrátit dlaždicí v rychlém nastavení.
3. Vypni Tailscale: ukáže se „Kacey není k zastižení“ a Zkusit znovu funguje.
4. V Nastavení přepni Den a Večer: změní se i lišty a úvodní obrazovka.
5. Oznámení zní stejně jako dřív a Čtení oznámení posílá do Kacey.
6. Sdílení snímku obrazovky do Kacey.
