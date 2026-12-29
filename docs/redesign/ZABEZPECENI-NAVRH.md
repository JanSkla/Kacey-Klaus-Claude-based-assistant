# Zabezpečení Kacey: návrh

Stav 29. 12. 2026: přihlášení (část A) je postavené v KC 2.0.20 a aplikaci 1.3, od 3:04
zapnuté na kaceybody. Kiosk běží od 29. 12. 2026 pod vlastním uživatelem (`tools/kiosk-user.sh`). Od 13:35 se displej dostane jen na Kacey (KC 2.0.21). Zbývá vyzkoušet zvuk, „KC“ a druhý monitor.
Chybí části B a C. Postup: [MIGRATION.md](MIGRATION.md), poslední části.

**Zadání:** kdo se fyzicky dostane k notebooku, nesmí se dostat k datům ani ovládat Kacey. Stejně chráněný má být
přístup přes síť. Heslo, na mobilu otisk prstu.

## Co platí dnes (ověřeno čtením na kaceybody)

| Oblast | Stav |
|---|---|
| Přístup z internetu | Kacey poslouchá jen na adrese v Tailscale a na notebooku samotném. Veřejně (Funnel) není nic. V síti jsou 4 zařízení, všechna pod jedním účtem. |
| Přihlášení do Kacey | Žádné. Kdo má odemčené zařízení v Tailscale, vidí a ovládá všechno. |
| Displej u postele | Kiosk se spustí sám po startu, bez hesla, pod stejným uživatelem, kterému patří data. |
| Disk | Nešifrovaný (LVM + ext4). Po vyndání disku nebo startu z USB jde přečíst všechno. Swap taky nešifrovaný. |
| Secure Boot | Vypnutý. Zavaděč nemá heslo. |
| SSH | Poslouchá na všech sítích, i na domácí, a přijímá heslo. |
| Práva k souborům | Databáze a zálohy jsou čitelné pro všechny účty v počítači (dnes je tam jen jeden). |
| Cizí stránka v prohlížeči | WebSocket `/ws` nekontroluje, odkud spojení přišlo (vyčteno z kódu, nezkoušeno). |
| Zálohy | Jen na stejném disku. |

## Část A: přihlášení do Kacey (počítač, mobil, displej u postele)

- **Heslo** nastavené příkazem na kaceybody, uložené jen jako otisk (scrypt). Po chybných pokusech se čeká,
  nikdy se nic nezamkne natrvalo (viz „Aby ses nezamkl venku“).
- **Počítač:** heslo, pak si zařízení pamatuje přihlášení. Později Windows Hello (passkey přes https adresu).
- **Mobil:** poprvé heslo, pak otisk prstu při otevření aplikace. Přihlášení leží v soukromém
  úložišti aplikace a zámek hlídá obrazovku; ztracený telefon se odhlašuje na dálku.
  Bublina a sdílení projdou stejným zámkem. Potřebuje nové APK. Přeposílání oznámení má vlastní klíč zařízení,
  který umí jen oznámení odeslat, takže funguje i při zamčené aplikaci.
- **Displej u postele:** zámek s PINem. Zamčený ukazuje jen hodiny. Neposlouchá „KC“, nečte brief, neukazuje oznámení
  a neovládá světla ani hudbu. Budík (zvuk bez obsahu) funguje.
- **Kdy se displej zamkne sám:** po startu, po odpojení od nabíječky, po ztrátě domácí Wi-Fi, a příkazem z mobilu.
- **Přehled zařízení** v Nastavení: seznam přihlášených, odhlášení ztraceného telefonu, „zamknout všechno“.
- **Server:** kontrola na jednom místě před vším (stránky, `/api`, `/p/*`, `/lights/`, `/preview`, `/ws`) i pro
  notebook samotný. Bez přihlášení jen `/api/health` a přihlašovací stránka. Kontrola původu spojení.
- **Kiosk:** vlastní uživatel bez přístupu k datům. Prohlížeč dnes běží pod uživatelem, který data vlastní, takže
  by přes adresu `file://` nejspíš šla otevřít i při zamčené Kacey (nezkoušeno).
- **Světla a hudba:** jejich služby (8080, 8081) dnes poslouchají i přímo v Tailscale. Půjdou jen přes Kacey. Z displeje u postele to platí od KC 2.0.21 a `tools/kiosk-user.sh`; ze zařízení v Tailscale zatím ne.

### Aby ses nezamkl venku

Platí jako požadavek: žádný počet chybných pokusů nesmí přístup zavřít natrvalo ani smazat data.

