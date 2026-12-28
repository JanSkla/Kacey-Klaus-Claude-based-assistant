/**
 * night-and-morning — the night routine's storage (Kacey 1 nightstore.js).
 *
 * The SQL behind the rules (p_night_and_morning_ruleset / _rule), the night
 * runs (_dream_run) and the proposals (_proposal); the kv the night keeps
 * (brief draft, …); and the read-only views the rules and the night run look
 * at, reached through the other plugins' services:
 *   - the calendar: calendar.v1 range() (the calendar plugin reads
 *     klaus_memory's calendar_event, read-only), filtered by the Controller's
 *     calendar switches (settings.sources, cal_<source>);
 *   - the routine: routine.v1 read() (the default week + its overrides);
 *   - the tasks the rules made: tasks.v1 `generator`, the only writer of the
 *     generation columns and of the suppress list.
 * server/rules.js decides what a rule means; this only stores and loads.
 *
 *   createNightStore({ db, kv, log, services }) where services is
 *   { tasks(), calendar(), routine(), sources() } — each returns the live
 *   service (or value), or null when the provider is off.
 */

import { randomBytes } from 'node:crypto';

import { createHistory } from './history.js';
import { RuleSchema, explainIssues, previewRules, normalizeText } from './rules.js';

const newId = (prefix) => prefix + randomBytes(6).toString('hex');
const now = () => new Date().toISOString();

function parseJson(text) { try { return JSON.parse(text); } catch { return null; } }

export const MAX_AUTO_ATTEMPTS = 2;

/* The starter rules, seeded once (kv `rules.seeded`), so deleting a starter keeps it deleted. */
export const STARTER_RULES = [
  {
    name: 'Posilovna',
    trigger: { sources: ['calendar', 'routine'], calendar_match: ['posilovna', 'gym', 'fitko'], routine_category: 'gym' },
    timing: { anchor: 'evening_before', at: '20:00' },
    task: { label: 'Sbalit tašku na posilovnu' },
  },
  {
    name: 'Běh ráno',
    trigger: {
      sources: ['calendar', 'routine'], calendar_match: ['běh', 'run', 'běhat'],
      routine_category: 'gym', routine_note_match: ['běh'], starts_before: '10:00',
    },
    timing: { anchor: 'evening_before', at: '20:30' },
    task: { label: 'Připravit věci na běh' },
  },
];

/* The calendar switches (the core setting `sources`, Nastavení → Zdroje dat)
   are keyed cal_<source without accents>; a calendar switched off there is
   invisible to the rules too. */
export function calendarAllowed(source, sources) {
  const key = 'cal_' + normalizeText(source).replace(/[^a-z0-9]/g, '');
  return !(sources && sources[key] === false);
}

function normalizeDueSafe(v) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(v || '').trim());
  if (!m) throw new Error(`termín musí být YYYY-MM-DD nebo YYYY-MM-DDTHH:MM, ne "${v}"`);
  return m[2] ? `${m[1]}T${m[2]}:${m[3]}` : m[1];
}

const EMPTY_WEEK = () => ({ grid: {}, notes: {}, info: {}, wake: 420, sleep: 1350, overrides: [] });

