/* =========================================================================
   night-and-morning — server entry. Kacey 1: dream.js, night.js,
   nightplan.js, nightstore.js, morning.js, morningplan.js, sleep.js,
   rules.js, persona/dream-planner.md, appstate.js morning section,
   server.js /api/night*, /api/proposals*, /api/rules*, /api/morning*,
   /api/brief/audio, app-tools.js rules_* / app_morning_add.

   - sleep detection: the core's `presence.interaction` and the lights
     plugin's `lights.status` events move the sleep state (sleep.js); the
     scheduler's 30 s tick re-evaluates it ("night-tick");
   - the night run (D.R.E.A.M.): calendar sync (calendar.v1), rules → tasks
     (tasks.v1 generator, the only way this plugin writes tasks), the
     read-only reasoning pass (ctx.llm, klaus-memory read tools only), the
     brief (+ audio through ctx.tts), a report;
   - proposals + the learning loop, the rules (editor routes + Kacey's
     tools), the morning (T−5 rewrite, the `morning` frame, the checklist,
     app section `morning`), the Brief view's night timeline;
   - frames night_state / morning, client frame morning_ack;
   - service night.v1 (README.md).
   Nothing runs by itself in a preview or for a candidate (no tick).
   ========================================================================= */

import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { createNightStore } from './store.js';
import { createDream } from './dream.js';
import { createNight, NIGHT_DEFAULTS, INTERACTION_KINDS, runSummary } from './night.js';
import { createMorning, MORNING_ITEMS } from './morning.js';
import { defineTools, INSTRUCTIONS } from './tools.js';
import { RuleSchema, explainIssues } from './rules.js';
import { ruleOffers, draftRuleFromExamples, decisionsForModel } from './nightplan.js';
import { targetDate } from './sleep.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STUCK_HOURS = 3;
export const INJECTED_DEFAULTS = { cal: true, tasks: true, weather: true, mail: false };

