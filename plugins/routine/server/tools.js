/* =========================================================================
   routine — Kacey's four tools, same names, schemas and answers as Kacey 1
   (app-tools.js app_routine_paint / app_routine_erase / app_routine_hours /
   app_routine_alter), plus the ROUTINE text of app_read (describeRoutine).

     defineTools(define, store, wrote)
       define  ctx.tools.define
       store   createRoutineStore(...) (server/days.js)
       wrote   (section, undo?) => void — an app_changed frame; with the
               previous value the page offers Vrátit zpět
   ========================================================================= */

import { z } from 'zod';

import { cats } from './corelib.js';
import { hhmm } from './days.js';

const { CATEGORY_KEYS, KINDS } = cats;

function ok(text) { return { content: [{ type: 'text', text }] }; }
function fail(text) { return { content: [{ type: 'text', text }], isError: true }; }

/* The routine's categories come from the file the browser uses too
   (public/js/core/routine-cats.js); the days are spelled here. */
const CATEGORIES = CATEGORY_KEYS;
const DAYS = ['po', 'ut', 'st', 'ct', 'pa', 'so', 'ne'];
const DAY_ALIASES = {
  po: 0, pondělí: 0, pondeli: 0, mon: 0, monday: 0, '0': 0,
  ut: 1, út: 1, úterý: 1, utery: 1, tue: 1, tuesday: 1, '1': 1,
  st: 2, středa: 2, streda: 2, wed: 2, wednesday: 2, '2': 2,
  ct: 3, čt: 3, čtvrtek: 3, ctvrtek: 3, thu: 3, thursday: 3, '3': 3,
  pa: 4, pá: 4, pátek: 4, patek: 4, fri: 4, friday: 4, '4': 4,
  so: 5, sobota: 5, sat: 5, saturday: 5, '5': 5,
  ne: 6, neděle: 6, nedele: 6, sun: 6, sunday: 6, '6': 6,
};

/** 'HH:MM' -> minutes since midnight. Throws on anything else. */
function minutesOf(clock) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(clock).trim());
  if (!m) throw new Error(`čas musí být "HH:MM", ne "${clock}"`);
  const mins = Number(m[1]) * 60 + Number(m[2]);
  if (mins < 0 || mins > 1440) throw new Error(`čas mimo rozsah: "${clock}"`);
  return mins;
}

function dayIndex(day) {
  const key = String(day).trim().toLowerCase();
  if (key in DAY_ALIASES) return DAY_ALIASES[key];
  throw new Error(`neznámý den: "${day}"`);
}

/** The routine grid as human-readable blocks — what the model should read back. */
export function describeRoutine(routine) {
  const lines = [];
  for (let day = 0; day < 7; day++) {
    const blocks = [];
    let cur = null;
    for (let i = 0; i < 96; i++) {
      const cat = routine.grid[day + '-' + i];
      if (cat && cur && cur.cat === cat) cur.n++;
      else { if (cur) blocks.push(cur); cur = cat ? { cat, i, n: 1 } : null; }
    }
    if (cur) blocks.push(cur);
    const text = blocks.map((b) => {
      const note = routine.notes[day + '-' + b.i];
      const i = (routine.info || {})[day + '-' + b.i] || {};
      const where = [i.kind && KINDS[i.kind] ? KINDS[i.kind].label : '', i.room, i.who].filter(Boolean).join(', ');
      return `${hhmm(b.i * 15)}-${hhmm((b.i + b.n) * 15)} ${b.cat}${note ? ` "${note}"` : ''}${where ? ` (${where})` : ''}`;
    }).join(', ');
    lines.push(`${DAYS[day]}: ${text || '(prázdné)'}`);
  }
  return lines.join('\n');
}

