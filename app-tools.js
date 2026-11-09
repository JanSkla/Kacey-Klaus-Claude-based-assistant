/**
 * Kacey — the tools that let her edit the app itself.
 *
 * klaus_memory owns memory and the calendar. This owns the rest of what is on
 * screen that is not a plugin yet: the journal, the lístečky, the rules.
 * (The tasks and the weekly routine are plugins: plugins/tasks, plugins/routine.) They run in THIS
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
import { CATEGORY_KEYS } from './public/js/core/routine-cats.js';
import { MAX_ITEMS, newKey } from './public/js/core/checklist.js';
import { VOICE_STEP, clampVolume, stepVolume } from './public/js/core/voicevolume.js';
import { logicalDateOf } from './rules.js';
import * as nightstore from './nightstore.js';
import * as eventflags from './eventflags.js';
import * as calsync from './calsync.js';
import * as notifications from './notifications.js';
import * as gallery from './gallery.js';
import * as whiteboard from './whiteboard.js';
import * as stickies from './stickies.js';
import * as storage from './storage.js';
import * as stt from './stt.js';
import {
  RuleSchema, explainIssues, describeRule, describeTrigger, describeTiming, describeItem,
} from './rules.js';

if (DAY_START_HOUR !== LOGICAL_DAY_START_HOUR) {
  console.warn('[app-tools] public/js/core/due.js DAY_START_HOUR differs from config LOGICAL_DAY_START_HOUR');
}


export const APP_SERVER_NAME = 'kacey-app';

/* The routine's categories (the rules' routine trigger) come from the file
   the browser uses too (public/js/core/routine-cats.js). */
const CATEGORIES = CATEGORY_KEYS;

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
    const doc = appstate.get();
    const parts = [];

    /* Kacey 2: the plugins' describe() (skeleton.describe()). ROUTINE +
       ROUTINE DAYS are the routine plugin's, ŠTÍTKY + TASKS the tasks
       plugin's, each in the place they always had; a `raw` text carries its
       own heads. */
    let extra = [];
    if (section === 'all' || section === 'tasks' || section === 'routine') {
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
      parts.push('JOURNAL:\n' + (doc.journal.entries.length
        ? doc.journal.entries.map((e) => `- (${e.id}) ${e.created.slice(0, 16)} "${e.title || 'bez názvu'}"${e.unfinished ? ' [rozepsané]' : ''}`).join('\n')
        : '(žádné)'));
    }
    if (section === 'all' || section === 'stickies') {
      let notes;
      try { notes = stickies.describe(); } catch (err) { notes = `(nejde načíst: ${err.message})`; }
      parts.push('LÍSTEČKY (na ploše počítače, přes všechny stránky):\n' + notes);
    }
    if (section === 'all') {
      for (const d of extra) {
        if (d && d.plugin !== 'tasks' && d.plugin !== 'routine' && (d.title || d.text)) parts.push(describeOne(d));
      }
    }
    return ok(parts.join('\n\n'));
  },
);

const journalAdd = tool(
  'app_journal_add',
  'Ulož zápis do deníku. Používej, jen když to uživatel chce — deník je jeho ' +
    'vlastní text, ne tvoje poznámky o něm.',
  {
    text: z.string().describe('Text zápisu.'),
    title: z.string().optional().describe('Nadpis. Když chybí, odvodí se z textu.'),
    tags: z.array(z.string()).optional().describe('Štítky.'),
  },
  async ({ text, title, tags }) => {
    const body = String(text || '').trim();
    if (!body) return fail('Prázdný zápis.');

    const doc = appstate.get();
    const before = { ...doc.journal, entries: doc.journal.entries.slice() };
    const entry = {
      id: 'j' + Date.now(),
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
      title: title || body.split(/[.\n]/)[0].split(/\s+/).slice(0, 6).join(' ') || 'Bez názvu',
      text: body,
      tags: tags || [],
      unfinished: false,
    };
    appstate.setSection('journal', { ...doc.journal, entries: doc.journal.entries.concat([entry]) });
    onWrite('journal', before);
    return ok(`Zápis uložen: "${entry.title}" (${body.split(/\s+/).length} slov).`);
  },
);

/* Lístečky (stickies.js): notes the desktop shows over every page. The
   module broadcasts its own `stickies` frame, so no onWrite here. */
const stickyCount = (n, all = false) => {
  if (n === 1) return all ? 'ten jeden lísteček' : '1 lísteček';
  return n < 5 ? `${all ? 'všechny ' : ''}${n} lístečky` : `${all ? 'všech ' : ''}${n} lístečků`;
};
const sticky = tool(
  'app_sticky',
  'Lísteček na ploše počítače — zůstane na očích přes všechny stránky, dokud ho pán nesmaže. ' +
    'Napiš nový (add), přepiš (edit), smaž (remove), smaž všechny (clear — až když to pán potvrdí) ' +
    'nebo vrať naposledy smazané (restore). Jen když o lísteček pán řekne; ' +
    'úkol s termínem patří do úkolů (app_task_add). Na telefonu lístečky vidět nejsou.',
  {
    action: z.enum(['add', 'edit', 'remove', 'clear', 'restore']).describe(
      'add = nový lísteček, edit = přepsat text, remove = smazat jeden, clear = smazat všechny, ' +
      'restore = vrátit naposledy smazaný lísteček (po clear všechny).'),
    text: z.string().max(stickies.TEXT_MAX).optional().describe('add / edit: text lístečku, krátce, jak to řekl pán.'),
    which: z.string().optional().describe('edit / remove: id (vypíše app_read, LÍSTEČKY) nebo slova z textu („ten o mámě“).'),
    sure: z.boolean().optional().describe('clear: true jen když pán na otázku „Smazat všech N lístečků?“ odpověděl ano.'),
  },
  async ({ action, text, which, sure }) => {
    try {
      if (action === 'add') {
        const body = String(text || '').trim();
        if (!body) return fail('Prázdný lísteček — co na něj napsat?');
        const n = stickies.create({ text: body, by: 'kacey' });
        return ok(`Lísteček (${n.id}) je na ploše počítače, vpravo nahoře: „${n.text}“.`);
      }
      if (action === 'clear') {
        const all = stickies.list();
        if (!all.length) return ok('Na ploše žádné lístečky nejsou — není co mazat.');
        // Like the header's bin: never without a yes.
        if (sure !== true) {
          return ok(`Nic jsem nesmazala. Zeptej se pána: „Smazat ${stickyCount(all.length, true)}?“ ` +
            `Až řekne ano, zavolej clear se sure: true. Lístečky:\n${stickies.describe(all)}`);
        }
        const gone = stickies.removeAll({ by: 'kacey' });
        return ok(`Smazáno ${stickyCount(gone.length)} — do dne je vrátí tlačítko Vrátit na počítači nebo restore.`);
      }
      if (action === 'restore') {
        const back = stickies.restoreLast({ by: 'kacey' });
        return ok(`${back.length === 1 ? 'Vrácen 1 lísteček' : `Vráceno ${stickyCount(back.length)}`} na plochu počítače, kde byly: ` +
          back.map((n) => `„${n.text.replace(/\s+/g, ' ').trim() || 'prázdný'}“`).join(', ') + '.');
      }
      const n = stickies.find(which);
      if (!n) return fail(`Nevím, který lísteček. Lístečky:\n${stickies.describe()}`);
      if (action === 'edit') {
        const body = String(text || '').trim();
        if (!body) return fail('Prázdný text — smazat ho je remove.');
        stickies.update(n.id, { text: body }, { by: 'kacey' });
        return ok(`Lísteček (${n.id}) přepsán: „${body}“.`);
      }
      stickies.remove(n.id, { by: 'kacey' });
      return ok(`Lísteček „${n.text.replace(/\s+/g, ' ').trim() || 'prázdný'}“ smazán — pán ho do dne vrátí tlačítkem Vrátit.`);
    } catch (err) { return fail(err.message); }
  },
);

