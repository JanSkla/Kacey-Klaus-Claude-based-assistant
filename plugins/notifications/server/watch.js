/* =========================================================================
   notifications — hlídač zpráv: "dej vědět, až mi napíše Petr na Instagramu"
   (Kacey 1.0.24 watchers.js).

   A watcher is a name (a person or a thread) and an app. It is checked against
   every new row the store keeps; the first one that matches fires it, and that
   is the end of it. Firing does three things, all in server/index.js:
     - the phone's relay gets an `alerts` item in the answer to the very
       POST /api/notify that carried the message, and rings (Android, Watch.kt);
     - every open page gets a `watch_hit` frame: a flash and a chime (client/watch.js);
     - the list changes, so pages get a `watchers` frame.
   A fired watcher stays in the list for a day, then it goes.
   ========================================================================= */

import { randomBytes } from 'node:crypto';

import { INSTAGRAM } from './store.js';

export const MAX = 20;
export const WHO_MAX = 80;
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
const KNOWN = new Set(KNOWN_APPS.map((a) => a.package));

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

/* ---- the table (p_notifications_watcher) --------------------------------- */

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

const now = () => new Date().toISOString();

/** `onChange(list)` is called after every change of the list. */
export function makeWatchers({ db, onChange = () => {} }) {
  const T = db.t('watcher');
  const row = (id) => db.get(`SELECT * FROM ${T} WHERE watcher_id = ?`, String(id || ''));

  /** Newest first: the ones still waiting, then the ones that fired (latest first). */
  function list() {
    db.run(`DELETE FROM ${T} WHERE fired_at IS NOT NULL AND fired_at < ?`, new Date(Date.now() - KEEP_FIRED_MS).toISOString());
    return db.all(`SELECT * FROM ${T}
      ORDER BY (fired_at IS NOT NULL), COALESCE(fired_at, created_at) DESC, created_at DESC`).map(shape);
  }
  const changed = () => onChange(list());

  function add({ who, package: pkg = null, app = 'Kdekoli', origin = 'page' } = {}) {
    const name = String(who || '').trim().replace(/^@/, '').replace(/\s+/g, ' ').slice(0, WHO_MAX);
    if (!name) throw new Error('Chybí, koho hlídat.');
    if (fold(name).length < 2) throw new Error('Jméno je moc krátké — napiš aspoň dvě písmena.');
    const waiting = db.all(`SELECT * FROM ${T} WHERE fired_at IS NULL`);
    const same = waiting.find((w) => fold(w.who) === fold(name) && (w.package || null) === (pkg || null));
    if (same) {
      if (!same.active) {
        db.run(`UPDATE ${T} SET active = 1, updated_at = ? WHERE watcher_id = ?`, now(), same.watcher_id);
        changed();
      }
      return shape(row(same.watcher_id));
    }
    if (waiting.length >= MAX) throw new Error(`Víc než ${MAX} hlídačů najednou nejde — nějaký smaž.`);
    const id = 'wt_' + randomBytes(6).toString('base64url');
    const t = now();
    db.run(`INSERT INTO ${T} (watcher_id, who, package, app_label, origin, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`, id, name, pkg || null, String(app || 'Kdekoli').slice(0, 80), origin === 'kacey' ? 'kacey' : 'page', t, t);
    changed();
    return shape(row(id));
  }

  function setActive(id, active) {
    const r = row(id);
    if (!r) throw new Error('Takový hlídač neznám.');
    if (r.fired_at) throw new Error('Hlídač už skončil.');
    db.run(`UPDATE ${T} SET active = ?, updated_at = ? WHERE watcher_id = ?`, active ? 1 : 0, now(), r.watcher_id);
    changed();
    return shape(row(id));
  }

  function remove(id) {
    if (!db.run(`DELETE FROM ${T} WHERE watcher_id = ?`, String(id || '')).changes) throw new Error('Takový hlídač neznám.');
    changed();
    return true;
  }

  /**
   * Check the rows the store just kept. Returns one alert per watcher that
   * fired: what the phone shows and the page flashes for. Sensitive rows fire
   * too, but their text stays out.
   */
  function check(fresh = []) {
    if (!fresh.length) return [];
    const live = db.all(`SELECT * FROM ${T} WHERE fired_at IS NULL AND active = 1`).map(shape);
    if (!live.length) return [];
    const alerts = [];
    const sorted = [...fresh].sort((a, b) => String(a.posted_at).localeCompare(String(b.posted_at)));
    for (const w of live) {
      const n = sorted.find((r) => matches(w, r));
      if (!n) continue;
      const who = (n.sender && !SELF.has(fold(n.sender)) ? n.sender : n.conversation) || w.who;
      const text = n.sensitivity === 'local_only' ? '' : String(n.body || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const t = now();
      if (!db.run(`UPDATE ${T} SET fired_at = ?, hit_who = ?, hit_app = ?, hit_text = ?, hit_notif_id = ?, hit_posted_at = ?, updated_at = ?
        WHERE watcher_id = ? AND fired_at IS NULL`, t, who, n.app_label, text, n.notif_id || null, n.posted_at || null, t, w.id).changes) continue;
      alerts.push({ id: w.id, title: `${who} ti píše · ${n.app_label}`, text: text || 'Nová zpráva.', watcher: shape(row(w.id)) });
    }
    if (alerts.length) changed();
    return alerts;
  }

  return { list, add, setActive, remove, check };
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
