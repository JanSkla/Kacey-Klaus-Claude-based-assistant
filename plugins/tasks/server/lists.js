/* The SQL of the tasks' own lists (p_tasks_checklist, _checklist_item) and the
   owner's tags (p_tasks_tag). store.js decides what may be stored; the values
   here are already normalized. `db` is ctx.db-shaped. */

/** { taskId: [{ id, label, note, done }] } */
export function readLists(db) {
  const out = {};
  for (const r of db.all(`SELECT task_id FROM ${db.t('checklist')} ORDER BY sort_order, rowid`)) out[r.task_id] = [];
  for (const r of db.all(`SELECT * FROM ${db.t('checklist_item')} ORDER BY task_id, sort_order`)) {
    if (out[r.task_id]) out[r.task_id].push({ id: r.item_id, label: r.label, note: r.note, done: !!r.done });
  }
  return out;
}

export function deleteList(db, taskId) {
  db.run(`DELETE FROM ${db.t('checklist_item')} WHERE task_id = ?`, String(taskId));
  db.run(`DELETE FROM ${db.t('checklist')} WHERE task_id = ?`, String(taskId));
}

export function saveList(db, taskId, items, order) {
  deleteList(db, taskId);
  db.run(`INSERT INTO ${db.t('checklist')} (task_id, sort_order) VALUES (?, ?)`, String(taskId), order);
  const ins = db.prepare(`INSERT INTO ${db.t('checklist_item')} (task_id, item_id, label, note, done, sort_order) VALUES (?, ?, ?, ?, ?, ?)`);
  items.forEach((i, n) => ins.run(String(taskId), i.id, i.label, i.note, i.done ? 1 : 0, n));
}

/** All of them at once, the way the page saves them. */
export function saveLists(db, all) {
  db.transaction(() => {
    db.run(`DELETE FROM ${db.t('checklist_item')}`);
    db.run(`DELETE FROM ${db.t('checklist')}`);
    Object.keys(all).forEach((id, n) => saveList(db, id, all[id], n));
  });
}

/** [{ id, name, hint? }] */
export function readTags(db) {
  return db.all(`SELECT * FROM ${db.t('tag')} ORDER BY sort_order`)
    .map((r) => (r.hint ? { id: r.tag_id, name: r.name, hint: r.hint } : { id: r.tag_id, name: r.name }));
}

export function saveTags(db, tags) {
  db.transaction(() => {
    db.run(`DELETE FROM ${db.t('tag')}`);
    const ins = db.prepare(`INSERT INTO ${db.t('tag')} (tag_id, name, hint, sort_order) VALUES (?, ?, ?, ?)`);
    tags.forEach((g, n) => ins.run(g.id, g.name, g.hint || '', n));
  });
}
