/**
 * Kacey's three whiteboard tools (Kacey 1: app-tools.js makeWhiteboardRead /
 * Edit / Manage) — same names, schemas and answers.
 *
 * All three need the turn: which board the owner has open on this page
 * (turn.uiContext.whiteboards, sent by the client's k.turnContext — Kacey 1
 * sent it as user_message.board), and the chat to show the change in
 * (turn.send). A board is named by its id or its name; none means the open one.
 *
 *   toolDefs(boards, { gallery }) -> [{ name, description, schema, handler(args, turn) }]
 */

import { z } from 'zod';

const ok = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

/* What the page says it has open, cleaned: the id, the part of the board on
   screen, what is selected. Anything else is dropped. (Kacey 1: server.js pageBoardOf.) */
export function pageBoardOf(v) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^b[a-z0-9]{4,40}$/.test(v.id)) return null;
  const view = v.view && typeof v.view === 'object' && ['x', 'y', 'w', 'h', 'z'].every((k) => Number.isFinite(v.view[k]))
    ? { x: v.view.x, y: v.view.y, w: v.view.w, h: v.view.h, z: v.view.z } : null;
  const selected = Array.isArray(v.selected) ? v.selected.filter((s) => typeof s === 'string').slice(0, 50).map((s) => s.slice(0, 40)) : [];
  return { id: v.id, view, selected };
}

/** The open board of a turn ({ id, view, selected } or null). */
export function openOf(turn) {
  return pageBoardOf(turn?.uiContext?.whiteboards);
}

/* The board on the owner's screen, so "dej to sem" needs no question — a
   sentence of the per-turn note (Kacey 1: server.js boardNote). */
