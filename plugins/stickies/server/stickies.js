/**
 * stickies — the notes in p_stickies_sticky (Kacey 1: stickies.js over
 * db.js kacey_sticky). One row per note; each change is a small write of the
 * fields that changed, so a note dragged on one desktop and typed on in
 * another never overwrite each other. A deleted note keeps its row for a day
 * (Vrátit). Every change goes to emit(ev) — the server broadcasts it as a
 * `stickies` frame; `origin` is the page that made it (it skips the frame).
 */

import { randomBytes } from 'node:crypto';

import { MAX, SIZE, POS_MAX, KEEP_DELETED_MS, int, cleanText } from '../shared/stickies.js';

export { MAX, TEXT_MAX, SIZE } from '../shared/stickies.js';

const FULL = 'Víc lístečků se nevejde — nejdřív nějaký smaž.';
const now = () => new Date().toISOString();
const stickyId = () => 's' + Date.now().toString(36) + randomBytes(3).toString('hex');
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

function shape(r) {
  if (!r) return null;
  return { id: r.sticky_id, text: r.text, x: r.x, y: r.y, w: r.w, h: r.h, origin: r.origin, created_at: r.created_at, updated_at: r.updated_at };
}

/** The store over ctx.db: { list, get, create, update, remove, removeAll, restore, restoreMany, restoreLast, find, describe, seedSample }. */
export function createStickies({ db, emit = () => {} }) {
  const T = db.t('sticky');
  const send = (ev) => { try { emit(ev); } catch { /* a page went away */ } };
  const row = (id) => db.get(`SELECT * FROM ${T} WHERE sticky_id = ? AND deleted_at IS NULL`, String(id || ''));
  const get = (id) => shape(row(id));
  const count = () => db.get(`SELECT COUNT(*) AS n FROM ${T} WHERE deleted_at IS NULL`).n;
  const purge = () => db.run(`DELETE FROM ${T} WHERE deleted_at IS NOT NULL AND deleted_at < ?`, new Date(Date.now() - KEEP_DELETED_MS).toISOString());

  /** Every note, oldest first (the page stacks them in this order). */
  function list() {
    purge();
    return db.all(`SELECT * FROM ${T} WHERE deleted_at IS NULL ORDER BY created_at, sticky_id`).map(shape);
  }

  /** A new note. Without x/y the page places it in the top right corner. */
  function create({ text = '', x, y, w, h, by = 'user', origin = '' } = {}) {
    if (count() >= MAX) throw new Error(FULL);
    const id = stickyId();
    const t = now();
    db.run(`INSERT INTO ${T} (sticky_id, text, x, y, w, h, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, cleanText(text), int(x, 0, POS_MAX), int(y, 0, POS_MAX),
      int(w, SIZE.minW, SIZE.max) ?? SIZE.w, int(h, SIZE.minH, SIZE.max) ?? SIZE.h,
      by === 'kacey' ? 'kacey' : 'user', t, t);
    const note = get(id);
    send({ event: 'created', id, by, origin });
    return note;
  }

  /** Change what was sent of text, x, y, w, h; the rest stays. Null when there is no such note. */
  function update(id, part = {}, { by = 'user', origin = '' } = {}) {
    const cur = row(id);
    if (!cur) return null;
    const next = { text: cur.text, x: cur.x, y: cur.y, w: cur.w, h: cur.h };
    if ('text' in part) next.text = cleanText(part.text);
    if ('x' in part) next.x = int(part.x, 0, POS_MAX);
    if ('y' in part) next.y = int(part.y, 0, POS_MAX);
    if ('w' in part) next.w = int(part.w, SIZE.minW, SIZE.max) ?? cur.w;
    if ('h' in part) next.h = int(part.h, SIZE.minH, SIZE.max) ?? cur.h;
    db.run(`UPDATE ${T} SET text = ?, x = ?, y = ?, w = ?, h = ?, updated_at = ? WHERE sticky_id = ?`,
      next.text, next.x, next.y, next.w, next.h, now(), cur.sticky_id);
    send({ event: 'changed', id: cur.sticky_id, by, origin });
    return get(cur.sticky_id);
  }

  /** Delete a note (kept a day for Vrátit). The note as it was, or null. */
  function remove(id, { by = 'user', origin = '' } = {}) {
    const note = get(id);
    if (!note) return null;
    db.run(`UPDATE ${T} SET deleted_at = ? WHERE sticky_id = ?`, now(), note.id);
    send({ event: 'deleted', id: note.id, by, origin });
    return note;
  }

  /** Smazat všechny: every open note with one deleted_at (the batch restoreLast brings back). One `cleared` frame. */
  function removeAll({ by = 'user', origin = '' } = {}) {
    const notes = list();
    if (!notes.length) return [];
    const t = now();
    db.transaction(() => {
      const del = db.prepare(`UPDATE ${T} SET deleted_at = ? WHERE sticky_id = ? AND deleted_at IS NULL`);
      notes.forEach((n) => del.run(t, n.id));
    });
    send({ event: 'cleared', ids: notes.map((n) => n.id), by, origin });
    return notes;
  }

  /** Vrátit after Smazat všechny: the notes of `ids` deleted within the day, as many as fit (oldest first). Throws when none can. */
  function restoreMany(ids, { by = 'user', origin = '' } = {}) {
    const want = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || '')).filter(Boolean))].slice(0, 100);
    purge();
    const back = db.transaction(() => {
      const one = db.prepare(`SELECT * FROM ${T} WHERE sticky_id = ? AND deleted_at IS NOT NULL`);
      const rows = want.map((id) => one.get(id)).filter(Boolean)
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.sticky_id.localeCompare(b.sticky_id));
      if (!rows.length) throw new Error(want.length === 1 ? 'Ten lísteček už vrátit nejde.' : 'Ty lístečky už vrátit nejde.');
      const room = MAX - count();
      if (room <= 0) throw new Error(FULL);
      const up = db.prepare(`UPDATE ${T} SET deleted_at = NULL, updated_at = ? WHERE sticky_id = ?`);
      const t = now();
      return rows.slice(0, room).map((r) => { up.run(t, r.sticky_id); return r.sticky_id; });
    });
    send({ event: 'restored', ids: back, by, origin });
    return back.map(get);
  }

  /** Kacey's "vrať ty lístečky": the last delete — one note or a whole Smazat všechny — within the day. */
  function restoreLast(opts = {}) {
    purge();
    const last = db.get(`SELECT MAX(deleted_at) AS t FROM ${T} WHERE deleted_at IS NOT NULL`).t;
    if (!last) throw new Error('Žádný smazaný lísteček k vrácení není.');
    return restoreMany(db.all(`SELECT sticky_id FROM ${T} WHERE deleted_at = ?`, last).map((r) => r.sticky_id), opts);
  }

  /** Vrátit: a note deleted within the day comes back where it was. */
  function restore(id, { by = 'user', origin = '' } = {}) {
    const r = db.get(`SELECT * FROM ${T} WHERE sticky_id = ? AND deleted_at IS NOT NULL`, String(id || ''));
    if (!r) throw new Error('Ten lísteček už vrátit nejde.');
    if (count() >= MAX) throw new Error(FULL);
    db.run(`UPDATE ${T} SET deleted_at = NULL, updated_at = ? WHERE sticky_id = ?`, now(), r.sticky_id);
    send({ event: 'created', id: r.sticky_id, by, origin });
    return get(r.sticky_id);
  }

  /** The preview: one note by Kacey, only into a table that has never had a note. */
  function seedSample() {
    if (db.get(`SELECT COUNT(*) AS n FROM ${T}`).n) return 0;
    create({ text: 'Tohle je lísteček — zůstane na každé stránce. Přetáhni ho za lištu, velikost změníš v rohu, × ho smaže.', by: 'kacey' });
    return 1;
  }

  /** A note by its id, or by words from its text ("ten o mámě"). With one note only, any reference is that one. */
  function find(ref) {
    const all = list();
    if (!all.length) return null;
    const byId = all.find((n) => n.id === String(ref || '').trim());
    if (byId) return byId;
    const words = fold(ref).split(' ').filter((w) => w.length >= 3).map((w) => w.slice(0, Math.max(3, w.length - 2)));
    if (words.length) {
      const hits = all.map((n) => ({ n, k: words.filter((w) => fold(n.text).includes(w)).length })).filter((m) => m.k);
      hits.sort((a, b) => b.k - a.k);
      if (hits.length && (hits.length === 1 || hits[0].k > hits[1].k)) return hits[0].n;
      if (hits.length) return null;
    }
    return all.length === 1 ? all[0] : null;
  }

  /** The notes as Kacey reads them: one line each. */
  function describe(all = list()) {
    if (!all.length) return '(žádné)';
    return all.map((n) => {
      const t = n.text.replace(/\s+/g, ' ').trim();
      return `- (${n.id}) ${t ? `„${t.length > 200 ? t.slice(0, 199) + '…' : t}“` : '(prázdný)'}${n.origin === 'kacey' ? ' · napsala Kacey' : ''}`;
    }).join('\n');
  }

  return { list, get, create, update, remove, removeAll, restore, restoreMany, restoreLast, seedSample, find, describe };
}
