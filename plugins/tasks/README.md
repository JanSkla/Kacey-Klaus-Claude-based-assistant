# tasks — Úkoly

Tasks with a due date (or none) and one of the owner's tags, grouped by when
(po termínu · dnes · tento týden · později · bez termínu) or by tag; a task's
own checklist (Seznam u úkolu: the phone's full-screen runner, the desktop's
floating windows); focus mode; the **Dnešní úkoly** block; Kacey's four tools;
the night routine's generated tasks (rule / accepted proposal) with the "why"
panel. Ported from Kacey 1 (KC 1.0.23) — see [PORTED.md](PORTED.md).

## Service `tasks.v1`

`ctx.services.use('tasks.v1')` (server). A task in every answer is the
browser's shape: `{ id, label, meta, done, due_at, duration?, tag, sensitivity,
created, origin: 'user'|'rule'|'dream', rule_id?, source_key?, reason?, note?,
proposal?: { decided_at, about_start, about_event } }`. `due_at` is local
`'YYYY-MM-DD'` or `'YYYY-MM-DDTHH:MM'` or `null`; the groups are computed
(`public/js/core/due.js`, logical day from 04:00), never stored.

| method | |
|---|---|
| `list()` → `[task]` | in the owner's order |
| `get(id)` → `task \| null` | |
| `rev()` → `number` | the revision the list is at |
| `bump()` → `number` | bump it (a writer outside the service changed what the list depends on) |
| `replace(list, { baseRev?, origin? })` → `rev` | replace the whole list. A stale `baseRev` throws `{ code: 'CONFLICT', rev }` (HTTP 409) and writes nothing. Generation columns are carried over by id; a missing generated task is suppressed for good |
| `add({ label, due_at?, tag?, meta?, duration?, sensitivity?, id? }, { baseRev?, origin? })` → `task` | no tag → guessed from the words |
| `update(id, patch, opts)` → `task \| null` | patch of `label, meta, done, due_at, duration, tag, sensitivity` |
| `remove(id, opts)` → `boolean` | |
| `checklists()` → `{ taskId: [{ id, label, note, done }] }` | |
| `setChecklists(all, { origin? })` → cleaned (`shared/tasklist.js`) | |
| `tags()` → `[{ id, name, hint? }]` | the starting five until the owner changes them |
| `setTags(list, { origin? })` → cleaned | |
| `describeText()` → `string` | the ŠTÍTKY + TASKS part of `app_read` |
| `generator` | the night routine's writer, below |

`generator` (docs/DREAM.md §9) — the only writer of the generation columns;
every write bumps the revision so an older page copy gets a 409:

| method | |
|---|---|
| `insert({ task_id, label, meta?, due_at?, duration_min?, sensitivity?, origin: 'rule'\|'dream', rule_id?, source_key?, reason?, note?, checklist?: [label], proposal? })` → `task` | tagged by its text |
| `list({ origin = 'rule', undoneOnly = true })` → raw rows (`task_id, label, due_at, done, source_key, note, …`) | |
| `withdraw(taskId)` | its source is gone: task and checklist go, no suppress entry |
| `move(taskId, dueAt)` | follow a moved source |
| `setNote(sourceKey, note)` | |
| `suppress(sourceKey, 'deleted'\|'merged')` | |
| `bySourceKey(key)` → raw row \| null | |
| `existingKeys()` / `suppressedKeys()` → `[key]` | |

## Legacy app sections (SKELETON-API §4.10)

`GET /api/app` → `tasks`, `tasksRev` (read only), `checklists`, `taskTags`.
`PUT /api/app/tasks { value, base_rev, origin }` → `{ ok, value, tasksRev }`, or
409 `{ tasksRev }` on a stale copy; `PUT /api/app/checklists|taskTags { value, origin }`.
The skeleton broadcasts `app_changed { section, origin }`; the page whose
`origin` it is skips it, other pages reload quietly (`public/js/core/store.js`
`ORIGIN`, `net/protocol.js`).

## Tools

`app_task_add`, `app_task_update`, `app_task_list`, `app_task_tags` (MCP server
`tasks`; the Kacey 1 names `mcp__kacey-app__app_task_*` are aliased). A write
broadcasts `app_changed { section, undo }` — the page offers Vrátit zpět.
Persona: [persona.md](persona.md) (Štítky úkolů, Seznam u úkolu).

## Events and frames

- `tasks.changed { what: 'tasks'|'checklists'|'tags', origin }` — after any
  write, at most one per kind per tick (forwarded to browsers).
- frames: the core `app_changed` only.

## Client

- views `tasks` (nav: Úkoly, primary, order 20, icon `check`, badge = open
  tasks due today or overdue), `task` (phone runner), `focus`;
- block `tasks.today` (Dnešní úkoly; also mounted in the home rail's
  `data-block-slot`);
- overlay `runwins` (desktop checklist windows, positions in localStorage
  `kacey.tasks.runwins`);
- client service `tasks.v1`: `tasks()`, `toggleTask(id)`, `whenText(t)`,
  `taskSummary()` → `{ due, overdue, open }`, `timedTasksOn(date)`,
  `openWhen(id)`, `openRunner(id)`, `openFocus(id)`;
- uses the client services `night.v1` (`night`, `editRule`, `ruleOrigin`) and
  `calendar.v1` (`openDay`) when present (today the shell provides them).

## Settings

| key | scope | |
|---|---|---|
| `view` | device | `'time'` \| `'tag'` — the list by when or by tag (Kacey 1 key `kacey.tasks.view` is read once) |

## Data

kacey.db `p_tasks_task`, `p_tasks_suppress`, `p_tasks_checklist` with `_checklist_item`, `p_tasks_tag`; kv `tasks:rev`. Migration `002_legacy.js` imports Kacey 1's `kacey_task`,
`kacey_proposal` (join), `kacey_dream_suppress` and `kacey_kv` (`tasks.rev`,
`checklists`, `settings.taskTags`) from klaus.db, read-only and idempotently.
