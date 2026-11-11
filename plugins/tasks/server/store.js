/* =========================================================================
   tasks — the store. Everything the plugin keeps, and the one place the
   rules about it live (Kacey 1: appstate.js tasks/checklists sections,
   settings.taskTags, nightstore.js generated tasks).

     createTaskStore({ db, kv, changed })
       db       ctx.db-shaped: t(name), get/all/run(sql, ...p), transaction(fn)
       kv       ctx.kv-shaped: get(key, fallback), set(key, value)
       changed  (what, info) => void — called after every write
                (what = 'tasks' | 'checklists' | 'tags')

   Tables (migrations/001_init.sql): p_tasks_task, p_tasks_suppress.
   kv: 'rev' (the tasks revision), 'checklists' ({ taskId: [items] }),
   'tags' (the owner's tag list; absent = the starting five).

   The browser saves the whole task list from its own copy, so every write
   bumps a revision and a write from a stale copy is refused (ConflictError,
   HTTP 409) instead of deleting what the night run added since. The
   generation columns (origin, rule_id, source_key, reason, note, proposal)
   are the night routine's: written only through `generator`, carried over
   by task id on every other write. A generated task missing from a new list
   was deleted by the owner: its key is suppressed for good.
   ========================================================================= */

import { applyListOp, normalizeTaskLists, progressText } from '../shared/tasklist.js';
import { due, tasktags } from './corelib.js';

const { dueFromGroup, normalizeDue, parseDue, bucketOf, dueLabel } = due;
const { guessTag, normalizeTags, tagsFrom, tagById } = tasktags;

export class ConflictError extends Error {
  constructor(rev) {
    super('Úkoly se mezitím změnily.');
    this.name = 'ConflictError';
    this.code = 'CONFLICT';
    this.rev = rev;
  }
}

const GEN = ['origin', 'rule_id', 'source_key', 'reason', 'note', 'proposal'];

function parseJson(text) { try { return JSON.parse(text); } catch { return null; } }

/** A row as the browser (and Kacey's tools) see a task. */
export function taskFromRow(r) {
  const pr = r.proposal ? parseJson(r.proposal) : null;
  return {
    id: r.task_id,
    label: r.label,
    meta: r.meta,
    done: !!r.done,
    /* Which group it shows in (overdue, today, …) is not here: it is worked
       out from due_at and the clock (public/js/core/due.js). */
    due_at: r.due_at || null,
    ...(r.duration_min ? { duration: r.duration_min } : {}),
    tag: r.tag || null,
    sensitivity: r.sensitivity,
    created: r.created_at,
    /* Read-only: who made it and why (docs/DREAM.md §9). */
    origin: r.origin || 'user',
    ...(r.rule_id ? { rule_id: r.rule_id } : {}),
    ...(r.source_key ? { source_key: r.source_key } : {}),
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.note ? { note: r.note } : {}),
    ...(pr && pr.decided_at ? { proposal: { decided_at: pr.decided_at, about_start: pr.about_start || null, about_event: pr.about_event || null } } : {}),
  };
}

/* A task's due date as stored. A task from before due dates has only a
   `group`; it gets the date that group meant today. Anything unreadable is
   "whenever" rather than an error that would lose the rest of the list. */
function taskDue(t, startHour) {
  if (!('due_at' in t) && t.group) return dueFromGroup(t.group, new Date(), startHour);
  try { return normalizeDue(t.due_at); } catch { return null; }
}

const BUCKET_WORDS = {
  overdue: 'PO TERMÍNU', past: 'hotovo dřív', today: 'dnes', week: 'tento týden', later: 'později', none: 'bez termínu',
};