/* Přepis řeči: which model writes the owner's dictation down (stt.js). A
   switch takes about a minute; the pages hear it as an `stt` frame. */
const speechToText = tool(
  'app_stt',
  'Přepis pánova diktování — Whisper small (asi 5 s na větu, méně přesný; výchozí), Parakeet (pod sekundu na krátkou ' +
    'větu a přesnější než small, ale jazyk si určuje sám — občas větu napíše slovensky nebo polsky), Whisper large v3 ' +
    '(nejpřesnější) nebo turbo (skoro stejně přesný) — oba velké tady trvají asi půl minuty na větu. Běží na tomhle počítači. status = co teď běží a jak rychle, switch = přepni model ' +
    '(načtení trvá asi minutu, do té doby přepisuje prohlížeč). Jen když o to pán řekne nebo si stěžuje na mikrofon.',
  {
    action: z.enum(['status', 'switch']),
    model: z.enum(stt.MODELS).optional().describe('switch: "small", "parakeet", "large-v3" nebo "turbo".'),
  },
  async ({ action, model }) => {
    try {
      const h = await stt.health();
      if (action === 'status') return ok(stt.describe(h));
      if (!model) return fail('Na který model? (model: "small", "parakeet", "large-v3" nebo "turbo")');
      if (h.unreachable) return fail('Přepis řeči na kaceybody neběží, přepnout teď nejde — pán ho spustí: systemctl --user restart stt.');
      if (h.loading && h.choice === model) return ok(`${stt.label(model)} se právě načítá — do minuty bude.`);
      if (h.ok && h.model === model && h.choice === model && !h.error) {
        return ok(`Přepis už běží na ${stt.label(model)} — nic jsem neměnila.`);
      }
      await stt.setModel(model, { by: 'kacey' });
      return ok(`Přepínám přepis řeči na ${stt.label(model)} — načtení trvá asi minutu, do té doby přepisuje prohlížeč. ` +
        'Pánovi se to ukáže v Controlleru (Hlas → Přepis řeči).');
    } catch (err) { return fail(err.message); }
  },
);

/* Hlasitost Kacey: how loud her own voice is on the owner's devices,
   settings.ttsVolume 0–100 (Controller → Hlas). The pages hear it as an
   `app_changed` settings frame and say where it landed, with one-click undo.
   Written through appstate.setVoiceVolume — a settings save would keep the old one. */
function volumeWords(v) { return v === 0 ? 'ticho (0 %)' : `${v} %`; }

const voiceVolume = tool(
  'app_voice_volume',
  'Hlasitost tvého vlastního hlasu (čtení odpovědí nahlas) na pánových zařízeních, 0–100 %. Hudbu to nemění. ' +
    'status = jak nahlas teď mluvíš; set = nastav přesně (percent); louder / quieter = o kus hlasitěji / tišeji ' +
    `(o ${VOICE_STEP} %, nebo o by). Jen když o to pán řekne („mluv tišeji“, „dej hlasitost na 40“). ` +
    'Změna platí od další věty; pán ji vidí v Controlleru (Hlas → Hlasitost Kacey).',
  {
    action: z.enum(['status', 'set', 'louder', 'quieter']),
    percent: z.number().min(0).max(100).optional().describe('set: nová hlasitost v procentech, 0–100.'),
    by: z.number().min(1).max(100).optional().describe(`louder / quieter: o kolik procent (výchozí ${VOICE_STEP}).`),
  },
  async ({ action, percent, by }) => {
    try {
      const was = appstate.voiceVolume();
      const now = was.percent;
      if (action === 'status') {
        return ok(`Mluvíš na ${volumeWords(now)}` + (was.by === 'kacey' ? ' — naposledy jsi ji nastavila ty.' : '.'));
      }
      let next;
      if (action === 'set') {
        if (typeof percent !== 'number') return fail('Na kolik procent? (percent: 0–100)');
        next = clampVolume(percent);
      } else {
        next = stepVolume(now, action, by);
      }
      if (next === now) {
        return ok(now === 100 && action === 'louder' ? 'Už mluvíš naplno (100 %) — víc přidá jen reproduktor.'
          : now === 0 && action === 'quieter' ? 'Už jsi úplně potichu (0 %).'
          : `Hlasitost už je ${volumeWords(now)} — nic jsem neměnila.`);
      }
      // The undo is the settings as they were: the pages offer "Vrátit na <was>".
      const before = appstate.get().settings;
      appstate.setVoiceVolume(next, { by: 'kacey' });
      onWrite('settings', before);
      return ok(`Hlasitost tvého hlasu: ${volumeWords(now)} → ${volumeWords(next)}. Platí od další věty.` +
        (next === 0 ? ' Pán tě teď neuslyší — odpovídej i tak, čte to.' : ''));
    } catch (err) { return fail(err.message); }
  },
);

/* ---- the night routine's rules --------------------------------------------
   docs/DREAM.md §8. A rule turns a standing pattern ("whenever I have gym,
   remind me the evening before to pack my bag") into tasks the night run
   creates by itself. The input shapes mirror rules.js's zod schema, which
   has the last word (it also checks that a calendar rule has keywords and a
   routine rule a category). */