| Co se stane | Co udělá Kacey | Jak se dostaneš dovnitř |
|---|---|---|
| Spleteš heslo nebo PIN | Prvních 5 pokusů bez čekání, pak pauza 30 s, 1 min, 2 min, nejvýš 5 min. | Počkáš a zkusíš to znovu, kolikrát chceš. |
| Hádá někdo cizí | Pauza platí jen pro zařízení, ze kterého hádá. | Tvoje přihlášená zařízení fungují dál. |
| Telefon nepozná otisk | Nabídne heslo. | Heslem. |
| Zapomeneš PIN displeje | Nic se nemaže. | Displej odemkneš z přihlášeného mobilu nebo heslem. |
| Zapomeneš heslo | Nic se nemaže. | Přes SSH jedním příkazem nastavíš nové. |
| Ztratíš telefon | Odhlásíš ho z počítače. | Počítačem a heslem. |
| Přihlášení se rozbije chybou v kódu | SSH na Kacey nezávisí. | Přes SSH ho vypneš jedním příkazem nebo se vrátíš na předchozí verzi. |
| Zapomeneš heslo k šifrovaným datům (část B) | Pokusy nejsou omezené. | Záložním klíčem uloženým mimo notebook. **Bez hesla i klíče jsou data pryč.** |
| Přijdeš o účet, kterým se hlásí Tailscale | Kacey běží dál. | Druhou cestou SSH z domácí sítě (část C2), nebo u notebooku heslem systému. |

Ověřeno 28. 12. 2026: kaceybody nemá v Tailscale nastavené vypršení, sama se tedy neodpojí. Oběma počítačům přihlášení
vyprší v únoru 2027, pak se jen znovu přihlásí.

**Než se přihlášení zapne**, vyzkouší se na zkušební kopii: 50 chybných pokusů za sebou, nastavení nového hesla,
vypnutí příkazem, chybějící nebo poškozený soubor s heslem a restart. Příkazy k obnově budou sepsané i mimo Kacey.

## Část B: šifrování dat

Přešifrovat celý systém znamená novou instalaci u notebooku. Data ale jdou zašifrovat na dálku a bez restartu
počítače: na disku je asi 828 GB nepřiděleného místa. Vznikne na něm šifrovaný oddíl (LUKS) pro:

- `/var/lib/kacey` (databáze, soubory, zálohy),
- záznamy chatů a přihlášení Claude (`~/.claude`),
- složku `~/Kacey` se starými zálohami,
- klíče z `/etc/kacey.env`.

Swap dostane při každém startu nový náhodný klíč. Systém, Tailscale a SSH zůstanou mimo, takže notebook po restartu
vždy naběhne a dá se k němu připojit.

**Odemčení po restartu počítače:** heslem na dálku přes SSH, později stránkou v mobilu. Do té doby Kacey neběží.
Automatické odemčení čipem TPM by bylo pohodlnější, ale s vypnutým Secure Bootem by nechránilo proti někomu, kdo
má notebook v ruce. Oddíl dostane heslo a záložní klíč. Klíč i kopie
hlavičky oddílu musí ležet mimo notebook (správce hesel). Originály se nesmažou, dokud odemčení záložním klíčem
neprojde zkouškou.

**Pořadí:** kopie, kontrola, přepnutí, zkouška, a teprve potom smazání nešifrovaných originálů, jen s výslovným
souhlasem. Zbytky smazaných souborů na disku je potřeba přepsat; jistotu dá až nová instalace s celým diskem.

**Co neřeší:** zapnutý notebook má oddíl odemčený. Tam chrání část A a heslo systému.

## Část C: drobnosti

1. Práva `700`/`600` na `/var/lib/kacey` a zálohy.
2. SSH: z domácí sítě vypnout heslo, ale nechat přihlášení klíčem jako druhou cestu dovnitř. Heslo se vypne, až
   když přihlášení klíčem prokazatelně funguje. Cesta přes Tailscale se nemění.
3. Dvoufázové ověření na účtu, kterým se přihlašuje Tailscale: kdo ho získá, přidá si vlastní zařízení.
4. Šifrovaná noční záloha mimo notebook. Připraveno 29. 12. 2026 (`tools/backup.sh`, [ZALOHY.md](ZALOHY.md)), zatím na stejném disku, USB disk později.
5. U notebooku, až to půjde: heslo do BIOSu, zákaz startu z USB, Secure Boot.

## Pořadí prací

1. Část A na serveru, počítači a displeji (nová obrazovka jde podle DESIGN.md §0 napřed přes Claude Design).
2. Část A v aplikaci: otisk prstu, nové APK. Nahraje se před zapnutím přihlášení, jinak přestanou chodit oznámení.
3. Část C1 až C4.
4. Část B, ideálně až u notebooku. Na dálku jde také, ale po každém výpadku proudu bude Kacey čekat na heslo.
