/* Kacey 1 -> Kacey 2: the night routine's rows and kv keys from klaus.db
   (read-only legacy handle).

   Copies, when the legacy tables exist:
     kacey_ruleset    -> p_night_and_morning_ruleset
     kacey_rule       -> p_night_and_morning_rule
     kacey_dream_run  -> p_night_and_morning_dream_run
     kacey_proposal   -> p_night_and_morning_proposal  (older tables lack about_start)
     kacey_kv  rules.seeded, night.sleep, night.log, brief.draft,
               morning.today, morning.history, morning.checklist,
               learning.closed_kinds          -> ctx.kv (same names)
     kacey_kv  settings.night / .injected / .briefPrompt -> the plugin's
               settings night / injected / briefPrompt

   A rules_* / app_morning_add tool switched off in the Controller
   (settings.tools) goes on the host's deny list (ctx.tools.deny).

   The generated tasks and their suppress list were imported by the tasks
   plugin (its generator owns those columns). The brief's audio files stay in
   Kacey 1's folder (config BRIEF_AUDIO_DIR, passed as ctx.config).

   Idempotent: INSERT OR IGNORE on the primary keys, kv keys and settings only
   when not set yet. No klaus.db (a fresh install) is not an error. */

function hasTable(legacy, name) {
  return !!legacy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function columns(legacy, name) {
  return legacy.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
}

const KV_KEYS = [
  'rules.seeded', 'night.sleep', 'night.log', 'brief.draft',
  'morning.today', 'morning.history', 'morning.checklist', 'learning.closed_kinds',
];

export async function up(ctx, { legacy }) {
  if (!legacy) return;
  const t = (n) => ctx.db.t(n);
  const n = { sets: 0, rules: 0, runs: 0, proposals: 0, kv: 0 };

  if (hasTable(legacy, 'kacey_ruleset')) {
    const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${t('ruleset')}
      (ruleset_id, name, description, enabled, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const r of legacy.prepare('SELECT * FROM kacey_ruleset').all()) {
      n.sets += Number(ins.run(r.ruleset_id, r.name, r.description || '', r.enabled ? 1 : 0, r.sort_order || 0, r.created_at, r.updated_at).changes);
    }
  }
  if (hasTable(legacy, 'kacey_rule')) {
    const sets = new Set(ctx.db.all(`SELECT ruleset_id FROM ${t('ruleset')}`).map((r) => r.ruleset_id));
    const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${t('rule')}
      (rule_id, ruleset_id, name, enabled, sort_order, trigger, timing, task, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of legacy.prepare('SELECT * FROM kacey_rule').all()) {
      if (!sets.has(r.ruleset_id)) continue;          // an orphan (its set was deleted) — Kacey 1 never ran it either
      n.rules += Number(ins.run(r.rule_id, r.ruleset_id, r.name, r.enabled ? 1 : 0, r.sort_order || 0,
        r.trigger, r.timing, r.task, r.created_at, r.updated_at).changes);
    }
  }
  if (hasTable(legacy, 'kacey_dream_run')) {
    const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${t('dream_run')}
      (logical_date, status, trigger, attempts, started_at, finished_at, report) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const r of legacy.prepare('SELECT * FROM kacey_dream_run').all()) {
      // A run Kacey 1 left `running` died with it: it comes over failed and eligible again.
      const status = r.status === 'running' ? 'failed' : r.status;
      n.runs += Number(ins.run(r.logical_date, status, r.trigger, r.attempts || 1, r.started_at, r.finished_at ?? null, r.report || '{}').changes);
    }
  }
  if (hasTable(legacy, 'kacey_proposal')) {
    const cols = columns(legacy, 'kacey_proposal');
    const pick = (c) => (cols.includes(c) ? c : `NULL AS ${c}`);
    const ins = ctx.db.prepare(`INSERT OR IGNORE INTO ${t('proposal')}
      (proposal_id, logical_date, label, due_at, reason, about_event, about_title, about_start, about_end, kind, confidence,
       status, decided_at, final_task_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const rows = legacy.prepare(`SELECT proposal_id, logical_date, label, due_at, reason, about_event, about_title,
      ${pick('about_start')}, about_end, kind, confidence, status, decided_at, final_task_id, created_at FROM kacey_proposal`).all();
    for (const r of rows) {
      n.proposals += Number(ins.run(r.proposal_id, r.logical_date, r.label, r.due_at ?? null, r.reason || '', r.about_event ?? null,
        r.about_title || '', r.about_start ?? null, r.about_end ?? null, r.kind || '', Number(r.confidence) || 0,
        r.status, r.decided_at ?? null, r.final_task_id ?? null, r.created_at).changes);
    }
  }

  if (hasTable(legacy, 'kacey_kv')) {
    const kv = (key) => {
      const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
      if (!row) return undefined;
      try { return JSON.parse(row.value); } catch { return undefined; }
    };
    for (const key of KV_KEYS) {
      const v = kv(key);
      if (v !== undefined && v !== null && ctx.kv.get(key, null) === null) { ctx.kv.set(key, v); n.kv++; }
    }
    const s = kv('settings');
    if (s && typeof s === 'object') {
      const patch = {};
      const stored = ctx.settings.all();
      const defaults = ctx.manifest.settings || {};
      const untouched = (name) => JSON.stringify(stored[name]) === JSON.stringify(defaults[name]?.default);
      if (s.night && typeof s.night === 'object' && untouched('night')) patch.night = { ...defaults.night.default, ...s.night };
      if (s.injected && typeof s.injected === 'object' && untouched('injected')) patch.injected = { ...defaults.injected.default, ...s.injected };
      if (typeof s.briefPrompt === 'string' && s.briefPrompt.trim() && untouched('briefPrompt')) patch.briefPrompt = s.briefPrompt;
      for (const [name, value] of Object.entries(patch)) ctx.settings.set(name, value);
      /* The Controller's tool switches: a rules_* / app_morning_add tool the
         owner had switched off stays off (the host's per-tool deny list). */
      const tools = s.tools && typeof s.tools === 'object' ? s.tools : {};
      const off = (ctx.manifest.tools || []).filter((n) => tools[`mcp__kacey-app__${n}`] === false || tools[n] === false);
      if (off.length && ctx.tools && typeof ctx.tools.deny === 'function') ctx.tools.deny(off);
    }
  }

  if (n.sets || n.rules || n.runs || n.proposals || n.kv) {
    ctx.log(`Kacey 1 import: ${n.sets} sad, ${n.rules} pravidel, ${n.runs} nočních běhů, ${n.proposals} návrhů, ${n.kv} kv klíčů`);
  }
}
