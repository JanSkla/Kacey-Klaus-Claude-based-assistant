/* location — what the screens say, and nothing else: no DOM, no network, no
   clock of its own. A view (GET state) and the places go in, Czech goes out.
   No verb in the past about the owner: it would need their gender. */

import { anchor, strokesOf } from './geo.js';

const MIN = 60000;

/**
 * The phone has gone quiet. Lying still it reports every 30 minutes, by an
 * alarm Android may put off a few more: 45 is the first moment that means
 * something.
 */
export const STALE_MS = 45 * MIN;

const pad = (n) => String(n).padStart(2, '0');
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);

/** '2027-01-11' and '07:42' of the page's own clock. */
export const dateKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const timeKey = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** '7:42', with the day in front when it is not today: 'včera 22:10', '3. 1. 9:05'. */
export function when(t, now = Date.now()) {
  const d = new Date(t), hm = `${d.getHours()}:${pad(d.getMinutes())}`;
  const days = Math.round((midnight(now) - midnight(t)) / 864e5);
  return days === 0 ? hm : days === 1 ? `včera ${hm}` : days === -1 ? `zítra ${hm}` : `${d.getDate()}. ${d.getMonth() + 1}. ${hm}`;
}
/** 'v 8:22', 've 14:10', 'včera ve 14:10' */
export function at(t, now = Date.now()) {
  const h = new Date(t).getHours();
  return when(t, now).replace(/(\d+:\d\d)$/, `${[2, 3, 4, 12, 13, 14, 20, 21, 22, 23].includes(h) ? 've' : 'v'} $1`);
}

