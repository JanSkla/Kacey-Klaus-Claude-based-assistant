# storage — changelog

## 1.0.8 — 2026-12-28

- Soubory leží ve složce pluginu. Z `data/storage` se zkopírují při prvním startu a stará složka zůstane.
- Aplikace v telefonu ukládá soubory zase přímo, i ty velké. Verze 1.0.7 je nejdřív celé načítala do paměti.

## 1.0.7 — 2026-12-24

- Stahování na telefonu funguje, v prohlížeči i v aplikaci z plochy. Příčina: stažení
  odcházelo s hlavičkou `Content-Security-Policy: sandbox` a mobilní prohlížeč ho bral
  jako stažení ze sandboxu bez `allow-downloads`, takže ho zahodil. Teď má stažení
  `default-src 'none'`, `nosniff` a vždy `application/octet-stream`, takže prohlížeč
  soubor nepřejmenuje podle typu a přípona zůstane.
- Na telefonu si stránka soubor (do 300 MB) stáhne sama a uloží ho pod jeho jménem;
  řádek a tlačítko v náhledu ukazují, kolik procent už je stažené. Chyba (smazaný
  soubor, přerušené spojení) se ozve česky a nabídne Zkusit znovu. Větší soubor jde
  přímým odkazem.
- iPhone v aplikaci z plochy soubor uložit neumí: tam soubor otevřu v nabídce Sdílet
  (Uložit do Souborů, Uložit obrázek).
- Počítač stahuje stejně jako dřív.

## 1.0.6 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.4 — 2026-12-23

- Nový vzhled Signál: stránka a okna ve společném rozložení.

## 1.0.3 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.2 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.1 — 2026-11-12

- The block `storage.recent` is composed from `k.ui.card`; no visible change. CSS that
  repeated the shared card is gone.

## 1.0.0 — 2026-11-11
- Ported from Kacey 1 (KC 1.0.23): storage.js, server.js `/api/storage*`, app-tools.js
  `app_storage`, db.js `kacey_file`, public/js/views/storage.js, public/js/core/filekind.js
  (now `shared/filekind.js`), the storage section, `#stView` sheet and styles, persona
  "Úložiště". Behaviour, texts, routes and the tool unchanged.
- New: block `storage.recent` (the newest files) for the layout mesh; service `storage.v1`;
  local event `storage.changed`; daily purge job at 04:10; `health()` reports rows whose
  bytes are missing on disk.