/** app_read's ROUTINE + ROUTINE DAYS parts (Kacey 1 app-tools.js appRead), heads included. */
export function describeText(store) {
  const r = store.readWeek();
  const parts = [`ROUTINE (vstávání ${hhmm(r.wake)}, spánek ${hhmm(r.sleep)}):\n` + describeRoutine(r)];
  /* The week as it will really be: the default plus each date's changes,
     and the recent past where it diverged (cemented, amendable). #n are
     the ids app_routine_alter's remove / keep_overlap take. */
  let days;
  try { days = store.describeDays(); } catch (err) { days = `(nejde spočítat: ${err.message})`; }
  parts.push('ROUTINE DAYS (konkrétní dny; posledních 7 jen upravené, dalších 14 všechny):\n' + days);
  return parts.join('\n\n');
}

export const INSTRUCTIONS =
  'Týdenní rutina v Kaceyině aplikaci. Rutina je tvar běžného týdne (opakující se bloky), NE konkrétní události — ' +
  'ty patří do kalendáře přes klaus-memory. Natírá app_routine_paint, maže app_routine_erase, vstávání a spánek ' +
  'nastavuje app_routine_hours. Změna jen pro konkrétní den (nemoc, zrušený nebo posunutý trénink) ' +
  'je app_routine_alter, ne app_routine_paint — výchozí týden zůstane. Před úpravou si přečti stav přes app_read. ' +
  'Když uživatel pošle obrázek rozvrhu, přečti ho a natři přes app_routine_paint ' +
  's replace: true; u každé hodiny vyplň note (předmět), room (místnost) a who (vyučující).';

