/* kv 'morning.history' and 'night.log' -> the tables of 003. The kv texts stay
   where they are, unread: the version before this one can still be started on
   this database (docs/redesign/MIGRATION.md says when they go). */

import { createHistory } from '../server/history.js';

export async function up(ctx) {
  const history = createHistory(ctx.db);
  for (const [date, entry] of Object.entries(ctx.kv.get('morning.history', null) || {})) if (entry) history.saveMorning(date, entry);
  for (const [date, entry] of Object.entries(ctx.kv.get('night.log', null) || {})) if (entry) history.logNight(date, entry);
}
