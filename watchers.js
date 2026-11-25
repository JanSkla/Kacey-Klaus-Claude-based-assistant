/**
 * Kacey — hlídač zpráv: "dej vědět, až mi napíše Petr na Instagramu".
 *
 * A watcher is a name (a person or a thread) and an app. It is checked
 * against every new row notifications.js stores; the first one that matches
 * fires it, and that is the end of it (the owner chose "po první zprávě").
 * Firing does three things, none of them here:
 *   - the phone's relay gets an `alerts` item back in the answer to the very
 *     POST /api/notify that carried the message, and posts its own short,
 *     audible notification (Android, Watch.kt);
 *   - every open Kacey page gets a `watch_hit` frame: a short flash of the
 *     screen and a chime (public/js/ui/watchers.js);
 *   - the list changes, so pages get a `watchers` frame.
 *
 * Stored as one kv entry: there are a handful at a time, never thousands.
 * A fired watcher stays in the list for a day, so the owner sees "Petr ti
 * napsal v 14:32" when they come back to the screen, then it goes.
 */

import { randomBytes } from 'node:crypto';

import { kvGet, kvSet, now } from './db.js';
import { INSTAGRAM } from './notifications.js';

const KEY = 'notify.watchers';
const MAX = 20;
const KEEP_FIRED_MS = 24 * 3600 * 1000;

/* The apps the owner names out loud. Anything else is matched by the label
   the phone sent (notifications.apps()). `null` = any app. */
export const KNOWN_APPS = [
  { package: INSTAGRAM, app: 'Instagram', words: ['instagram', 'insta', 'ig'] },
  { package: 'com.whatsapp', app: 'WhatsApp', words: ['whatsapp', 'whatsap', 'wapp'] },
  { package: 'com.facebook.orca', app: 'Messenger', words: ['messenger', 'facebook', 'fb'] },
  { package: 'org.telegram.messenger', app: 'Telegram', words: ['telegram'] },
  { package: 'org.thoughtcrime.securesms', app: 'Signal', words: ['signal'] },
  { package: 'com.google.android.apps.messaging', app: 'Zprávy', words: ['sms', 'zpravy', 'messages'] },
];

let listener = () => {};
export function onEvent(fn) { listener = typeof fn === 'function' ? fn : () => {}; }
function emit(ev) { try { listener(ev); } catch { /* a page went away */ } }

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^@/, '').trim();

/** "instagram" / "Insta" / "com.whatsapp" → { package, app }; '' or "kdekoli" → any app. */
export function resolveApp(name, seen = []) {
  const n = fold(name);
  if (!n || /^(kdekoli|vsude|jakakoli|any|all)/.test(n)) return { package: null, app: 'Kdekoli' };
  const known = KNOWN_APPS.find((a) => a.package === name || a.words.some((w) => n === w || n.startsWith(w)));
  if (known) return { package: known.package, app: known.app };
  const other = seen.find((a) => a.package === name || fold(a.app) === n || fold(a.app).startsWith(n));
  if (other) return { package: other.package, app: other.app };
  return null;
}

function read() {
  const at = Date.now();
  const all = kvGet(KEY, []);
  const kept = Array.isArray(all) ? all.filter((w) => !w.fired_at || at - Date.parse(w.fired_at) < KEEP_FIRED_MS) : [];
  return kept;
}

function write(all) {
  kvSet(KEY, all);
  emit({ watchers: list() });
  return all;
}

/** Newest first: the ones still waiting, then the ones that fired. */
export function list() {
  return read().sort((a, b) => (!!a.fired_at - !!b.fired_at) || b.created_at.localeCompare(a.created_at));
}

export function add({ who, package: pkg = null, app = 'Kdekoli', origin = 'page' } = {}) {
  const name = String(who || '').trim().replace(/^@/, '').slice(0, 80);
  if (!name) throw new Error('Chybí, koho hlídat.');
  const all = read();
  const same = all.find((w) => !w.fired_at && fold(w.who) === fold(name) && w.package === pkg);
  if (same) {
    if (!same.active) { same.active = true; write(all); }
    return same;
  }
  if (all.filter((w) => !w.fired_at).length >= MAX) throw new Error(`Víc než ${MAX} hlídačů najednou nejde — nějaký smaž.`);
  const w = {
    id: 'wt_' + randomBytes(6).toString('base64url'),
    who: name, package: pkg, app, origin,
    active: true, created_at: now(), fired_at: null, hit: null,
  };
  write([w, ...all]);
  return w;
}

export function setActive(id, active) {
  const all = read();
  const w = all.find((x) => x.id === id);
  if (!w) throw new Error('Takový hlídač neznám.');
  if (w.fired_at) throw new Error('Hlídač už skončil.');
  w.active = !!active;
  write(all);
  return w;
}

export function remove(id) {
  const all = read();
  const rest = all.filter((x) => x.id !== id);
  if (rest.length === all.length) throw new Error('Takový hlídač neznám.');
  write(rest);
  return true;
}

/* Does this stored row answer this watcher? The name is looked for in the
   thread, the sender and the title — "petr" finds "petr.k" and "Petr Novák",
   and a group named "Chata" is found as "chata". The owner's own replies
   ("Já") never fire anything. */
function matches(w, n) {
  if (w.package && w.package !== n.package) return false;
  if (!w.package && n.kind !== 'message') return false;
  if (fold(n.sender) === 'ja') return false;
  const want = fold(w.who);
  return [n.conversation, n.sender, n.title].some((s) => s && fold(s).includes(want));
}

/**
 * Check the rows notifications.ingest() just stored. Returns one alert per
 * watcher that fired: what the phone shows and the page flashes for.
 * Sensitive rows fire too, but their text stays out.
 */
export function check(fresh = []) {
  if (!fresh.length) return [];
  const all = read();
  const live = all.filter((w) => w.active && !w.fired_at);
  if (!live.length) return [];
  const alerts = [];
  for (const w of live) {
    const n = fresh.find((row) => matches(w, row));
    if (!n) continue;
    const who = n.sender && n.sender !== 'Já' ? n.sender : n.conversation || w.who;
    const text = n.sensitivity === 'local_only' ? '' : String(n.body || '').slice(0, 200);
    w.fired_at = now();
    w.hit = { who, app: n.app_label, text, posted_at: n.posted_at, notif_id: n.notif_id };
    alerts.push({
      id: w.id,
      title: `${who} ti píše · ${n.app_label}`,
      text: text || 'Nová zpráva.',
      watcher: w,
    });
  }
  if (alerts.length) write(all);
  return alerts;
}

/* ---- for the model ------------------------------------------------------- */

const hhmm = (iso) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function describe(w) {
  const where = w.package ? `na ${w.app}` : 'v jakékoli aplikaci';
  if (w.fired_at) return `- ${w.id}: ${w.who} ${where} — ozval se v ${hhmm(w.fired_at)}, hlídač skončil`;
  return `- ${w.id}: ${w.who} ${where} — ${w.active ? 'hlídám' : 'vypnutý'} od ${hhmm(w.created_at)}`;
}
