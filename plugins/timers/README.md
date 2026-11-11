# timers — Časovače

Kuchyňské časovače: rychlé délky, vlastní minuty/sekundy, pojmenované uložené
časovače. Běžící časovače žijí jen ve stránce (reload je zahodí — záměrně);
server drží jen uložené předvolby.

## Server service `timers.v1`

- `presets() -> [{ label, secs }]` — uložené časovače (výchozích pět z Kacey 1, dokud nikdo neuloží).
- `setPresets(list, { origin? }) -> [{ label, secs }]` — nahradí seznam (vyčištěný: neprázdný unikátní label, 1..36059 s, max 100).

## Client service `timers.v1`

- `start(secs, name?)` — spustí časovač ve stránce.
- `active() -> [{ id, label, total, left, running }]`.

## App section

`timers` = `{ presets }` (GET /api/app, PUT /api/app/timers s `origin`; skeleton vysílá `app_changed`).

## Events

- `timers.changed { origin }` — po zápisu předvoleb.

## Surfaces

- view `timer` (#timer, `view--split`, nav order 55);
- block `running` (Časovače — co běží, rychlé 5/10/15/30 min).

## Settings

Žádná. Data: plugin kv `presets` (import z Kacey 1 `kacey_kv['timers.presets']`).
