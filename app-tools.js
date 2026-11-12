/**
 * Kacey — the tools that let her edit the app itself.
 *
 * klaus_memory owns memory and the calendar. This owns the rest of what is on
 * screen that is not a plugin yet: app_read.
 * (The tasks, the weekly routine and the night's rules / morning checklist are plugins:
 * plugins/tasks, plugins/routine, plugins/night-and-morning.) They run in THIS
 * process through the SDK's in-process MCP transport, so a tool call is a
 * function call against appstate.js — no subprocess, no socket, no second copy
 * of the document that could disagree with the one the browser reads.
 *
 * Every write goes through onWrite(), which is how the browser hears about it:
 * the server broadcasts an `app_changed` frame and open pages reload the
 * section. Without that, Kacey would change the routine and the planner would
 * happily sit there showing the old one.
 *
 * Writes that replace a lot at once (importing a routine from a screenshot,
 * which is the case this was built for) return the previous value so the
 * browser can offer a one-click undo. A model reading a screenshot will
 * sometimes get a block wrong, and repainting a week by hand is a real cost.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import * as appstate from './appstate.js';
import { LOGICAL_DAY_START_HOUR } from './config.js';
import { DAY_START_HOUR } from './public/js/core/due.js';

if (DAY_START_HOUR !== LOGICAL_DAY_START_HOUR) {
  console.warn('[app-tools] public/js/core/due.js DAY_START_HOUR differs from config LOGICAL_DAY_START_HOUR');
}


export const APP_SERVER_NAME = 'kacey-app';

/** Called after every successful write, with the section name and an undo value. */
let onWrite = () => {};
export function setWriteListener(fn) { onWrite = typeof fn === 'function' ? fn : () => {}; }

/* Kacey 2: the plugins' ctx.describe() contributions (skeleton.describe()),
   appended to app_read "all". server.js registers the source. */
let describeExtra = () => [];
export function setDescribeSource(fn) { describeExtra = typeof fn === 'function' ? fn : () => []; }

/* ---- small helpers ------------------------------------------------------ */

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

/* ---- the tools ---------------------------------------------------------- */

const appRead = tool(
  'app_read',
  'Přečti aktuální stav aplikace: týdenní rutina, úkoly, zápisy v deníku, lístečky. ' +
    'Zavolej tohle PŘED úpravou, ať víš, co tam už je.',
  {
    section: z.enum(['all', 'routine', 'tasks', 'journal', 'stickies'])
      .describe('Která část. "all" vrátí všechno.'),
  },
  async ({ section }) => {
    const parts = [];

    /* Kacey 2: the plugins' describe() (skeleton.describe()). ROUTINE +
       ROUTINE DAYS are the routine plugin's, ŠTÍTKY + TASKS the tasks
       plugin's, JOURNAL the journal plugin's (titles only), each in the place
       they always had (LÍSTEČKY the stickies plugin's); a `raw` text carries its own heads. */
    let extra = [];
    if (section === 'all' || section === 'tasks' || section === 'routine' || section === 'journal' || section === 'stickies') {
      try { extra = describeExtra() || []; } catch (err) { extra = [{ title: 'Pluginy', text: `(nejde načíst: ${err.message})` }]; }
    }
    const describeOne = (d) => (d.raw ? d.text || '(nic)' : `${String(d.title || d.plugin).toUpperCase()}:\n${d.text || '(nic)'}`);
    if (section === 'all' || section === 'routine') {
      const own = extra.filter((d) => d && d.plugin === 'routine');
      parts.push(own.length ? own.map(describeOne).join('\n\n') : 'ROUTINE: (plugin Rutina je vypnutý)');
    }
    if (section === 'all' || section === 'tasks') {
      const own = extra.filter((d) => d && d.plugin === 'tasks');
      parts.push(own.length ? own.map(describeOne).join('\n\n') : 'ÚKOLY: (plugin Úkoly je vypnutý)');
    }
    if (section === 'all' || section === 'journal') {
      const own = extra.filter((d) => d && d.plugin === 'journal');
      parts.push(own.length ? own.map(describeOne).join('\n\n') : 'JOURNAL: (plugin Deník je vypnutý)');
    }
    if (section === 'all' || section === 'stickies') {
      const own = extra.filter((d) => d && d.plugin === 'stickies');
      parts.push(own.length ? own.map(describeOne).join('\n\n') : 'LÍSTEČKY: (plugin Lístečky je vypnutý)');
    }
    if (section === 'all') {
      for (const d of extra) {
        if (d && d.plugin !== 'tasks' && d.plugin !== 'routine' && d.plugin !== 'journal' && d.plugin !== 'stickies' && (d.title || d.text)) parts.push(describeOne(d));
      }
    }
    return ok(parts.join('\n\n'));
  },
);

