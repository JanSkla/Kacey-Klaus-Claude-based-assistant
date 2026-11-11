/* =========================================================================
   tasks — Kacey's four tools, same names, schemas and answers as Kacey 1
   (app-tools.js app_task_add / app_task_update / app_task_list /
   app_task_tags). They write through the store; every write is told to
   the open pages by `wrote(section, undo)` (an app_changed frame with the
   previous value, so the page offers Vrátit zpět).

     defineTools(define, store, wrote)
       define  ctx.tools.define
   ========================================================================= */

import { z } from 'zod';

import { MAX_ITEMS as LIST_MAX } from '../shared/tasklist.js';
import { applyListOp, describeList, describeTask, newTaskId } from './store.js';
import { due, tasktags } from './corelib.js';

const { normalizeDue, parseDue } = due;
const { TAG_HINT_MAX, guessTag, newTagId, tagById, tagByName, tagNameProblem } = tasktags;

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

const TAG_HELP =
  'Štítek = k čemu úkol patří: jméno jednoho z vlastníkových štítků (vypíše je app_read, řádek ŠTÍTKY). ' +
  'Vyber ho sama podle obsahu úkolu; má-li štítek pánův popisek, řiď se jím. Nový štítek zakládej jen, když o něj pán řekne (app_task_tags).';

const DUE_HELP =
  'Termín, místní čas: "YYYY-MM-DD" = někdy ten den, "YYYY-MM-DDTHH:MM" = v ten čas ' +
  '(takový úkol se ukáže i v kalendáři). Dnešní datum máš v kontextu; den končí ve 4:00.';

const LIST_DONE = {
  add: 'Přidáno do seznamu', check: 'Odškrtnuto', uncheck: 'Zase neodškrtnuté', remove: 'Smazáno ze seznamu',
  reset: 'Odškrtnuto zpátky', clear: 'Seznam smazán',
};

export const INSTRUCTIONS =
  'Úkoly v Kaceyině aplikaci: každý se štítkem (štítky samotné upravuje app_task_tags, i s pánovým popiskem, ' +
  'co pod štítek patří), termínem a případně seznamem věcí u úkolu — co sbalit, co koupit (app_task_list). ' +
  'Přidává app_task_add, mění, odškrtává a maže app_task_update. Před úpravou si přečti stav přes app_read.';

