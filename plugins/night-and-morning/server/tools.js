/**
 * night-and-morning — Kacey's tools (Kacey 1 app-tools.js rules_list,
 * ruleset_upsert, rule_upsert, rule_delete, rule_preview, app_morning_add).
 * Same names, same input shapes, same answers; they now run on this plugin's
 * MCP server ("night-and-morning"), mcp__kacey-app__<name> in old
 * transcripts is aliased by the skeleton.
 *
 * docs/DREAM.md §8. A rule turns a standing pattern ("whenever I have gym,
 * remind me the evening before to pack my bag") into tasks the night run
 * creates by itself. The input shapes mirror server/rules.js's zod schema,
 * which has the last word (it also checks that a calendar rule has keywords
 * and a routine rule a category).
 */

import { z } from 'zod';

import { cats, due, checklist as cl } from './corelib.js';
import {
  RuleSchema, explainIssues, describeRule, describeTrigger, describeTiming, describeItem, logicalDateOf,
} from './rules.js';

const { MAX_ITEMS, newKey } = cl;
const CATEGORIES = cats.CATEGORY_KEYS;

export const INSTRUCTIONS =
  'Pravidla nočního plánování (rules_list, ruleset_upsert, rule_upsert, rule_delete, rule_preview): podle nich ' +
  'se v noci samy zakládají úkoly na další den. A ranní checklist u postele (app_morning_add). ' +
  'Před úpravou pravidla si je vypiš přes rules_list, ať znáš id. Noční běh sám spustit nejde.';

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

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

function nextDay(date) {
  return due.addDays(date, 1);
}

/**
 * define(def) — ctx.tools.define. store: the night store. morning: the
 * morning (checklist()/setChecklist()). wrote(section, undo?) announces a
 * write to every page (app_changed; with undo the page offers Vrátit zpět).
 */