export function boardNote(boards, open) {
  const b = open?.id ? boards.get(open.id) : null;
  if (!b) return '';
  return `Pán má na obrazovce otevřený whiteboard „${b.name}“ (${b.id}, ${b.doc.items.length} objektů)` +
    (open.selected?.length ? `, vybráno ${open.selected.length}` : '') +
    ' — „tady“, „na plochu“ a „tohle“ myslí ten; přečti ho přes app_whiteboard_read.';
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

export const INSTRUCTIONS =
  'Whiteboardy (volné plochy na třídění myšlenek: karty s textem, barevné obdélníky jako oblasti, obrázky, ' +
  'dokumenty a šipky) čte app_whiteboard_read, mění app_whiteboard_edit a spravuje app_whiteboard_manage. ' +
  'Id fotky pro obrázek na whiteboard najde app_gallery_search. ' +
  'Když pán chce něco ujasnit nebo rozvrhnout („pomoz mi ujasnit si povinnosti“), sesbírej podklady z aplikace ' +
  '(app_read, kalendář, deník) a rozlož je na whiteboard.';

/**
 * @param {object} boards        createBoards(...) of server/boards.js
 * @param {object} [o]
 * @param {(id: string) => object|null} [o.gallery]  synchronous photo lookup ({ url, title, width, height }) or null
 */
export function toolDefs(boards, { gallery = () => null } = {}) {
  function boardFor(turn, ref) {
    const open = openOf(turn);
    const b = ref ? boards.find(ref) : open?.id ? boards.get(open.id) : null;
    if (!b) {
      throw new Error(ref
        ? `Whiteboard „${ref}“ nemám. Seznam vrátí app_whiteboard_manage (action list).`
        : 'Pán teď žádný whiteboard otevřený nemá — řekni který (board), nebo založ nový (app_whiteboard_manage create).');
    }
    return { b, open: open && open.id === b.id ? open : null };
  }
  const send = (turn, frame) => { try { turn?.send?.(frame); } catch { /* the page went away */ } };
  const photo = (id) => { try { return gallery(id) ?? null; } catch { return null; } };

  return [
    {
      name: 'app_whiteboard_read',
      description: 'Přečte whiteboard (volnou plochu na myšlenky): každý objekt s id, druhem (text, obdélník, obrázek, dokument), barvou, ' +
        'textem, polohou x/y a velikostí, v kterém obdélníku leží a zhruba kde, šipky mezi objekty (od → k) a co pán právě vidí ' +
        'a má vybráno. Obdélníky jsou oblasti: co leží uvnitř, k nim patří. Zavolej PŘED každou úpravou.',
      schema: {
        board: z.string().max(80).optional().describe('Id nebo jméno whiteboardu. Bez něj ten, který má pán otevřený.'),
      },
      handler: async ({ board } = {}, turn = {}) => {
        try {
          const { b, open } = boardFor(turn, board);
          return ok(boards.describe(b, { view: open?.view, selected: open?.selected }));
        } catch (err) { return fail(err.message); }
      },
    },
    {
      name: 'app_whiteboard_edit',
      description: 'Upraví whiteboard seznamem operací, v pořadí: add (text, rect, image), update (text, barva, štítek, posun x/y nebo dx/dy, ' +
        'velikost, inside = přesunout do obdélníku), delete, connect (šipka from → to s popiskem), disconnect, tidy (srovná obsah ' +
        'obdélníku), clear (vše pryč). Přesunutý obdélník bere svůj obsah s sebou. Bez x/y se objekt položí sám: do obdélníku ' +
        '(inside), vedle objektu (near + side), jinak vpravo od všeho. Pro třídění myšlenek: obdélník na každou skupinu, karty ' +
        'dovnitř přes inside, souvislosti šipkami; ke kartám z aplikace dej kicker, odkud jsou. Pán vidí změnu hned a může ji vrátit.',
      schema: {
        board: z.string().max(80).optional().describe('Id nebo jméno whiteboardu. Bez něj ten, který má pán otevřený.'),
        ops: z.array(WB_OP).min(1).max(120),
      },
      handler: async ({ board, ops } = {}, turn = {}) => {
        try {
          const { b } = boardFor(turn, board);
          const r = boards.applyOps(b, ops || [], { gallery: photo });
          if (r.changes) send(turn, { type: 'whiteboard', event: 'edited_chat', board: boards.summary(r.board), counts: r.counts });
          const head = r.changes
            ? `Hotovo na ${r.board.name} (${r.board.id}): přidáno ${r.counts.added}, upraveno ${r.counts.changed}, smazáno ${r.counts.removed}.`
            : 'Nic se nezměnilo.';
          const body = [head, ...r.done, ...(r.errors.length ? ['NEPOVEDLO SE:', ...r.errors] : [])].join('\n');
          return r.errors.length && !r.changes ? fail(body) : ok(body);
        } catch (err) { return fail(err.message); }
      },
    },
    {
      name: 'app_whiteboard_manage',
      description: 'Whiteboardy jako celek: list (všechny podle jména), create (nový, prázdný), duplicate (kopie), rename, delete (jde vrátit ' +
        'do týdne), open (otevře ho pánovi na obrazovce). Po create a duplicate se nový whiteboard pánovi rovnou otevře.',
      schema: {
        action: z.enum(['list', 'create', 'duplicate', 'rename', 'delete', 'open']),
        board: z.string().max(80).optional().describe('duplicate/rename/delete/open: id nebo jméno. Bez něj ten otevřený.'),
        name: z.string().max(60).optional().describe('create/rename/duplicate: jméno'),
      },
      handler: async ({ action, board, name } = {}, turn = {}) => {
        try {
          if (action === 'list') {
            const all = boards.list();
            if (!all.length) return ok('Žádné whiteboardy zatím nejsou.');
            const openId = openOf(turn)?.id;
            return ok(all.map((s) => `- (${s.id}) „${s.name}“ · ${s.counts.items} objektů · ${s.counts.links} šipek · upraveno ${s.updated_at.slice(0, 16).replace('T', ' ')}${s.id === openId ? ' · OTEVŘENÝ' : ''}`).join('\n'));
          }
          if (action === 'create') {
            const b = boards.create({ name: name || 'Nový whiteboard' });
            send(turn, { type: 'whiteboard', event: 'open', id: b.id });
            return ok(`Založen a otevřen whiteboard „${b.name}“ (${b.id}). Je prázdný.`);
          }
          const { b } = boardFor(turn, board);
          if (action === 'duplicate') {
            const c = boards.duplicate(b.id, name);
            send(turn, { type: 'whiteboard', event: 'open', id: c.id });
            return ok(`Kopie „${c.name}“ (${c.id}) z „${b.name}“, otevřená.`);
          }
          if (action === 'rename') {
            if (!name) return fail('Jaké jméno? (name)');
            const r = boards.rename(b.id, name);
            return ok(`Přejmenováno na „${r.name}“.`);
          }
          if (action === 'delete') {
            boards.remove(b.id);
            return ok(`Whiteboard „${b.name}“ smazán. Pán ho může do týdne vrátit.`);
          }
          send(turn, { type: 'whiteboard', event: 'open', id: b.id });
          return ok(`Otevřen whiteboard „${b.name}“.`);
        } catch (err) { return fail(err.message); }
      },
    },
  ];
}
