# tasks — changelog

## 1.0.7 — 2026-12-28

- Seznamy úkolů a štítky mají vlastní tabulky (`p_tasks_checklist`, `_checklist_item`, `_tag`), dřív ležely
  jako texty v `core_kv`. Vzhled ani chování se nemění.

## 1.0.6 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.5 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.14). Seznamy na stránce mají rámeček a stín stejný jako lístečky.

## 1.0.4 — 2026-12-23

- Nový vzhled „Signál“ (KC 2.0.8).

## 1.0.3 — 2026-12-23

- Colours and shared pieces of the new look "Signál" (KC 2.0.6): what the accent said in a line or a word is now `--mark`, literals became tokens. No change in function.

## 1.0.2 — 2026-11-12

- The block `tasks.today` is composed from `k.ui` (card, quickAdd); no visible change.

## 1.0.1 — 2026-11-12

Fixed: editing the tags in the browser (rename, describe, add, delete, undo)
saved them into the old settings section, which no longer keeps them — every
edit was lost on reload. They are written to the plugin's own app section
`taskTags` now (core cleanup, KC 2.0.0).

## 1.0.0 — 2026-11-09

Ported from Kacey 1 (KC 1.0.23): the tasks list (by when / by tag, due editor,
tag editing and drag), the phone dock and Termín sheet, the checklist runner
and the desktop runwins, focus mode, the today panel, Kacey's
`app_task_add` / `app_task_update` / `app_task_list` / `app_task_tags`, the
tasks revision with the 409 contract, the night routine's generated tasks and
the suppress list. New: service `tasks.v1` (with `generator`), event
`tasks.changed`, block **Dnešní úkoly** (`tasks.today`), the accepted
proposal's details kept on the task (`proposal`) instead of a read-time join.
Data imported from klaus.db by `migrations/002_legacy.js`.
