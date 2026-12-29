/* location — the field Lokace and the reminders in the calendar's window of one
   event (location.v1 mountEventPlace). The place is stored the moment it is
   chosen, like everything else in that window; it never leaves Kacey. */

import { el, fill, ui, toast } from '/js/sdk/kit.js';
import { reminderMeta, reminderTitle } from '../shared/words.js';
import { placeOptions } from './windows.js';

export function mountEventPlace(k, data, windows, host, event) {
  const id = event && event.event_id, off = [];
  let place = null, dead = false, ready = false, sig = '';
  const box = el('section.locevent');
  if (!id || !host) return Object.assign(() => {}, { destroy() {} });
  host.appendChild(box);

  const path = `event-places/${encodeURIComponent(id)}`;
  const pick = ui.select({
    value: '', options: [],
    onChange: (v) => data.write(path, v ? 'PUT' : 'DELETE', v ? { place_id: v } : undefined)
      .then(() => { place = v ? { place_id: v } : null; paint(); }, (e) => { toast(e.message); return false; }),
  });
  const field = ui.field({ label: 'Lokace', control: pick });
  const under = el('div.locevent__more');

  function paint() {
    if (dead || !ready) return;
    const here = place && data.place(place.place_id);
    const rows = here ? data.reminders.filter((r) => r.place_id === here.place_id && r.active) : [];
    const next = JSON.stringify([place, rows, data.places.map((p) => [p.place_id, p.name, p.city, p.is_world])]);
    if (next === sig) return;
    sig = next;
    if (!data.places.length) { fill(box, el('p.muted-3', 'Žádnou lokaci zatím Kacey nezná. Přidáš ji na stránce Lokace.')); return; }
    pick.update({ options: [{ value: '', label: 'Bez lokace' }, ...placeOptions(data.places)], value: here ? here.place_id : '' });
    if (!field.isConnected) fill(box, [field, el('p.muted-3', 'Lokaci vidíš jen v Kacey, do Googlu ani TimeTree nejde.'), under]);
    const at = under.contains(document.activeElement) ? [...under.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    fill(under, here ? [
      el('h3.sideh', 'Připomenutí'),
      el('div.lines', [
        ...rows.map((r) => ui.row({ title: reminderTitle(r), meta: reminderMeta(r), key: r.reminder_id, onClick: () => windows.openReminder({ reminder: r }) })),
        ui.row({ title: [ui.icon('plus', 14), 'Připomenout při odchodu nebo příchodu'], class: 'locadd', key: 'add', onClick: () => windows.openReminder({ place_id: here.place_id, fixed: true }) }),
      ]),
    ] : []);
    if (at >= 0) { const b = [...under.querySelectorAll('button')]; (b[at] || b[b.length - 1] || pick).focus({ preventScroll: true }); }
  }
  /** Set from another page or by Kacey meanwhile. */
  const read = () => data.call(`event-places?ids=${encodeURIComponent(id)}`).then((r) => { place = r.places[id] || null; }, () => {}).then(() => { ready = true; paint(); });

  Promise.resolve(data.loaded || data.load()).then(read);
  off.push(data.onChange(read));
  const destroy = () => { dead = true; off.forEach((f) => f()); box.remove(); };
  return Object.assign(destroy, { destroy });
}