const TRIGGER_SHAPE = z.object({
  sources: z.array(z.enum(['calendar', 'routine'])).min(1)
    .describe('Odkud: "calendar" (události v kalendáři), "routine" (bloky týdenní rutiny), nebo obojí.'),
  calendar_match: z.array(z.string()).optional()
    .describe('Klíčová slova v názvu události (bez ohledu na diakritiku a velikost). Slova od 5 písmen chytají i skloňování ("posilovna" → "posilovnu"), kratší jen přesně ("run").'),
  routine_category: z.enum(CATEGORIES).optional().describe('Kategorie bloku rutiny.'),
  routine_note_match: z.array(z.string()).optional().describe('Jen bloky, jejichž poznámka obsahuje některé z těchto slov.'),
  starts_before: z.string().optional().describe('Jen když událost/blok začíná před "HH:MM".'),
});

const TIMING_SHAPE = z.object({
  anchor: z.enum(['evening_before', 'morning_of', 'before_start'])
    .describe('evening_before = večer předem, morning_of = ráno toho dne, before_start = X minut před začátkem.'),
  at: z.string().optional().describe('Čas "HH:MM" pro evening_before (výchozí 20:00) a morning_of (výchozí 07:00).'),
  offset_min: z.number().int().min(0).max(1440).optional().describe('Minuty před začátkem pro before_start (výchozí 60).'),
});

const TASK_SHAPE = z.object({
  label: z.string().describe('Text úkolu, který pravidlo vytvoří.'),
  meta: z.string().optional().describe('Doplněk k úkolu.'),
  duration_min: z.number().int().min(5).max(1440).optional().describe('Délka v minutách (úkol má čas, ukáže se v kalendáři).'),
  checklist: z.array(z.string()).optional().describe('Položky seznamu, který se k úkolu založí.'),
});

function previewLines(rule, days = 7) {
  const from = new Date();
  let items;
  try {
    items = nightstore.previewWindow({ from, to: new Date(from.getTime() + days * 86400000), now: from, rules: [rule] });
  } catch (err) {
    return `(náhled nejde spočítat: ${err.message})`;
  }
  // An exact calendar × routine pair is merged into the calendar one.
  items = items.filter((i) => !(i.source === 'routine' && i.overlap && i.overlap.exact));
  return items.length
    ? items.map((i) => '- ' + describeItem(i)).join('\n')
    : `(v příštích ${days} dnech by nevytvořilo nic — zkontroluj klíčová slova proti tomu, jak se události v kalendáři opravdu jmenují)`;
}

function describeFull(rule) {
  return `${describeRule(rule)}${rule.enabled === false ? ' [vypnuto]' : ''}\n    spouští: ${describeTrigger(rule.trigger)}; kdy: ${describeTiming(rule.timing)}` +
    (rule.task.checklist && rule.task.checklist.length ? `; seznam: ${rule.task.checklist.join(', ')}` : '') +
    (rule.invalid ? `\n    NEPLATNÉ: ${rule.invalid}` : '');
}

const rulesList = tool(
  'rules_list',
  'Vypiš pravidla nočního plánování: sady pravidel a v nich pravidla (co je spouští, kdy a jaký úkol vytvoří). ' +
    'Zavolej před úpravou pravidla, ať znáš id.',
  {},
  async () => {
    const sets = nightstore.listRulesets();
    if (!sets.length) return ok('Žádná pravidla.');
    return ok(sets.map((s) =>
      `SADA (${s.id}) „${s.name}“${s.enabled ? '' : ' [vypnutá]'}:\n` +
      (s.rules.length ? s.rules.map((r) => `  - (${r.id}) ${describeFull(r)}`).join('\n') : '  (prázdná)'),
    ).join('\n\n'));
  },
);

const rulesetUpsert = tool(
  'ruleset_upsert',
  'Založ novou sadu pravidel, nebo stávající přejmenuj / zapni / vypni (vypnutá sada = žádné její pravidlo neběží, např. na dovolenou).',
  {
    id: z.string().optional().describe('Id sady z rules_list; vynech = nová sada.'),
    name: z.string().optional().describe('Název sady.'),
    enabled: z.boolean().optional().describe('Zapnuto / vypnuto.'),
    description: z.string().optional(),
  },
  async (args) => {
    try {
      const set = nightstore.upsertRuleset(args);
      onWrite('rules');
      return ok(`Sada „${set.name}“ (${set.id}) ${set.enabled ? 'zapnutá' : 'vypnutá'}, ${set.rules.length} pravidel.`);
    } catch (err) {
      return fail(`${err.message}. Nic se nezměnilo.`);
    }
  },
);

const ruleUpsert = tool(
  'rule_upsert',
  'Vytvoř nebo změň pravidlo nočního plánování: když je v kalendáři nebo v rutině něco, vytvoř úkol v daný čas. ' +
    'Pro stálé vzorce ("kdykoli mám posilovnu, připomeň mi večer předem sbalit tašku") — ne pro jednorázové úkoly. ' +
    'Vrátí náhled toho, co by pravidlo vytvořilo v příštích 7 dnech.',
  {
    id: z.string().optional().describe('Id pravidla z rules_list; vynech = nové pravidlo.'),
    ruleset_id: z.string().optional().describe('Do které sady; vynech = první sada.'),
    name: z.string().optional().describe('Krátký název, např. "Posilovna".'),
    enabled: z.boolean().optional(),
    trigger: TRIGGER_SHAPE.optional(),
    timing: TIMING_SHAPE.optional(),
    task: TASK_SHAPE.optional(),
  },
  async (args) => {
    let result;
    try {
      result = nightstore.upsertRule(args);
    } catch (err) {
      return fail(`Pravidlo neuloženo: ${err.message}. Nic se nezměnilo.`);
    }
    onWrite('rules');
    return ok(
      `${result.before ? 'Upraveno' : 'Vytvořeno'}: (${result.rule.id}) ${describeFull(result.rule)}\n\n` +
      `V příštích 7 dnech by vytvořilo:\n${previewLines(result.rule)}`,
    );
  },
);

const ruleDelete = tool(
  'rule_delete',
  'Smaž pravidlo nočního plánování. Úkoly, které už vytvořilo, zůstanou.',
  { id: z.string().describe('Id pravidla z rules_list.') },
  async ({ id }) => {
    try {
      const before = nightstore.deleteRule(id);
      onWrite('rules');
      return ok(`Smazáno pravidlo „${before.name}“.`);
    } catch (err) {
      return fail(`${err.message}. Nic se nezměnilo.`);
    }
  },
);

