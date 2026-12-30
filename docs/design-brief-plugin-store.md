# Obchod s pluginy

Návrh: https://claude.ai/artifact/CWMcLz3GMxDNWWQeEB7Uwg (30. 12. 2026, schválený a postavený v KC 2.1.0, kromě tlačítka „Natočit ukázku“).
Filmy a zdroj plátna: [tools/plugin-films](../tools/plugin-films/BRIEF.md).

**Co majitel chtěl:** kromě základu je všechno plugin; vybírání a zapínání co nejjednodušší; pluginy vedle sebe ve čtvercích,
každý s obrázkem; ke každému krátké video, jak funguje; jednoduchý import; vzhled Kacey.

**Jak to návrh řeší**
- Stránka **Pluginy** se změní v mřížku dlaždic. Není zvlášť obchod a zvlášť seznam: plný čtvereček = zapnutý, prázdný = vypnutý.
- Web: vlevo vybraný plugin (film, tři věci, tlačítko, co smí), vpravo mřížka. Telefon: dvě dlaždice vedle sebe, klepnutí otevře film přes šířku.
- Jedno tlačítko **Zapnout**. Co plugin potřebuje, zapne se s ním a je to napsané pod tlačítkem.
- **Základ** (chat, paměť, kalendář, nastavení) nejde vypnout.
- **Přidat vlastní**: soubor `.kpz`, nebo věta pro Kacey (self-build). Před zapnutím se ukáže, co bude smět; povoluje majitel.
- Plugin bez videa má na dlaždici svoji značku. **První výběr** je pro nové nainstalování.

**Co při stavbě chybí v kostře**
- V manifestu místo pro film a obrázek (den, večer) a věty pro obchod: `line`, tři `does`, česky `may` ze `capabilities`.
- Filmy jako MP4 v balíčku pluginu; `.kpz` má limit 20 MB, jeden film má do 0,6 MB.
- Zapnutí i s tím, co plugin potřebuje, jedním požadavkem; dnes to server odmítne a ptá se.
- „Natočit ukázku“ pro cizí plugin je jen nápad, nic takového Kacey zatím neumí.