export function defineTools(define, store, wrote) {
  const week = () => store.readWeek();
  const copyOf = (r) => ({ grid: { ...r.grid }, notes: { ...r.notes }, info: { ...r.info } });

  define({
    name: 'app_routine_paint',
    description:
      'Natři bloky v týdenní rutině. Rutina je tvar běžného týdne — ne konkrétní ' +
      'události (ty patří do kalendáře). Používej pro import rozvrhu z obrázku ' +
      'nebo pro úpravu jednotlivých bloků. Čas se zaokrouhluje na 15 minut.',
    schema: {
      blocks: z.array(z.object({
        days: z.array(z.string()).describe('Dny: "po","ut","st","ct","pa","so","ne" (nebo 0-6).'),
        from: z.string().describe('Začátek "HH:MM".'),
        to: z.string().describe('Konec "HH:MM".'),
        category: z.enum(CATEGORIES)
          .describe('Kategorie bloku.'),
        note: z.string().optional().describe('Volitelný popisek bloku, např. "Laborka" nebo název předmětu.'),
        room: z.string().max(80).optional().describe('Místnost, jak ji píše rozvrh, např. "T2:C2-85".'),
        who: z.string().max(80).optional().describe('Vyučující, např. "Fischer J."; víc lidí čárkou.'),
        kind: z.enum(['pr', 'cv', 'lab']).optional()
          .describe('Typ výuky podle rozvrhu: "pr" přednáška, "cv" cvičení, "lab" laboratoř. Jen u školních bloků.'),
      })).describe('Bloky k natření.'),
      replace: z.boolean().optional()
        .describe('true = nejdřív smaž celou stávající rutinu (import celého rozvrhu). ' +
                  'false/vynecháno = jen přimaluj k tomu, co tam je.'),
    },
    handler: async ({ blocks, replace }) => {
      const routine = week();
      const before = copyOf(routine);

      const grid = replace ? {} : { ...routine.grid };
      const notes = replace ? {} : { ...routine.notes };
      const info = replace ? {} : { ...routine.info };

      let painted = 0;
      const skipped = [];

      try {
        for (const block of blocks) {
          const from = minutesOf(block.from);
          const to = minutesOf(block.to);
          if (to <= from) throw new Error(`"${block.from}"-"${block.to}" nedává smysl`);

          for (const day of block.days) {
            const d = dayIndex(day);
            let first = null;
            for (let m = Math.floor(from / 15) * 15; m < to; m += 15) {
              // Sleep hours are not paintable — the same rule the planner enforces.
              if (m < routine.wake || m >= routine.sleep) {
                skipped.push(`${DAYS[d]} ${hhmm(m)}`);
                continue;
              }
              const slot = m / 15;
              grid[d + '-' + slot] = block.category;
              if (first === null) first = slot;
              painted++;
            }
            if (block.note && first !== null) notes[d + '-' + first] = block.note;
            if ((block.room || block.who || block.kind) && first !== null) {
              info[d + '-' + first] = {
                ...(block.room ? { room: block.room } : {}), ...(block.who ? { who: block.who } : {}), ...(block.kind ? { kind: block.kind } : {}),
              };
            }
          }
        }
      } catch (err) {
        return fail(`Nenatřeno: ${err.message}. Nic se nezměnilo.`);
      }

      /* Nothing landed — every slot fell in the sleep band. Writing and
         broadcasting here would pop an "app changed" toast for a change that did
         not happen, and hand the user an undo that undoes nothing. */
      if (!painted && !replace) {
        return fail(
          `Nenatřeno nic — všech ${skipped.length} slotů padlo do spánku ` +
          `(${hhmm(routine.wake)}–${hhmm(routine.sleep)}). ` +
          'Posuň vstávání nebo spánek přes app_routine_hours a zkus to znovu.',
        );
      }

      store.writeWeek({ ...routine, grid, notes, info }, { origin: 'kacey' });
      wrote('routine', { ...routine, ...before });

      const hours = Math.round(painted / 4 * 10) / 10;
      return ok(
        `Natřeno ${painted} patnáctiminutových bloků (${hours} h)` +
        (replace ? ', stará rutina smazána' : '') + '.' +
        (skipped.length ? ` Přeskočeno ${skipped.length} slotů ve spánku (${skipped.slice(0, 4).join(', ')}${skipped.length > 4 ? '…' : ''}) — když je potřebuješ, posuň vstávání/spánek přes app_routine_hours.` : '') +
        '\n\nNový stav:\n' + describeRoutine({ grid, notes, info }),
      );
    },
  });

  define({
    name: 'app_routine_erase',
    description: 'Smaž bloky z rutiny — buď konkrétní rozsah, nebo celou rutinu.',
    schema: {
      all: z.boolean().optional().describe('true = smaž celou rutinu.'),
      days: z.array(z.string()).optional().describe('Dny, kterých se to týká (když ne "all").'),
      from: z.string().optional().describe('Začátek "HH:MM".'),
      to: z.string().optional().describe('Konec "HH:MM".'),
    },
    handler: async ({ all, days, from, to }) => {
      const routine = week();
      const before = copyOf(routine);

      if (all) {
        store.writeWeek({ ...routine, grid: {}, notes: {}, info: {} }, { origin: 'kacey' });
        wrote('routine', { ...routine, ...before });
        return ok('Celá rutina smazána.');
      }

      if (!days || !days.length || !from || !to) {
        return fail('Buď "all": true, nebo days + from + to. Nic se nezměnilo.');
      }

      const grid = { ...routine.grid };
      const notes = { ...routine.notes };
      const info = { ...routine.info };
      let removed = 0;
      try {
        const f = minutesOf(from), t = minutesOf(to);
        for (const day of days) {
          const d = dayIndex(day);
          for (let m = Math.floor(f / 15) * 15; m < t; m += 15) {
            const key = d + '-' + (m / 15);
            if (key in grid) { delete grid[key]; removed++; }
            delete notes[key];
            delete info[key];
          }
        }
      } catch (err) {
        return fail(`Nesmazáno: ${err.message}. Nic se nezměnilo.`);
      }

      store.writeWeek({ ...routine, grid, notes, info }, { origin: 'kacey' });
      wrote('routine', { ...routine, ...before });
      return ok(`Smazáno ${removed} bloků.`);
    },
  });

  define({
    name: 'app_routine_hours',
    description:
      'Nastav čas vstávání a spánku. Hodiny mimo tenhle rozsah jsou v plánovači ' +
      'šrafované a nejdou natřít.',
    schema: {
      wake: z.string().optional().describe('Vstávání "HH:MM".'),
      sleep: z.string().optional().describe('Spánek "HH:MM".'),
    },
    handler: async ({ wake, sleep }) => {
      const routine = week();
      const before = { ...routine };
      const next = { ...routine };

      try {
        if (wake) next.wake = minutesOf(wake);
        if (sleep) next.sleep = minutesOf(sleep);
      } catch (err) {
        return fail(`${err.message}. Nic se nezměnilo.`);
      }
      if (next.sleep - next.wake < 240) {
        return fail('Mezi vstáváním a spánkem musí být aspoň 4 hodiny. Nic se nezměnilo.');
      }

      store.writeWeek(next, { origin: 'kacey' });
      wrote('routine', before);
      return ok(`Vstávání ${hhmm(next.wake)}, spánek ${hhmm(next.sleep)}.`);
    },
  });

  /* One date's routine, not the default week (server/days.js). The calendar's
     buttons call the same alter() with the same operations; the one thing only
     this tool can do is amend a day already cemented in history. */
  define({
    name: 'app_routine_alter',
    description:
      'Změň rutinu jen pro konkrétní den (nebo dny) — výchozí týden zůstane, jak je. ' +
      'Na nemoc, zrušený trénink, posunutou posilovnu, jednorázový blok. Stav konkrétních dnů a id změn (#n) vrátí app_read (ROUTINE DAYS). ' +
      'op: "cancel" (date + from/to bloku, volitelně category; bez from/to = celý den), ' +
      '"cancel_range" (from_date–to_date, volitelně categories, reason — dny nemoci), ' +
      '"add" (date, from, to, category, note…), ' +
      '"move" (date + from/to původního bloku, new_from, volitelně new_to a to_date v témž týdnu), ' +
      '"reset" (dates nebo from_date–to_date nebo group_id — vrátí dny na výchozí rutinu), ' +
      '"remove" (id — odebere jednu změnu, u přesunu celý přesun), ' +
      '"keep_overlap" (id přidaného bloku — překryv s výchozím blokem nechat, oba platí). ' +
      'Minulé dny jsou zapsané v historii; měnit je smíš jen ty, když pán řekne, že na to zapomněl. ' +
      'Když přidaný nebo přesunutý blok překryje výchozí blok, oba zůstanou vedle sebe a vrátí se ⚠: ' +
      'rozhodni sama, jestli výchozí blok zrušit (cancel), nebo nechat obojí (keep_overlap) — když to není jasné, zeptej se.',
    schema: {
      op: z.enum(['cancel', 'cancel_range', 'add', 'move', 'reset', 'remove', 'keep_overlap']),
      date: z.string().optional().describe('Den "YYYY-MM-DD".'),
      from: z.string().optional().describe('Začátek "HH:MM" (u cancel/move: blok, kterého se to týká).'),
      to: z.string().optional().describe('Konec "HH:MM".'),
      category: z.enum(CATEGORIES).optional(),
      from_date: z.string().optional().describe('Začátek rozsahu dnů "YYYY-MM-DD".'),
      to_date: z.string().optional().describe('Konec rozsahu (včetně), nebo u move cílový den.'),
      categories: z.array(z.enum(CATEGORIES)).optional().describe('cancel_range: jen tyto kategorie; vynech = všechno.'),
      new_from: z.string().optional().describe('move: nový začátek "HH:MM".'),
      new_to: z.string().optional().describe('move: nový konec; vynech = stejná délka.'),
      dates: z.array(z.string()).optional().describe('reset: konkrétní dny.'),
      group_id: z.number().int().optional().describe('reset: celá skupina (přesun, dny nemoci).'),
      id: z.number().int().optional().describe('remove / keep_overlap: id změny (#n).'),
      note: z.string().max(80).optional(),
      room: z.string().max(80).optional(),
      who: z.string().max(80).optional(),
      reason: z.string().max(120).optional().describe('Proč, krátce: "nemoc", "doktor".'),
    },
    handler: async (args) => {
      const input = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null));
      let out;
      try {
        out = store.alter(input, { origin: 'kacey' });
      } catch (err) {
        return fail(`${err.message}${/Nic se nezměnilo/.test(err.message) ? '' : ' Nic se nezměnilo.'}`);
      }
      wrote('routine_days');
      const views = out.dates.slice(0, 7).map((d) => store.describeDay(store.dayView(d)));
      return ok([out.summary, ...out.warnings, '', 'Teď:', ...views].join('\n'));
    },
  });
}