export async function start(ctx) {
  /* The clock (sleep, the night run, the morning) runs only in the live app:
     not for a candidate, not in a preview, not with config NIGHT_CLOCK 'off' (tests). */
  const live = !ctx.candidate && !ctx.config.PREVIEW && ctx.config.NIGHT_CLOCK !== 'off';
  const has = (name) => { try { return ctx.services.has(name); } catch { return false; } };
  const use = (name) => (has(name) ? ctx.services.use(name) : null);

  /* ---- settings (Kacey 1 settings.night / .injected / .briefPrompt) --------- */
  const nightSettings = () => ({ ...NIGHT_DEFAULTS, ...(ctx.settings.get('night') || {}) });
  const briefSettings = () => ({
    injected: { ...INJECTED_DEFAULTS, ...(ctx.settings.get('injected') || {}) },
    briefPrompt: ctx.settings.get('briefPrompt') || '',
  });
  const allSettings = () => ({ night: nightSettings(), ...briefSettings() });

  /* ---- the pieces ------------------------------------------------------------- */
  const store = createNightStore({
    db: ctx.db, kv: ctx.kv, log: ctx.log,
    services: {
      tasks: () => use('tasks.v1'),
      calendar: () => use('calendar.v1'),
      routine: () => use('routine.v1'),
      /* The Controller's calendar switches (settings.sources) are still the
         core's settings document — reached through the core-provided
         appsettings.v1 (SHIM until the core cleanup moves Controller). */
      sources: () => use('appsettings.v1')?.get()?.sources || {},
    },
  });

  const audioDir = ctx.config.BRIEF_AUDIO_DIR || ctx.files.path('brief-audio');
  const runner = async ({ system, prompt, memory }) => {
    if (!ctx.llm || typeof ctx.llm.run !== 'function') throw new Error('model není k dispozici (ctx.llm)');
    const r = await ctx.llm.run({ system, prompt, mcp: memory ? 'memory' : 'none' });
    return r && typeof r === 'object' ? r.text : r;
  };
  /* The brief is in Kacey's voice, rendered for the morning it is read in,
     so {{TODAY}} is the day being planned (07:00). */
  const persona = (date) => {
    if (!ctx.persona.render) return null;
    const [y, m, d] = date.split('-').map(Number);
    return ctx.persona.render(new Date(y, m - 1, d, 7, 0));
  };
  /* The brief's lines are rendered to audio with the default voice at night. */
  const synth = ctx.tts && typeof ctx.tts.synthesize === 'function' && !ctx.dryRun('speak')
    ? (text) => ctx.tts.synthesize(text) : null;

  const wrote = (section, undo) => ctx.frames.broadcast(undo === undefined ? { type: 'app_changed', section } : { type: 'app_changed', section, undo });

  const dream = createDream({
    store,
    deps: {
      runner, persona, synth, audioDir, log: ctx.log,
      settings: briefSettings,
      weather: () => use('weather.v1'),
      routineDay: (date) => use('routine.v1')?.dayView(date) ?? null,
      lastSeen: () => use('lights.v1')?.lastSeen() ?? null,
      ownerProfile: ctx.config.OWNER_PROFILE || '',
      plannerPath: path.join(ctx.dir, 'server', 'dream-planner.md'),
      stuckHours: STUCK_HOURS,
      // Every calendar synced first, so the night plans on fresh data.
      syncCalendar: async (by) => {
        const cal = use('calendar.v1');
        if (!cal) throw new Error('plugin Kalendář je vypnutý');
        return cal.sync(by);
      },
    },
  });

  let night = null;
  const morning = createMorning({
    store, dream, kv: ctx.kv,
    deps: {
      settings: nightSettings,
      screen: ctx.screen,
      lights: () => use('lights.v1'),
      weather: () => use('weather.v1'),
      synth,
      broadcast: (frame) => ctx.frames.broadcast(frame),
      push: () => night && night.push(),
      defaultItems: MORNING_ITEMS,
      log: (...a) => ctx.log('[morning]', ...a),
    },
  });
  night = createNight({
    store, dream, kv: ctx.kv,
    deps: {
      settings: nightSettings,
      screen: ctx.screen,
      lights: () => use('lights.v1'),
      broadcast: (frame) => ctx.frames.broadcast(frame),
      onWrite: (section) => wrote(section),
      onTick: (now) => morning.onTick(now),
      onInteraction: () => morning.onInteraction(),
      morningState: () => morning.morningState(),
      stuckHours: STUCK_HOURS,
      log: ctx.log,
    },
  });

  /* ---- service night.v1 (README.md) ----------------------------------------------- */
  ctx.services.provide('night.v1', {
    /** () -> the night_state payload (sleep, screen, lightsd, run, morning, …) */
    state: () => night.nightState(),
    /** () -> { night, injected, briefPrompt } */
    settings: () => allSettings(),
    /** (trigger, { date?, force? }) -> Promise<run row | null> | null — 'manual' ignores the enabled switch */
    startRun: (trigger = 'manual', opts = {}) => night.startRun(trigger, new Date(), opts),
    /** (date) -> run row | null */
    run: (date) => store.getRun(date),
    /** () -> [ruleset with rules] */
    rulesets: () => store.listRulesets(),
    /** ({ from, to, now?, rules?, withSkipped? }) -> preview items (what the night run would create) */
    preview: (opts) => store.previewWindow(opts),
    /** ({ status?, date?, limit? }) -> [proposal] */
    proposals: (opts) => store.listProposals(opts),
    /** () -> the morning record (night_state.morning) */
    morning: () => morning.morningState(),
    /** () -> the brief draft { logical_date, lines, audio, … } | null */
    brief: () => store.briefDraft(),
    /** ({ date, trigger = 'manual', now?, force? }) -> Promise<run row | null> — one night run now (bypasses the
        one-at-a-time guard of startRun; for tests and the self-build lane) */
    runNight: ({ date, trigger = 'manual', now, force } = {}) => dream.runNight({ date, trigger, now: now || new Date(), force },
      { onWrite: (section) => wrote(section), decisions: () => decisionsForModel(store.recentDecisions(30)) }),
    /** (id, { action: 'accept'|'edit'|'reject', label?, due_at? }) -> { proposal, task } */
    decideProposal: (id, body) => { const out = store.decideProposal(id, body); morning.syncProposals(); night.push(); return out; },
    /** rules: upsertRuleset(patch) / upsertRule(patch) -> { rule, before } / deleteRule(id) / deleteRuleset(id) / getRule(id) */
    upsertRuleset: (p) => store.upsertRuleset(p),
    upsertRule: (p) => store.upsertRule(p),
    deleteRule: (id) => store.deleteRule(id),
    deleteRuleset: (id) => store.deleteRuleset(id),
    getRule: (id) => store.getRule(id),
  });

  /* ---- the legacy app document: the morning checklist for the coming mornings ---- */
  ctx.appSection('morning', {
    read: () => morning.checklist(),
    write: (value) => ({ value: morning.setChecklist(value) }),
  });

  /* ---- routes (frozen Kacey 1 URLs, declared prefixes) ------------------------------ */
  const r = ctx.routes;
  const json = (limit) => express.json({ limit });

  /* The night routine's state — sleep, screen, lightsd, the last and next run.
     Open pages also get it pushed as `night_state` whenever it changes. */
  r.get('/api/night', (_req, res) => res.json(night.nightState()));

  /* A night run by hand, for testing (docs/DREAM.md §10). NOT a tool: a run
     spends cloud calls, rewrites the brief and can add a batch of tasks — not
     something a misheard sentence should do. `wait: true` answers when the run
     has finished; otherwise at once (the result is in /api/night/runs). */
  r.post('/api/night/run', json('4kb'), async (req, res) => {
    const body = req.body || {};
    const date = DATE_RE.test(String(body.date || '')) ? String(body.date) : undefined;
    const promise = night.startRun('manual', new Date(), { force: !!body.force, date });
    if (!promise) return res.status(409).json({ error: 'běh nelze spustit' });
    if (!body.wait) return res.status(202).json({ ok: true, started: true, date: date || null });
    const run = await promise;
    if (!run) return res.status(409).json({ error: 'běh pro tento den už proběhl nebo právě běží (force: true ho spustí znovu)' });
    res.json({ ok: true, run });
  });

  /* "Zpět spát" in the night view (Claude Design 5c): the screen goes dark,
     the sleep state and the night run stay as they were. */
  r.post('/api/night/back-to-sleep', (_req, res) => res.json({ ok: true, sleep: night.backToSleep() }));

  r.get('/api/night/runs', (req, res) => res.json({ runs: store.recentRuns(Number(req.query.limit) || 10) }));

  /* Everything the Brief view's night timeline draws, for the night that plans `date`. */
  r.get('/api/night/cycle', (req, res) => {
    const date = DATE_RE.test(String(req.query.date || '')) ? String(req.query.date) : targetDate(new Date());
    const rec = morning.morningState();
    const seen = use('lights.v1')?.lastSeen() || {};
    res.json({
      date,
      log: night.nightLog(date),
      run: runSummary(store.getRun(date)),
      morning: rec && rec.logical_date === date ? rec : (morning.morningHistory()[date] || null),
      wake_at: seen.wake_at || null,
      morning_peak_at: seen.morning_peak_at || null,
      settings: nightSettings(),
    });
  });

  /* The sunrise's −15 / +15 in the Brief view: the lights plugin's lights.v1 moves lightsd's morning routine. */
  r.post('/api/night/sunrise', json('1kb'), async (req, res) => {
    const lights = use('lights.v1');
    if (!lights) return res.status(503).json({ error: 'plugin Světla je vypnutý' });
    try {
      res.json(await lights.shiftSunrise(req.body?.minutes));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.status ? err.message : `lightsd neodpovídá (${err.message})` });
    }
  });

  /* The night's settings (Kacey 1 settings.night / .injected / .briefPrompt):
     Noc a ráno, the Brief view's injected data and its prompt. */
  r.get('/api/night/settings', (_req, res) => res.json(allSettings()));
  r.put('/api/night/settings', json('16kb'), (req, res) => {
    const b = req.body || {};
    const patch = {};
    if (b.night && typeof b.night === 'object' && !Array.isArray(b.night)) {
      const next = { ...nightSettings() };
      for (const k of Object.keys(NIGHT_DEFAULTS)) if (k in b.night) next[k] = b.night[k];
      patch.night = next;
    }
    if (b.injected && typeof b.injected === 'object' && !Array.isArray(b.injected)) {
      const next = { ...briefSettings().injected };
      for (const k of Object.keys(INJECTED_DEFAULTS)) if (k in b.injected) next[k] = !!b.injected[k];
      patch.injected = next;
    }
    if (typeof b.briefPrompt === 'string') patch.briefPrompt = b.briefPrompt.slice(0, 4000);
    for (const [name, value] of Object.entries(patch)) {
      const out = ctx.settings.set(name, value);
      if (out && out.ok === false) return res.status(400).json({ error: 'neplatné nastavení', errors: out.errors });
    }
    const all = allSettings();
    ctx.events.emit('night-and-morning.settings', { ...all, origin: typeof b.origin === 'string' ? b.origin.slice(0, 64) : null });
    if (patch.night) night.push();
    res.json({ ok: true, ...all });
  });

  /* The reasoning pass's proposals, reviewed one at a time (§11). */
  r.get('/api/proposals', (req, res) => {
    const status = ['pending', 'accepted', 'rejected', 'edited', 'expired'].includes(req.query.status) ? req.query.status : undefined;
    res.json({ proposals: store.listProposals({ status, limit: Number(req.query.limit) || 50 }) });
  });

  /* The learning loop (§13): kinds of proposal accepted three times, each
     with a rule draft built from the examples. Declined or made into a rule,
     a kind is not offered again. */
  const closedKinds = () => ctx.kv.get('learning.closed_kinds', []) || [];
  r.get('/api/proposals/offers', (_req, res) => {
    const offers = ruleOffers(store.recentDecisions(100), { closed: closedKinds() })
      .map((o) => ({ kind: o.kind, count: o.count, draft: draftRuleFromExamples(o.examples), labels: o.examples.map((e) => e.label) }));
    res.json({ offers });
  });
  r.post('/api/proposals/offers/:kind/close', json('1kb'), (req, res) => {
    const kind = String(req.params.kind || '');
    if (!/^[a-z0-9_]{3,40}$/.test(kind)) return res.status(400).json({ error: 'neplatný druh' });
    const closed = closedKinds();
    if (!closed.includes(kind)) closed.push(kind);
    ctx.kv.set('learning.closed_kinds', closed);
    ctx.log(`rule offer for "${kind}" closed (${req.body?.reason === 'ruled' ? 'made into a rule' : 'declined'})`);
    res.json({ ok: true });
  });

  r.post('/api/proposals/:id', json('8kb'), (req, res) => {
    try {
      const out = store.decideProposal(req.params.id, req.body || {});
      morning.syncProposals();
      // Quiet: the owner did this, so no "změnila Kacey" toast — pages just reload.
      if (out.task) ctx.frames.broadcast({ type: 'app_changed', section: 'tasks', quiet: true });
      ctx.frames.broadcast({ type: 'app_changed', section: 'proposals' });
      night.push();
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* The rules (docs/DREAM.md §8) — for the rules editor. Kacey edits the same
     rows through her rules_* tools; both paths validate with the one zod
     schema, and both broadcast app_changed { section: 'rules' }. */
  const rulesPayload = () => ({ rulesets: store.listRulesets() });
  const rulesRoute = (fn) => (req, res) => {
    try {
      const out = fn(req);
      ctx.frames.broadcast({ type: 'app_changed', section: 'rules' });
      res.json({ ok: true, ...out, ...rulesPayload() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  };
  r.get('/api/rules', (_req, res) => res.json(rulesPayload()));
  r.put('/api/rules/sets/:id', json('32kb'), rulesRoute((req) => {
    const id = req.params.id === 'new' ? undefined : req.params.id;
    return { ruleset: store.upsertRuleset({ ...(req.body || {}), id }) };
  }));
  r.delete('/api/rules/sets/:id', rulesRoute((req) => ({ deleted: store.deleteRuleset(req.params.id) })));
  /* What a rule — saved, or a draft from the editor — would create over the
     next `days` (default 7). The same previewRules() the night run executes. */
  r.post('/api/rules/preview', json('64kb'), (req, res) => {
    const body = req.body || {};
    const days = Math.min(31, Math.max(1, Number(body.days) || 7));
    let rules;
    if (body.rule_id) {
      const rule = store.getRule(body.rule_id);
      if (!rule) return res.status(404).json({ error: 'pravidlo neexistuje' });
      rules = [rule];
    } else if (body.rule) {
      const parsed = RuleSchema.safeParse({ name: 'Návrh', ...body.rule });
      if (!parsed.success) return res.status(400).json({ error: explainIssues(parsed.error) });
      rules = [{ id: body.rule.id || 'draft', ...parsed.data }];
    }
    try {
      const from = new Date();
      // withSkipped: the editor also shows what `starts_before` turned away (never a task).
      res.json({ items: store.previewWindow({ from, to: new Date(from.getTime() + days * 86400000), now: from, rules, withSkipped: true }) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  r.put('/api/rules/:id', json('64kb'), rulesRoute((req) => {
    const id = req.params.id === 'new' ? undefined : req.params.id;
    return { rule: store.upsertRule({ ...(req.body || {}), id }).rule };
  }));
  r.delete('/api/rules/:id', rulesRoute((req) => ({ deleted: store.deleteRule(req.params.id) })));

  /* Morning mode (docs/DREAM.md §12). */
  r.get('/api/morning', (_req, res) => {
    const hist = morning.morningHistory();
    const recent = Object.fromEntries(Object.keys(hist).sort().slice(-14).map((k) => [k, hist[k]]));
    res.json({ morning: morning.morningState(), history: recent });
  });
  r.post('/api/morning/tick', json('2kb'), (req, res) => {
    try { res.json({ ok: true, morning: morning.tick(String(req.body?.key || ''), !!req.body?.done) }); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
  /* The morning screen's checklist editor: today's items in their new order. */
  r.post('/api/morning/today', json('16kb'), (req, res) => {
    try { res.json({ ok: true, morning: morning.editToday(req.body?.items) }); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
  /* "Přehrát brief teď": start the morning by hand — no lid check, no clock. */
  r.post('/api/morning/start', async (_req, res) => {
    res.json({ ok: true, morning: await morning.startMorning(new Date(), { manual: true }) });
  });
  /* "Zpět do klidu": the screen goes dark now. */
  r.post('/api/morning/idle', (_req, res) => res.json({ ok: true, morning: morning.idle() }));

  /* The morning brief's pre-rendered clips (dream.js renderBriefAudio). */
  r.get('/api/brief/audio/:date/:n', (req, res) => {
    const { date, n } = req.params;
    if (!DATE_RE.test(date) || !/^\d{1,3}$/.test(n)) return res.status(400).end();
    const file = path.join(audioDir, date, `${n}.wav`);
    if (!existsSync(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(file, { dotfiles: 'allow' });   // the folder may sit under a dot directory (tests, a preview copy)
  });

  /* ---- frames and events ------------------------------------------------------------- */
  /* The kiosk page started playing the morning. */
  ctx.ws.on('morning_ack', (frame) => {
    if (typeof frame?.logical_date === 'string') morning.ackMorning(frame.logical_date);
  });
  /* A tap, a key, the wake word, a message (core, server.js): the sleep state
     moves; the core has already lit the panel. */
  ctx.events.on('presence.interaction', (p) => {
    if (p && INTERACTION_KINDS.includes(p.kind)) night.noteInteraction(p.kind);
  });
  /* lightsd's statuses (the lights plugin's listener, a local event). */
  ctx.events.on('lights.status', (p) => { if (p && p.status) night.onLightsStatus(p.status, !!p.first); });

  /* ---- Kacey's tools ------------------------------------------------------------------- */
  defineTools((def) => ctx.tools.define(def), { store, morning, wrote });
  ctx.tools.instructions(INSTRUCTIONS);

  /* ---- the clock ------------------------------------------------------------------------ */
  if (live) {
    try { store.seedStarterRules(); } catch (err) { ctx.log(`výchozí pravidla nezaložena: ${err.message}`); }
    /* The bedside screen's idle timeout is the night's setting (Noc a ráno). */
    if (ctx.screen && typeof ctx.screen.setIdleMinutes === 'function') ctx.screen.setIdleMinutes(() => nightSettings().screen_idle_min);
    night.start();
    ctx.schedule.every(30000, () => night.tick(), 'night-tick');
  }
  ctx.onStop(() => { night.stop(); morning.stop(); });

  ctx.health(() => {
    const st = night.nightState();
    const last = st.run.last;
    return {
      ok: true,
      detail: `spánek ${st.sleep ? st.sleep.state : '—'} · poslední běh ${last ? `${last.logical_date} ${last.status}` : '—'}` +
        ` · čeká ${st.pending_proposals} návrhů · pravidel ${store.activeRules().rules.length}` +
        ` · audio ${audioDir}${live ? '' : ' · (náhled: noc neběží)'}`,
    };
  });

  /* A candidate / preview starts with the starter rules to look at. */
  ctx.previewSeed(async () => { store.seedStarterRules(); });
}
