/* =========================================================================
   location — one place, new or changed: its name and its borders on the map.

   While it is open the map draws and the form owns it: `map` in the mode of the
   chosen shape, the place itself shown as the draft. Bod and Štětec keep their
   own drawing, so trying the other one loses nothing. What is unsaved stays
   here over a visit to another page; leaving it by Zrušit asks first.
   ========================================================================= */

import { el, ui, toast, isPhone } from '/js/sdk/kit.js';
import { BRUSH_M, POINT_M } from './map.js';
import { dateKey, deleteWarning, homeOption } from '../shared/words.js';
import { tick } from './windows.js';

const R = { min: 50, max: 500, step: 10 };
const endOf = (date) => new Date(`${date}T23:59`).toISOString();

/**
 * { el, dirty(), update(), destroy() }. onDone({ place } | { deleted } | {}) when it is over.
 * `at`: a new place starts as a point where the phone is ({ lat, lon }).
 */
export function createPlaceForm({ k, data, map, place = null, at = null, onDone }) {
  const worlds = () => data.places.filter((p) => p.is_world && !(place && p.place_id === place.place_id));
  const first = !place && !worlds().length;          // the first place is where one sleeps
  const now = data.state && data.state.world;
  let shape = (place && place.shape) || 'point', tool = 'brush';
  let world = place ? place.is_world : first;
  const drafts = { point: null, brush: null };
  const radius = { point: POINT_M, brush: BRUSH_M };
  if (place && place.shape) { drafts[place.shape] = { shape: place.shape, points: place.points, radius_m: place.radius_m }; radius[place.shape] = place.radius_m; }
  else if (!place && at) drafts.point = { shape: 'point', points: [[at.lat, at.lon]], radius_m: radius.point };

  const name = ui.field({ label: 'Název', placeholder: at ? 'Třeba Práce' : 'Třeba Knihovna', maxlength: 60, value: place ? place.name : '' });
  const kinds = ui.field({ label: 'Hranice', control: ui.seg({ value: shape, options: [{ value: 'point', label: 'Bod' }, { value: 'brush', label: 'Štětec' }], onChange: (v) => { shape = v; paint(); } }) });
  const size = ui.field({ label: 'Poloměr', control: ui.slider({ ...R, value: radius.point, format: (v) => `${v} m`, onInput: resize, onChange: resize }) });
  const tools = ui.seg({ value: tool, label: 'Kreslení', options: [{ value: 'brush', label: 'Kreslit' }, { value: 'erase', label: 'Mazat' }], onChange: (v) => { tool = v; paint(); } });
  const hint = el('p.muted-3');
  const here = ui.button({ label: [ui.icon('here', 14), 'Dát tam, kde teď jsem'], onClick: () => {
    const l = data.state && data.state.last;
    if (!l) return;
    drafts.point = { shape: 'point', points: [[l.lat, l.lon]], radius_m: radius.point };
    paint();
    map.setView([l.lat, l.lon], Math.max(15, map.view().zoom));
  } });
  const sleep = tick({ title: 'Přespávám tady', meta: 'světová lokace', on: world, onChange: (v) => { world = v; paint(); } });
  const city = ui.field({ label: 'Město (nepovinné)', placeholder: 'Třeba Praha', maxlength: 60, value: (place && place.city) || '' });
  const parent = ui.field({ label: 'Patří pod', control: ui.select({
    value: place ? place.parent_id || '' : (now && now.place_id) || (worlds()[0] || {}).place_id || '',
    options: [...worlds().map((p) => ({ value: p.place_id, label: homeOption(p) })), { value: '', label: 'Nikam' }],
  }) });
  const until = ui.field({ label: 'Dočasně do (nepovinné)', kind: 'date', value: place && place.until ? dateKey(Date.parse(place.until)) : '' });
  const err = el('p.field__err', { role: 'alert', hidden: true });
  const save = ui.button({ label: 'Uložit lokaci', kind: 'accent', submit: true });
  const drop = place ? ui.button({ label: 'Smazat', kind: 'dangerghost', onClick: remove }) : null;
  const point = el('div.locform__part', [size, here]), brush = el('div.locform__part', [tools]);

  const form = el('form.locform', { novalidate: true, 'aria-label': place ? 'Upravit lokaci' : 'Nová lokace', onsubmit: (ev) => { ev.preventDefault(); store(); } }, [
    el('div.locform__head', [el('h2', place ? 'Upravit lokaci' : 'Nová lokace'), ui.button({ label: 'Zrušit', kind: 'link', class: 'push', onClick: cancel })]),
    name, kinds, point, brush, hint, sleep.el, city, parent, until, err, el('div.row', [save, drop]),
  ]);

  function resize(v) {
    radius.point = v;
    if (drafts.point) { drafts.point = { ...drafts.point, radius_m: v }; map.setDraft(drafts.point); }
  }
  function paint() {
    const p = shape === 'point';
    point.hidden = !p; brush.hidden = p;
    here.hidden = !(data.state && data.state.last);
    const move = isPhone() ? 'Mapu posuneš dvěma prsty.' : 'Mapu posuneš se Shiftem nebo prostředním tlačítkem.';
    hint.textContent = `${p ? 'Klepni do mapy, kde má být střed.' : tool === 'erase' ? 'Táhni přes to, co tam nemá být.' : `Táhni po mapě přes celé místo. Štětec bere ${radius.brush} m na každou stranu.`} ${move}`;
    city.hidden = until.hidden = !world;
    parent.hidden = world || !worlds().length;
    map.setMode(p ? 'point' : tool);
    map.setDraft(drafts[shape]);
  }
  map.onDraft((d) => {
    if (shape === 'point') drafts.point = d && { ...d, radius_m: radius.point };
    else drafts.brush = d;
    if (shape === 'point' && d) map.setDraft(drafts.point);
    fail(null);
  });

  const values = () => {
    const d = drafts[shape];
    return {
      name: name.control.value.trim(), is_world: world, city: world ? city.control.value.trim() || null : null, parent_id: world ? null : parent.control.value || null,
      shape: d ? shape : null, points: d ? d.points : null, radius_m: d ? (shape === 'point' ? radius.point : radius.brush) : null,
      until: !world || !until.control.value ? null : place && place.until && dateKey(Date.parse(place.until)) === until.control.value ? place.until : endOf(until.control.value),
    };
  };
  const print = () => JSON.stringify([values(), drafts[shape === 'point' ? 'brush' : 'point']]);
  function fail(e, at) {
    err.textContent = e ? e.message || String(e) : '';
    err.hidden = !e;
    if (e) { if (at) at.focus(); err.scrollIntoView({ block: 'nearest' }); }
  }

  let busy = false;
  async function store() {
    if (busy) return;
    const v = values();
    if (!v.name) return fail('Napiš, jak se to místo jmenuje.', name.control);
    // A temporary place planned ahead may stay without borders; a new one may not.
    if (!v.shape && !(place && !place.shape)) return fail(shape === 'point' ? 'Klepni do mapy, kde má být střed.' : 'Nakresli na mapě, co všechno k místu patří.');
    busy = true; save.update({ busy: true }); fail(null);
    try {
      const r = await data.write(place ? `places/${place.place_id}` : 'places', place ? 'PATCH' : 'POST', v);
      toast(`Lokace ${v.name} uložena.`);
      onDone({ place: r.place });
    } catch (e) { fail(e); } finally { busy = false; save.update({ busy: false }); }
  }

  async function remove() {
    const pid = place.place_id, from = new Date(Date.now() - 864e5).toISOString(), to = new Date(Date.now() + 730 * 864e5).toISOString();
    let events = 0, plans = 0;
    try {
      const [ev, tr] = await Promise.all([data.call('event-places'), data.call(`transfers?from=${from}&to=${to}`)]);
      events = Object.values(ev.places).filter((x) => x.place_id === pid).length;
      plans = tr.transfers.filter((t) => t.state === 'planned' && t.to_id === pid).length;
    } catch (e) { return fail(e); }
    const gone = { events, plans, reminders: data.reminders.filter((r) => r.place_id === pid && r.active).length, children: data.places.filter((p) => p.parent_id === pid).length };
    if (!await ui.confirm(deleteWarning(place, gone), { title: 'Smazat lokaci', ok: 'Smazat', danger: true })) return;
    try { await data.write(`places/${pid}`, 'DELETE'); } catch (e) { return fail(e); }
    toast(`Lokace ${place.name} smazána.`);
    onDone({ deleted: pid });
  }

  async function cancel() {
    if (dirty() && !await ui.confirm('Neuložené úpravy lokace se ztratí.', { title: 'Zahodit úpravy', ok: 'Zahodit', cancel: 'Upravovat dál', danger: true })) return;
    onDone({});
  }

  paint();
  const clean = print();
  const dirty = () => print() !== clean;
  return {
    el: form, dirty,
    focus: () => (isPhone() ? form.querySelector('h2') : name.control).focus?.({ preventScroll: true }),
    /** The state has moved on under the open form: only the button that needs a position cares. */
    update: () => { here.hidden = !(data.state && data.state.last); },
    destroy() { map.onDraft(null); map.setDraft(null); map.setMode('pan'); form.remove(); },
  };
}
