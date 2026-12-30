/* location — Kacey's tools. Names only: no coordinate ever reaches the model. */

import { z } from 'zod';

const TAGS = { unknown: 'poloha zatím není známá', place: 'v lokaci, která už neexistuje', on_way: 'na cestě', away: 'mimo známou lokaci' };
const STATES = { planned: 'naplánovaný', under_way: 'právě probíhá', done: 'proběhl', missed: 'neproběhl' };
const DAY = 864e5;
const local = (v) => (v ? new Date(v).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '?');
const low = (v) => String(v || '').trim().toLocaleLowerCase('cs');

/** `events(from, to)`: the calendar's events, or null while that plugin is off. */
export function defineTools(ctx, api, clock, { events = () => null } = {}) {
  const find = (name) => {
    const all = api.places();
    const hit = all.find((p) => low(p.name) === low(name)) || all.find((p) => p.city && low(p.city) === low(name));
    if (!hit) throw new Error(`lokaci „${name || ''}“ neznám. Známé: ${all.map((p) => p.name).join(', ') || 'žádné'}`);
    return hit;
  };
  const say = (fn) => async (args) => {
    try { return fn(args); } catch (err) { return `Nepovedlo se: ${err?.issues ? err.issues.map((i) => i.message).join('; ') : err.message}`; }
  };
  const titleOf = (e) => (e.sensitivity === 'local_only' ? '(soukromá)' : e.title || '(bez názvu)');
  const what = (r) => [r.task && `úkol „${r.task.label || r.task_id}“`, r.text].filter(Boolean).join(', ');
  const line = (t) => `${t.transfer_id}: ${t.level === 'world' ? 'světová, ' : ''}${t.from_name || '?'} → ${t.reached_name || t.to_name || '?'}, ${STATES[t.state]}`
    + (t.planned_start ? `, plán ${local(t.planned_start)}–${local(t.planned_end)}` : '')
    + (t.departed_at ? `, odchod ${local(t.departed_at)}` : '') + (t.arrived_at ? `, příchod ${local(t.arrived_at)}` : '');

  ctx.tools.define({
    name: 'app_location',
    description: 'Kde pán je: světová a aktuální lokace, známé lokace, přesuny od včerejška na 7 dní a upozornění vázaná na lokaci.',
    schema: {},
    handler: say(() => {
      const v = api.view(), now = clock();
      return [
        v.enabled ? `Teď: ${v.place ? v.place.name : TAGS[v.tag]}${v.since ? ` od ${local(v.since)}` : ''}` : 'Sledování polohy je vypnuté.',
        `Světová lokace: ${v.world ? v.world.name : 'neznámá'}${v.proposal ? ` (čeká na potvrzení změny${v.proposal.nearest ? `: ${v.proposal.nearest.name}` : ''})` : ''}`,
        `Známé: ${api.places().map((p) => p.name + (p.is_world ? ' (světová)' : '')).join(', ') || 'žádné'}`,
        `Přesuny:\n${api.transfers(new Date(now - DAY).toISOString(), new Date(now + 7 * DAY).toISOString()).map(line).join('\n') || 'žádné'}`,
        `Upozornění:\n${api.reminders().filter((r) => r.active).map((r) => `${r.reminder_id}: ${r.moment === 'leave' ? 'odchod' : 'příchod'} ${r.place_name}: ${what(r)}`).join('\n') || 'žádná'}`,
      ].join('\n');
    }),
  });

  ctx.tools.define({
    name: 'app_transfer',
    description: 'Naplánuje, upraví nebo zruší přesun mezi známými lokacemi. Časy místní, YYYY-MM-DDTHH:MM.',
    schema: {
      action: z.enum(['add', 'update', 'remove']), id: z.string().optional(),
      from: z.string().optional().describe('název lokace; bez něj odkudkoli'), to: z.string().optional().describe('název lokace'),
      start: z.string().optional(), end: z.string().optional(),
      level: z.enum(['day', 'world']).optional().describe('world = mění se i místo, kde přespává'), note: z.string().optional(),
    },
    handler: say((a) => {
      if (a.action !== 'add' && !a.id) throw new Error('chybí id přesunu');
      if (a.action === 'remove') return api.cancel(a.id) ? 'Přesun je zrušený.' : 'Takový přesun není.';
      if (a.action === 'add' && !(a.to && a.start && a.end)) throw new Error('chybí kam, od kdy nebo do kdy');
      const raw = {};
      if (a.from) raw.from_id = find(a.from).place_id;
      if (a.to) raw.to_id = find(a.to).place_id;
      if (a.start) raw.planned_start = a.start;
      if (a.end) raw.planned_end = a.end;
      if (a.level) raw.level = a.level;
      if (a.note != null) raw.note = a.note;
      const t = api.plan(raw, { origin: 'kacey', transfer_id: a.action === 'update' ? a.id : null });
      return `Zapsáno (${t.transfer_id}): ${local(t.planned_start)}–${local(t.planned_end)}.`;
    }),
  });

  ctx.tools.define({
    name: 'app_location_reminder',
    description: 'Upozornění, až pán odejde ze známé lokace (leave) nebo do ní přijde (arrive). S task_id připomene úkol, dokud není hotový.',
    schema: {
      action: z.enum(['add', 'remove']), id: z.string().optional(), place: z.string().optional(),
      moment: z.enum(['leave', 'arrive']).optional(), text: z.string().optional().describe('u úkolu netřeba'),
      task_id: z.string().optional().describe('id z app_task_list'), repeats: z.boolean().optional().describe('pokaždé, ne jen jednou'),
    },
    handler: say((a) => {
      if (a.action === 'remove') return api.removeReminder(a.id || '') ? 'Upozornění je smazané.' : 'Takové upozornění není.';
      const p = find(a.place);
      if (!a.moment || !(a.text || a.task_id)) throw new Error('chybí okamžik, nebo text či úkol');
      const r = api.addReminder({ place_id: p.place_id, moment: a.moment, text: a.text, task_id: a.task_id || null, repeats: a.repeats === true });
      return `Připomenu při ${r.moment === 'leave' ? 'odchodu' : 'příchodu'} (${p.name}): ${what(r)}`;
    }),
  });

  ctx.tools.define({
    name: 'app_event_place',
    description: 'Kde se koná událost z kalendáře: přiřadí jí známou lokaci (set), zruší to (remove), nebo vypíše události na 14 dní a jejich lokace (list). Zůstává v Kacey, do kalendáře se nic nezapisuje. U opakované události platí jen pro ten jeden výskyt.',
    schema: { action: z.enum(['set', 'remove', 'list']), event_id: z.string().optional(), place: z.string().optional().describe('název lokace') },
    handler: say((a) => {
      if (a.action === 'list') {
        const now = clock(), kept = api.eventPlaces(), evs = events(new Date(now - DAY).toISOString(), new Date(now + 14 * DAY).toISOString());
        if (evs) return evs.map((e) => `${e.event_id}: ${titleOf(e)}, ${local(e.starts_at)}: ${kept[e.event_id]?.name || 'bez lokace'}`).join('\n') || 'Žádné události.';
        return Object.entries(kept).map(([id, p]) => `${id}: ${p.name}`).join('\n') || 'Žádná událost nemá lokaci.';
      }
      if (!a.event_id) throw new Error('chybí event_id');
      if (a.action === 'remove') return api.removeEventPlace(a.event_id, { origin: 'kacey' }) ? 'Lokace události je zrušená.' : 'Událost lokaci nemá.';
      const p = find(a.place), all = events('0000', '9999'), ev = all && all.find((e) => e.event_id === a.event_id);
      if (all && !ev) throw new Error('takovou událost v kalendáři nevidím');
      api.setEventPlace(a.event_id, p.place_id, { origin: 'kacey' });
      return `${ev ? `„${titleOf(ev)}“ ${local(ev.starts_at)}` : 'Událost'}: ${p.name}.`;
    }),
  });

  ctx.tools.define({
    name: 'app_place',
    description: 'Známé lokace podle názvu. here = pán je teď tady („zapiš moji lokaci jako práci“): lokaci založí kolem jeho polohy z telefonu (existující bez hranic dostane hranici tady) a rovnou ho v ní vidí. '
      + 'add = jen název bez hranic, ty pán nakreslí na obrazovce Lokace. rename = přejmenovat (new_name). remove = smazat, jen když to pán výslovně chce.',
    schema: {
      action: z.enum(['here', 'add', 'rename', 'remove']), place: z.string().describe('název lokace'),
      new_name: z.string().optional().describe('u rename'), world: z.boolean().optional().describe('jen u nové lokace: pán tam přespává'),
      move: z.boolean().optional().describe('u here: lokaci, která má hranice jinde, přesunout sem; jen když to pán potvrdí'),
    },
    handler: say((a) => {
      if (a.action === 'here') {
        const r = api.placeHere(a.place, { move: a.move === true, world: a.world === true, origin: 'kacey' });
        const size = `${r.place.radius_m} m kolem místa, kde teď jsi`;
        if (r.made) return `Založila jsem lokaci „${r.place.name}“ (${size}) a zapsala, že jsi teď tam.`;
        if (r.moved) return `Lokace „${r.place.name}“ má teď hranici tady (${size})${r.settled ? ' a zapsala jsem, že jsi tam' : ''}.`;
        return r.settled ? `Zapsala jsem, že jsi teď: ${r.place.name}.` : `Už tě vidím v lokaci ${r.place.name}.`;
      }
      if (a.action === 'add') {
        const p = api.addPlace({ name: a.place, world: a.world === true });
        return `Lokace „${p.name}“ je založená, zatím bez hranic. Nakreslit ji jde na obrazovce Lokace, nebo až tam budeš, řekni a zapíšu ji podle telefonu.`;
      }
      const p = find(a.place);
      if (a.action === 'rename') {
        if (!a.new_name || !a.new_name.trim()) throw new Error('chybí nový název');
        return `Přejmenováno: ${p.name} → ${api.renamePlace(p.place_id, a.new_name).name}.`;
      }
      const r = api.removePlace(p.place_id, { origin: 'kacey' });
      const lost = [r.reminders && `připomenutí: ${r.reminders}`, r.plans && `naplánované přesuny sem: ${r.plans}`].filter(Boolean);
      return `Lokace „${r.name}“ je smazaná.${lost.length ? ` Zmizelo s ní: ${lost.join(', ')}.` : ''}`;
    }),
  });

  ctx.tools.define({
    name: 'app_world_location',
    description: 'Přepne světovou lokaci (kde pán přespává), jen když to sám řekne: známá podle názvu, nová dočasná, nebo neznámá.',
    schema: { place: z.string().optional(), temporary: z.string().optional().describe('název nové dočasné lokace'), until: z.string().optional(), unknown: z.boolean().optional() },
    handler: say((a) => {
      if (!a.place && !a.temporary && !a.unknown) throw new Error('chybí, na kterou lokaci přepnout');
      const v = api.chooseWorld(a.temporary ? { temporary: { name: a.temporary, until: a.until } } : { place_id: a.place ? find(a.place).place_id : null });
      return `Světová lokace: ${v.world ? v.world.name : 'neznámá'}.`;
    }),
  });
}