const rulePreview = tool(
  'rule_preview',
  'Ukaž, co by pravidlo vytvořilo v příštích dnech — uložené (id), nebo návrh ještě před uložením (name, trigger, timing, task).',
  {
    id: z.string().optional().describe('Id uloženého pravidla.'),
    name: z.string().optional(),
    trigger: TRIGGER_SHAPE.optional(),
    timing: TIMING_SHAPE.optional(),
    task: TASK_SHAPE.optional(),
    days: z.number().int().min(1).max(31).optional().describe('Kolik dní dopředu (výchozí 7).'),
  },
  async ({ id, days, ...draft }) => {
    let rule;
    if (id) {
      rule = nightstore.getRule(id);
      if (!rule) return fail(`Pravidlo "${id}" neexistuje. Vypiš si je přes rules_list.`);
    } else {
      const parsed = RuleSchema.safeParse({ name: draft.name || 'Návrh', ...draft });
      if (!parsed.success) return fail(`Návrh nedává smysl: ${explainIssues(parsed.error)}`);
      rule = { id: 'draft', ...parsed.data };
    }
    return ok(`${describeRule(rule)}\n\nV příštích ${days || 7} dnech:\n${previewLines(rule, days || 7)}`);
  },
);

/* ---- unsure calendar events ---------------------------------------------
   klaus_memory's calendar has no "maybe", so Kacey keeps it (eventflags.js).
   The name says "calendar" on purpose: protocol.js refreshes the calendar
   view after any tool whose name does. */

