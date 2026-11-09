// The plugin's store and tools without the skeleton (server/standalone.js),
// dressed in the names the Kacey 1 tests used (appstate.get/setSection,
// APP_TOOLS, setWriteListener), so those tests moved here nearly verbatim.
// Not a test itself: run-all skips files starting with '_'.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStandalone } from '../server/standalone.js';
import { defineTools } from '../server/tools.js';
import { ConflictError } from '../server/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
export const repoUrl = (...rel) => pathToFileURL(path.join(REPO, ...rel)).href;

export function rig() {
  const sa = openStandalone();
  const { store, raw } = sa;
  let onWrite = () => {};
  const tools = [];
  defineTools((def) => tools.push(def), store, (section, undo) => onWrite(section, undo));
  // app_read, the TASKS part (Kacey 1 app-tools.js; Kacey 2 the plugin's describe()).
  tools.push({ name: 'app_read', handler: async () => ({ content: [{ type: 'text', text: store.describeText() }] }) });

  let otherSettings = { hue: 193 };
  const appstate = {
    get: () => ({
      tasks: store.read(),
      tasksRev: store.rev(),
      checklists: store.checklists(),
      settings: { ...otherSettings, taskTags: store.tags() },
    }),
    /* The sections as the browser writes them; 'settings' carries taskTags
       the way Kacey 1 stored them (now the plugin's section taskTags). */
    setSection(name, value, { baseRev } = {}) {
      if (name === 'tasks') return store.write(value, { baseRev });
      if (name === 'checklists') return store.setChecklists(value);
      if (name === 'taskTags') return store.setTags(value);
      if (name === 'settings') {
        const { taskTags, ...rest } = value || {};
        otherSettings = rest;
        if (Array.isArray(taskTags)) store.setTags(taskTags);
        return appstate.get().settings;
      }
      throw new Error(`unknown section "${name}"`);
    },
    tasksRev: () => store.rev(),
    bumpTasksRev: () => store.bump(),
  };
  return {
    store, raw, appstate, ConflictError,
    APP_TOOLS: tools,
    APP_TOOL_NAMES: tools.filter((t) => t.name !== 'app_read').map((t) => `mcp__tasks__${t.name}`),
    setWriteListener(fn) { onWrite = typeof fn === 'function' ? fn : () => {}; },
    call: (name, args) => tools.find((t) => t.name === name).handler(args, {}),
    close: () => sa.close(),
  };
}
