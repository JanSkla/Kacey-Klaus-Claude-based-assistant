# music — changelog

## 1.0.9 — 2026-12-29

- Vinyl se otevírá přes Kacey na `/hudba/` místo portu 8081: je za přihlášením, jde otevřít i přes https a jeho
  tlačítka pro Kacey fungují i se zapnutým přihlášením.

## 1.0.8 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.7 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.14). Přehrávač se otevírá jako okno Hraje, i na telefonu. Nastavení má přepínač a posuvník.

## 1.0.6 — 2026-12-23

- Přehrávač v horní liště je v užším okně (do 1000 px) kratší, aby se vešel název stránky.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“: blok na stránce Domů bez rámečku, nadpis a řádky.

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.3 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.2 — 2026-12-22

- The header player's "Otevřít" is no longer cut off (`.mini__play` grows with its label).

## 1.0.1

- The block `music.now` is composed from `k.ui` (card, button); no visible change, its
  title is now a heading.

## 1.0.0 — ported from KC 1.0.23

- The header mini player, the vinyl visual over the kiosk page and the ducker
  move out of the monolith into this plugin (see PORTED.md).
- nowplayingd's status feed is read once by the server and handed to pages as
  `music.status` frames; the controls and the turntable sprite go through
  `/p/music/…` instead of each browser talking to `:8081`.
- New: the "Hraje" layout block; music.v1 lets other plugins duck the music by name.
- `POST /api/screen/vinyl` (frozen) is served by the plugin.
