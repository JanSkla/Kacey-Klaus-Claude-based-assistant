/* kv 'checklists' and 'tags' -> the tables of 003. The kv texts stay where they
   are, unread: the version before this one can still be started on this
   database (docs/redesign/MIGRATION.md says when they go). */

import { saveLists, saveTags } from '../server/lists.js';
import { normalizeTaskLists } from '../shared/tasklist.js';
import { tasktags } from '../server/corelib.js';

export async function up(ctx) {
  const lists = ctx.kv.get('checklists', null);
  if (lists && typeof lists === 'object') saveLists(ctx.db, normalizeTaskLists(lists));
  const tags = ctx.kv.get('tags', null);
  if (Array.isArray(tags)) saveTags(ctx.db, tasktags.normalizeTags(tags));
}
