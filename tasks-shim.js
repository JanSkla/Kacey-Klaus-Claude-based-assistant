/* =========================================================================
   SHIM until night-and-morning cutover — the tasks plugin (plugins/tasks,
   service tasks.v1) owns the tasks, their checklists and tags now. The
   Kacey 1 code that is not a plugin yet (appstate.get() for dream.js,
   app-tools app_read, /api/next; nightstore.js generated tasks; dream.js)
   reaches them through here. server.js binds the live service right after
   the skeleton is created (bindTasksService).

   Unbound (the legacy unit tests run without a skeleton) this answers from
   a private in-memory store with the plugin's own schema and code
   (plugins/tasks/server/standalone.js), so those tests keep exercising the
   real rules. Bound but the plugin is off: no tasks, writes are dropped.
   Delete this file when night-and-morning is a plugin (it will
   ctx.services.use('tasks.v1') instead).
   ========================================================================= */

import { openStandalone } from './plugins/tasks/server/standalone.js';

let getter = null;
let local = null;

export function bindTasksService(fn) { getter = typeof fn === 'function' ? fn : null; }

/** The tasks.v1 service, or null when the plugin is off. */
export function tasksService() {
  if (getter) { try { return getter() || null; } catch { return null; } }
  if (!local) local = openStandalone().store;
  return local && {
    list: () => local.read(), get: (id) => local.get(id), rev: () => local.rev(), bump: () => local.bump(),
    replace: (l, o) => local.write(l, o), add: (t, o) => local.add(t, o), update: (id, p, o) => local.update(id, p, o),
    remove: (id, o) => local.remove(id, o), checklists: () => local.checklists(), setChecklists: (a, o) => local.setChecklists(a, o),
    tags: () => local.tags(), setTags: (l, o) => local.setTags(l, o), describeText: () => local.describeText(),
    generator: local.generator,
  };
}

/** Tests: start the unbound store over. */
export function resetLocalTasks() { local = null; }

export const tasksList = () => tasksService()?.list() ?? [];
export const tasksChecklists = () => tasksService()?.checklists() ?? {};
export const tasksTags = () => tasksService()?.tags() ?? null;
export const bumpTasksRev = () => tasksService()?.bump() ?? 0;
export const generator = () => tasksService()?.generator ?? null;