/* Local time: the calendar stores UTC ("…+00:00"), and she says the hour aloud. */
function localStamp(iso) {
  const d = new Date(iso);
  return isNaN(d) ? String(iso || '')
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function describeUnsure(e) {
  return `- (${e.event_id}) ${e.title || '(bez názvu)'} — ${localStamp(e.starts_at)}${e.source ? ` · ${e.source}` : ''}${e.note ? ` · ${e.note}` : ''}`;
}

const calendarTentative = tool(
  'app_calendar_tentative',
  'Nejisté události v kalendáři. action "mark" označí existující událost jako nejistou ' +
  '(„?“, „možná“, „k rozhodnutí“, plakát, na který pán možná půjde) — v kalendáři je pak ' +
  'čárkovaně. Událost nejdřív založ přes calendar_create a id vezmi z výsledku. ' +
  '"confirm" z ní udělá běžnou (pán jde / je to jisté). "list" vypíše všechny nejisté. ' +
  'Nejistá zůstane jen v Kacey — Google ani TimeTree ji neoznačí.',
  {
    action: z.enum(['mark', 'confirm', 'list']),
    event_id: z.string().optional().describe('Id události (ev_…) pro mark a confirm.'),
    note: z.string().max(300).optional().describe('Na čem to záleží, např. "podle počasí" nebo "zeptat se Petra".'),
  },
  async ({ action, event_id, note }) => {
    try {
      if (action === 'list') {
        const rows = eventflags.listTentative();
        return ok(rows.length ? `Nejisté události:\n${rows.map(describeUnsure).join('\n')}` : 'Žádné nejisté události.');
      }
      if (!event_id) return fail('Chybí event_id. Nic se nezměnilo.');
      const ev = eventflags.setTentative(event_id, action === 'mark', note || '');
      return ok(action === 'mark'
        ? `Označeno jako nejisté: ${describeUnsure({ ...ev, note })}`
        : `Potvrzeno, už není nejisté: ${describeUnsure(ev)}`);
    } catch (err) {
      return fail(`${err.message}. Nic se nezměnilo.`);
    }
  },
);

/* ---- syncing the calendars, and the open invitations ----------------------
   calsync.js runs klaus_memory's sync and keeps the owner's answers to
   invitations. Kacey can run it ("synchronizuj kalendář") and read what still
   waits for an answer; the answer itself is given in Google, not here. */

function syncLine(last) {
  if (!last) return 'Kalendář se zatím nesynchronizoval.';
  const when = localStamp(last.at);
  return last.ok
    ? `Poslední synchronizace ${when} (${last.by === 'night' ? 'v noci' : 'ručně'}) proběhla v pořádku` +
      `${last.invites ? `; pozvánek bez odpovědi: ${last.invites}` : ''}.`
    : `Poslední synchronizace ${when} se nepovedla: ${last.error_cs || 'kalendář neodpověděl'}.`;
}

function describeInvite(e) {
  return describeUnsure(e) + (e.status === 'tentative' ? ' · odpověď „Možná“' : ' · bez odpovědi');
}

const calendarSync = tool(
  'app_calendar_sync',
  'Synchronizace kalendářů s Googlem a TimeTree a pozvánky, na které pán ještě neodpověděl. ' +
  '"sync" stáhne změny hned (trvá i desítky sekund; jinak běží každou noc sama) — jen když o to pán řekne ' +
  'nebo potřebuješ čerstvá data. "invites" vypíše nadcházející pozvánky bez odpovědi nebo s „Možná“ ' +
  '(v kalendáři mají otazník). "status" řekne, kdy a jak proběhla poslední synchronizace. ' +
  'Na pozvánku odpovídá pán sám v Google Kalendáři; po další synchronizaci otazník zmizí.',
  { action: z.enum(['sync', 'invites', 'status']) },
  async ({ action }) => {
    try {
      if (action === 'status') return ok(syncLine(calsync.syncState().last));
      if (action === 'sync') {
        const last = await calsync.runSync('user');
        if (!last.ok) return fail(`Synchronizace se nepovedla: ${last.error_cs || 'kalendář neodpověděl'}. Kalendář ukazuje stav z poslední úspěšné.`);
      }
      const rows = calsync.listOpen({ limit: 20 });
      const head = action === 'sync' ? 'Kalendář synchronizován. ' : '';
      return ok(rows.length
        ? `${head}Pozvánky čekající na odpověď (${rows.length}):\n${rows.map(describeInvite).join('\n')}`
        : `${head}Žádná pozvánka nečeká na odpověď.`);
    } catch (err) {
      return fail(err.message);
    }
  },
);

/* The phone's notifications (notifications.js), read only — except marking
   them read, which is what "díky, to stačí" after a readout means. Sensitive
   rows (login codes, secret notifications) come back without their text. */
const notificationsRead = tool(
  'app_notifications',
  'Oznámení z pánova telefonu (přeposílá je aplikace Kacey na Androidu). ' +
  '"unread" = co je nepřečtené, ze všech aplikací. "apps" = přehled po aplikacích. ' +
  '"dm" = konverzace ze soukromých zpráv Instagramu; s conversation vrátí celé vlákno. ' +
  '"mark_read" označí jako přečtené (s conversation jen to vlákno, s app_package jen tu aplikaci, ' +
  'bez nich všechno) — jen když to pán chce nebo když jsi mu je právě přečetla. ' +
  'Nečti zprávy doslova, pokud o to pán nepožádá; řekni kdo píše a o co jde.',
  {
    action: z.enum(['unread', 'apps', 'dm', 'mark_read']),
    conversation: z.string().max(300).optional().describe('Název vlákna (jméno nebo skupina), jak ho vrátil "dm".'),
    app_package: z.string().max(200).optional().describe('Balíček aplikace, např. "com.instagram.android".'),
    limit: z.number().int().min(1).max(200).optional(),
  },
  async ({ action, conversation, app_package, limit }) => {
    try {
      if (action === 'apps') {
        const rows = notifications.apps();
        return ok(rows.length
          ? rows.map((a) => `- ${a.app} (${a.package}): ${a.unread} nepřečtených z ${a.total}, poslední ${a.last_at.slice(0, 16)}`).join('\n')
          : 'Z telefonu zatím žádná oznámení nepřišla.');
      }
      if (action === 'unread') {
        const rows = notifications.list({ unread: true, package: app_package, limit: limit || 60 });
        return ok(rows.length ? `Nepřečtené (${rows.length}), nejnovější nahoře:\n${rows.map(notifications.describe).join('\n')}` : 'Nic nepřečteného.');
      }
      if (action === 'dm') {
        const pkg = app_package || notifications.INSTAGRAM;
        if (conversation) {
          const rows = notifications.thread(pkg, conversation, { limit: limit || 60 });
          return ok(rows.length ? `Vlákno „${conversation}“, nejstarší nahoře:\n${rows.map(notifications.describe).join('\n')}` : `Vlákno „${conversation}“ neznám.`);
        }
        const rows = notifications.threads(pkg, { limit: limit || 30 });
        return ok(rows.length
          ? rows.map((t) => `- „${t.conversation}“${t.group ? ' (skupina)' : ''}: ${t.unread} nepřečtených, poslední ${notifications.describe(t.last).slice(2)}`).join('\n')
          : 'Žádné zprávy z Instagramu.');
      }
      const changed = notifications.markRead(conversation || app_package
        ? { package: app_package || notifications.INSTAGRAM, conversation }
        : { all: true });
      return ok(`Označeno jako přečtené: ${changed}.`);
    } catch (err) {
      return fail(`${err.message}. Nic se nezměnilo.`);
    }
  },
);

/* ---- the morning checklist -------------------------------------------------- */

function nextDay(date) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const morningAdd = tool(
  'app_morning_add',
  'Přidej položku do ranního checklistu (ranní obrazovka u postele). Bez `once` platí každé ráno ' +
    'od příštího; s `once: true` jen na jedno, nejbližší ráno ("jen zítra"). Úkoly s termínem patří ' +
    'do app_task_add, ne sem — sem jen to, co se dělá hned po probuzení.',
  {
    label: z.string().max(80).describe('Co udělat ráno, krátce: "Vzít léky", "Zalít kytky".'),
    once: z.boolean().optional().describe('true = jen na příští ráno, pak zmizí.'),
  },
  async ({ label, once }) => {
    const text = String(label || '').trim();
    if (!text) return fail('Prázdná položka.');
    const before = appstate.morningChecklist();
    const list = { items: before.items.slice(), once: before.once.slice() };
    const now = new Date();
    if (once) {
      if (list.once.length >= MAX_ITEMS) return fail('Jednorázových položek je už moc. Nic se nepřidalo.');
      const date = nextDay(logicalDateOf(now));
      const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      list.once.push({ key: newKey(), label: text, date, note: `Kacey přidala v ${hm} z konverzace` });
      appstate.setSection('morning', list);
      onWrite('morning', before);
      return ok(`Přidáno jen na ráno ${date}: ${text}`);
    }
    if (list.items.length >= MAX_ITEMS) return fail(`Checklist má už ${MAX_ITEMS} položek. Nic se nepřidalo.`);
    list.items.push({ key: newKey(), label: text });
    appstate.setSection('morning', list);
    onWrite('morning', before);
    return ok(`Přidáno do ranního checklistu, platí od příštího rána: ${text}`);
  },
);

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

/* ---- the photo gallery ---------------------------------------------------- */

/* Both need the session: the save takes the picture the owner sent in the
   chat (`ctx.images()`), and both show the photos in that chat (`ctx.send`)
   as a `gallery` frame the page draws under Kacey's words. */

function makeGallerySave(ctx) {
  return tool(
    'app_gallery_save',
    'Uloží fotku, kterou pán poslal do chatu, do jeho Galerie na serveru — „ulož mi tuto fotku“, „dej to do galerie“. ' +
      'Fotku vidíš, takže popis napíšeš ty: title (2–6 slov), caption (1–2 věty, co je na ní; neodhaduj, kdo jsou lidé), ' +
      'tags (3–8 štítků malými písmeny) a keywords (10–25 slov pro hledání: nadřazené pojmy, synonyma, barvy, místo, text na fotce). ' +
      'Pán popisky neupravuje, tak ať sedí. Poslal-li víc obrázků a neřekl který, ulož všechny (volej nástroj pro každý).',
    {
      image: z.number().int().min(1).max(4).optional().describe('Kolikátý obrázek z poslední zprávy s obrázky (od 1). Výchozí 1.'),
      title: z.string().min(2).max(80),
      caption: z.string().min(3).max(400),
      tags: z.array(z.string().min(1).max(30)).min(1).max(8),
      keywords: z.array(z.string().min(1).max(40)).max(25).optional(),
    },
    async ({ image = 1, title, caption, tags, keywords }) => {
      const list = ctx?.images?.() || [];
      const img = list[image - 1];
      if (!img) return fail('V téhle konverzaci žádnou fotku nemám — popros pána, ať ji pošle (sponka nebo vložit).');
      try {
        const photo = await gallery.save({ image: img, source: 'chat', meta: { title, caption, tags, keywords } });
        if (photo.status !== 'ready') return ok('Uloženo do Galerie, ale tvůj popis se nepoužil — popis a štítky dopíše galerie sama za chvilku.');
        ctx?.send?.({ type: 'gallery', event: 'saved_chat', photo });
        return ok(`Uloženo do Galerie: ${gallery.describeForModel(photo)}`);
      } catch (err) {
        return fail(`Neuloženo: ${err.message}`);
      }
    },
  );
}

function makeGallerySearch(ctx) {
  return tool(
    'app_gallery_search',
    'Hledá v pánově Galerii fotek podle významu („fotka psa z chalupy“, „účtenka z Alzy“, „ty západy slunce z léta“) ' +
      'nebo podle štítku. Vrátí nejpodobnější fotky s datem, popisem a štítky; pánovi se zároveň ukážou náhledy v chatu, ' +
      'takže je nevypisuj všechny — řekni, co jsi našla, a zmiň nejlepší shodu.',
    {
      query: z.string().max(300).describe('Co hledá, jeho slovy. Prázdné = nejnovější fotky.'),
      tag: z.string().max(60).optional().describe('Jen fotky s tímto štítkem.'),
      limit: z.number().int().min(1).max(12).optional(),
    },
    async ({ query: q, tag, limit = 6 }) => {
      let r;
      try { r = await gallery.list({ q, tag: tag || '', limit }); } catch (err) {
        return fail(`Galerii se nepodařilo prohledat: ${err.message}`);
      }
      const ready = r.photos.filter((p) => p.status === 'ready');
      ctx?.send?.({ type: 'gallery', event: 'hits', query: q, tag: tag || '', photos: ready });
      if (!r.total) return ok('Galerie je zatím prázdná.');
      if (!ready.length) return ok(`Nic podobného jsem nenašla (v galerii je ${r.total} fotek).`);
      return ok(`${ready.length} fotek (z ${r.total}), nejpodobnější první:\n` + ready.map(gallery.describeForModel).join('\n'));
    },
  );
}

/* ---- whiteboards ---------------------------------------------------------- */

/* All three need the session: which board the owner has open (`ctx.board()`,
   from the page's user_message), and the chat to show the change in
   (`ctx.send`). A board is named by its id or its name; none means the open one. */

function boardFor(ctx, ref) {
  const open = ctx?.board?.() || null;
  const b = ref ? whiteboard.find(ref) : open?.id ? whiteboard.get(open.id) : null;
  if (!b) {
    throw new Error(ref
      ? `Whiteboard „${ref}“ nemám. Seznam vrátí app_whiteboard_manage (action list).`
      : 'Pán teď žádný whiteboard otevřený nemá — řekni který (board), nebo založ nový (app_whiteboard_manage create).');
  }
  return { b, open: open && open.id === b.id ? open : null };
}

function makeWhiteboardRead(ctx) {
  return tool(
    'app_whiteboard_read',
    'Přečte whiteboard (volnou plochu na myšlenky): každý objekt s id, druhem (text, obdélník, obrázek, dokument), barvou, ' +
      'textem, polohou x/y a velikostí, v kterém obdélníku leží a zhruba kde, šipky mezi objekty (od → k) a co pán právě vidí ' +
      'a má vybráno. Obdélníky jsou oblasti: co leží uvnitř, k nim patří. Zavolej PŘED každou úpravou.',
    {
      board: z.string().max(80).optional().describe('Id nebo jméno whiteboardu. Bez něj ten, který má pán otevřený.'),
    },
    async ({ board }) => {
      try {
        const { b, open } = boardFor(ctx, board);
        return ok(whiteboard.describe(b, { view: open?.view, selected: open?.selected }));
      } catch (err) { return fail(err.message); }
    },
  );
}

const WB_OP = z.object({
  op: z.enum(['add', 'update', 'delete', 'connect', 'disconnect', 'tidy', 'clear']),
  ref: z.string().max(40).optional().describe('add/connect: tvoje značka pro nový objekt, na kterou se odkážou další operace téhož volání'),
  id: z.string().max(80).optional().describe('update/delete/disconnect/tidy: id objektu (nebo ref, nebo jeho přesný text)'),
  kind: z.enum(['text', 'rect', 'image']).optional().describe('add: text = karta s textem, rect = barevný obdélník (oblast s nadpisem), image = fotka z Galerie'),
  text: z.string().max(4000).optional().describe('Text karty, nadpis obdélníku, popisek obrázku'),
  kicker: z.string().max(60).optional().describe('Malý štítek nad textem karty, odkud to je: „ÚKOL · DNES 17:00“, „KALENDÁŘ · ČT 10:30“, „DENÍK · 12. 10.“. Prázdný = smazat.'),
  color: z.string().max(20).optional().describe('šedá, žlutá, zelená, tyrkysová, modrá, fialová, růžová, červená'),
  x: z.number().optional(), y: z.number().optional(),
  w: z.number().optional(), h: z.number().optional(),
  dx: z.number().optional(), dy: z.number().optional(),
  inside: z.string().max(80).optional().describe('add/update: dej do obdélníku (id/ref/nadpis) na první volné místo; obdélník se zvětší. tidy: který obdélník srovnat.'),
  near: z.string().max(80).optional().describe('add/update: polož vedle tohoto objektu'),
  side: z.enum(['right', 'left', 'below', 'above']).optional().describe('S near: na kterou stranu (výchozí below)'),
  photo: z.string().max(60).optional().describe('add image: id fotky z Galerie'),
  from: z.string().max(80).optional(), to: z.string().max(80).optional(),
  label: z.string().max(80).optional().describe('connect: popisek šipky („pak“, „blokuje“, „kvůli“)'),
  both: z.boolean().optional().describe('disconnect: i šipku opačným směrem'),
  with_contents: z.boolean().optional().describe('delete obdélníku: smazat i to, co v něm leží'),
});

function makeWhiteboardEdit(ctx) {
  return tool(
    'app_whiteboard_edit',
    'Upraví whiteboard seznamem operací, v pořadí: add (text, rect, image), update (text, barva, štítek, posun x/y nebo dx/dy, ' +
      'velikost, inside = přesunout do obdélníku), delete, connect (šipka from → to s popiskem), disconnect, tidy (srovná obsah ' +
      'obdélníku), clear (vše pryč). Přesunutý obdélník bere svůj obsah s sebou. Bez x/y se objekt položí sám: do obdélníku ' +
      '(inside), vedle objektu (near + side), jinak vpravo od všeho. Pro třídění myšlenek: obdélník na každou skupinu, karty ' +
      'dovnitř přes inside, souvislosti šipkami; ke kartám z aplikace dej kicker, odkud jsou. Pán vidí změnu hned a může ji vrátit.',
    {
      board: z.string().max(80).optional().describe('Id nebo jméno whiteboardu. Bez něj ten, který má pán otevřený.'),
      ops: z.array(WB_OP).min(1).max(120),
    },
    async ({ board, ops }) => {
      try {
        const { b } = boardFor(ctx, board);
        const r = whiteboard.applyOps(b, ops, { gallery: (id) => gallery.get(id) });
        if (r.changes) ctx?.send?.({ type: 'whiteboard', event: 'edited_chat', board: whiteboard.summary(r.board), counts: r.counts });
        const head = r.changes
          ? `Hotovo na ${r.board.name} (${r.board.id}): přidáno ${r.counts.added}, upraveno ${r.counts.changed}, smazáno ${r.counts.removed}.`
          : 'Nic se nezměnilo.';
        const body = [head, ...r.done, ...(r.errors.length ? ['NEPOVEDLO SE:', ...r.errors] : [])].join('\n');
        return r.errors.length && !r.changes ? fail(body) : ok(body);
      } catch (err) { return fail(err.message); }
    },
  );
}

function makeWhiteboardManage(ctx) {
  return tool(
    'app_whiteboard_manage',
    'Whiteboardy jako celek: list (všechny podle jména), create (nový, prázdný), duplicate (kopie), rename, delete (jde vrátit ' +
      'do týdne), open (otevře ho pánovi na obrazovce). Po create a duplicate se nový whiteboard pánovi rovnou otevře.',
    {
      action: z.enum(['list', 'create', 'duplicate', 'rename', 'delete', 'open']),
      board: z.string().max(80).optional().describe('duplicate/rename/delete/open: id nebo jméno. Bez něj ten otevřený.'),
      name: z.string().max(60).optional().describe('create/rename/duplicate: jméno'),
    },
    async ({ action, board, name }) => {
      try {
        if (action === 'list') {
          const all = whiteboard.list();
          if (!all.length) return ok('Žádné whiteboardy zatím nejsou.');
          const openId = ctx?.board?.()?.id;
          return ok(all.map((s) => `- (${s.id}) „${s.name}“ · ${s.counts.items} objektů · ${s.counts.links} šipek · upraveno ${s.updated_at.slice(0, 16).replace('T', ' ')}${s.id === openId ? ' · OTEVŘENÝ' : ''}`).join('\n'));
        }
        if (action === 'create') {
          const b = whiteboard.create({ name: name || 'Nový whiteboard' });
          ctx?.send?.({ type: 'whiteboard', event: 'open', id: b.id });
          return ok(`Založen a otevřen whiteboard „${b.name}“ (${b.id}). Je prázdný.`);
        }
        const { b } = boardFor(ctx, board);
        if (action === 'duplicate') {
          const c = whiteboard.duplicate(b.id, name);
          ctx?.send?.({ type: 'whiteboard', event: 'open', id: c.id });
          return ok(`Kopie „${c.name}“ (${c.id}) z „${b.name}“, otevřená.`);
        }
        if (action === 'rename') {
          if (!name) return fail('Jaké jméno? (name)');
          const r = whiteboard.rename(b.id, name);
          return ok(`Přejmenováno na „${r.name}“.`);
        }
        if (action === 'delete') {
          whiteboard.remove(b.id);
          return ok(`Whiteboard „${b.name}“ smazán. Pán ho může do týdne vrátit.`);
        }
        ctx?.send?.({ type: 'whiteboard', event: 'open', id: b.id });
        return ok(`Otevřen whiteboard „${b.name}“.`);
      } catch (err) { return fail(err.message); }
    },
  );
}

/* ---- Úložiště ------------------------------------------------------------- */

/* Files between the owner's devices (storage.js). Needs the session: a photo
   to save comes from the chat (`ctx.images()`), and open shows the screen on
   the page that asked (`ctx.send`). What she writes appears on every open
   Úložiště through the module's own `storage` frame. */

const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

function makeStorage(ctx) {
  return tool(
    'app_storage',
    'Pánovo Úložiště — soubory, které si posílá mezi počítačem a telefonem (zůstanou, dokud je nesmaže). ' +
      'list = co tam je (query = slova z názvu), write = ulož text jako soubor („pošli mi ten seznam na telefon“), ' +
      'save_image = ulož fotku z chatu jako soubor (ne do Galerie), delete / restore = smaž / vrať smazané (do dne), ' +
      'open = otevři pánovi obrazovku Úložiště (s files[0] rovnou ten soubor). Obsah nahraných souborů nečteš.',
    {
      action: z.enum(['list', 'write', 'save_image', 'delete', 'restore', 'open']),
      query: z.string().max(120).optional().describe('list: slova z názvu. Prázdné = všechny, nejnovější první.'),
      name: z.string().max(200).optional().describe('write / save_image: název souboru i s příponou („Nákupní seznam.txt“).'),
      text: z.string().max(200000).optional().describe('write: obsah souboru.'),
      image: z.number().int().min(1).max(4).optional().describe('save_image: kolikátý obrázek z poslední zprávy s obrázky (od 1).'),
      files: z.array(z.string().max(200)).max(50).optional().describe('delete / restore / open: id (vypíše list) nebo slova z názvu.'),
    },
    async ({ action, query: q, name, text, image = 1, files = [] }) => {
      try {
        if (action === 'list') {
          const all = storage.list().files;
          if (!all.length) return ok('Úložiště je prázdné.');
          const want = String(q || '').trim();
          const hits = want ? all.filter((f) => matchesWords(f.name, want)) : all;
          if (!hits.length) return ok(`Žádný soubor se tak nejmenuje (v úložišti je ${all.length}).`);
          const shown = hits.slice(0, 40);
          return ok(`${hits.length} z ${all.length} souborů, nejnovější první:\n${storage.describe(shown)}` +
            (hits.length > shown.length ? `\n… a ${hits.length - shown.length} dalších.` : ''));
        }
        if (action === 'write') {
          const body = String(text ?? '');
          if (!body.trim()) return fail('Prázdný soubor — co do něj napsat? (text)');
          let fname = String(name || '').trim() || `Od Kacey ${stamp()}`;
          if (!/\.[a-z0-9]{1,8}$/i.test(fname)) fname += '.txt';
          const f = storage.write({ name: fname, type: /\.(md|markdown)$/i.test(fname) ? 'text/markdown' : 'text/plain', data: body });
          return ok(`Uloženo do Úložiště: „${f.name}“ (${f.id}). Pán si ho stáhne na kterémkoli zařízení.`);
        }
        if (action === 'save_image') {
          const img = (ctx?.images?.() || [])[image - 1];
          if (!img) return fail('V téhle konverzaci žádnou fotku nemám — popros pána, ať ji pošle, nebo ať ji nahraje rovnou do Úložiště.');
          const ext = IMAGE_EXT[img.media_type] || 'jpg';
          let fname = String(name || '').trim() || `Fotka z chatu ${stamp()}`;
          if (!/\.[a-z0-9]{1,8}$/i.test(fname)) fname += '.' + ext;
          const f = storage.write({ name: fname, type: img.media_type, data: Buffer.from(img.data, 'base64') });
          return ok(`Fotka je v Úložišti jako „${f.name}“ (${f.id}).`);
        }
        if (action === 'open') {
          const f = files.length ? storage.find(files[0]) : null;
          if (files.length && !f) return fail(`Soubor „${files[0]}“ v úložišti není. Seznam vrátí list.`);
          ctx?.send?.({ type: 'storage', event: 'open', id: f?.id || null });
          return ok(f ? `Otevřela jsem pánovi „${f.name}“.` : 'Úložiště je pánovi otevřené.');
        }
        if (!files.length) return fail('Které soubory? (files: id nebo slova z názvu)');
        const lookup = action === 'delete' ? storage.find : storage.findDeleted;
        const found = [], missing = [];
        for (const ref of files) {
          const f = lookup(ref);
          if (f && !found.some((x) => x.id === f.id)) found.push(f); else if (!f) missing.push(ref);
        }
        if (!found.length) return fail(`Nic takového ${action === 'delete' ? 'v úložišti není' : 'se do dne nesmazalo'}: ${missing.join(', ')}.`);
        const done = action === 'delete' ? storage.remove(found.map((f) => f.id)) : storage.restore(found.map((f) => f.id));
        const names = done.map((f) => `„${f.name}“`).join(', ');
        const head = action === 'delete' ? `Smazáno: ${names}. Pán je do dne vrátí tlačítkem Vrátit (nebo restore).` : `Zpátky v úložišti: ${names}.`;
        return ok(head + (missing.length ? `\nNenašla jsem: ${missing.join(', ')}.` : ''));
      } catch (err) { return fail(err.message); }
    },
  );
}

function matchesWords(fileName, words) {
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const n = fold(fileName);
  return fold(words).split(/[^a-z0-9]+/).filter((w) => w.length > 1).every((w) => n.includes(w));
}

/* ---- the server --------------------------------------------------------- */

export const APP_TOOLS = [
  appRead, journalAdd, sticky,
  rulesList, rulesetUpsert, ruleUpsert, ruleDelete, rulePreview, calendarTentative, calendarSync,
  notificationsRead, morningAdd, speechToText, voiceVolume,
];

/** Fully-qualified names, for the allow-list in server.js. */
export const APP_TOOL_NAMES = [
  'app_read',
  'app_journal_add', 'app_sticky',
  'rules_list', 'ruleset_upsert', 'rule_upsert', 'rule_delete', 'rule_preview',
  'app_calendar_tentative', 'app_calendar_sync', 'app_notifications', 'app_morning_add', 'app_upgrade_request',
  'app_gallery_save', 'app_gallery_search',
  'app_whiteboard_read', 'app_whiteboard_edit', 'app_whiteboard_manage', 'app_storage', 'app_stt',
  'app_voice_volume',
].map((n) => `mcp__${APP_SERVER_NAME}__${n}`);

/** `ctx.sessionId()` names the chat that asks for an improvement (the history marks it). */
export function makeAppServer(ctx = {}) {
  return createSdkMcpServer({
    name: APP_SERVER_NAME,
    version: '1.0.0',
    instructions:
      'Nástroje pro úpravu Kaceyiny vlastní aplikace: deník ' +
      '(úkoly mají svůj server „tasks“: app_task_add, app_task_update, app_task_list, app_task_tags; ' +
      'týdenní rutina server „routine“: app_routine_paint, app_routine_erase, app_routine_hours, app_routine_alter), ' +
      'lístečky na ploše počítače (app_sticky), ' +
      'a pravidla nočního plánování (rules_*, rule_*), podle kterých se v noci samy zakládají úkoly. ' +
      'Nejisté události kalendáře označuje app_calendar_tentative. ' +
      'Synchronizaci kalendářů a pozvánky bez odpovědi obstarává app_calendar_sync. ' +
      'Oznámení z telefonu a zprávy z Instagramu čte app_notifications. ' +
      'Před úpravou si přečti stav přes app_read. ' +
      'Novou funkci nebo změnu aplikace samotné předáš přes app_upgrade_request. ' +
      'Fotku z chatu uložíš do pánovy Galerie přes app_gallery_save (popis a štítky píšeš ty); ' +
      'na staré fotky se ptá app_gallery_search. ' +
      'Whiteboardy (volné plochy na třídění myšlenek: karty s textem, barevné obdélníky jako oblasti, obrázky, ' +
      'dokumenty a šipky) čte app_whiteboard_read, mění app_whiteboard_edit a spravuje app_whiteboard_manage. ' +
      'Když pán chce něco ujasnit nebo rozvrhnout („pomoz mi ujasnit si povinnosti“), sesbírej podklady z aplikace ' +
      '(app_read, kalendář, deník) a rozlož je na whiteboard. ' +
      'Soubory mezi pánovým počítačem a telefonem (Úložiště) spravuje app_storage: co tam je, text nebo fotku ' +
      'z chatu uložit jako soubor, smazat, vrátit, otevřít. ' +
      'Který model přepisuje pánovo diktování (Whisper small, large v3, turbo nebo Parakeet), ukáže a přepne app_stt. ' +
      'Jak nahlas mluvíš ty sama („mluv tišeji“, „hlasitost na 40“), ukáže a nastaví app_voice_volume.',
    tools: [...APP_TOOLS, makeUpgradeRequest(ctx), ...makeGalleryTools(ctx), ...makeWhiteboardTools(ctx), ...makeStorageTools(ctx)],
  });
}

/** The Úložiště tool for one session (tests call it directly). */
export function makeStorageTools(ctx = {}) {
  return [makeStorage(ctx)];
}

/** The three whiteboard tools for one session (tests call them directly). */
export function makeWhiteboardTools(ctx = {}) {
  return [makeWhiteboardRead(ctx), makeWhiteboardEdit(ctx), makeWhiteboardManage(ctx)];
}

/** The two gallery tools for one session (tests call them directly). */
export function makeGalleryTools(ctx = {}) {
  return [makeGallerySave(ctx), makeGallerySearch(ctx)];
}