/** One line of the task list as Kacey reads it (app_read, the tools' answers). */
export function describeTask(t, tags) {
  const when = t.due_at
    ? `${t.due_at} (${dueLabel(t.due_at)}${t.duration ? `, ${t.duration} min` : ''}) — ${BUCKET_WORDS[bucketOf(t)]}`
    : BUCKET_WORDS.none;
  const tag = tagById(tags, t.tag);
  return `- [${t.done ? 'x' : ' '}] (${t.id}) [${tag ? tag.name : 'bez štítku'}] ${t.label} — ${when}${t.meta ? ` · ${t.meta}` : ''}`;
}

export { applyListOp };

/* A fresh task id that is not in the list. 't' + Date.now() alone collides
   when two tasks are added in the same millisecond (Kacey adding two in one
   turn), and write() keeps only the first row with an id, so the second task
   was silently lost while Kacey said "Přidáno". */
export function newTaskId(list = [], at = Date.now()) {
  const taken = new Set(list.map((t) => String(t && t.id)));
  let id = 't' + at;
  for (let n = 2; taken.has(id); n++) id = 't' + at + '_' + n;
  return id;
}

export function createTaskStore({ db, kv, changed = () => {}, startHour = 4, now = () => new Date().toISOString() }) {
  const T = db.t('task');
  const S = db.t('suppress');

  const rev = () => Number(kv.get('rev', 0)) || 0;
  const setRev = (n) => { kv.set('rev', n); return n; };
  const bump = () => setRev(rev() + 1);

  function rows() {
    return db.all(`SELECT * FROM ${T} ORDER BY sort_order, created_at`);
  }
  function read() { return rows().map(taskFromRow); }

  function tags() { return tagsFrom({ taskTags: kv.get('tags', null) }); }
  function checklists() {
    const v = kv.get('checklists', {});
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }

  /**
   * Replace the task list (the browser's save, Kacey's tools).
   * `baseRev` is the revision the caller's list came from; a stale one throws
   * ConflictError and writes nothing. Server-side callers pass nothing.
   * Returns the new revision.
   */
  function write(list, { baseRev, origin = null } = {}) {
    const stamp = now();
    let out;
    db.transaction(() => {
      const r = rev();
      if (baseRev !== undefined && baseRev !== null && Number(baseRev) !== r) throw new ConflictError(r);

      const before = new Map(db.all(`SELECT task_id, ${GEN.join(', ')} FROM ${T}`).map((x) => [x.task_id, x]));
      const incoming = Array.isArray(list) ? list : [];

      db.run(`DELETE FROM ${T}`);
      const insert = db.prepare(
        `INSERT INTO ${T}
           (task_id, label, meta, done, due_at, duration_min, sensitivity, sort_order, created_at, updated_at,
            origin, rule_id, source_key, reason, note, proposal, tag)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const kept = new Set();
      incoming.forEach((t, i) => {
        if (!t || typeof t !== 'object') return;
        const id = String(t.id || ('t' + Date.now() + i));
        if (kept.has(id)) return;              // a duplicated id would abort the whole write
        kept.add(id);
        const dueAt = taskDue(t, startHour);
        const timed = !!(parseDue(dueAt) || {}).time;
        const minutes = Math.round(Number(t.duration));
        const gen = before.get(id) || {};
        insert.run(
          id,
          String(t.label || ''),
          String(t.meta || ''),
          t.done ? 1 : 0,
          dueAt,
          timed && minutes >= 5 ? Math.min(minutes, 1440) : null,
          t.sensitivity === 'local_only' ? 'local_only' : 'cloud_safe',
          i,
          String(t.created || stamp),
          stamp,
          gen.origin || 'user',
          gen.rule_id || null,
          gen.source_key || null,
          gen.reason || null,
          gen.note || null,
          gen.proposal || null,
          // Unlike the generation columns, the tag is the owner's to change.
          t.tag ? String(t.tag) : null,
        );
      });

      const suppress = db.prepare(`INSERT OR IGNORE INTO ${S} (source_key, reason, created_at) VALUES (?, 'deleted', ?)`);
      for (const [id, row] of before) {
        if (row.source_key && !kept.has(id)) suppress.run(row.source_key, stamp);
      }
      out = setRev(r + 1);
    });
    changed('tasks', { origin, rev: out });
    return out;
  }

  /** The tasks' own lists, cleaned whoever sends them (shared/tasklist.js). */
  function setChecklists(value, { origin = null } = {}) {
    const next = normalizeTaskLists(value);
    kv.set('checklists', next);
    changed('checklists', { origin });
    return next;
  }

  /** The owner's tags, cleaned (tasktags.normalizeTags). */
  function setTags(list, { origin = null } = {}) {
    const next = normalizeTags(Array.isArray(list) ? list : []);
    kv.set('tags', next);
    changed('tags', { origin });
    return next;
  }

  /* ---- conveniences over write() (tasks.v1) -------------------------------- */

  function get(id) { return read().find((t) => t.id === String(id)) || null; }

  function add(task, { baseRev, origin } = {}) {
    const text = String(task?.label || '').trim();
    if (!text) throw new Error('Prázdný úkol.');
    const list = read();
    const t = {
      id: task.id ? String(task.id) : newTaskId(list),
      label: text,
      meta: task.meta || '',
      done: !!task.done,
      due_at: task.due_at ?? null,
      tag: task.tag !== undefined ? task.tag : guessTag(text, tags()),
      ...(task.duration ? { duration: task.duration } : {}),
      ...(task.sensitivity ? { sensitivity: task.sensitivity } : {}),
    };
    write(list.concat([t]), { baseRev, origin });
    return get(t.id);
  }

  function update(id, patch = {}, { baseRev, origin } = {}) {
    const list = read();
    if (!list.some((t) => t.id === String(id))) return null;
    const allowed = ['label', 'meta', 'done', 'due_at', 'duration', 'tag', 'sensitivity'];
    const next = list.map((t) => {
      if (t.id !== String(id)) return t;
      const n = { ...t };
      for (const k of allowed) if (k in patch) n[k] = patch[k];
      return n;
    });
    write(next, { baseRev, origin });
    return get(id);
  }

  function remove(id, { baseRev, origin } = {}) {
    const list = read();
    if (!list.some((t) => t.id === String(id))) return false;
    write(list.filter((t) => t.id !== String(id)), { baseRev, origin });
    return true;
  }

  /* ---- generated tasks (the night routine, docs/DREAM.md §9) ----------------
     The only writer of the generation columns. Every change bumps the
     revision, so a page holding an older list is refused rather than allowed
     to delete these. */

  const generator = {
    existingKeys: () => db.all(`SELECT source_key FROM ${T} WHERE source_key IS NOT NULL`).map((r) => r.source_key),
    suppressedKeys: () => db.all(`SELECT source_key FROM ${S}`).map((r) => r.source_key),

    /** { task_id, label, meta?, due_at?, duration_min?, sensitivity?, origin ('rule'|'dream'), rule_id?, source_key?, reason?, note?, checklist?: [labels], proposal?: { decided_at, about_start, about_event } } */
    insert(t) {
      const stamp = now();
      if (!t || !t.task_id || !t.label) throw new Error('generator.insert: task_id a label jsou povinné');
      const origin = t.origin === 'dream' ? 'dream' : 'rule';
      db.transaction(() => {
        const order = db.get(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ${T}`).n;
        db.run(
          `INSERT INTO ${T}
             (task_id, label, meta, done, due_at, duration_min, sensitivity, sort_order, created_at, updated_at,
              origin, rule_id, source_key, reason, note, proposal, tag)
           VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          String(t.task_id), String(t.label), t.meta || '', t.due_at || null,
          t.due_at && t.due_at.length > 10 && t.duration_min ? t.duration_min : null,
          t.sensitivity === 'local_only' ? 'local_only' : 'cloud_safe', order, stamp, stamp,
          origin, t.rule_id || null, t.source_key || null, t.reason || null, t.note || null,
          t.proposal ? JSON.stringify(t.proposal) : null,
          // A generated task is tagged like any other: by its text.
          guessTag(t.label + ' ' + (t.reason || ''), tags()),
        );
        if (Array.isArray(t.checklist) && t.checklist.length) {
          const all = checklists();
          all[t.task_id] = t.checklist.map((label, i) => ({ id: `c${Date.now()}${i}`, label: String(label), note: '', done: false }));
          kv.set('checklists', normalizeTaskLists(all));
        }
        bump();
      });
      changed('tasks', { origin: 'generator' });
      return get(t.task_id);
    },

    /** Raw rows (task_id, label, due_at, done, source_key, note, …) of one origin. */
    list({ origin = 'rule', undoneOnly = true } = {}) {
      return db.all(`SELECT * FROM ${T} WHERE origin = ? ${undoneOnly ? 'AND done = 0' : ''}`, origin);
    },

    /** Withdraw a generated task (its source is gone). No suppress entry: if the source comes back, so may the task. */
    withdraw(taskId) {
      db.transaction(() => {
        db.run(`DELETE FROM ${T} WHERE task_id = ?`, String(taskId));
        const all = checklists();
        if (all[taskId]) { delete all[taskId]; kv.set('checklists', all); }
        bump();
      });
      changed('tasks', { origin: 'generator' });
    },

    move(taskId, dueAt) {
      db.transaction(() => {
        db.run(`UPDATE ${T} SET due_at = ?, updated_at = ? WHERE task_id = ?`, dueAt, now(), String(taskId));
        bump();
      });
      changed('tasks', { origin: 'generator' });
    },

    setNote(sourceKey, note) {
      db.transaction(() => {
        db.run(`UPDATE ${T} SET note = ?, updated_at = ? WHERE source_key = ?`, note || null, now(), String(sourceKey));
        bump();
      });
      changed('tasks', { origin: 'generator' });
    },

    /** 'deleted' | 'merged' */
    suppress(sourceKey, reason = 'deleted') {
      db.run(`INSERT OR IGNORE INTO ${S} (source_key, reason, created_at) VALUES (?, ?, ?)`,
        String(sourceKey), reason === 'merged' ? 'merged' : 'deleted', now());
    },

    bySourceKey(sourceKey) {
      return db.get(`SELECT * FROM ${T} WHERE source_key = ?`, String(sourceKey)) || null;
    },
  };

  /** The TASKS part of app_read: ŠTÍTKY (with the owner's descriptions) and every task with its list. */
  function describeText() {
    const g = tags();
    const parts = [];
    parts.push(g.some((x) => x.hint)
      ? 'ŠTÍTKY (za pomlčkou pánův popisek, co pod štítek patří — drž se ho):\n' +
        g.map((x) => `- ${x.name}${x.hint ? ` — ${x.hint}` : ''}`).join('\n')
      : 'ŠTÍTKY: ' + (g.map((x) => x.name).join(' · ') || '(žádné — úkoly budou bez štítku)'));
    const lists = checklists();
    const list = read();
    parts.push('TASKS:\n' + (list.length
      ? list.map((t) => describeTask(t, g) +
          (lists[t.id] && lists[t.id].length ? '\n    ' + describeList(lists[t.id]) : '')).join('\n')
      : '(žádné)'));
    return parts.join('\n\n');
  }

  return {
    read, rev, bump, write, get, add, update, remove,
    checklists, setChecklists, tags, setTags,
    generator, describeText,
    count: () => db.get(`SELECT COUNT(*) AS n FROM ${T}`).n,
  };
}

/** A task's own list as Kacey reads it: "seznam 1 z 2 hotovo: [x] (c1) Boty · [ ] (c2) Ručník". */
export function describeList(items) {
  const list = items || [];
  return `seznam ${progressText(list)}` +
    (list.length ? ': ' + list.map((i) => `[${i.done ? 'x' : ' '}] (${i.id}) ${i.label}`).join(' · ') : '');
}