export function defineTools(define, { store, morning, wrote }) {
  function previewLines(rule, days = 7) {
    const from = new Date();
    let items;
    try {
      items = store.previewWindow({ from, to: new Date(from.getTime() + days * 86400000), now: from, rules: [rule] });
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

  define({
    name: 'rules_list',
    description: 'Vypiš pravidla nočního plánování: sady pravidel a v nich pravidla (co je spouští, kdy a jaký úkol vytvoří). ' +
      'Zavolej před úpravou pravidla, ať znáš id.',
    schema: {},
    handler: async () => {
      const sets = store.listRulesets();
      if (!sets.length) return ok('Žádná pravidla.');
      return ok(sets.map((s) =>
        `SADA (${s.id}) „${s.name}“${s.enabled ? '' : ' [vypnutá]'}:\n` +
        (s.rules.length ? s.rules.map((r) => `  - (${r.id}) ${describeFull(r)}`).join('\n') : '  (prázdná)'),
      ).join('\n\n'));
    },
  });

  define({
    name: 'ruleset_upsert',
    description: 'Založ novou sadu pravidel, nebo stávající přejmenuj / zapni / vypni (vypnutá sada = žádné její pravidlo neběží, např. na dovolenou).',
    schema: {
      id: z.string().optional().describe('Id sady z rules_list; vynech = nová sada.'),
      name: z.string().optional().describe('Název sady.'),
      enabled: z.boolean().optional().describe('Zapnuto / vypnuto.'),
      description: z.string().optional(),
    },
    handler: async (args) => {
      try {
        const set = store.upsertRuleset(args);
        wrote('rules');
        return ok(`Sada „${set.name}“ (${set.id}) ${set.enabled ? 'zapnutá' : 'vypnutá'}, ${set.rules.length} pravidel.`);
      } catch (err) {
        return fail(`${err.message}. Nic se nezměnilo.`);
      }
    },
  });

  define({
    name: 'rule_upsert',
    description: 'Vytvoř nebo změň pravidlo nočního plánování: když je v kalendáři nebo v rutině něco, vytvoř úkol v daný čas. ' +
      'Pro stálé vzorce ("kdykoli mám posilovnu, připomeň mi večer předem sbalit tašku") — ne pro jednorázové úkoly. ' +
      'Vrátí náhled toho, co by pravidlo vytvořilo v příštích 7 dnech.',
    schema: {
      id: z.string().optional().describe('Id pravidla z rules_list; vynech = nové pravidlo.'),
      ruleset_id: z.string().optional().describe('Do které sady; vynech = první sada.'),
      name: z.string().optional().describe('Krátký název, např. "Posilovna".'),
      enabled: z.boolean().optional(),
      trigger: TRIGGER_SHAPE.optional(),
      timing: TIMING_SHAPE.optional(),
      task: TASK_SHAPE.optional(),
    },
    handler: async (args) => {
      let result;
      try {
        result = store.upsertRule(args);
      } catch (err) {
        return fail(`Pravidlo neuloženo: ${err.message}. Nic se nezměnilo.`);
      }
      wrote('rules');
      return ok(
        `${result.before ? 'Upraveno' : 'Vytvořeno'}: (${result.rule.id}) ${describeFull(result.rule)}\n\n` +
        `V příštích 7 dnech by vytvořilo:\n${previewLines(result.rule)}`,
      );
    },
  });

  define({
    name: 'rule_delete',
    description: 'Smaž pravidlo nočního plánování. Úkoly, které už vytvořilo, zůstanou.',
    schema: { id: z.string().describe('Id pravidla z rules_list.') },
    handler: async ({ id }) => {
      try {
        const before = store.deleteRule(id);
        wrote('rules');
        return ok(`Smazáno pravidlo „${before.name}“.`);
      } catch (err) {
        return fail(`${err.message}. Nic se nezměnilo.`);
      }
    },
  });

  define({
    name: 'rule_preview',
    description: 'Ukaž, co by pravidlo vytvořilo v příštích dnech — uložené (id), nebo návrh ještě před uložením (name, trigger, timing, task).',
    schema: {
      id: z.string().optional().describe('Id uloženého pravidla.'),
      name: z.string().optional(),
      trigger: TRIGGER_SHAPE.optional(),
      timing: TIMING_SHAPE.optional(),
      task: TASK_SHAPE.optional(),
      days: z.number().int().min(1).max(31).optional().describe('Kolik dní dopředu (výchozí 7).'),
    },
    handler: async ({ id, days, ...draft }) => {
      let rule;
      if (id) {
        rule = store.getRule(id);
        if (!rule) return fail(`Pravidlo "${id}" neexistuje. Vypiš si je přes rules_list.`);
      } else {
        const parsed = RuleSchema.safeParse({ name: draft.name || 'Návrh', ...draft });
        if (!parsed.success) return fail(`Návrh nedává smysl: ${explainIssues(parsed.error)}`);
        rule = { id: 'draft', ...parsed.data };
      }
      return ok(`${describeRule(rule)}\n\nV příštích ${days || 7} dnech:\n${previewLines(rule, days || 7)}`);
    },
  });

  define({
    name: 'app_morning_add',
    description: 'Přidej položku do ranního checklistu (ranní obrazovka u postele). Bez `once` platí každé ráno ' +
      'od příštího; s `once: true` jen na jedno, nejbližší ráno ("jen zítra"). Úkoly s termínem patří ' +
      'do app_task_add, ne sem — sem jen to, co se dělá hned po probuzení.',
    schema: {
      label: z.string().max(80).describe('Co udělat ráno, krátce: "Vzít léky", "Zalít kytky".'),
      once: z.boolean().optional().describe('true = jen na příští ráno, pak zmizí.'),
    },
    handler: async ({ label, once }) => {
      const text = String(label || '').trim();
      if (!text) return fail('Prázdná položka.');
      const before = morning.checklist();
      const list = { items: before.items.slice(), once: before.once.slice() };
      const now = new Date();
      if (once) {
        if (list.once.length >= MAX_ITEMS) return fail('Jednorázových položek je už moc. Nic se nepřidalo.');
        const date = nextDay(logicalDateOf(now));
        const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        list.once.push({ key: newKey(), label: text, date, note: `Kacey přidala v ${hm} z konverzace` });
        morning.setChecklist(list);
        wrote('morning', before);
        return ok(`Přidáno jen na ráno ${date}: ${text}`);
      }
      if (list.items.length >= MAX_ITEMS) return fail(`Checklist má už ${MAX_ITEMS} položek. Nic se nepřidalo.`);
      list.items.push({ key: newKey(), label: text });
      morning.setChecklist(list);
      wrote('morning', before);
      return ok(`Přidáno do ranního checklistu, platí od příštího rána: ${text}`);
    },
  });
}