export function createNightStore({ db, kv, log = () => {}, services = {} }) {
  const T = {
    ruleset: db.t('ruleset'), rule: db.t('rule'), run: db.t('dream_run'), proposal: db.t('proposal'),
  };
  const svc = (name) => { try { return services[name] ? services[name]() : null; } catch { return null; } };
  const tasks = () => svc('tasks');
  const generator = () => tasks()?.generator ?? null;
  const transact = (fn) => db.transaction(fn);

  /* ---- rulesets and rules --------------------------------------------------- */

  function ruleFromRow(r) {
    const raw = { name: r.name, enabled: !!r.enabled, trigger: parseJson(r.trigger), timing: parseJson(r.timing), task: parseJson(r.task) };
    const parsed = RuleSchema.safeParse(raw);
    return {
      id: r.rule_id,
      ruleset_id: r.ruleset_id,
      sort_order: r.sort_order,
      ...raw,
      ...(parsed.success ? {} : { invalid: explainIssues(parsed.error) }),
      updated_at: r.updated_at,
    };
  }

  /** Every ruleset with its rules, in order. Invalid rules are listed with `invalid`. */
  function listRulesets() {
    const sets = db.all(`SELECT * FROM ${T.ruleset} ORDER BY sort_order, created_at`);
    const rules = db.all(`SELECT * FROM ${T.rule} ORDER BY sort_order, created_at`).map(ruleFromRow);
    return sets.map((s) => ({
      id: s.ruleset_id,
      name: s.name,
      description: s.description,
      enabled: !!s.enabled,
      sort_order: s.sort_order,
      rules: rules.filter((r) => r.ruleset_id === s.ruleset_id),
    }));
  }

  function getRule(id) {
    const r = db.get(`SELECT * FROM ${T.rule} WHERE rule_id = ?`, String(id));
    return r ? ruleFromRow(r) : null;
  }

  function getRuleset(id) { return listRulesets().find((s) => s.id === id) || null; }

  /** The rules that run: enabled, in an enabled ruleset, and valid. */
  function activeRules() {
    const out = [], invalid = [];
    for (const set of listRulesets()) {
      if (!set.enabled) continue;
      for (const r of set.rules) {
        if (!r.enabled) continue;
        if (r.invalid) { invalid.push({ id: r.id, name: r.name, why: r.invalid }); continue; }
        out.push(r);
      }
    }
    return { rules: out, invalid };
  }

  function upsertRuleset({ id, name, description, enabled, sort_order } = {}) {
    const stamp = now();
    const existing = id ? db.get(`SELECT * FROM ${T.ruleset} WHERE ruleset_id = ?`, String(id)) : null;
    if (id && !existing) throw new Error(`sada pravidel "${id}" neexistuje`);
    if (existing) {
      db.run(`UPDATE ${T.ruleset} SET name = ?, description = ?, enabled = ?, sort_order = ?, updated_at = ? WHERE ruleset_id = ?`,
        name !== undefined ? String(name).trim() || existing.name : existing.name,
        description !== undefined ? String(description) : existing.description,
        enabled !== undefined ? (enabled ? 1 : 0) : existing.enabled,
        sort_order !== undefined ? Number(sort_order) || 0 : existing.sort_order,
        stamp, existing.ruleset_id);
      return getRuleset(existing.ruleset_id);
    }
    const label = String(name || '').trim();
    if (!label) throw new Error('sada pravidel potřebuje název');
    const rid = newId('rs_');
    const order = sort_order !== undefined ? Number(sort_order) || 0
      : db.get(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ${T.ruleset}`).n;
    db.run(`INSERT INTO ${T.ruleset} (ruleset_id, name, description, enabled, sort_order, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`, rid, label, String(description || ''), enabled === false ? 0 : 1, order, stamp, stamp);
    return getRuleset(rid);
  }

  function deleteRuleset(id) {
    const before = getRuleset(String(id));
    if (!before) throw new Error(`sada pravidel "${id}" neexistuje`);
    transact(() => {
      // Its rules go with it (explicitly: the FK cascade needs foreign_keys on).
      db.run(`DELETE FROM ${T.rule} WHERE ruleset_id = ?`, before.id);
      db.run(`DELETE FROM ${T.ruleset} WHERE ruleset_id = ?`, before.id);
    });
    return before;
  }

  /** The ruleset new rules go into when none is named: the first one, or a new "Moje pravidla". */
  function defaultRulesetId() {
    const first = db.get(`SELECT ruleset_id FROM ${T.ruleset} ORDER BY sort_order, created_at LIMIT 1`);
    return first ? first.ruleset_id : upsertRuleset({ name: 'Moje pravidla' }).id;
  }

  /**
   * Create or change a rule. `patch` may be partial for an existing rule; the
   * merged result is validated by the shared zod schema before anything is
   * written. Returns { rule, before } — `before` is null for a new rule.
   */
  function upsertRule(patch = {}) {
    const existing = patch.id ? getRule(patch.id) : null;
    if (patch.id && !existing) throw new Error(`pravidlo "${patch.id}" neexistuje`);

    const merged = {
      name: patch.name !== undefined ? patch.name : existing?.name,
      enabled: patch.enabled !== undefined ? !!patch.enabled : existing ? existing.enabled : true,
      trigger: patch.trigger !== undefined ? patch.trigger : existing?.trigger,
      timing: patch.timing !== undefined ? patch.timing : existing?.timing,
      task: patch.task !== undefined ? patch.task : existing?.task,
    };
    const parsed = RuleSchema.safeParse(merged);
    if (!parsed.success) throw new Error(explainIssues(parsed.error));
    const rule = parsed.data;

    const rulesetId = patch.ruleset_id || existing?.ruleset_id || defaultRulesetId();
    if (!db.get(`SELECT 1 AS x FROM ${T.ruleset} WHERE ruleset_id = ?`, rulesetId)) {
      throw new Error(`sada pravidel "${rulesetId}" neexistuje`);
    }
    const stamp = now();
    if (existing) {
      db.run(`UPDATE ${T.rule} SET ruleset_id = ?, name = ?, enabled = ?, sort_order = ?, trigger = ?, timing = ?, task = ?, updated_at = ?
              WHERE rule_id = ?`,
        rulesetId, rule.name, rule.enabled === false ? 0 : 1,
        patch.sort_order !== undefined ? Number(patch.sort_order) || 0 : existing.sort_order,
        JSON.stringify(rule.trigger), JSON.stringify(rule.timing), JSON.stringify(rule.task), stamp, existing.id);
      return { rule: getRule(existing.id), before: existing };
    }
    const id = newId('rl_');
    const order = patch.sort_order !== undefined ? Number(patch.sort_order) || 0
      : db.get(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ${T.rule} WHERE ruleset_id = ?`, rulesetId).n;
    db.run(`INSERT INTO ${T.rule} (rule_id, ruleset_id, name, enabled, sort_order, trigger, timing, task, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, rulesetId, rule.name, rule.enabled === false ? 0 : 1, order,
      JSON.stringify(rule.trigger), JSON.stringify(rule.timing), JSON.stringify(rule.task), stamp, stamp);
    return { rule: getRule(id), before: null };
  }

  function deleteRule(id) {
    const before = getRule(id);
    if (!before) throw new Error(`pravidlo "${id}" neexistuje`);
    db.run(`DELETE FROM ${T.rule} WHERE rule_id = ?`, before.id);
    return before;
  }

  function seedStarterRules() {
    if (kv.get('rules.seeded', false)) return false;
    transact(() => {
      const set = upsertRuleset({ name: 'Základní', description: 'Pravidla, se kterými Kacey začínala.' });
      for (const r of STARTER_RULES) upsertRule({ ...r, ruleset_id: set.id });
      kv.set('rules.seeded', true);
    });
    log('výchozí pravidla založena (Posilovna, Běh ráno)');
    return true;
  }

  /* ---- tasks the rules have made (tasks.v1 generator) -------------------------- */

  const suppressedKeys = () => new Set(generator()?.suppressedKeys() ?? []);
  const existingKeys = () => new Set(generator()?.existingKeys() ?? []);
  /** Insert one generated task and its checklist. */
  const insertGeneratedTask = (t) => generator()?.insert(t);
  const generatedTasks = ({ origin = 'rule', undoneOnly = true } = {}) => generator()?.list({ origin, undoneOnly }) ?? [];
  /** Withdraw a generated task (its source is gone). No suppress entry: if the source comes back, so may the task. */
  const withdrawTask = (taskId) => generator()?.withdraw(taskId);
  const moveTask = (taskId, dueAt) => generator()?.move(taskId, dueAt);
  const setTaskNote = (sourceKey, note) => generator()?.setNote(sourceKey, note);
  const suppress = (sourceKey, reason) => generator()?.suppress(sourceKey, reason);
  const taskBySourceKey = (sourceKey) => generator()?.bySourceKey(sourceKey) ?? null;
  /** The tasks' revision moved: a page holding an older list is refused (409). */
  const bumpTasksRev = () => tasks()?.bump() ?? 0;
  /** The task list (tasks.v1 list()), [] when the plugin is off. */
  const taskList = () => { try { return tasks()?.list() ?? []; } catch { return []; } };

  /* ---- the calendar, read-only (calendar.v1) -------------------------------------- */

  /**
   * Calendar events touching [from, to), filtered by the Controller's
   * calendar switches. Throws when the calendar cannot be read (the run then
   * records the reason); without the calendar plugin there are no events.
   */
  function readCalendar(from, to, { sources } = {}) {
    const cal = svc('calendar');
    if (!cal) return [];
    let rows;
    try {
      rows = cal.range(from, to) || [];
    } catch (err) {
      throw new Error(`kalendář nelze otevřít: ${err.message}`);
    }
    const sw = sources === undefined ? svc('sources') : sources;
    return rows.filter((r) => calendarAllowed(r.source, sw));
  }

  /** The routine document the rules read (routine-day.js dayOf): the default week + overrides. */
  function routineDoc() {
    try { return svc('routine')?.read() ?? EMPTY_WEEK(); } catch { return EMPTY_WEEK(); }
  }

  /**
   * The preview over a window, with everything it needs loaded: the calendar,
   * the routine, which keys exist and which are suppressed. `rules` defaults to
   * the active ones; pass a draft to preview a rule before saving it.
   */
  function previewWindow({ from, to, now: at = new Date(), rules, withSkipped = false } = {}) {
    const list = rules || activeRules().rules;
    /* Events from a day before the window to a day after: an event's first
       logical day decides, and a due can sit up to a day before its event. */
    const events = readCalendar(new Date(from.getTime() - 86400000), new Date(to.getTime() + 2 * 86400000));
    return previewRules({
      rules: list, events, routine: routineDoc(), from, to, now: at,
      existingKeys: existingKeys(), suppressedKeys: suppressedKeys(), withSkipped,
    });
  }

  /* ---- the run record ---------------------------------------------------------------
     docs/DREAM.md §10. Starting is one BEGIN IMMEDIATE transaction, so two
     triggers racing for the same date cannot both win. */

  function runFromRow(r) { return r ? { ...r, report: parseJson(r.report) || {} } : null; }

  function getRun(date) { return runFromRow(db.get(`SELECT * FROM ${T.run} WHERE logical_date = ?`, String(date))); }

  function recentRuns(limit = 10) {
    return db.all(`SELECT * FROM ${T.run} ORDER BY logical_date DESC LIMIT ?`, Math.max(1, Math.min(100, Number(limit) || 10))).map(runFromRow);
  }

  /** May an automatic trigger start a run for this date? No row, or a failed one with attempts left. */
  function canAutoStart(date) {
    const row = getRun(date);
    return !row || (row.status === 'failed' && row.attempts < MAX_AUTO_ATTEMPTS);
  }

  /**
   * Claim the date. Returns the run row when this caller now owns it, or null
   * (someone else is running it, it is done, or it has used its attempts).
   * `force` (a manual run) re-runs even a done date.
   */
  function claimRun(date, trigger, { force = false, now: at = new Date() } = {}) {
    return transact(() => {
      const row = db.get(`SELECT * FROM ${T.run} WHERE logical_date = ?`, date);
      const stamp = at.toISOString();
      if (!row) {
        db.run(`INSERT INTO ${T.run} (logical_date, status, trigger, attempts, started_at, report)
                VALUES (?, 'running', ?, 1, ?, '{}')`, date, trigger, stamp);
      } else {
        if (row.status === 'running') return null;
        const manual = trigger === 'manual';
        if (row.status === 'done' && !(manual && force)) return null;
        if (row.status === 'failed' && !manual && row.attempts >= MAX_AUTO_ATTEMPTS) return null;
        /* The attempt before this one is kept in the report (`attempts_log`), so
           the Brief view's night timeline can draw a failed run and its backup. */
        const prev = parseJson(row.report) || {};
        const logged = (prev.attempts_log || []).concat([{
          trigger: row.trigger, started_at: row.started_at, finished_at: row.finished_at, status: row.status,
          error: prev.error || prev.reasoning?.error || (prev.reset === 'stuck' ? 'stuck' : null),
        }]).slice(-6);
        db.run(`UPDATE ${T.run} SET status = 'running', trigger = ?, attempts = attempts + 1,
                started_at = ?, finished_at = NULL, report = ? WHERE logical_date = ?`,
          trigger, stamp, JSON.stringify({ attempts_log: logged }), date);
      }
      return runFromRow(db.get(`SELECT * FROM ${T.run} WHERE logical_date = ?`, date));
    });
  }

  function finishRun(date, status, report) {
    // Earlier attempts stay with the report (see claimRun).
    const logged = (getRun(date)?.report || {}).attempts_log;
    const full = { ...(report || {}), ...(logged ? { attempts_log: logged } : {}) };
    db.run(`UPDATE ${T.run} SET status = ?, finished_at = ?, report = ? WHERE logical_date = ?`, status, now(), JSON.stringify(full), date);
    return getRun(date);
  }

  /** A run left `running` longer than `hours` (the process died mid-run) becomes failed and eligible again. */
  function resetStuckRuns(hours, at = new Date()) {
    const cutoff = new Date(at.getTime() - hours * 3600000).toISOString();
    const stuck = db.all(`SELECT * FROM ${T.run} WHERE status = 'running' AND started_at < ?`, cutoff);
    for (const r of stuck) {
      const report = { ...(parseJson(r.report) || {}), reset: 'stuck' };
      db.run(`UPDATE ${T.run} SET status = 'failed', finished_at = ?, report = ? WHERE logical_date = ?`,
        at.toISOString(), JSON.stringify(report), r.logical_date);
    }
    return stuck.map((r) => r.logical_date);
  }

  /* ---- proposals ------------------------------------------------------------------ */

  function insertProposals(date, list) {
    const stamp = now();
    const ins = db.prepare(`INSERT INTO ${T.proposal}
        (proposal_id, logical_date, label, due_at, reason, about_event, about_title, about_start, about_end, kind, confidence, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`);
    const ids = [];
    for (const p of list) {
      const id = newId('pr_');
      ins.run(id, date, p.label, p.due_at, p.reason || '', p.about_event, p.about_title || '', p.about_start || null, p.about_end || null,
        p.kind || '', Number(p.confidence) || 0, stamp);
      ids.push(id);
    }
    return ids;
  }

  function listProposals({ status, date, limit = 50 } = {}) {
    const where = [], args = [];
    if (status) { where.push('status = ?'); args.push(status); }
    if (date) { where.push('logical_date = ?'); args.push(date); }
    args.push(Math.max(1, Math.min(500, Number(limit) || 50)));
    return db.all(`SELECT * FROM ${T.proposal} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                   ORDER BY status = 'pending' DESC, confidence DESC, created_at DESC LIMIT ?`, ...args);
  }

  function getProposal(id) { return db.get(`SELECT * FROM ${T.proposal} WHERE proposal_id = ?`, String(id)) || null; }

  /** Proposals already made for these events, for the reasoning pass not to repeat itself. */
  function proposalsForEvents(eventIds) {
    if (!eventIds.length) return [];
    const marks = eventIds.map(() => '?').join(',');
    return db.all(`SELECT label, about_event, status FROM ${T.proposal} WHERE about_event IN (${marks})`, ...eventIds);
  }

  /** The last `limit` decided proposals — the learning loop's input (§13). */
  function recentDecisions(limit = 30) {
    return db.all(`SELECT proposal_id, label, kind, about_title, about_start, status, due_at, final_task_id, decided_at
                   FROM ${T.proposal} WHERE status IN ('accepted','rejected','edited')
                   ORDER BY decided_at DESC LIMIT ?`, limit);
  }

  function markExpired(ids, at = new Date()) {
    const upd = db.prepare(`UPDATE ${T.proposal} SET status = 'expired', decided_at = ? WHERE proposal_id = ? AND status = 'pending'`);
    for (const id of ids) upd.run(at.toISOString(), id);
  }

  /**
   * Accept, edit or reject one proposal. Accept and edit create a task with
   * origin 'dream' (tasks.v1 generator). Returns { proposal, task }.
   */
  function decideProposal(id, { action, label, due_at } = {}) {
    const p = getProposal(id);
    if (!p) throw new Error('návrh neexistuje');
    if (p.status !== 'pending') throw new Error(`návrh už je vyřízený (${p.status})`);
    if (!['accept', 'edit', 'reject'].includes(action)) throw new Error('akce musí být accept, edit nebo reject');
    const stamp = now();

    if (action === 'reject') {
      db.run(`UPDATE ${T.proposal} SET status = 'rejected', decided_at = ? WHERE proposal_id = ?`, stamp, p.proposal_id);
      return { proposal: getProposal(p.proposal_id), task: null };
    }

    let finalLabel = p.label, finalDue = p.due_at;
    if (action === 'edit') {
      if (label !== undefined) finalLabel = String(label).trim() || p.label;
      if (due_at !== undefined) finalDue = normalizeDueSafe(due_at);
    }
    if (!generator()) throw new Error('úkoly jsou vypnuté (plugin Úkoly) — návrh nejde přijmout');
    const taskId = 'tp_' + p.proposal_id.slice(3);
    transact(() => {
      db.run(`UPDATE ${T.proposal} SET status = ?, decided_at = ?, final_task_id = ?, label = ?, due_at = ? WHERE proposal_id = ?`,
        action === 'edit' ? 'edited' : 'accepted', stamp, taskId, finalLabel, finalDue, p.proposal_id);
      /* The task carries what Kacey 1 joined from the proposal at read time
         (Claude Design 5a: "Návrh přijatý ráno 07:12"). Inserted last: a
         failure throws and rolls the proposal back to pending. */
      insertGeneratedTask({
        task_id: taskId, label: finalLabel, meta: 'návrh od Kacey', due_at: finalDue,
        origin: 'dream', source_key: 'p:' + p.proposal_id, reason: p.reason,
        proposal: { decided_at: stamp, about_start: p.about_start || null, about_event: p.about_event || null },
      });
    });
    let task = null;
    try { task = tasks()?.get(taskId) || null; } catch { task = null; }
    return { proposal: getProposal(p.proposal_id), task };
  }

  /* ---- the brief draft ---------------------------------------------------------------- */

  const briefDraft = () => kv.get('brief.draft', null);
  const saveBriefDraft = (draft) => kv.set('brief.draft', draft);

  return {
    T,
    listRulesets, getRule, getRuleset, activeRules, upsertRuleset, deleteRuleset, defaultRulesetId, upsertRule, deleteRule,
    seedStarterRules,
    suppressedKeys, existingKeys, insertGeneratedTask, generatedTasks, withdrawTask, moveTask, setTaskNote, suppress,
    taskBySourceKey, bumpTasksRev, taskList,
    readCalendar, routineDoc, previewWindow,
    getRun, recentRuns, canAutoStart, claimRun, finishRun, resetStuckRuns,
    insertProposals, listProposals, getProposal, proposalsForEvents, recentDecisions, markExpired, decideProposal,
    briefDraft, saveBriefDraft, transact,
    /** The past nights and mornings (server/history.js). */
    history: createHistory(db),
    hasTasks: () => !!generator(),
  };
}
