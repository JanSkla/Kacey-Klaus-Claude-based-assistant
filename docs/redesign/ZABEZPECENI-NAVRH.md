# Zabezpečení Kacey: návrh

Stav 28. 12. 2026, KC 2.0.19. Nic z návrhu ještě není postavené.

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

- **Heslo** nastavené příkazem na kaceybody, uložené jen jako otisk (scrypt). Omezený počet pokusů.
- **Počítač:** heslo, pak si zařízení pamatuje přihlášení. Později Windows Hello (passkey přes https adresu).
- **Mobil:** poprvé heslo, pak otisk prstu při otevření aplikace. Klíč leží v zabezpečeném úložišti telefonu.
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
- **Světla a hudba:** jejich služby (8080, 8081) dnes poslouchají i přímo v Tailscale. Půjdou jen přes Kacey.

**Zapomenuté heslo:** nové se nastaví přes SSH. Z přihlášení se tak nejde zamknout navždy.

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
má notebook v ruce. Klíč k oddílu je potřeba uložit i mimo notebook (správce hesel), jinak jsou data po zapomenutí pryč.

**Pořadí:** kopie, kontrola, přepnutí, zkouška, a teprve potom smazání nešifrovaných originálů, jen s výslovným
souhlasem. Zbytky smazaných souborů na disku je potřeba přepsat; jistotu dá až nová instalace s celým diskem.

**Co neřeší:** zapnutý notebook má oddíl odemčený. Tam chrání část A a heslo systému.

## Část C: drobnosti

1. Práva `700`/`600` na `/var/lib/kacey` a zálohy.
2. SSH jen přes Tailscale. Napřed ověřit druhou cestu dovnitř: bez ní by chyba odřízla notebook, ke kterému se teď
   nikdo fyzicky nedostane.
3. Dvoufázové ověření na účtu, kterým se přihlašuje Tailscale: kdo ho získá, přidá si vlastní zařízení.
4. Šifrovaná noční záloha mimo notebook.
5. U notebooku, až to půjde: heslo do BIOSu, zákaz startu z USB, Secure Boot.

## Pořadí prací

1. Část A na serveru, počítači a displeji (nová obrazovka jde podle DESIGN.md §0 napřed přes Claude Design).
2. Část A v aplikaci: otisk prstu, nové APK. Nahraje se před zapnutím přihlášení, jinak přestanou chodit oznámení.
3. Část C1 až C4.
4. Část B, ideálně až u notebooku. Na dálku jde také, ale po každém výpadku proudu bude Kacey čekat na heslo.
