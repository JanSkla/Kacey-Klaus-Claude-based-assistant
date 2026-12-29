# Zálohy Kacey

Rozhodnutí z 29. 12. 2026: zatím místně na disku kaceybody, šifrovaně. USB disk se přidá, až ho majitel připojí.

**Zapnuté na kaceybody od 29. 12. 2026 17:27.** První záloha: 250 MB, zabírá 92 MB; zkouška obnovy prošla (`kacey.db` 32 tabulek a
26 501 záznamů, `klaus.db` 64 a 26 263, 37 souborů pluginů). První noční běh 30. 12. v 5:30 ještě neproběhl.

`tools/backup.sh` zálohuje programem [restic](https://restic.net) každý den v 5:30 do `/var/backups/kacey/restic`.

| | |
|---|---|
| **Co** | `/var/lib/kacey` (databáze, soubory pluginů, přihlášení), `~/.claude` (chaty, bez přihlašovacích údajů), `~/Kacey`, `~/kaceyBody_tools`, `~/xtts-setup`, `~/.config`, `~/*.json`, `/etc/kacey.env`, služby v `/etc/systemd/system`, `/usr/local/bin` a `sbin`, profil prohlížeče displeje |
| **Co ne** | `node_modules`, prostředí Pythonu, mezipaměti, starší kopie na disku (`*.bak*`, `data-before-*`, `/var/lib/kacey/backups`), náhledy z Vylepšení (`kacey-upgrades`), modely hlasu |
| **Databáze** | kopii dělá SQLite pod uživatelem, kterému patří, a hned ji zkontroluje. Kacey při tom běží |
| **Kolik** | z 2,9 GB zbyde asi 270 MB (změřeno na kaceybody 29. 12. 2026), volných je tam 57 GB |
| **Jak dlouho** | 7 dní, 4 týdny, 6 měsíců |
| **Klíče** | heslo majitele (není nikde uložené) a náhodný klíč pro noční běh, `/etc/kacey-backup/key`, čte ho jen root |
| **Když se nepovede** | Kacey to ukáže v oznámeních („Záloha se nepovedla“); podrobně `journalctl -u kacey-backup` |
| **Kontrola** | po každé záloze stavba, v neděli se navíc desetina dat přečte zpátky |

## Co to zatím nechrání

- **Smrt disku a krádež notebooku.** Záloha leží na stejném disku jako data. Vrátí smazané a pokažené věci, nic víc.
  To změní až USB disk, a proti krádeži jen když neleží u notebooku.
- **Notebook v cizích rukou.** Klíč pro noční běh leží na nešifrovaném disku a vedle něj i samotná data. Po části B
  (šifrovaný oddíl, [ZABEZPECENI-NAVRH.md](ZABEZPECENI-NAVRH.md)) se tam přesune i `/etc/kacey-backup` a zálohy.

## Zapnutí (spouští majitel, heslo nikdo jiný nevidí)

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && git fetch origin && git merge --ff-only origin/claude/kacey-signal-redesign && sudo bash tools/backup.sh install"
```

Nainstaluje restic z Ubuntu, zeptá se na heslo k zálohám (aspoň 12 znaků, dvakrát), udělá první zálohu, zkusí ji obnovit
stranou a teprve potom zapne časovač. Kacey ani displej se nerestartují. Časovač používá kopii skriptu
`/usr/local/sbin/kacey-backup`; po změně skriptu pustit `install` znovu, heslo zůstane.

## Obnova

- Co je v zálohách: `sudo bash tools/backup.sh status`
- Vytáhnout stranou, běžící Kacey se to nedotkne: `sudo bash tools/backup.sh restore /cesta/ke/složce [ID]`
- Na jiném počítači, jen s heslem majitele: `restic -r <složka restic> restore latest --target <kam>`

Databáze jsou v obnovené složce pod `var/backups/kacey/stage/`, zbytek na svých původních cestách. Návrat do živé Kacey:
zastavit službu, dosavadní `kacey.db*` a `klaus.db*` odložit stranou (nemazat), dát na jejich místo kopie, vlastník
`kaceybody`, spustit.

Vypnutí: `sudo bash tools/backup.sh off`. Zálohy zůstanou.

## Vyzkoušeno

29. 12. 2026 v dočasné kopii Ubuntu 26.04 (restic 0.18.1), databáze v režimu WAL, do kterých se při záloze zapisovalo:
první a další záloha, časovač, obnova jen heslem majitele, špatné heslo, plný disk, poškozená databáze a poškozená
záloha (obě se poznaly), hlášení do Kacey. Uživatel `kaceybody` se k zálohám ani ke klíči nedostane.

## USB disk (až bude připojený)

Druhé úložiště na disku, noční `restic copy` z místního. Nejdřív se podívat, co na disku je; bez výslovného souhlasu
nic neformátovat ani nemazat.