const count = (n, one, few, many) => `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;
/** '40 minut', '1 hodinu', '1 h 20 min' */
export function span(ms) {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 60) return count(m, 'minutu', 'minuty', 'minut');
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : count(m / 60, 'hodinu', 'hodiny', 'hodin');
}
/** 'před 2 hodinami' */
export function ago(ms) {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 1) return 'teď';
  if (m < 60) return `před ${m === 1 ? 'minutou' : `${m} minutami`}`;
  const h = Math.round(m / 60);
  if (h < 48) return `před ${h === 1 ? 'hodinou' : `${h} hodinami`}`;
  return `před ${Math.round(h / 24)} dny`;
}

/* ---- places ----------------------------------------------------------------- */

/** What a world location's group is called: the city, or the place itself. */
export const homeName = (p) => (p ? p.city || p.name : '');
/** In a list to choose from: 'Praha (Byt)'. */
export const homeOption = (p) => (p.city && p.city !== p.name ? `${p.city} (${p.name})` : p.name);

export function placeMeta(p) {
  return [
    p.is_world && 'přespávám',
    p.until && `do ${new Date(p.until).getDate()}. ${new Date(p.until).getMonth() + 1}.`,
    p.shape === 'brush' ? `štětec ${p.radius_m} m` : p.shape === 'point' ? `bod ${p.radius_m} m` : 'bez hranic',
  ].filter(Boolean).join(' · ');
}

/** [{ world: place | null, items }]: every world location with what belongs under it, then the rest. */
export function groups(places) {
  const out = places.filter((p) => p.is_world).map((w) => ({ world: w, items: [w, ...places.filter((p) => p.parent_id === w.place_id)] }));
  const rest = places.filter((p) => !p.is_world && !out.some((g) => g.world.place_id === p.parent_id));
  return rest.length ? [...out, { world: null, items: rest }] : out;
}

export const bordered = (places) => places.filter((p) => strokesOf(p).length);

/** What deleting `p` takes along; `gone` = { reminders, events, plans, children }. */
export function deleteWarning(p, gone) {
  const lost = [
    gone.reminders && count(gone.reminders, 'připomenutí', 'připomenutí', 'připomenutí'),
    gone.plans && count(gone.plans, 'naplánovaný přesun sem', 'naplánované přesuny sem', 'naplánovaných přesunů sem'),
    gone.events && `${gone.events === 1 ? 'místo' : 'místa'} u ${count(gone.events, 'události', 'událostí', 'událostí')}`,
  ].filter(Boolean);
  return [
    `Smazat lokaci „${p.name}“? Vrátit to nejde.`,
    lost.length && `Zmizí s ní: ${lost.join(', ')}.`,
    gone.children && `Lokace pod ní zůstanou, jen nebudou nikam patřit (${gone.children}).`,
    'Přesuny, které už proběhly, v kalendáři zůstanou.',
  ].filter(Boolean).join(' ');
}

/* ---- the state now ---------------------------------------------------------- */

const nameIn = (places, pid) => (places.find((p) => p.place_id === pid) || {}).name || null;

export const isStale = (st, now = Date.now()) => !!(st && st.enabled && st.seen_at && now - Date.parse(st.seen_at) > STALE_MS);

/**
 * The state plate: { kind, tone: way | ink | mimo | none, loud, big, sub, notes }.
 * A note is { id: off | ask | stale | tiles | here, text, button }.
 */
export function plate(st, { places = [], tilesFailed = false, now = Date.now() } = {}) {
  const notes = [];
  const out = (kind, tone, big, sub, loud = false) => ({ kind, tone, loud, big, sub, notes });
  const tiles = () => { if (tilesFailed) notes.push({ id: 'tiles', text: st && st.seen_at && st.enabled ? 'Mapa se nenačetla. Lokace a poloha platí.' : 'Mapa se nenačetla. Lokace platí.', button: 'Načíst mapu' }); };
  if (!st) { tiles(); return out('loading', 'none', 'Načítám…', 'Zjišťuju, co telefon poslal'); }
  if (!st.enabled) {
    notes.push({ id: 'off', text: 'Poloha a přesuny zůstanou jen v Kacey.', button: 'Zapnout sledování' });
    tiles();
    return out('off', 'none', 'Sledování vypnuto', 'Kacey teď neví, kde jsi');
  }
  if (st.proposal) notes.push({ id: 'ask', text: 'Večer jsi jinde, než kde bydlíš.', button: 'Kde dnes spíš?' });
  if (!st.seen_at) { tiles(); return out('waiting', 'none', 'Poloha neznámá', 'Čekám na první zprávu z telefonu'); }

  const stale = isStale(st, now), seen = Date.parse(st.seen_at);
  if (stale) notes.push({ id: 'stale', text: 'Telefon se dlouho neozval. Buď nemá signál, nebo vypnul Kacey.', button: 'Zkusit znovu' });
  tiles();
  const last = `naposledy ${at(seen, now)}, ${ago(now - seen)}`;
  const since = st.since ? `od ${when(st.since, now)}` : '';
  // Somewhere new and the position is fresh: one tap makes it a known place.
  const here = () => { if (!stale) notes.push({ id: 'here', text: 'Tohle místo zatím neznám.', button: 'Uložit jako lokaci' }); };
  if (!bordered(places).length) {
    here();
    return out('nowhere', stale ? 'none' : 'mimo', 'Neznámé místo', stale ? last : 'Polohu mám, ale žádnou lokaci neznám');
  }
  if (st.tag === 'place' && st.place) {
    const home = st.world && homeName(places.find((p) => p.place_id === st.world.place_id) || st.world);
    return out('place', stale ? 'none' : 'ink', st.place.name, stale ? last : [since, home ? `bydlíš teď: ${home}` : ''].filter(Boolean).join(', '));
  }
  const t = st.transfer;
  if (st.tag === 'on_way') {
    const from = t && nameIn(places, t.from_id), to = t && nameIn(places, t.to_id);
    const way = from && to ? `${from} → ${to}` : to ? `Kam: ${to}` : from ? `Odkud: ${from}` : '';
    const left = t && t.departed_at ? at(t.departed_at, now) : st.since ? at(st.since, now) : '';
    return out('way', stale ? 'none' : 'way', 'Na cestě', stale ? last : [way, left && `${way ? 'odchod' : 'Odchod'} ${left}`].filter(Boolean).join(', '), !stale);
  }
  if (st.tag === 'away') {
    here();
    return out('away', stale ? 'none' : 'mimo', 'Mimo známou lokaci', stale ? last : [since, t && t.departed_at ? `na cestě od ${when(t.departed_at, now)}` : ''].filter(Boolean).join(', '));
  }
  return out('waiting', 'none', 'Poloha neznámá', stale ? last : 'Čekám na další zprávu z telefonu');
}

/** The tag in the header: { tone: ink | way | mimo | unknown, text, short, aria }, or null = nothing to show. */
export function chip(st, now = Date.now()) {
  if (!st || !st.enabled) return null;
  const old = isStale(st, now), tail = old ? `, naposledy ${at(st.seen_at, now)}` : '';
  const make = (tone, text, short = text) => ({ tone: old ? 'unknown' : tone, text, short, aria: `Lokace: ${text}${tail}` });
  if (st.seen_at && st.tag === 'place' && st.place) return make('ink', st.place.name);
  if (st.seen_at && st.tag === 'on_way') return make('way', 'na cestě');
  if (st.seen_at && st.tag === 'away') return make('mimo', 'mimo známou lokaci', 'mimo');
  return make('unknown', 'poloha neznámá', 'neznámá');
}

/** The ends of the line on the map: [place, place] of the trip under way, when both are known and drawn. */
export function lineOf(st, places) {
  const t = st && st.enabled && st.tag === 'on_way' && st.transfer;
  if (!t) return null;
  const [a, b] = [t.from_id, t.to_id].map((pid) => bordered(places).find((p) => p.place_id === pid));
  return a && b ? [a, b].map(anchor) : null;
}

/* ---- reminders and transfers -------------------------------------------------- */

export const reminderTitle = (r) => [...new Set([r.task && r.task.label, r.text])].filter(Boolean).join(': ') || 'Připomenutí';
export function reminderMeta(r) {
  return [`${r.moment === 'leave' ? 'až odejdu' : 'až dorazím'}: ${r.place_name || '?'}`, r.repeats && 'pokaždé', !r.active && (r.task && r.task.done ? 'úkol je hotový' : 'už proběhlo')]
    .filter(Boolean).join(' · ');
}

const took = (t) => (t.departed_at && t.arrived_at ? Date.parse(t.arrived_at) - Date.parse(t.departed_at) : 0);
/** How long the last finished trip from → to took (ms), or null. */
export function lastTook(transfers, from, to) {
  const done = transfers.filter((t) => t.state === 'done' && t.from_id === from && (t.reached_id || t.to_id) === to && took(t) > 0)
    .sort((a, b) => Date.parse(b.arrived_at) - Date.parse(a.arrived_at))[0];
  return done ? took(done) : null;
}

const shift = (plan, real) => {
  const m = Math.round((Date.parse(real) - Date.parse(plan)) / MIN);
  return m === 0 ? 'přesně' : `o ${span(Math.abs(m) * MIN)} ${m > 0 ? 'později' : 'dřív'}`;
};
/** A transfer that cannot be changed any more: { title, state, rows: [{ label, value, meta }] }. */
export function transferFacts(t, now = Date.now()) {
  const row = (label, plan, real) => (plan || real
    ? { label, value: real ? when(real, now) : 'neví se', meta: plan ? `plán ${when(plan, now)}${real ? `, ${shift(plan, real)}` : ''}` : 'bez plánu' } : null);
  const missed = t.state === 'missed', going = t.state === 'under_way';
  const end = t.reached_name || (going || missed ? t.to_name : null);
  const rows = missed
    ? [{ label: 'Plán', value: `${when(t.planned_start, now)}–${when(t.planned_end, now)}`, meta: '' }]
    : [
      row('Odchod', t.planned_start, t.departed_at),
      going ? { label: 'Příchod', value: 'na cestě', meta: t.planned_end ? `plán ${when(t.planned_end, now)}` : 'bez plánu' } : row('Příchod', t.planned_end, t.arrived_at),
      took(t) ? { label: 'Cesta trvala', value: span(took(t)), meta: '' } : null,
      t.to_name && t.reached_name && t.to_name !== t.reached_name ? { label: 'Cíl', value: t.reached_name, meta: `plán byl ${t.to_name}` } : null,
    ].filter(Boolean);
  if (t.note) rows.push({ label: 'Poznámka', value: t.note, meta: '' });
  const world = t.level === 'world';
  return {
    title: world && !t.departed_at && !t.planned_start ? `Bydliště: ${t.reached_name || 'neznámé'}` : `${t.from_name || '?'} → ${end || (going ? 'zatím neznámo kam' : 'mimo')}`,
    state: missed ? 'Neproběhl' : going ? 'Právě probíhá' : world ? 'Změna světové lokace' : 'Proběhl',
    rows,
  };
}
