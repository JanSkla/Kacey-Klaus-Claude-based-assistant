/* =========================================================================
   tasks — server entry (Kacey 1: appstate.js tasks/checklists/taskTags,
   app-tools.js app_task_*, nightstore.js generated tasks).

   - service tasks.v1 (README.md): the list with its revision and the 409
     contract, tags, checklists, and `generator` for the night run;
   - the legacy app sections tasks, checklists, taskTags (+ read-only
     tasksRev) that the browser's store.js reads in GET /api/app and writes
     with PUT /api/app/:section (base_rev → 409 on a stale copy, origin →
     the page that wrote it skips its own app_changed echo);
   - Kacey's tools app_task_add / app_task_update / app_task_list /
     app_task_tags (an app_changed frame with the previous value = undo);
   - describe() for app_read (ŠTÍTKY + TASKS), health, preview seed.
   Event: tasks.changed { what: 'tasks'|'checklists'|'tags', origin } after
   any write, coalesced to one per tick.
   ========================================================================= */

import { createTaskStore } from './store.js';
import { defineTools, INSTRUCTIONS } from './tools.js';

export async function start(ctx) {
  const pendingEvents = new Map();   // what -> origin
  let flush = null;
  function changed(what, info = {}) {
    pendingEvents.set(what, info.origin ?? null);
    if (flush) return;
    flush = setImmediate(() => {
      flush = null;
      const list = [...pendingEvents.entries()];
      pendingEvents.clear();
      for (const [w, origin] of list) ctx.events.emit('tasks.changed', { what: w, origin });
    });
  }
  ctx.onStop(() => { if (flush) clearImmediate(flush); flush = null; });

  const store = createTaskStore({
    db: ctx.db,
    kv: ctx.kv,
    changed,
    startHour: ctx.config.LOGICAL_DAY_START_HOUR ?? 4,
  });

  ctx.services.provide('tasks.v1', {
    /** () -> [task] in the browser's shape ({ id, label, meta, done, due_at, duration?, tag, sensitivity, created, origin, rule_id?, source_key?, reason?, note?, proposal? }) */
    list: () => store.read(),
    /** (id) -> task | null */
    get: (id) => store.get(id),
    /** () -> number — the revision the list is at */
    rev: () => store.rev(),
    /** () -> number — bump the revision (a writer outside this service changed something tasks depend on) */
    bump: () => store.bump(),
    /** (list, { baseRev?, origin? }) -> rev. Replace the whole list; a stale baseRev throws { code: 'CONFLICT', rev } */
    replace: (list, opts) => store.write(list, opts),
    /** ({ label, due_at?, tag?, meta?, duration?, sensitivity?, id? }, { baseRev?, origin? }) -> task */
    add: (task, opts) => store.add(task, opts),
    /** (id, patch, { baseRev?, origin? }) -> task | null */
    update: (id, patch, opts) => store.update(id, patch, opts),
    /** (id, { baseRev?, origin? }) -> boolean */
    remove: (id, opts) => store.remove(id, opts),
    /** () -> { taskId: [{ id, label, note, done }] } */
    checklists: () => store.checklists(),
    /** (all, { origin? }) -> cleaned */
    setChecklists: (all, opts) => store.setChecklists(all, opts),
    /** () -> [{ id, name, hint? }] — the owner's tags (the starting five until changed) */
    tags: () => store.tags(),
    /** (list, { origin? }) -> cleaned */
    setTags: (list, opts) => store.setTags(list, opts),
    /** () -> the ŠTÍTKY + TASKS text of app_read */
    describeText: () => store.describeText(),
    /** The night routine's writer (docs/DREAM.md §9). */
    generator: store.generator,
  });

  /* ---- the legacy app document (SKELETON-API §4.10) ---------------------- */
  ctx.appSection('tasks', {
    read: () => store.read(),
    write: (value, { origin, rev } = {}) => {
      const next = store.write(value, { baseRev: rev, origin });
      return { value: store.read(), tasksRev: next };
    },
  });
  ctx.appSection('tasksRev', { read: () => store.rev() });
  ctx.appSection('checklists', {
    read: () => store.checklists(),
    write: (value, { origin } = {}) => ({ value: store.setChecklists(value, { origin }) }),
  });
  ctx.appSection('taskTags', {
    read: () => store.tags(),
    write: (value, { origin } = {}) => ({ value: store.setTags(value, { origin }) }),
  });

  /* ---- Kacey's tools -------------------------------------------------------- */
  const wrote = (section, undo) => ctx.frames.broadcast({ type: 'app_changed', section, undo });
  defineTools((def) => ctx.tools.define(def), store, wrote);
  ctx.tools.instructions(INSTRUCTIONS);

  /* app_read: the text carries its own ŠTÍTKY / TASKS heads. */
  ctx.describe(() => ({ title: 'Úkoly', text: store.describeText(), raw: true }));

  ctx.health(() => {
    const open = store.read().filter((t) => !t.done).length;
    return { ok: true, detail: `úkolů ${store.count()} (otevřených ${open}) · revize ${store.rev()} · štítků ${store.tags().length}` };
  });

  /* A candidate / preview starts with something to look at. */
  ctx.previewSeed(async () => {
    if (store.count()) return;
    const day = ctx.clock.logicalDay();
    store.write([
      { id: 't_seed1', label: 'Zavolat do banky', due_at: `${day}T09:00`, tag: 'prace', meta: 'ukázka' },
      { id: 't_seed2', label: 'Koupit dárek mámě', due_at: day, tag: 'rodina', meta: 'ukázka' },
      { id: 't_seed3', label: 'Přečíst knihu', due_at: null, tag: 'volno', meta: 'ukázka' },
    ]);
    store.setChecklists({ t_seed2: [{ id: 'c1', label: 'Přání', note: '', done: false }, { id: 'c2', label: 'Květiny', note: '', done: true }] });
  });
}
