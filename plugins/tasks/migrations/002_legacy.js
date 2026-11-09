/* Kacey 1 -> Kacey 2: the tasks out of klaus.db (read-only handle).

   kacey_task             -> p_tasks_task (any of its historical shapes: before
                             due dates (task_group), before the night columns,
                             before tags — filled in the way db.js migrated them)
   kacey_proposal         -> p_tasks_task.proposal (decided_at, about_start,
                             about_event of the proposal that became the task;
                             Kacey 1 joined it at read time)
   kacey_dream_suppress   -> p_tasks_suppress
   kacey_kv 'tasks.rev'   -> kv 'rev'   (so a page loaded before the cutover
                             still saves without a needless 409)
   kacey_kv 'checklists'  -> kv 'checklists'
   kacey_kv 'settings'.taskTags -> kv 'tags'

   Idempotent: rows already there win (INSERT OR IGNORE), kv keys already set
   are left alone. */

import { normalizeTaskLists } from '../shared/tasklist.js';
import { due, tasktags } from '../server/corelib.js';

function parseJson(text) { try { return JSON.parse(text); } catch { return null; } }

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const has = (name) => !!legacy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
  const T = ctx.db.t('task');
  const S = ctx.db.t('suppress');
  const startHour = ctx.config?.LOGICAL_DAY_START_HOUR ?? 4;

  if (has('kacey_task')) {
    const cols = new Set(legacy.prepare('PRAGMA table_info(kacey_task)').all().map((c) => c.name));
    const proposals = new Map();
    if (has('kacey_proposal')) {
      const pcols = new Set(legacy.prepare('PRAGMA table_info(kacey_proposal)').all().map((c) => c.name));
      if (pcols.has('final_task_id')) {
        for (const p of legacy.prepare('SELECT * FROM kacey_proposal WHERE final_task_id IS NOT NULL').all()) {
          if (p.decided_at) proposals.set(p.final_task_id, { decided_at: p.decided_at, about_start: p.about_start || null, about_event: p.about_event || null });
        }
      }
    }
    const ins = ctx.db.prepare(
      `INSERT OR IGNORE INTO ${T}
         (task_id, label, meta, done, due_at, duration_min, sensitivity, sort_order, created_at, updated_at,
          origin, rule_id, source_key, reason, note, proposal, tag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const seenKeys = new Set();
    for (const r of legacy.prepare('SELECT * FROM kacey_task ORDER BY sort_order, created_at').all()) {
      let dueAt = null;
      try { dueAt = due.normalizeDue(r.due_at); } catch { dueAt = null; }
      if (!dueAt && cols.has('task_group') && r.task_group) dueAt = due.dueFromGroup(r.task_group, new Date(), startHour);
      const timed = !!(due.parseDue(dueAt) || {}).time;
      const minutes = Number(r.duration_min);
      const origin = ['user', 'rule', 'dream'].includes(r.origin) ? r.origin : 'user';
      let key = cols.has('source_key') && r.source_key ? String(r.source_key) : null;
      if (key && seenKeys.has(key)) key = null;       // the unique index: one task per occurrence
      if (key) seenKeys.add(key);
      const tag = cols.has('tag') ? (r.tag || null) : tasktags.guessTag(r.label, tasktags.DEFAULT_TAGS);
      const proposal = proposals.get(r.task_id);
      ins.run(
        String(r.task_id), String(r.label ?? ''), String(r.meta ?? ''), r.done ? 1 : 0, dueAt,
        timed && minutes >= 5 && minutes <= 1440 ? minutes : null,
        r.sensitivity === 'local_only' ? 'local_only' : 'cloud_safe',
        Number(r.sort_order) || 0, String(r.created_at || new Date().toISOString()), String(r.updated_at || r.created_at || new Date().toISOString()),
        origin, r.rule_id || null, key, r.reason || null, r.note || null,
        proposal ? JSON.stringify(proposal) : null, tag,
      );
    }
  }

  if (has('kacey_dream_suppress')) {
    const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${S} (source_key, reason, created_at) VALUES (?, ?, ?)`);
    for (const r of legacy.prepare('SELECT source_key, reason, created_at FROM kacey_dream_suppress').all()) {
      ins.run(String(r.source_key), r.reason === 'merged' ? 'merged' : 'deleted', String(r.created_at || new Date().toISOString()));
    }
  }

  if (has('kacey_kv')) {
    const kv = (key) => {
      const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
      return row ? parseJson(row.value) : null;
    };
    const unset = (key) => ctx.kv.get(key, null) === null;
    const rev = Number(kv('tasks.rev'));
    if (unset('rev') && Number.isFinite(rev) && rev > 0) ctx.kv.set('rev', rev);
    const lists = kv('checklists');
    if (unset('checklists') && lists && typeof lists === 'object') ctx.kv.set('checklists', normalizeTaskLists(lists));
    const settings = kv('settings');
    if (unset('tags') && settings && Array.isArray(settings.taskTags)) ctx.kv.set('tags', tasktags.normalizeTags(settings.taskTags));
  }
}