export function defineTools(define, store, wrote = () => {}) {
  define({
    name: 'app_task_add',
    description: 'Přidej úkol do seznamu v aplikaci. Skupiny (po termínu, dnes, tento týden) ' +
      'se počítají z termínu samy — nastav termín, ne skupinu.',
    schema: {
      label: z.string().describe('Co je potřeba udělat.'),
      due: z.string().optional().describe(DUE_HELP + ' Vynech = bez termínu.'),
      duration: z.number().int().min(5).max(1440).optional()
        .describe('Jen pro úkol s časem: kolik minut zabere (výchozí 30). Tak dlouhý blok bude v kalendáři.'),
      tag: z.string().describe(TAG_HELP),
      meta: z.string().optional().describe('Doplněk: kontext. Termín ani štítek sem nepiš.'),
    },
    async handler({ label, due: dueIn, duration, tag, meta }) {
      const text = String(label || '').trim();
      if (!text) return fail('Prázdný úkol.');
      let dueAt;
      try { dueAt = normalizeDue(dueIn); } catch (err) { return fail(err.message + ' Nic se nepřidalo.'); }
      const tags = store.tags();
      // A tag that is not one of the owner's: the text decides, as for a typed task.
      const picked = (tag && tagByName(tags, tag)) || tagById(tags, guessTag(text, tags));
      const before = store.read();
      const task = {
        id: newTaskId(before),
        label: text,
        meta: meta || 'přidala Kacey',
        done: false,
        due_at: dueAt,
        tag: picked ? picked.id : null,
        ...(duration && parseDue(dueAt)?.time ? { duration } : {}),
      };
      store.write(before.concat([task]), { origin: 'kacey' });
      wrote('tasks', before);
      return ok(`Přidáno: ${describeTask(task, tags).slice(2)}`);
    },
  });

  define({
    name: 'app_task_update',
    description: 'Změň úkol — odškrtni ho, přejmenuj, změň nebo zruš termín, přesuň pod jiný štítek, nebo smaž. ' +
      'Id zjistíš z app_read.',
    schema: {
      id: z.string().describe('Id úkolu z app_read.'),
      done: z.boolean().optional().describe('true = hotovo, false = zpět na nehotovo.'),
      label: z.string().optional().describe('Nový text úkolu.'),
      due: z.string().nullable().optional().describe(DUE_HELP + ' null = termín zrušit.'),
      duration: z.number().int().min(5).max(1440).optional().describe('Nová délka v minutách (jen úkol s časem).'),
      tag: z.string().optional().describe('Přesuň úkol pod jiný štítek. ' + TAG_HELP + ' "bez štítku" = štítek zrušit.'),
      remove: z.boolean().optional().describe('true = úkol smaž.'),
    },
    async handler({ id, done, label, due: dueIn, duration, tag, remove }) {
      const list = store.read();
      const task = list.find((t) => t.id === id);
      if (!task) return fail(`Úkol "${id}" neexistuje. Vypiš si je přes app_read.`);

      const tags = store.tags();
      const untag = tag !== undefined && tagByName([{ id: '', name: 'bez štítku' }], tag) !== null;
      const moved = tag === undefined || untag ? null : tagByName(tags, tag);
      if (tag !== undefined && !untag && !moved) {
        return fail(`Štítek "${tag}" neexistuje. Štítky: ${tags.map((g) => g.name).join(', ') || '(žádné)'}. Nic se nezměnilo.`);
      }

      if (remove) {
        store.write(list.filter((t) => t.id !== id), { origin: 'kacey' });
        wrote('tasks', list);
        return ok(`Smazáno: "${task.label}".`);
      }

      let dueAt = task.due_at;
      if (dueIn !== undefined) {
        try { dueAt = normalizeDue(dueIn); } catch (err) { return fail(err.message + ' Nic se nezměnilo.'); }
      }
      const next = list.map((t) => (t.id === id ? {
        ...t,
        ...(done === undefined ? {} : { done }),
        ...(label ? { label } : {}),
        due_at: dueAt,
        ...(duration ? { duration } : {}),
        ...(moved ? { tag: moved.id } : untag ? { tag: null } : {}),
      } : t));
      store.write(next, { origin: 'kacey' });
      wrote('tasks', list);
      return ok(`Upraveno: ${describeTask(store.get(id), store.tags()).slice(2)}`);
    },
  });

  define({
    name: 'app_task_list',
    description: 'Seznam u úkolu (tlačítko Seznam / Spustit u úkolu): věci, které k úkolu patří — co sbalit, co koupit, kroky. ' +
      'Přidej položky (add), odškrtni (check), vrať odškrtnutí (uncheck), smaž položku (remove), ' +
      'odškrtej všechno zpátky (reset) nebo smaž celý seznam (clear — jen na výslovné přání). ' +
      'Id úkolu i položek vypíše app_read (TASKS, řádek „seznam“ pod úkolem). Otevřený seznam se pánovi překreslí sám.',
    schema: {
      task: z.string().describe('Id úkolu z app_read.'),
      action: z.enum(['add', 'check', 'uncheck', 'remove', 'reset', 'clear']),
      items: z.array(z.string()).optional().describe(
        'add: nové položky, každá zvlášť a krátce („boty“, „ručník“). ' +
        'check / uncheck / remove: id položek (c…) z app_read, nebo jejich slova.'),
    },
    async handler({ task, action, items }) {
      const t = store.get(task);
      if (!t) return fail(`Úkol "${task}" neexistuje. Vypiš si je přes app_read.`);
      const names = (items || []).map((s) => String(s).trim()).filter(Boolean);
      if (action !== 'reset' && action !== 'clear' && !names.length) return fail('Které položky? Nic se nezměnilo.');

      const before = store.checklists();
      const out = applyListOp(before[t.id], action, names);
      if (!out.changed.length) {
        if (out.full.length) return fail(`Seznam u „${t.label}“ má už ${LIST_MAX} položek. Nic se nepřidalo.`);
        if (out.missing.length) {
          return fail(`V seznamu u „${t.label}“ není: ${out.missing.join(', ')}. Nic se nezměnilo.\n${describeList(before[t.id])}`);
        }
        return ok(action === 'clear' ? `Seznam u „${t.label}“ je prázdný — není co mazat.` : `V seznamu u „${t.label}“ nic odškrtnuté není.`);
      }

      const next = { ...before };
      if (out.items.length) next[t.id] = out.items; else delete next[t.id];
      store.setChecklists(next, { origin: 'kacey' });
      wrote('checklists', before);

      const now = store.checklists()[t.id] || [];
      return ok(`${LIST_DONE[action]} u „${t.label}“: ${out.changed.join(', ')}.` +
        (out.missing.length ? ` Nenašla jsem: ${out.missing.join(', ')}.` : '') +
        (out.full.length ? ` Nevešlo se (max ${LIST_MAX}): ${out.full.join(', ')}.` : '') +
        `\nTeď: ${describeList(now)}`);
    },
  });

  define({
    name: 'app_task_tags',
    description: 'Uprav vlastníkovy štítky úkolů — přidej nový, přejmenuj, smaž, změň pořadí, nebo napiš popisek ' +
      '(co pod štítek patří, pánovými slovy). Jen když o to pán řekne. Úkoly smazaného štítku zůstanou, ' +
      'bez štítku; přesun úkolu je app_task_update.',
    schema: {
      action: z.enum(['add', 'rename', 'remove', 'move', 'describe']).describe('add = nový, rename = přejmenovat, remove = smazat, move = posunout v pořadí, describe = popisek.'),
      name: z.string().describe('add: název nového štítku. Jinak: který štítek (jak ho vypíše app_read).'),
      new_name: z.string().optional().describe('rename: nový název.'),
      position: z.number().int().min(1).optional().describe('move: na kolikáté místo (1 = první).'),
      hint: z.string().max(TAG_HINT_MAX).optional().describe('add / describe: co pod štítek patří, jak to řekl pán. Prázdný = popisek smazat.'),
    },
    async handler({ action, name, new_name, position, hint }) {
      const tags = store.tags();
      const listed = () => tags.map((g) => g.name).join(', ') || '(žádné)';
      let next;

      if (action === 'add') {
        const clean = String(name || '').trim();
        const problem = tagNameProblem(clean, tags);
        if (problem) return fail(problem + ' Štítky: ' + listed() + '.');
        const about = String(hint || '').trim();
        next = tags.concat([{ id: newTagId(clean, tags), name: clean, ...(about ? { hint: about } : {}) }]);
      } else {
        const tag = tagByName(tags, name);
        if (!tag) return fail(`Štítek "${name}" neexistuje. Štítky: ${listed()}.`);
        if (action === 'rename') {
          const clean = String(new_name || '').trim();
          const problem = tagNameProblem(clean, tags, tag.id);
          if (problem) return fail(problem + ' Nic se nezměnilo.');
          next = tags.map((g) => (g.id === tag.id ? { ...g, name: clean } : g));
        } else if (action === 'describe') {
          const about = String(hint || '').trim();
          next = tags.map((g) => {
            if (g.id !== tag.id) return g;
            const { hint: _old, ...rest } = g;
            return about ? { ...rest, hint: about } : rest;
          });
          store.setTags(next, { origin: 'kacey' });
          wrote('taskTags', tags);
          return ok(about ? `Popisek štítku ${tag.name}: ${about}` : `Popisek štítku ${tag.name} smazán.`);
        } else if (action === 'remove') {
          const before = store.read();
          const n = before.filter((t) => t.tag === tag.id).length;
          store.setTags(tags.filter((g) => g.id !== tag.id), { origin: 'kacey' });
          if (n) {
            store.write(before.map((t) => (t.tag === tag.id ? { ...t, tag: null } : t)), { origin: 'kacey' });
            wrote('tasks', before);      // the page reloads the whole document, tags included
          } else wrote('taskTags', tags);
          const left = store.tags().map((g) => g.name).join(' · ') || '(žádné)';
          return ok(`Štítek ${tag.name} smazán${n ? ` — úkolů teď bez štítku: ${n}` : ''}. Štítky: ${left}.`);
        } else {
          if (!position) return fail('Řekni, na kolikáté místo (position).');
          const rest = tags.filter((g) => g.id !== tag.id);
          const at = Math.min(position, tags.length) - 1;
          next = rest.slice(0, at).concat([tag], rest.slice(at));
        }
      }

      store.setTags(next, { origin: 'kacey' });
      wrote('taskTags', tags);
      return ok('Štítky: ' + store.tags().map((g) => g.name).join(' · ') + '.');
    },
  });
}
