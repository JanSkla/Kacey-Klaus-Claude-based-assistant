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
 * One row per watcher (db.js, kacey_watcher). A fired watcher stays in the
 * list for a day, so the owner sees "zpráva 14:32" when they come back to
 * the screen, then it goes.
 */

import { randomBytes } from 'node:crypto';

import { open, now, kvGet, transact } from './db.js';
import { INSTAGRAM } from './notifications.js';

export const MAX = 20;
export const WHO_MAX = 80;
const KEEP_FIRED_MS = 24 * 3600 * 1000;
const DRAFT_KEY = 'notify.watchers';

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
const KNOWN = new Set(KNOWN_APPS.map((a) => a.package));

let listener = () => {};
export function onEvent(fn) { listener = typeof fn === 'function' ? fn : () => {}; }
function emit(ev) { try { listener(ev); } catch { /* a page went away */ } }

export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^@/, '').trim();

/** "instagram" / "Insta" / "com.whatsapp" → { package, app }; '' or "kdekoli" → any app; unknown → null. */
export function resolveApp(name, seen = []) {
  const n = fold(name);
  if (!n || /^(kdekoli|vsude|jakakoli|any|all)/.test(n)) return { package: null, app: 'Kdekoli' };
  const known = KNOWN_APPS.find((a) => a.package === name || a.words.some((w) => n === w || n.startsWith(w)));
  if (known) return { package: known.package, app: known.app };
  const other = seen.find((a) => a.package === name || fold(a.app) === n || fold(a.app).startsWith(n));
  if (other) return { package: other.package, app: other.app };
  return null;
}

/** What the dialog offers: the known apps (Instagram first), then any other
    app the phone has sent messages from. */
export function appChoices(seen = []) {
  const out = KNOWN_APPS.map(({ package: p, app }) => ({ package: p, app }));
  for (const a of seen) {
    if (!a || KNOWN.has(a.package) || !a.messages || !a.app || a.app === a.package) continue;
    if (!out.some((o) => fold(o.app) === fold(a.app))) out.push({ package: a.package, app: a.app });
  }
  return out;
}

/* ---- the table ----------------------------------------------------------- */

function shape(r) {
  return {
    id: r.watcher_id,
    who: r.who,
    package: r.package,
    app: r.app_label,
    origin: r.origin,
    active: r.active === 1,
    created_at: r.created_at,
    fired_at: r.fired_at,
    hit: r.fired_at
      ? { who: r.hit_who, app: r.hit_app, text: r.hit_text || '', posted_at: r.hit_posted_at, notif_id: r.hit_notif_id }
      : null,
  };
}

const newId = () => 'wt_' + randomBytes(6).toString('base64url');

function purge(at = Date.now()) {
  const before = new Date(at - KEEP_FIRED_MS).toISOString();
  open().prepare('DELETE FROM kacey_watcher WHERE fired_at IS NOT NULL AND fired_at < ?').run(before);
}

/* The draft kept the watchers in one kv entry. Moved into the table once,
   then the entry goes. */
