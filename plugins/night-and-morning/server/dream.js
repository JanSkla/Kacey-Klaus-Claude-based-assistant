/**
 * night-and-morning — the night run. D.R.E.A.M., the planning kind.
 * (Kacey 1 dream.js, on the plugin's store and the skeleton's services.)
 *
 * Once per target date, while the owner sleeps: collect the next 48 hours,
 * turn the rules into tasks, ask a read-only reasoning pass for what the rules
 * missed, write the morning brief, and report what happened. docs/DREAM.md
 * §10 is the specification; this is the I/O around nightplan.js (the pure
 * decisions) and store.js (the rows).
 *
 * The run is idempotent per date (the primary key of the dream_run table), a
 * run stuck in `running` is reset, and a missed night is caught up at boot
 * (night.js).
 *
 * The model is reached through a `runner` — `({ system, prompt, memory }) =>
 * text` — built on ctx.llm.run (the core headless runner: no built-in tools,
 * at most klaus-memory's two read-only searches). The model's only output is
 * JSON; Node decides what becomes a row. Tasks are written only through the
 * tasks plugin's tasks.v1 generator.
 *
 *   createDream({ store, deps }) with deps:
 *     runner        ({ system, prompt, memory }) => Promise<text>
 *     persona       (date) => the rendered persona (the brief's voice), or null
 *     synth         (text) => Promise<Buffer> | null — pre-renders the brief's lines
 *     audioDir      folder for <date>/<i>.wav
 *     settings()    { injected, briefPrompt }
 *     weather()     weather.v1 or null
 *     routineDay(date) -> the routine plugin's dayView(date) or null
 *     lastSeen()    lights.v1 lastSeen() or null (the sunrise clock)
 *     ownerProfile  string
 *     plannerPath   the reasoning pass's system prompt (dream-planner.md)
 *     stuckHours    a run older than this in `running` is reset
 *     log
 */

import { readFileSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import { due, routineDay as rday } from './corelib.js';
import { previewRules, logicalStart, hhmmOf } from './rules.js';
import {
  eligibleEvents, buildReasoningInput, parseReasoning, postValidate, briefInputHash,
  splitBriefLines, briefContext, briefBasis, OVERLAP_NOTE,
} from './nightplan.js';

const { addDays } = due;
const { dayOf: routineDay, activeBlocks } = rday;
const DAY = 86400000;
const KEEP_AUDIO_DAYS = 3;
export const FALLBACK_PERSONA = 'Jsi Kacey, osobní asistentka. Mluvíš česky, v ženském rodě, stručně a lidsky.';

/** One line of weather for the brief: "11 °C, odpoledne přeháňky". */
export function weatherLine(w) {
  return w ? [w.temp_c != null ? `${w.temp_c} °C` : null, w.summary_day].filter(Boolean).join(', ') : '';
}

export function createDream({ store, deps = {} }) {
  const log = deps.log || ((...a) => console.log('[night]', ...a));
  const settings = () => (deps.settings ? deps.settings() : {}) || {};

  function plannerPrompt() {
    try { return readFileSync(deps.plannerPath, 'utf8'); } catch { return 'Odpověz jen JSON: {"duplicates":[],"proposals":[]}'; }
  }

  async function weatherFor(date) {
    if (process.env.KACEY_WEATHER === 'off') return null;
    try { const w = deps.weather ? deps.weather() : null; return w ? (await w.weatherFor(date)) ?? null : null; } catch (err) { log(`weather: ${err.message}`); return null; }
  }

  /** The routine's active blocks on `date`, overrides applied (the routine plugin's dayView). */
  function routineFor(date) {
    try { const v = deps.routineDay ? deps.routineDay(date) : null; return v ? activeBlocks(v) : []; }
    catch (err) { log(`routine for the brief: ${err.message}`); return []; }
  }

  /* ---- step 1: collect ---------------------------------------------------------- */

  function collect(date, report) {
    const routine = store.routineDoc();
    const tasks = store.taskList();
    const start = logicalStart(date);
    // A day either side: an event's first logical day decides, and the brief
    // needs events that started before D and still cover it.
    const events = store.readCalendar(new Date(start.getTime() - DAY), new Date(start.getTime() + 3 * DAY));
    const history = store.readCalendar(new Date(start.getTime() - 56 * DAY), start);
    const { rules, invalid } = store.activeRules();
    const window = events.filter((e) => new Date(e.ends_at || e.starts_at) >= start && new Date(e.starts_at) < new Date(start.getTime() + 2 * DAY));
    report.collect = {
      events: window.length,
      routine_blocks: activeBlocks(routineDay(routine, date)).length + activeBlocks(routineDay(routine, addDays(date, 1))).length,
      open_tasks: tasks.filter((t) => !t.done).length,
      rules: rules.length,
      // How many were held back from the cloud steps — a count, never titles.
      held_back_local_only: window.filter((e) => e.sensitivity === 'local_only').length
        + tasks.filter((t) => !t.done && t.sensitivity === 'local_only').length,
    };
    return { routine, events, history, rules, invalid };
  }

  /* ---- step 2: rules -> tasks ----------------------------------------------------
     Its own transaction, committed before the model is asked anything: if the
     reasoning pass fails at 01:00, the gym-bag reminder still exists. */

  function dueInstant(dueAt) {
    return dueAt.length === 10 ? logicalStart(addDays(dueAt, 1)).getTime() - 60000 : new Date(dueAt).getTime();
  }

  function rulesPass(ctx, date, now, report) {
    const { rules, events, routine } = ctx;
    const from = new Date(Math.max(now.getTime(), logicalStart(date).getTime()));
    const to = logicalStart(addDays(date, 1));
    const items = previewRules({
      rules, events, routine, from, to, now,
      existingKeys: store.existingKeys(), suppressedKeys: store.suppressedKeys(),
    });

    const out = { status: 'done', created: [], merged: [], moved: [], withdrawn: [], suppressed_skipped: 0, invalid_rules: ctx.invalid };
    const createdItems = [];
    const pairs = [];

    // Reconciliation looks at the truth over the next two weeks, not just tonight.
    const wide = store.readCalendar(new Date(now.getTime() - DAY), new Date(now.getTime() + 15 * DAY));

    store.transact(() => {
      for (const it of items) {
        if (it.status === 'suppressed') { out.suppressed_skipped++; continue; }
        if (it.status !== 'new') continue;
        if (it.source === 'routine' && it.overlap && it.overlap.exact) {
          // The same thing at the same time in both: one task, keyed by the calendar.
          store.suppress(it.source_key, 'merged');
          out.merged.push({ key: it.source_key, into: it.overlap.with });
          continue;
        }
        const note = it.overlap && !it.overlap.exact ? OVERLAP_NOTE : null;
        const reason = it.source === 'calendar' && it.overlap && it.overlap.exact ? `${it.reason} · i v rutině` : it.reason;
        store.insertGeneratedTask({
          task_id: it.task_id, label: it.label, meta: it.meta, due_at: it.due_at, duration_min: it.duration_min,
          sensitivity: it.sensitivity, origin: 'rule', rule_id: it.rule_id, source_key: it.source_key,
          reason, note, checklist: it.checklist,
        });
        createdItems.push({ ...it, reason });
        out.created.push({ task_id: it.task_id, label: it.label, due_at: it.due_at, rule: it.rule_name, ...(note ? { note } : {}) });
      }

      // Calendar × routine on the same day at different times: a question for the model.
      const present = (k) => !!store.taskBySourceKey(k)?.note;
      for (const it of items) {
        if (it.source !== 'calendar' || !it.overlap || it.overlap.exact) continue;
        const other = items.find((x) => x.source_key === it.overlap.with);
        if (!other || !present(it.source_key) || !present(other.source_key)) continue;
        pairs.push({
          keys: [it.source_key, other.source_key], rule: it.rule_name,
          calendar: { title: it.about.title, start: it.about.start, end: it.about.end },
          routine: { title: other.about.title, start: other.about.start, end: other.about.end },
        });
      }

      // Following the source: an undone rule task whose event is gone is withdrawn, one that moved follows it.
      const truth = new Map(previewRules({
        rules, events: wide, routine, from: now, to: new Date(now.getTime() + 14 * DAY), now,
      }).map((i) => [i.source_key, i]));
      for (const t of store.generatedTasks({ origin: 'rule' })) {
        if (!t.due_at || dueInstant(t.due_at) < now.getTime()) continue;     // the past is not rewritten
        const now_ = truth.get(t.source_key);
        if (!now_) {
          store.withdrawTask(t.task_id);
          out.withdrawn.push({ task_id: t.task_id, label: t.label, due_at: t.due_at });
        } else if (now_.due_at !== t.due_at) {
          store.moveTask(t.task_id, now_.due_at);
          out.moved.push({ task_id: t.task_id, label: t.label, from: t.due_at, to: now_.due_at });
        }
      }

      if (out.created.length || out.moved.length || out.withdrawn.length) store.bumpTasksRev();
    });

    report.rules = out;
    return { created: createdItems, pairs, changed: !!(out.created.length || out.moved.length || out.withdrawn.length) };
  }

  /* ---- step 3: the reasoning pass ------------------------------------------------ */

  function routineDaysFor(routine, date) {
    const out = {};
    for (const d of [date, addDays(date, 1)]) {
      // That date's routine: a cancelled or moved block is not what the day holds.
      out[d] = activeBlocks(routineDay(routine, d)).map((b) => ({ from: hhmmOf(b.s), to: hhmmOf(b.e % 1440), category: b.cat, note: b.note }));
    }
    return out;
  }

  async function reasoningPass(ctx, date, now, rulesOut, report, runner, { decisions = [] } = {}) {
    const eligible = eligibleEvents({ events: ctx.events, history: ctx.history, rules: ctx.rules, date });
    if (!eligible.length && !rulesOut.pairs.length) {
      report.reasoning = { status: 'skipped', why: 'nic neobvyklého ani žádné překryvy' };
      return { changed: false };
    }
    const prior = store.proposalsForEvents(eligible.map((e) => e.event_id));
    const input = buildReasoningInput({
      date, now, ownerProfile: deps.ownerProfile || '', events: ctx.events.filter((e) => {
        const s = new Date(e.starts_at).getTime();
        return s < logicalStart(addDays(date, 2)).getTime() && new Date(e.ends_at || e.starts_at).getTime() >= logicalStart(date).getTime();
      }),
      eligible, rules: ctx.rules, routineDays: routineDaysFor(ctx.routine, date),
      openTasks: store.taskList().filter((t) => !t.done), created: rulesOut.created,
      duplicates: rulesOut.pairs, prior, decisions,
    });

    const system = plannerPrompt();
    let output = null, lastErr = null, attempts = 0;
    for (attempts = 1; attempts <= 2; attempts++) {
      const prompt = JSON.stringify(input, null, 1) +
        (lastErr ? `\n\nTvoje předchozí odpověď byla neplatná (${lastErr}). Odpověz znovu, jen jedním JSON objektem podle zadání.` : '');
      try {
        output = parseReasoning(await runner({ system, prompt, memory: true }));
        break;
      } catch (err) {
        lastErr = err.message;
        log(`reasoning attempt ${attempts} failed: ${err.message}`);
      }
    }
    if (!output) {
      report.reasoning = { status: 'failed', attempts: attempts - 1, error: lastErr };
      return { changed: false };
    }

    const res = postValidate({ output, eligible, asked: rulesOut.pairs, prior, now });

    let changed = false;
    if (res.duplicates.length) {
      store.transact(() => {
        for (const d of res.duplicates) {
          if (!d.confident) continue;
          const cal = d.keys.find((k) => k.includes('|cal:'));
          const rt = d.keys.find((k) => k.includes('|rt:'));
          if (d.verdict === 'one' && cal && rt) {
            const task = store.taskBySourceKey(rt);
            if (task && !task.done) store.withdrawTask(task.task_id);
            store.suppress(rt, 'merged');
            store.setTaskNote(cal, null);
          } else if (d.verdict === 'two') {
            for (const k of d.keys) store.setTaskNote(k, null);
          }
          changed = true;
        }
        if (changed) store.bumpTasksRev();
      });
    }
    const ids = store.insertProposals(date, res.proposals);

    report.reasoning = {
      status: 'done', attempts, proposals: ids.length,
      dropped: res.dropped, duplicates: res.duplicates,
    };
    return { changed, proposals: ids.length };
  }

  /* ---- step 4: the brief ----------------------------------------------------------
     Written at night, and on a machine where speech synthesis is slower than
     real time (kaceybody: XTTS on a 2 GB GPU) also RENDERED at night: one WAV
     per line, played as finished files in the morning. */

  /** Render each line to <audioDir>/<date>/<i>.wav. Returns per line a URL, or null where it failed. */
  async function renderBriefAudio(date, lines, synth) {
    const root = deps.audioDir;
    const dir = path.join(root, date);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const stamp = Date.now();
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        const audio = await synth(lines[i]);
        if (!audio) throw new Error('hlasový server nic nevrátil');
        writeFileSync(path.join(dir, `${i}.wav`), audio);
        out.push(`/api/brief/audio/${date}/${i}?v=${stamp}`);
      } catch (err) {
        log(`brief line ${i + 1} not rendered: ${err.message}`);
        out.push(null);
      }
    }
    // Only the last few mornings are worth keeping.
    try {
      const days = readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
      for (const d of days.slice(0, Math.max(0, days.length - KEEP_AUDIO_DAYS))) rmSync(path.join(root, d), { recursive: true, force: true });
    } catch { /* nothing to tidy */ }
    return out;
  }

  /**
   * Write the brief for `date` and store it with the hash of what it was written
   * from. Used by the night run and by the morning's T−5 refresh (§12).
   */
  async function writeBrief({ date, runner = deps.runner, persona = deps.persona, synth = null, trigger = 'night', created = [], peakAt = null }) {
    const s = settings();
    const injected = s.injected || {};
    const tasks = store.taskList();
    const start = logicalStart(date);
    const events = store.readCalendar(new Date(start.getTime() - DAY), new Date(start.getTime() + 2 * DAY));
    const pending = store.listProposals({ status: 'pending' }).length;
    const routine = routineFor(date);
    const weather = injected.weather !== false ? await weatherFor(date) : null;
    const prompt = (s.briefPrompt || 'Shrň mi den.') +
      briefContext({ date, events, tasks, created, pendingProposals: pending, injected, routine, weather: weatherLine(weather) }) +
      `\n\n(Píšeš ranní brief pro den ${date} předem${peakAt ? `; přečte se nahlas v ${peakAt}` : ''}. ` +
      'Mluv k pánovi, jako bys mu ho říkala ráno. Žádné nadpisy ani odrážky.)';
    let system = null;
    try { system = persona ? persona(date) : null; } catch (err) { log(`brief: persona not rendered (${err.message})`); }
    const text = await runner({ system: system || FALLBACK_PERSONA, prompt, memory: false });
    const lines = splitBriefLines(text);
    if (!lines.length) throw new Error('prázdný brief');
    const draft = {
      logical_date: date, lines, made_at: new Date().toISOString(),
      input_hash: briefInputHash({ date, events, tasks, routine }), trigger,
      weather: weather ? { temp_c: weather.temp_c, summary_day: weather.summary_day, summary_short: weather.summary_short, place: weather.place || null } : null,
      // What the brief was written from, so a rewrite can say what moved (morning 1d).
      basis: briefBasis({ date, events, tasks, routine }),
      audio: synth && deps.audioDir ? await renderBriefAudio(date, lines, synth) : [],
    };
    store.saveBriefDraft(draft);
    return draft;
  }

  /** The hash the current state would give — compared with the draft's at T−5. */
  function currentBriefHash(date) {
    const start = logicalStart(date);
    const events = store.readCalendar(new Date(start.getTime() - DAY), new Date(start.getTime() + 2 * DAY));
    return briefInputHash({ date, events, tasks: store.taskList(), routine: routineFor(date) });
  }

  /* ---- the run ------------------------------------------------------------------ */

  /**
   * Run the night for `date`. Returns the finished run row, or null when the
   * date was not claimed (already done, already running, out of attempts).
   * `more` overrides deps for one run (tests): runner, onWrite, decisions,
   * syncCalendar, synth, persona.
   */
  async function runNight({ date, trigger, now = new Date(), force = false }, more = {}) {
    const d = { ...deps, ...more };
    const runner = d.runner;
    const onWrite = d.onWrite || (() => {});

    const reset = store.resetStuckRuns(d.stuckHours || 3, now);
    if (reset.length) log(`reset stuck run(s): ${reset.join(', ')}`);

    const run = store.claimRun(date, trigger, { force, now });
    if (!run) {
      log(`night run for ${date} not started (${trigger}): already done, running, or out of attempts`);
      return null;
    }
    log(`night run for ${date} started (${trigger}, attempt ${run.attempts})`);

    const report = { target_date: date, trigger, attempt: run.attempts, started_at: now.toISOString() };
    let status = 'done';
    /* Every calendar synced first (calendar.v1 sync), so the plan sees what
       changed in Google today and the morning's "?" are current. A failed sync
       does not fail the run: the night plans on the mirror as it is. */
    if (d.syncCalendar) {
      try {
        const s = await d.syncCalendar('night');
        report.calendar_sync = {
          status: s.ok ? 'done' : 'failed', events: s.events, invites: s.invites,
          error: s.error || undefined, error_cs: s.error_cs || undefined,
        };
      } catch (err) {
        report.calendar_sync = { status: 'failed', error: err.message };
        log(`calendar sync failed: ${err.message}`);
      }
    }
    try {
      if (!runner) throw new Error('model není k dispozici (ctx.llm)');
      const ctx = collect(date, report);
      const rulesOut = rulesPass(ctx, date, now, report);
      if (rulesOut.changed) onWrite('tasks');

      const r = await reasoningPass(ctx, date, now, rulesOut, report, runner,
        { decisions: d.decisions ? d.decisions() : [] });
      if (r.changed) onWrite('tasks');
      if (r.proposals) onWrite('proposals');
      if (report.reasoning.status === 'failed') status = 'failed';

      try {
        const peak = (d.lastSeen ? d.lastSeen() : null)?.morning_peak_at || null;
        const draft = await writeBrief({ date, runner, persona: d.persona, synth: d.synth || null, created: rulesOut.created, peakAt: peak });
        report.brief = {
          status: 'done', lines: draft.lines.length, input_hash: draft.input_hash,
          audio: draft.audio.filter(Boolean).length,
        };
      } catch (err) {
        // A failed brief does not fail the run: the morning tries again at T−5.
        report.brief = { status: 'failed', error: err.message };
        log(`brief failed: ${err.message}`);
      }
    } catch (err) {
      status = 'failed';
      report.error = err.message;
      log(`night run for ${date} failed: ${err.stack || err.message}`);
    }
    report.finished_at = new Date().toISOString();
    const done = store.finishRun(date, status, report);
    log(`night run for ${date} ${status}: ${(report.rules?.created || []).length} tasks, ` +
        `${report.reasoning?.proposals || 0} proposals, brief ${report.brief?.status || '—'}`);
    return done;
  }

  return { runNight, writeBrief, currentBriefHash, weatherFor };
}
