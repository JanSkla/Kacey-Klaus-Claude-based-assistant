/* location — Kacey's tools. Names only: no coordinate ever reaches the model. */

import { z } from 'zod';

const TAGS = { unknown: 'poloha zatím není známá', place: 'v lokaci, která už neexistuje', on_way: 'na cestě', away: 'mimo známou lokaci' };
const STATES = { planned: 'naplánovaný', under_way: 'právě probíhá', done: 'proběhl', missed: 'neproběhl' };
const DAY = 864e5;
const local = (v) => (v ? new Date(v).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '?');
const low = (v) => String(v || '').trim().toLocaleLowerCase('cs');

export function defineTools(ctx, api, clock) {
  const find = (name) => {
    const all = api.places();
    const hit = all.find((p) => low(p.name) === low(name)) || all.find((p) => p.city && low(p.city) === low(name));
    if (!hit) throw new Error(`lokaci „${name || ''}“ neznám. Známé: ${all.map((p) => p.name).join(', ') || 'žádné'}`);
    return hit;
  };
  const say = (fn) => async (args) => {
    try { return fn(args); } catch (err) { return `Nepovedlo se: ${err?.issues ? err.issues.map((i) => i.message).join('; ') : err.message}`; }
  };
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
        `Upozornění:\n${api.reminders().filter((r) => r.repeats || !r.fired_at).map((r) => `${r.reminder_id}: ${r.moment === 'leave' ? 'odchod' : 'příchod'} ${r.place_name}: ${r.text}`).join('\n') || 'žádná'}`,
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
    description: 'Upozornění, až pán odejde ze známé lokace (leave) nebo do ní přijde (arrive).',
    schema: {
      action: z.enum(['add', 'remove']), id: z.string().optional(), place: z.string().optional(),
      moment: z.enum(['leave', 'arrive']).optional(), text: z.string().optional(), repeats: z.boolean().optional().describe('pokaždé, ne jen jednou'),
    },
    handler: say((a) => {
      if (a.action === 'remove') return api.removeReminder(a.id || '') ? 'Upozornění je smazané.' : 'Takové upozornění není.';
      const p = find(a.place);
      if (!a.moment || !a.text) throw new Error('chybí okamžik nebo text');
      const r = api.addReminder({ place_id: p.place_id, moment: a.moment, text: a.text, repeats: a.repeats === true });
      return `Připomenu při ${r.moment === 'leave' ? 'odchodu' : 'příchodu'} (${p.name}): ${r.text}`;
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