let imported = false;
function importDraft() {
  if (imported) return;
  imported = true;
  const old = kvGet(DRAFT_KEY, null);
  if (old === null) return;
  transact((h) => {
    if (Array.isArray(old)) {
      const ins = h.prepare(
        `INSERT OR IGNORE INTO kacey_watcher (watcher_id, who, package, app_label, origin, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const t = now();
      for (const w of old.slice(0, MAX)) {
        if (!w || !w.id || !w.who || w.fired_at) continue;
        ins.run(String(w.id).slice(0, 40), String(w.who).slice(0, WHO_MAX), w.package || null, String(w.app || 'Kdekoli'),
          w.origin === 'kacey' ? 'kacey' : 'page', w.active === false ? 0 : 1, w.created_at || t, t);
      }
    }
    h.prepare('DELETE FROM kacey_kv WHERE key = ?').run(DRAFT_KEY);
  });
}

function row(id) {
  importDraft();
  return open().prepare('SELECT * FROM kacey_watcher WHERE watcher_id = ?').get(String(id || ''));
}

/** Newest first: the ones still waiting, then the ones that fired (latest first). */
export function list() {
  importDraft();
  purge();
  return open().prepare(
    `SELECT * FROM kacey_watcher
      ORDER BY (fired_at IS NOT NULL), COALESCE(fired_at, created_at) DESC, created_at DESC`,
  ).all().map(shape);
}

function changed() {
  emit({ watchers: list() });
}

export function add({ who, package: pkg = null, app = 'Kdekoli', origin = 'page' } = {}) {
  importDraft();
  const name = String(who || '').trim().replace(/^@/, '').replace(/\s+/g, ' ').slice(0, WHO_MAX);
  if (!name) throw new Error('Chybí, koho hlídat.');
  if (fold(name).length < 2) throw new Error('Jméno je moc krátké — napiš aspoň dvě písmena.');
  const h = open();
  const waiting = h.prepare('SELECT * FROM kacey_watcher WHERE fired_at IS NULL').all();
  const same = waiting.find((w) => fold(w.who) === fold(name) && (w.package || null) === (pkg || null));
  if (same) {
    if (!same.active) {
      h.prepare('UPDATE kacey_watcher SET active = 1, updated_at = ? WHERE watcher_id = ?').run(now(), same.watcher_id);
      changed();
    }
    return shape(row(same.watcher_id));
  }
  if (waiting.length >= MAX) throw new Error(`Víc než ${MAX} hlídačů najednou nejde — nějaký smaž.`);
  const id = newId();
  const t = now();
  h.prepare(
    `INSERT INTO kacey_watcher (watcher_id, who, package, app_label, origin, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(id, name, pkg || null, String(app || 'Kdekoli').slice(0, 80), origin === 'kacey' ? 'kacey' : 'page', t, t);
  changed();
  return shape(row(id));
}

export function setActive(id, active) {
  const r = row(id);
  if (!r) throw new Error('Takový hlídač neznám.');
  if (r.fired_at) throw new Error('Hlídač už skončil.');
  open().prepare('UPDATE kacey_watcher SET active = ?, updated_at = ? WHERE watcher_id = ?').run(active ? 1 : 0, now(), r.watcher_id);
  changed();
  return shape(row(id));
}

export function remove(id) {
  const out = open().prepare('DELETE FROM kacey_watcher WHERE watcher_id = ?').run(String(id || ''));
  if (!out.changes) throw new Error('Takový hlídač neznám.');
  changed();
  return true;
}

/* ---- matching ------------------------------------------------------------ */

/* The owner's own replies, as the phone names them. */
const SELF = new Set(['ja', 'ty', 'you', 'me']);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* Does this stored row answer this watcher? The name is looked for at the
   start of a word in the thread, the sender and the title — "petr" finds
   "petr.k" and "Petr Novák", "novak" finds "Petr Novák", and a group named
   "Chata" is found as "chata"; "ja" does not find "Tonja". In a messaging
   app (and anywhere, for "kdekoli") only a message counts — "petr.k liked
   your photo" is not him writing. */
export function matches(w, n) {
  if (w.package && w.package !== n.package) return false;
  if ((!w.package || KNOWN.has(w.package)) && n.kind !== 'message') return false;
  if (n.sender && SELF.has(fold(n.sender))) return false;
  const want = fold(w.who);
  if (!want) return false;
  const re = new RegExp('(^|[^a-z0-9])' + escape(want));
  return [n.conversation, n.sender, n.title].some((s) => s && re.test(fold(s)));
}

/**
 * Check the rows notifications.ingest() just stored. Returns one alert per
 * watcher that fired: what the phone shows and the page flashes for.
 * Sensitive rows fire too, but their text stays out.
 */
export function check(fresh = []) {
  if (!fresh.length) return [];
  importDraft();
  const h = open();
  const live = h.prepare('SELECT * FROM kacey_watcher WHERE fired_at IS NULL AND active = 1').all().map(shape);
  if (!live.length) return [];
  const fire = h.prepare(
    `UPDATE kacey_watcher SET fired_at = ?, hit_who = ?, hit_app = ?, hit_text = ?, hit_notif_id = ?, hit_posted_at = ?, updated_at = ?
      WHERE watcher_id = ? AND fired_at IS NULL`,
  );
  const alerts = [];
  const sorted = [...fresh].sort((a, b) => String(a.posted_at).localeCompare(String(b.posted_at)));
  for (const w of live) {
    const n = sorted.find((r) => matches(w, r));
    if (!n) continue;
    const who = (n.sender && !SELF.has(fold(n.sender)) ? n.sender : n.conversation) || w.who;
    const text = n.sensitivity === 'local_only' ? '' : String(n.body || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const t = now();
    if (!fire.run(t, who, n.app_label, text, n.notif_id || null, n.posted_at || null, t, w.id).changes) continue;
    const fired = shape(row(w.id));
    alerts.push({
      id: w.id,
      title: `${who} ti píše · ${n.app_label}`,
      text: text || 'Nová zpráva.',
      watcher: fired,
    });
  }
  if (alerts.length) changed();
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
