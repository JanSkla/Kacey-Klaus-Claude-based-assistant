/* =========================================================================
   location — the page Lokace: the map, the state plate, the known places,
   where I sleep, the reminders, the phones; or, instead of the lists, the form
   of one place (placeform.js).

   Everything is repainted from data.js. The map is told what changed and never
   moved by it: it is fitted once, when there is first something to fit, and
   after that only by the owner's hand. An open form is left alone.
   ========================================================================= */

import { el, fill, ui, toast, isPhone } from '/js/sdk/kit.js';
import { createMap, ATTRIBUTION, ATTRIBUTION_URL } from './map.js';
import { createPlaceForm } from './placeform.js';
import { anchor, distance } from '../shared/geo.js';
import { at, bordered, groups, homeName, isStale, lineOf, placeMeta, plate, reminderMeta, reminderTitle } from '../shared/words.js';

const NEAR_M = 30000;                                  // what is shown together at first; the rest gets an edge chip
const NOWHERE = { center: [49.8, 15.5], zoom: 7 };     // nothing known yet: the country
const EDGES = [3, 2];                                  // chips at the edge at most: wide, phone (more would reach the map's buttons)

export function createView(k, data, windows, section) {
  let form = null, tilesFailed = false, touched = false, seen = false, listSig = '', plateSig = '', tilesTimer = 0;

  const state = el('div.locplate', { role: 'status' });
  const notes = el('div.locnotes');
  const labels = el('div.loclabels', { 'aria-hidden': 'true' });
  const edges = el('div.locedges');
  const zoom = (d, icon, label) => el('button', { type: 'button', 'aria-label': label, title: label, onclick: () => map.zoomBy(d) }, ui.icon(icon));
  const here = el('button', { type: 'button', 'aria-label': 'Ukázat, kde jsem', title: 'Ukázat, kde jsem', onclick: () => {
    const l = data.state && data.state.last;
    if (l) map.setView([l.lat, l.lon], Math.max(15, Math.round(map.view().zoom)));
  } }, ui.icon('here'));
  const host = el('section.locmap', { 'aria-label': 'Mapa' }, [
    el('div.locctl', [zoom(1, 'plus', 'Přiblížit'), zoom(-1, 'minus', 'Oddálit'), here]), edges,
    el('a.locosm', { href: ATTRIBUTION_URL, target: '_blank', rel: 'noopener noreferrer' }, ATTRIBUTION),
  ]);
  const add = ui.button({ label: [ui.icon('plus', 14), 'Přidat lokaci'], kind: 'accent', block: true, onClick: () => edit(null) });
  const dock = el('div.pagedock', add);
  const lists = el('div.loclists');
  const side = el('aside.col.sidecol.locside', [dock, lists]);
  section.classList.add('locview');
  fill(section, [el('div.col.locmain', [el('div.locstate', [state, notes]), host]), side]);

  const map = createMap(host, {
    ...NOWHERE, label: 'Mapa se známými lokacemi. Šipkami ji posuneš, plusem a minusem přiblížíš.', labels: false,
    onView: () => { placeLabels(); paintEdges(); },
    onTileError: (on) => { tilesFailed = on; paintState(); },
  });
  map.el.append(labels);
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'click']) host.addEventListener(ev, () => { touched = true; }, { capture: true, passive: true });
  const sized = new ResizeObserver(() => { map.resize(); fitFirst(); });
  sized.observe(host);
  map.onPlace((id) => { const p = id && data.place(id); if (p) edit(p); });

  const row = (id) => [...lists.querySelectorAll('[data-key]')].find((n) => n.dataset.key === id);

  /* ---- the map ---------------------------------------------------------------- */

  const drawn = () => bordered(data.places).filter((p) => !(form && form.place && form.place.place_id === p.place_id));

  function paintMap() {
    const st = data.state, last = st && st.enabled && st.last;
    map.setPlaces(drawn());
    map.setPosition(last ? { ...last, old: isStale(st) } : null);
    map.setLine(...(form ? [null] : lineOf(st, data.places) || [null]));
    here.disabled = !last;
    fill(labels, drawn().map((p) => el(`span.loclabel${p.is_world ? '.is-world' : ''}`, { 'data-place': p.place_id }, p.name)));
    placeLabels();
    paintEdges();
  }

  /** The name stands over its circle; one that would lie on another waits for a closer look. */
  function placeLabels() {
    const taken = [], mpp = map.metresPerPixel();
    for (const node of labels.children) {
      const p = data.place(node.dataset.place);
      if (!p) { node.hidden = true; continue; }
      node.hidden = false;
      const q = map.project(anchor(p)), w = node.offsetWidth, h = node.offsetHeight;
      const top = q.y - Math.max(10, p.radius_m / mpp) - h - 4, box = [q.x - w / 2, top, q.x + w / 2, top + h];
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) { node.hidden = true; continue; }
      taken.push(box);
      node.style.transform = `translate(${Math.round(box[0])}px, ${Math.round(top)}px)`;
    }
  }

  let edgeSig = '';
  function paintEdges() {
    const b = map.view().bounds, mid = map.view().center;
    const out = form ? [] : bordered(data.places).filter((p) => p.is_world).map((p) => ({ p, at: anchor(p) }))
      .filter(({ at }) => at[0] < b.south || at[0] > b.north || at[1] < b.west || at[1] > b.east)
      .sort((x, y) => distance(mid, x.at) - distance(mid, y.at)).slice(0, EDGES[isPhone() ? 1 : 0])
      .map(({ p, at }) => { const q = map.project(at), c = map.project(mid); return { p, turn: Math.round(Math.atan2(q.y - c.y, q.x - c.x) * 4 / Math.PI) * 45 }; });
    const sig = JSON.stringify(out.map((o) => [o.p.place_id, o.p.name, o.turn]));
    if (sig === edgeSig) return;
    edgeSig = sig;
    fill(edges, out.map(({ p, turn }) => el('button.locedge', { type: 'button', 'aria-label': `Ukázat na mapě: ${p.name}`, onclick: () => { map.fit([p], 90); map.el.focus({ preventScroll: true }); } },
      [p.name, el('span', { style: `transform:rotate(${turn}deg)`, 'aria-hidden': 'true' }, ui.icon('arrow', 14))])));
  }

  /** What belongs together around where I am, or where I sleep. Again while the page is still taking its size, never once a hand was on the map. */
  function fitFirst() {
    if (touched || form) return;
    const st = data.state, last = st && st.enabled && st.last ? [st.last.lat, st.last.lon] : null, all = bordered(data.places);
    const home = st && st.world && all.find((p) => p.place_id === st.world.place_id);
    const focus = last || (home && anchor(home)) || (all[0] && anchor(all[0]));
    if (!focus) return;
    seen = true;
    const near = all.filter((p) => distance(focus, anchor(p)) < NEAR_M);
    map.fit([...(last ? [last] : []), ...near], isPhone() ? { top: 48, right: 66, bottom: 24, left: 28 } : { top: 130, right: 70, bottom: 50, left: 50 });
  }

  /* ---- the plate -------------------------------------------------------------- */

  const act = {
    off: () => data.track(true).catch((e) => toast(e.message)),
    ask: () => windows.openWorld({ ask: true }),
    here: () => edit(null, { here: true }),
    stale: () => data.load().then(() => { if (isStale(data.state)) toast('Telefon se zatím neozval.'); }),
    // The server leaves a supplier that failed alone for half a minute; the map asks again by itself after it.
    tiles: () => { map.retry(); clearTimeout(tilesTimer); tilesTimer = setTimeout(() => { if (tilesFailed) toast('Mapa zatím neodpovídá. Zkusím to za chvíli znovu.'); }, 1500); },
  };
  function paintState() {
    const p = plate(data.state, { places: data.places, tilesFailed });
    if (!data.state && data.failed) { p.big = 'Nenačteno'; p.sub = 'Kacey teď neodpovídá'; }
    const sig = JSON.stringify(p);
    if (sig === plateSig) return;
    const was = plateSig ? JSON.parse(plateSig).notes : null;
    plateSig = sig;
    state.dataset.tone = p.tone;
    state.classList.toggle('is-loud', p.loud);
    fill(state, [el('i', { 'aria-hidden': 'true' }), el('div', [el('b.locplate__big', p.big), el('span.locplate__sub', p.sub)])]);
    if (JSON.stringify(was) === JSON.stringify(p.notes)) return;
    const had = notes.contains(document.activeElement);
    fill(notes, p.notes.map((n) => el('div.locnote', [el('span', n.text), ui.button({ label: n.button, onClick: () => act[n.id]() })])));
    if (had) (notes.querySelector('button') || add).focus({ preventScroll: true });
  }

  /* ---- the lists --------------------------------------------------------------- */

  const head = (title, meta) => el('h3.sideh', [el('span', title), meta || null]);
  const more = (label, fn) => ui.row({ title: [ui.icon('plus', 14), label], class: 'locadd', key: label, onClick: fn });

  function placeLists() {
    const st = data.state || {};
    if (!data.places.length) return el('div.locempty', [el('h3', 'Zatím žádná lokace'), el('p.muted-3', 'Začni místem, kde přespáváš. Pak přidej, kam přes den chodíš.')]);
    return groups(data.places).map((g) => el('section.locgroup', [
      el('h3.sideh', [el(`i${g.world ? '' : '.is-loose'}`, { 'aria-hidden': 'true' }), el('span', g.world ? homeName(g.world) : 'Nikam nepatří'),
        g.world && st.world && st.world.place_id === g.world.place_id ? el('span.muted-3', 'teď bydlím tady') : null]),
      el('div.lines', g.items.map((p) => ui.row({ title: p.name, meta: placeMeta(p), key: p.place_id, tip: `Upravit: ${p.name}`, onClick: () => edit(p) }))),
    ]));
  }

  function paintLists() {
    const st = data.state || {}, world = st.world && data.place(st.world.place_id);
    const sig = JSON.stringify([data.loaded, data.failed, data.places, data.reminders, data.devices.map((d) => [d, at(d.seen_at)]), st.enabled, st.world]);
    if (sig === listSig) return;
    listSig = sig;
    const held = lists.contains(document.activeElement) && document.activeElement.closest('[data-key]');
    const key = held && held.dataset.key, top = side.scrollTop;
    if (!data.loaded) { fill(lists, data.failed ? ui.error({ text: 'Lokace se nepodařilo načíst.', inline: true, onRetry: () => data.load() }) : ui.loading({ inline: true })); return; }
    fill(lists, [
      placeLists(),
      data.places.some((p) => p.is_world) ? el('section', [
        head('Kde bydlím'),
        el('div.lines', ui.row({ title: world ? homeName(world) : 'Neznámá lokace', key: 'world', trailing: ui.button({ label: 'Změnit', kind: 'link', onClick: () => windows.openWorld() }) })),
      ]) : null,
      data.places.length ? el('section', [
        head('Připomenutí'),
        el('div.lines', [
          ...data.reminders.map((r) => ui.row({ title: reminderTitle(r), meta: reminderMeta(r), past: !r.active, key: r.reminder_id, onClick: () => windows.openReminder({ reminder: r }) })),
          more('Přidat připomenutí', () => windows.openReminder()),
        ]),
      ]) : null,
      el('section', [
        head('Telefon'),
        el('div.lines', [
          ...data.devices.map((d) => ui.row({
            title: d.name, meta: `${d.is_primary ? 'hlavní telefon, ' : ''}ozval se ${at(d.seen_at)}`, key: d.device_id,
            trailing: d.is_primary ? null : ui.button({ label: 'Nastavit jako hlavní', kind: 'link', onClick: () => data.write(`devices/${encodeURIComponent(d.device_id)}/primary`, 'POST').then(() => toast(`Polohu teď posílá ${d.name}.`), (e) => toast(e.message)) }),
          })),
          data.devices.length ? null : el('p.muted-3', 'Zatím se žádný neozval. Polohu posílá aplikace Kacey v telefonu.'),
          ui.setting({ title: 'Sledovat polohu', state: st.enabled ? 'zapnuto' : 'vypnuto', data: { key: 'track' },
            control: ui.switch({ on: !!st.enabled, onChange: (on) => data.track(on).catch((e) => { toast(e.message); return false; }) }) }),
        ]),
      ]),
    ]);
    side.scrollTop = top;
    if (key) { const n = row(key); if (n) (n.matches('button') ? n : n.querySelector('button') || n).focus({ preventScroll: true }); }
  }

  /* ---- the form ----------------------------------------------------------------- */

  /** `here`: a new place, its point already where the phone is. */
  function edit(place, { here: atMe = false } = {}) {
    if (form || !data.loaded) return;
    const last = atMe && data.state && data.state.last;
    form = { place };
    touched = true;
    section.classList.add('is-editing');
    form.ui = createPlaceForm({ k, data, map, place, at: last || null, onDone: finish });
    dock.hidden = lists.hidden = true;
    side.append(form.ui.el);
    side.scrollTop = 0;
    paintMap();
    if (place && place.shape) { const pad = isPhone() ? 40 : 90; map.fit([place], pad); }
    else if (last) map.setView([last.lat, last.lon], Math.max(16, Math.round(map.view().zoom)));
    form.ui.focus();
  }
  function finish({ place = null, deleted = null }) {
    const was = form.place;
    form.ui.destroy();
    form = null;
    section.classList.remove('is-editing');
    dock.hidden = lists.hidden = false;
    paint();
    const id = (place || was || {}).place_id, line = !deleted && id && row(id);
    (line || add).focus({ preventScroll: !line });
  }
  const guard = (ev) => { if (form && form.ui.dirty()) { ev.preventDefault(); ev.returnValue = ''; } };
  window.addEventListener('beforeunload', guard);

  function paint() {
    if (!seen) fitFirst();
    paintMap();
    paintState();
    if (form) form.ui.update(); else paintLists();
  }
  const off = data.on(paint);
  // „před 2 hodinami“ and the quiet phone come with the time alone.
  const timer = setInterval(() => { if (!document.hidden) paint(); }, 30000);
  paint();

  return {
    enter: () => { data.load(); },
    destroy() { off(); sized.disconnect(); clearTimeout(tilesTimer); clearInterval(timer); window.removeEventListener('beforeunload', guard); map.destroy(); },
  };
}