/* Lístečky (app_sticky) are the stickies plugin's (plugins/stickies). */

/* Přepis řeči (app_stt) and Hlasitost Kacey (app_voice_volume) are the voice
   plugin's (plugins/voice, MCP server „voice“). */

/* The night routine's rules (rules_list, ruleset_upsert, rule_upsert, rule_delete,
   rule_preview) are the night-and-morning plugin's tools: plugins/night-and-morning. */

/* Unsure calendar events (app_calendar_tentative) and the calendar sync
   (app_calendar_sync) are the calendar plugin's tools: plugins/calendar. */

/* The phone's notifications (app_notifications) are the notifications plugin's tool:
   plugins/notifications. */

/* The morning checklist (app_morning_add) is the night-and-morning plugin's tool. */

/* Improving the app itself (app_upgrade_request) is the self-build plugin's
   tool: plugins/self-build (MCP server „self-build“). */

/* Úložiště (app_storage) is the storage plugin's (plugins/storage, MCP server „storage“). */

/* ---- the server --------------------------------------------------------- */

export const APP_TOOLS = [
  appRead,
];

/** Fully-qualified names, for the allow-list in server.js. */
export const APP_TOOL_NAMES = [
  'app_read',
].map((n) => `mcp__${APP_SERVER_NAME}__${n}`);

/** `ctx` (the session's accessors) is kept for the call shape; app_read needs none. */
// eslint-disable-next-line no-unused-vars
export function makeAppServer(ctx = {}) {
  return createSdkMcpServer({
    name: APP_SERVER_NAME,
    version: '1.0.0',
    instructions:
      'Nástroje pro úpravu Kaceyiny vlastní aplikace ' +
      '(úkoly mají svůj server „tasks“: app_task_add, app_task_update, app_task_list, app_task_tags; ' +
      'týdenní rutina server „routine“: app_routine_paint, app_routine_erase, app_routine_hours, app_routine_alter; ' +
      'deník server „journal“: app_journal_add): ' +
      '(lístečky na ploše počítače má server „stickies“: app_sticky), ' +
      '(pravidla nočního plánování a ranní checklist má server „night-and-morning“: rules_list, ruleset_upsert, ' +
      'rule_upsert, rule_delete, rule_preview, app_morning_add). ' +
      '(nejisté události a synchronizaci kalendářů má server „calendar“: app_calendar_tentative, app_calendar_sync). ' +
      'Před úpravou si přečti stav přes app_read. ' +
      'Novou funkci nebo změnu aplikace samotné má server „self-build“ (app_upgrade_request). ' +
      'Fotky v Galerii má server „gallery“ (app_gallery_save, app_gallery_search), whiteboardy server „whiteboards“ ' +
      '(app_whiteboard_read, app_whiteboard_edit, app_whiteboard_manage). ' +
      'Soubory mezi pánovým počítačem a telefonem (Úložiště) má server „storage“ (app_storage). ' +
      'Přepis řeči a hlasitost tvého hlasu má server „voice“ (app_stt, app_voice_volume).',
    tools: [...APP_TOOLS],
  });
}



