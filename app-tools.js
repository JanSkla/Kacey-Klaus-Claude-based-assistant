/**
 * Kacey — the tools that let her edit the app itself.
 *
 * klaus_memory owns memory and the calendar. This owns the rest of what is on
 * screen that is not a plugin yet: app_read and app_upgrade_request.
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

/* ---- improving the app itself (selfupdate.js) ---------------------------- */

/* Kacey cannot change her own code; this hands the request to selfupdate.js,
   which shows the owner a popup (confirmation, or up to three questions) and,
   once confirmed, has a coding agent draft it on a kaceyFeature/ branch.
   server.js registers the handler (setUpgradeHandler) only where the feature
   is on, so a preview never offers it. */
let onUpgrade = null;
export function setUpgradeHandler(fn) { onUpgrade = typeof fn === 'function' ? fn : null; }

const VIEW_NAMES = ['main', 'tasks', 'calendar', 'journal', 'library', 'gallery', 'boards', 'board', 'storage','brief', 'timer', 'controller', 'rules', 'morning', 'lights'];

function makeUpgradeRequest(ctx) {
  return tool(
    'app_upgrade_request',
    'Pán chce NOVOU FUNKCI nebo ZMĚNU APLIKACE samotné (obrazovky, ovládání, chování Kacey jako programu) — ' +
      '„přidej funkci…“, „chci, aby úkoly šly třídit…“, „předělej kalendář…“. Neslouží pro data (přidat úkol, ' +
      'změnit rutinu, zapsat do deníku) — na ta máš jiné nástroje. Otevře pánovi okno se zadáním; po potvrzení ' +
      'změnu navrhne programátorský agent na vlastní větvi a pán ji porovná vedle běžící verze. ' +
      'Otázky (questions) přidej jen tehdy, když rozsah nejde rozumně odhadnout — nejvýš tři, každá s výchozí volbou.',
    {
      title: z.string().min(3).max(80).describe('Název vylepšení česky, „Oblast — co“: "Úkoly — třídění podle skupin"'),
      short: z.string().min(3).max(40).describe('Krátký název do čipu a karty: "Úkoly — skupiny"'),
      slug: z.string().min(2).max(40).describe('ASCII pro název větve: "ukoly-skupiny"'),
      request: z.string().min(3).max(1000).describe('Co pán řekl, jeho slovy'),
      bullets: z.array(z.string().min(3).max(120)).min(1).max(5).describe('„Co navrhnu“ — 2–4 konkrétní body'),
      area: z.string().min(2).max(120).describe('Kde se to projeví: "Úkoly · Dnešní úkoly na domovské"'),
      platforms: z.array(z.enum(['desktop', 'telefon'])).min(1).max(2),
      view: z.enum(VIEW_NAMES).describe('Obrazovka, na které je změna nejlíp vidět (porovnání se otevře na ní)'),
      questions: z.array(z.object({
        title: z.string().min(3).max(100).describe('Otázka: "Jak vznikají skupiny?"'),
        key: z.string().min(2).max(24).describe('Krátký popisek do shrnutí: "Skupiny"'),
        multi: z.boolean().describe('Jde vybrat víc možností'),
        options: z.array(z.string().min(1).max(60)).min(2).max(5),
        default: z.array(z.number().int().min(0).max(4)).min(1).max(5).describe('Index(y) výchozí volby'),
      })).max(3).optional(),
    },
    async (args) => {
      if (!onUpgrade) return ok('Vylepšování aplikace tu není zapnuté. Řekni to pánovi jednou větou.');
      const r = onUpgrade(args, ctx?.sessionId?.() || null);
      return ok(r.text);
    },
  );
}

/* Úložiště (app_storage) is the storage plugin's (plugins/storage, MCP server „storage“). */

/* ---- the server --------------------------------------------------------- */

export const APP_TOOLS = [
  appRead,
];

/** Fully-qualified names, for the allow-list in server.js. */
export const APP_TOOL_NAMES = [
  'app_read',
  'app_upgrade_request',
].map((n) => `mcp__${APP_SERVER_NAME}__${n}`);

/** `ctx.sessionId()` names the chat that asks for an improvement (the history marks it). */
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
      'Novou funkci nebo změnu aplikace samotné předáš přes app_upgrade_request. ' +
      'Fotky v Galerii má server „gallery“ (app_gallery_save, app_gallery_search), whiteboardy server „whiteboards“ ' +
      '(app_whiteboard_read, app_whiteboard_edit, app_whiteboard_manage). ' +
      'Soubory mezi pánovým počítačem a telefonem (Úložiště) má server „storage“ (app_storage). ' +
      'Přepis řeči a hlasitost tvého hlasu má server „voice“ (app_stt, app_voice_volume).',
    tools: [...APP_TOOLS, makeUpgradeRequest(ctx)],
  });
}



