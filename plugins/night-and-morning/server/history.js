/* What the past nights and mornings looked like: p_night_and_morning_morning_day
   with _morning_item, and _night_log. `db` is ctx.db-shaped. */

const DAY = ['brief_secs', 'brief_trigger', 'delivered', 'why', 'end_reason', 'started_at', 'completed_at', 'minutes'];
const NIGHT = ['winding_at', 'asleep_at', 'cancelled_at', 'cancelled_by', 'sunrise_at'];

export function createHistory(db) {
  const D = db.t('morning_day'), I = db.t('morning_item'), N = db.t('night_log');

  /** One finished morning (morningplan.js historyEntry); `keep` = how many days stay. */
  function saveMorning(date, e, keep = null) {
    db.transaction(() => {
      db.run(`DELETE FROM ${I} WHERE logical_date = ?`, date);
      db.run(`DELETE FROM ${D} WHERE logical_date = ?`, date);
      db.run(`INSERT INTO ${D} (logical_date, total, ${DAY.join(', ')}) VALUES (?, ?, ${DAY.map(() => '?').join(', ')})`,
        date, Number(e.total) || 0, ...DAY.map((c) => (typeof e[c] === 'boolean' ? Number(e[c]) : e[c] ?? null)));
      const labels = e.labels || {};
      const done = Array.isArray(e.done) ? e.done : [];
      const ins = db.prepare(`INSERT INTO ${I} (logical_date, item_key, label, done, sort_order) VALUES (?, ?, ?, ?, ?)`);
      [...new Set([...Object.keys(labels), ...done])].forEach((key, n) => ins.run(date, key, labels[key] ?? null, done.includes(key) ? 1 : 0, n));
      if (keep) {
        const old = db.all(`SELECT logical_date FROM ${D} ORDER BY logical_date DESC LIMIT -1 OFFSET ?`, keep);
        for (const r of old) {
          db.run(`DELETE FROM ${I} WHERE logical_date = ?`, r.logical_date);
          db.run(`DELETE FROM ${D} WHERE logical_date = ?`, r.logical_date);
        }
      }
    });
  }

  /** { date: entry }, oldest first. */
  function mornings() {
    const out = {};
    for (const r of db.all(`SELECT * FROM ${D} ORDER BY logical_date`)) {
      out[r.logical_date] = { done: [], total: r.total, labels: {}, ...Object.fromEntries(DAY.map((c) => [c, r[c]])), delivered: r.delivered === null ? null : !!r.delivered };
    }
    for (const i of db.all(`SELECT * FROM ${I} ORDER BY logical_date, sort_order`)) {
      const e = out[i.logical_date];
      if (!e) continue;
      if (i.label !== null) e.labels[i.item_key] = i.label;
      if (i.done) e.done.push(i.item_key);
    }
    return out;
  }

  /** Change some of a night's times; the others stay. */
  function logNight(date, patch, keep = null) {
    const cols = NIGHT.filter((c) => c in patch);
    db.transaction(() => {
      db.run(`INSERT OR IGNORE INTO ${N} (logical_date) VALUES (?)`, date);
      if (cols.length) db.run(`UPDATE ${N} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE logical_date = ?`, ...cols.map((c) => patch[c] ?? null), date);
      if (keep) db.run(`DELETE FROM ${N} WHERE logical_date NOT IN (SELECT logical_date FROM ${N} ORDER BY logical_date DESC LIMIT ?)`, keep);
    });
  }

  /** {} for a night nothing is known about. */
  function nightLog(date) {
    const r = db.get(`SELECT * FROM ${N} WHERE logical_date = ?`, date);
    return r ? Object.fromEntries(NIGHT.map((c) => [c, r[c]])) : {};
  }

  return { saveMorning, mornings, logNight, nightLog };
}
