/**
 * journal — the entries, on ctx.db (table p_journal_entry).
 *
 * Ported from Kacey 1 appstate.js (readJournal / writeJournal) and
 * app-tools.js (journalAdd). The shape handed out is the one the app
 * document always had ({ entries: [...] }, oldest first), plus each
 * entry's `sensitivity`.
 *
 * Kacey 1 only ever replaced the whole list (PUT /api/app/journal). That is
 * kept for the legacy section (replaceAll), and the ported views now write
 * one entry at a time (upsert / remove), so a page with a stale list can no
 * longer delete an entry Kacey added meanwhile.
 *
 * createStore(ctx) needs ctx.db (t/get/all/run/transaction) only, so the
 * tests can hand it a fake.
 */

import { derivedTitle, newId, normalizeEntry, wordCount } from '../shared/journal.js';

export function createStore(ctx) {
  const T = ctx.db.t('entry');

  const rowToEntry = (r) => {
    let tags = [];
    try { tags = JSON.parse(r.tags); } catch { tags = []; }
    return {
      id: r.entry_id,
      created: r.created_at,
      updated: r.updated_at,
      title: r.title,
      text: r.body,
      tags: Array.isArray(tags) ? tags : [],
      unfinished: !!r.unfinished,
      sensitivity: r.sensitivity === 'cloud_safe' ? 'cloud_safe' : 'local_only',
    };
  };

  function list() {
    return ctx.db.all(`SELECT * FROM ${T} ORDER BY created_at, entry_id`).map(rowToEntry);
  }

  function get(id) {
    const r = ctx.db.get(`SELECT * FROM ${T} WHERE entry_id = ?`, String(id));
    return r ? rowToEntry(r) : null;
  }

  function count() {
    return Number(ctx.db.get(`SELECT COUNT(*) AS n FROM ${T}`).n) || 0;
  }

  function writeRow(e) {
    ctx.db.run(
      `INSERT INTO ${T} (entry_id, title, body, tags, unfinished, sensitivity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entry_id) DO UPDATE SET
         title = excluded.title, body = excluded.body, tags = excluded.tags,
         unfinished = excluded.unfinished, sensitivity = excluded.sensitivity,
         updated_at = excluded.updated_at`,
      e.id, e.title, e.text, JSON.stringify(e.tags), e.unfinished ? 1 : 0, e.sensitivity, e.created, e.updated,
    );
  }

  /** Insert or update one entry. Returns the stored entry. */
  function upsert(input) {
    const prev = input && input.id ? get(input.id) : null;
    const e = normalizeEntry(input, prev);
    writeRow(e);
    return get(e.id);
  }

  /** Remove one entry. Returns the removed entry, or null. */
  function remove(id) {
    const prev = get(id);
    if (!prev) return null;
    ctx.db.run(`DELETE FROM ${T} WHERE entry_id = ?`, String(id));
    return prev;
  }

  /**
   * Replace the whole journal (Kacey 1 writeJournal, the legacy
   * PUT /api/app/journal). An entry without a sensitivity keeps the one it
   * had, else local_only.
   */
  function replaceAll(value) {
    const entries = value && Array.isArray(value.entries) ? value.entries : [];
    const stamp = new Date().toISOString();
    const before = new Map(list().map((e) => [e.id, e]));
    ctx.db.transaction(() => {
      ctx.db.run(`DELETE FROM ${T}`);
      for (const raw of entries) {
        const id = String((raw && raw.id) || newId());
        const prev = before.get(id) || null;
        // Kacey 1 wrote `created` from the client as given.
        const e = normalizeEntry({ ...raw, id }, prev ? { ...prev, created: String((raw && raw.created) || prev.created) } : null, stamp);
        writeRow(e);
      }
    });
    return { entries: list() };
  }

  /**
   * Kacey's app_journal_add: a finished entry from the chat. Throws on an
   * empty text. Returns the stored entry.
   */
  function add({ text, title, tags } = {}) {
    const body = String(text || '').trim();
    if (!body) { const err = new Error('Prázdný zápis.'); err.code = 'EMPTY'; throw err; }
    const now = new Date().toISOString();
    let id = newId();
    while (get(id)) id = newId(Number(id.slice(1)) + 1);
    return upsert({
      id,
      created: now,
      updated: now,
      title: title || derivedTitle(body),
      text: body,
      tags: tags || [],
      unfinished: false,
    });
  }

  /** Metadata only (no text): what list-type service readers get. */
  function meta(e) {
    return {
      id: e.id, created: e.created, updated: e.updated, title: e.title,
      tags: e.tags.slice(), unfinished: e.unfinished, sensitivity: e.sensitivity, words: wordCount(e.text),
    };
  }

  return { list, get, count, upsert, remove, replaceAll, add, meta };
}
