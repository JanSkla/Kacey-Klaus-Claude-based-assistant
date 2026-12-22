/**
 * self-build — the PLUGIN LANE (DECISIONS D9, D12–D14; SKELETON-API.md §8):
 * a new plugin, or a change to one, written by a strict coding agent as a
 * candidate that runs beside the live version until the owner decides.
 *
 *   confirm | questions   the popup; nothing exists yet
 *   queued                confirmed, another run is going (FIFO, one at a time)
 *   building              the agent writes in plugins/.candidates/<id>/ — held,
 *                         so no code of that folder is loaded
 *   checking              the gate (lane/gate.js) on a copy; failures go back
 *                         to the agent at most FIX_ROUNDS times
 *   review                the approved files run as <id>@candidate: compare,
 *                         feedback (`pending` until confirmed), rounds
 *   accepting             host.accept + the git commit
 *   done                  live; the card says whether it is committed
 *   needs_hook            the skeleton lacks something → offer the core lane
 *   failed                with a readable reason; retry or discard
 *   paused                nobody touched it for IDLE_DAYS; data kept
 *
 * Every round that passed the gate is kept as files in
 * <dataDir>/builds/<job>/r<n> (what "předchozí kolo" returns to); a rejected
 * candidate's code goes to <dataDir>/builds/archive/.
 *
 * deps: { kv, plugins (ctx.plugins), cfg, log, changed(), coreBusy(),
 *         coreRequest(spec, sessionId), agent? (stand-in), now? }
 */

import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

import { httpError, slugify } from './corelane.js';
import { createGate, sourceFilter } from './lane/gate.js';
import { createGuard } from './lane/guard.js';
import { makeTools, runAgent } from './lane/agent.js';

const KV = 'builds';
export const FIX_ROUNDS = 3;
export const IDLE_DAYS = 14;
const ID_RE = /^[a-z][a-z0-9-]{1,30}$/;                       // core/plugins/manifest.js ID_RE
const RESERVED = new Set(['core', 'settings', 'tools', 'system', 'layout', 'layouts', 'plugins', 'api', 'app', 'kacey', 'p', 'candidates']);
const NOT_HERE = new Set(['self-build']);                     // it would edit its own guard
const ASKING = ['confirm', 'questions'];
const RUNNING = ['queued', 'building', 'checking', 'accepting'];
const OPEN = [...ASKING, ...RUNNING, 'review', 'needs_hook', 'failed', 'paused'];
/* Declared but not given to a running candidate until the owner ticks them. */
const WITHHELD = ['secrets', 'memory.read'];

const iso = (d = new Date()) => d.toISOString();

export function createPluginLane(deps) {
  const { kv, plugins, cfg } = deps;
  const log = deps.log || (() => {});
  const now = deps.now || (() => new Date());
  const coreBusy = deps.coreBusy || (() => false);
  let testAgent = deps.agent || null;
  const gate = createGate({ plugins, log });
  const buildsDir = path.join(plugins.dataDir, 'builds');

  let jobs = [];
  let run = null;            // { id, abort } — the one agent run or gate in flight
  let stopped = false;

  /* ---- state ---------------------------------------------------------------- */

  const save = () => { if (!stopped) { kv.set(KV, jobs); deps.changed?.(); } };
  const set = (job, patch) => { Object.assign(job, patch); save(); };
  const touch = (job) => { job.touchedAt = iso(now()); };
  const byId = (id) => jobs.find((j) => j.id === id) || null;
  const openFor = (pluginId) => jobs.find((j) => j.pluginId === pluginId && OPEN.includes(j.stage)) || null;
  const candDir = (job) => path.join(plugins.candidatesDir, job.pluginId);
  const roundDir = (job, n) => path.join(buildsDir, job.id, `r${n}`);
  const alive = (job, token) => !stopped && run === token && jobs.includes(job);

  function need(id, stages) {
    const job = byId(String(id || ''));
    if (!job) throw httpError(404, 'Tohle sestavení už tu není.');
    if (!stages.includes(job.stage)) throw httpError(409, `Teď to nejde (stav ${job.stage}).`);
    return job;
  }

  /** What has to be ticked: everything a new plugin asks for, or what a change adds. */
  function mustTick(job) {
    const d = job.check?.diff;
    if (!d) return [];
    return [...d.capabilities.added, ...d.hostServices.added.map((h) => `host:${h}`).filter((h) => !d.capabilities.added.includes(h))];
  }

  function view(job) {
    const cand = plugins.get(`${job.pluginId}@candidate`);
    const live = plugins.get(job.pluginId);
    const { rounds, sessionId, ...rest } = job;
    return {
      ...rest,
      rounds: rounds.map(({ n, ask, summary, version, at }) => ({ n, ask, summary, version, at })),
      mustTick: mustTick(job),
      liveVersion: job.isNew ? null : live?.version || null,
      liveRunning: live?.status === 'running',
      candidate: job.stage === 'review' ? { status: cand?.status || 'stopped', error: cand?.error || null, version: cand?.version || null } : null,
      jobs: job.stage === 'review' ? plugins.jobs(job.pluginId).map((x) => ({ name: x.name, kind: x.kind, at: x.at, ms: x.ms })) : [],
      place: job.stage === 'queued' ? jobs.filter((j) => j.stage === 'queued').indexOf(job) + 1 : 0,
    };
  }

  const snapshot = () => jobs.map(view);

  /* ---- intake ---------------------------------------------------------------- */

  /**
   * From app_upgrade_request. spec.plugin = an existing plugin to change, or the
   * id of a new one (spec.new_plugin). Returns { ok, text } for Kacey.
   */
  function request(spec, sessionId) {
    if (!cfg.enabled) return { ok: false, text: 'Vylepšování aplikace je na tomhle serveru vypnuté (KACEY_SELFUPDATE=off).' };
    const wanted = slugify(spec.plugin || spec.slug || spec.title).slice(0, 31).replace(/-+$/, '');
    const existing = plugins.get(wanted);
    const isNew = !!spec.new_plugin || !existing;
    const id = wanted;
    if (!ID_RE.test(id) || RESERVED.has(id)) return { ok: false, text: `Jméno pluginu „${id}“ nejde použít. Zavolej nástroj znovu s jiným (malá písmena, číslice, pomlčky).` };
    if (NOT_HERE.has(id)) return { ok: false, text: 'Plugin pro vylepšování sám sebe měnit nesmí. Jestli to pán chce, zavolej nástroj znovu s lane: "core".' };
    if (spec.new_plugin && existing) return { ok: false, text: `Plugin „${id}“ už existuje. Zavolej nástroj znovu: buď jako změnu (bez new_plugin), nebo s jiným jménem.` };
    if (!spec.new_plugin && !existing && spec.plugin) {
      const known = plugins.list().filter((p) => !p.candidate && !NOT_HERE.has(p.id)).map((p) => p.id).join(', ');
      return { ok: false, text: `Plugin „${id}“ neexistuje. Existují: ${known}. Pro nový plugin přidej new_plugin: true.` };
    }
    if (isNew) {
      const clash = plugins.clash(id);
      if (clash) return { ok: false, text: `Jméno „${id}“ koliduje s pluginem ${clash}. Zavolej nástroj znovu s jiným jménem.` };
    }
    const open = openFor(id);
    if (open && !ASKING.includes(open.stage)) {
      return { ok: false, text: `Na pluginu „${id}“ se už pracuje („${open.short}“, stav ${open.stage}). Připomínku k němu předej nástrojem build_feedback, nebo ať ho pán nejdřív přijme či zamítne.` };
    }
    const questions = (spec.questions || []).slice(0, 3).map((q) => ({
      title: q.title, key: q.key || q.title, multi: !!q.multi, options: q.options.slice(0, 5),
      def: (q.default || [0]).filter((i) => i >= 0 && i < q.options.length).slice(0, q.multi ? 5 : 1),
    }));
    jobs = jobs.filter((j) => !ASKING.includes(j.stage));       // one popup at a time
    const job = {
      id: `b${Date.now().toString(36)}${jobs.length}`, lane: 'plugin', pluginId: id, isNew,
      name: isNew ? spec.short || spec.title : existing.name,
      stage: questions.length ? 'questions' : 'confirm',
      title: spec.title, short: spec.short || spec.title, request: spec.request, bullets: spec.bullets || [],
      area: spec.area || '', platforms: spec.platforms?.length ? spec.platforms : ['desktop', 'telefon'],
      questions, answers: null, note: '',
      steps: [], cur: 0, rounds: [], round: 0, pending: null, thread: [], check: null, error: null, hook: null, askAccept: false, commit: null,
      createdAt: iso(now()), touchedAt: iso(now()), sessionId: sessionId || null,
    };
    jobs.push(job);
    save();
    log(`request "${job.title}" → plugin ${id}${isNew ? ' (nový)' : ''}`);
    return {
      ok: true, job: job.id,
      text: questions.length
        ? 'Na obrazovce je okno s doplňujícími otázkami. Řekni jednou větou, že než začneš, upřesníš pár věcí. Nic dalšího nedělej — pán odpoví v okně.'
        : `Na obrazovce je okno s potvrzením zadání (${isNew ? 'nový plugin' : `změna pluginu ${existing.name}`}). Řekni jednou větou, ať zadání zkontroluje. Nic dalšího nedělej.`,
    };
  }

  function cancel(id) {
    const job = need(id, ASKING);
    jobs = jobs.filter((j) => j !== job);
    save();
  }

  function start(id, { answers, note } = {}) {
    const job = need(id, ASKING);
    job.answers = job.questions.map((q, i) => {
      const a = Array.isArray(answers?.[i]) ? answers[i].filter((k) => Number.isInteger(k) && k >= 0 && k < q.options.length) : [];
      return a.length ? (q.multi ? [...new Set(a)] : [a[0]]) : q.def;
    });
    job.note = String(note || '').slice(0, 2000);
    job.thread = [{ who: 'Zadání', text: job.request }];
    if (job.note) job.thread.push({ who: 'Doplnění', text: job.note });
    enqueue(job, { kind: 'build' });
  }

  /* ---- the queue ---------------------------------------------------------------- */

  function enqueue(job, todo) {
    touch(job);
    set(job, { stage: 'queued', todo, error: null, steps: [], cur: 0, queuedAt: iso(now()) });
    pump();
  }

  /** Start the oldest queued run when nothing else is running (the core lane's agent counts). */
  function pump() {
    if (stopped || run || !cfg.enabled || coreBusy()) return;
    const job = jobs.filter((j) => j.stage === 'queued').sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))[0];
    if (!job) return;
    const token = { id: job.id, abort: new AbortController() };
    run = token;
    work(job, token)
      .catch(async (e) => { if (alive(job, token)) await failed(job, humanError(e)); })
      .catch((e) => log(`build ${job.id}: ${e.message}`))
      .finally(() => { if (run === token) run = null; pump(); });
  }

  /** A run that did not get through: back to the last good round, or failed. */
  async function failed(job, reason) {
    log(`build "${job.short}": ${reason}`);
    if (!job.rounds.length) return set(job, { stage: 'failed', error: reason, steps: [], cur: 0 });
    await showRound(job, job.round, reason);
    return undefined;
  }

  /* ---- a run: agent → gate → (fix) → review ------------------------------------------ */

  async function work(job, token) {
    const { kind, text = '' } = job.todo || { kind: 'build' };
    set(job, { stage: 'building', steps: ['Připravuji podklady', 'Píšu plugin', 'Kontrola'], cur: 0 });
    await plugins.hold(job.pluginId);
    if (!alive(job, token)) return;
    if (kind === 'build') prepare(job);
    let prompt = kind === 'refine' ? refinePrompt(job, text) : buildPrompt(job);
    let result = null, summary = '';
    for (let attempt = 0; attempt <= FIX_ROUNDS; attempt++) {
      if (attempt) set(job, { stage: 'building', steps: ['Opravuji, co neprošlo', 'Kontrola'], cur: 0 });
      summary = (await agent(job, token, prompt)) || summary;
      if (!alive(job, token)) return;
      if (job.hook) { set(job, { stage: 'needs_hook', steps: [], cur: 0 }); return; }
      result = await checkAndLoad(job, token);
      if (!alive(job, token)) return;
      if (result.ok) break;
      log(`${job.pluginId}: kontrola ${attempt + 1} neprošla: ${result.problems.join(' | ').slice(0, 600)}`);
      prompt = fixPrompt(job, result.problems);
    }
    if (!result.ok) {
      const tail = result.problems.join('; ').replace(/\s+/g, ' ').slice(0, 400);
      await failed(job, `Ani po ${FIX_ROUNDS} opravách neprošla kontrola: ${tail}`);
      return;
    }
    const n = (job.rounds.at(-1)?.n || 0) + 1;
    keepRound(job, n);
    job.rounds.push({ n, ask: kind === 'refine' ? text : '', summary, version: result.manifest.version, at: iso(now()), hash: result.hash, check: job.check });
    job.thread.push({ who: `Kacey · kolo ${n}`, text: summary });
    job.name = job.isNew ? result.manifest.name : job.name;
    touch(job);
    set(job, { stage: 'review', round: n, steps: [], cur: 0, todo: null });
    log(`${job.pluginId}: kolo ${n} čeká na posouzení`);
  }

  /** The gate on the folder as it is, then the approved files into the live process. */
  async function checkAndLoad(job, token) {
    set(job, { stage: 'checking', steps: ['Kontroluji kód', 'Spouštím testy', 'Zkouším plugin spustit', 'Zapínám kandidáta'], cur: 0 });
    const r = await gate.check(job.pluginId, { onStep: (s) => { const i = job.steps.indexOf(s); if (alive(job, token) && i > 0) set(job, { cur: i }); } });
    if (!r.ok || !alive(job, token)) return r;
    set(job, { cur: 3 });
    const up = await load(job, r.hash, r.diff);
    if (!up.ok) return { ...r, ok: false, problems: [`Na skutečných datech kandidát nenaběhl: ${up.error}`] };
    job.check = { hash: r.hash, liveHash: liveHash(job), diff: r.diff, kept: r.kept, tests: r.tests, at: iso(now()) };
    return r;
  }

  async function load(job, hash, diff) {
    const migs = migrationsOf(candDir(job));
    // A migration the candidate already ran has changed or gone: its data starts over from the live copy.
    const reseed = !!job.migs && Object.entries(job.migs).some(([f, h]) => migs[f] !== h);
    const withhold = WITHHELD.filter((c) => diff?.capabilities.added.includes(c));
    const r = await plugins.load(job.pluginId, { hash, withhold, reseed });
    if (r.ok) job.migs = migs; else await plugins.hold(job.pluginId);
    return r;
  }

  function migrationsOf(dir) {
    const d = path.join(dir, 'migrations');
    if (!existsSync(d)) return {};
    return Object.fromEntries(readdirSync(d).map((f) => [f, createHash('sha256').update(readFileSync(path.join(d, f))).digest('hex')]));
  }

  function liveHash(job) {
    const live = plugins.get(job.pluginId);
    if (!live) return null;
    // Only what the plugin is made of: a leftover test/.tmp is not a change.
    const h = createHash('sha256');
    const ok = sourceFilter(live.dir);
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(dir, e.name);
        if (!ok(p)) continue;
        if (e.isDirectory()) walk(p); else if (e.isFile()) { h.update(path.relative(live.dir, p)); h.update(readFileSync(p)); }
      }
    };
    walk(live.dir);
    return h.digest('hex');
  }

  /** A clean candidate folder: a copy of the live plugin, or a manifest to start from. */
  function prepare(job) {
    const dir = candDir(job);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    mkdirSync(plugins.candidatesDir, { recursive: true });
    if (!job.isNew) {
      const live = plugins.get(job.pluginId);
      if (!live) throw new Error(`plugin ${job.pluginId} už neexistuje`);
      cpSync(live.dir, dir, { recursive: true, filter: sourceFilter(live.dir) });
      return;
    }
    if (plugins.get(job.pluginId)) throw new Error(`plugin ${job.pluginId} mezitím vznikl`);
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify({
      id: job.pluginId, name: job.short, version: '0.1.0', description: job.title, engines: { kacey: '^2.0.0' }, author: 'Kacey', icon: 'puzzle',
      enabledByDefault: true, capabilities: [], provides: [], requires: [], enhances: [], tools: [], builtinTools: [], frames: [], clientFrames: [],
      events: { emits: [], subscribes: [] }, jobs: [], routes: [], appSections: [], settings: {},
      surfaces: { views: [], blocks: [], headerChips: [], chatCards: [], overlays: [], takeovers: [], settingsGroups: [] },
      hostServices: [], sideEffects: [], devices: ['phone', 'desktop'], design: 'pending',
    }, null, 2)}\n`);
  }

  function keepRound(job, n) {
    const to = roundDir(job, n);
    rmSync(to, { recursive: true, force: true });
    cpSync(candDir(job), to, { recursive: true });
  }

  /** Put a kept round back into the candidate folder and run it (its files passed the gate already). */
  async function showRound(job, n, error = null) {
    const round = job.rounds.find((r) => r.n === n);
    await plugins.hold(job.pluginId);
    const dir = candDir(job);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    cpSync(roundDir(job, n), dir, { recursive: true });
    const up = await load(job, round.hash, round.check?.diff);
    set(job, {
      stage: 'review', round: n, check: round.check, steps: [], cur: 0, todo: null,
      error: up.ok ? error : `${error ? `${error} ` : ''}Kolo ${n} nenaběhlo: ${up.error}`,
    });
  }

  /* ---- the agent -------------------------------------------------------------------- */

  async function agent(job, token, prompt) {
    const guard = createGuard({ root: plugins.root, pluginsDir: plugins.pluginsDir, candidatesDir: plugins.candidatesDir, id: job.pluginId });
    job.hook = null;
    const tools = makeTools(guard, {
      log: (m) => log(m),
      check: async () => gate.check(job.pluginId),
      report: (steps, cur) => {
        if (!alive(job, token) || job.stage !== 'building') return;
        const plan = steps || (job.steps.length > 2 ? job.steps.slice(1, -1) : ['Píšu plugin']);
        set(job, { steps: ['Připravuji podklady', ...plan, 'Kontrola'], cur: 1 + Math.min(cur, plan.length - 1) });
      },
      needHook: (text) => { if (alive(job, token)) set(job, { hook: text.trim() }); },
    });
    set(job, { cur: Math.min(1, job.steps.length - 1) });
    if (testAgent) return testAgent({ prompt, tools, job, dir: guard.dir, signal: token.abort.signal });
    return runAgent({ prompt, cfg, dir: guard.dir, tools, abort: token.abort, log });
  }

  function scope(job) {
    const answers = job.questions.map((q, i) => `- ${q.title} → ${(job.answers?.[i] || q.def).map((k) => q.options[k]).join(', ')}`);
    return [
      job.isNew ? `Build a NEW plugin with the id "${job.pluginId}". Its folder holds only a manifest.json to start from.`
        : `CHANGE the plugin "${job.pluginId}" (${job.name}). Its folder holds a copy of the live version; the live one stays readable at plugins/${job.pluginId}/.`,
      `The owner asked (Czech): "${job.request}"`,
      `What to build:\n${job.bullets.map((b) => `- ${b}`).join('\n')}`,
      `Where it shows: ${job.area || 'you decide'}. Platforms: ${job.platforms.join(', ')}.`,
      answers.length ? `Agreed details:\n${answers.join('\n')}` : '',
      job.note ? `The owner added: "${job.note}"` : '',
    ].filter(Boolean).join('\n\n');
  }
  const buildPrompt = (job) => `${scope(job)}\n\nFinish it for real use: data, empty and error states, the phone layout, a test, README.md and CHANGELOG.md. The owner then compares it live.`;
  const refinePrompt = (job, text) => `${scope(job)}\n\nYour plugin is already there (round ${job.round}) and the owner has tried it. Now they ask:\n"${text}"\n\nChange exactly that and keep the rest.${
    job.rounds.length ? `\n\nEarlier rounds:\n${job.rounds.slice(-6).map((r) => `- ${r.ask ? `"${r.ask}" → ` : ''}${r.summary}`).join('\n')}` : ''}`;
  const fixPrompt = (job, problems) => `${scope(job)}\n\nYour files are in the folder, but the gate refused them:\n- ${problems.join('\n- ').slice(0, 6000)}\n\nFix the cause (not by weakening the test, unless the test is wrong) and call \`check\`.`;

  /* ---- the review -------------------------------------------------------------------- */

  /** A remark from the card or the chat. Nothing runs until refine() confirms it. */
  function feedback(id, text) {
    const job = need(id, ['review', 'failed', 'needs_hook', 'paused']);
    const ask = String(text || '').trim().slice(0, 4000);
    if (!ask) throw httpError(400, 'Napiš, co se má změnit.');
    touch(job);
    set(job, { pending: { text: ask, at: iso(now()) } });
    return job;
  }

  function dropFeedback(id) { const job = need(id, OPEN); touch(job); set(job, { pending: null }); }

  /** The owner's confirmation of the waiting remark (possibly edited in the card). */
  function refine(id, { text } = {}) {
    const job = need(id, ['review', 'failed', 'needs_hook', 'paused']);
    const ask = String(text || job.pending?.text || '').trim().slice(0, 4000);
    if (!ask) throw httpError(400, 'Napiš, co se má změnit.');
    job.pending = null;
    job.askAccept = false;
    job.hook = null;
    job.thread.push({ who: 'Připomínka', text: ask });
    enqueue(job, job.rounds.length || existsSync(candDir(job)) ? { kind: 'refine', text: ask } : { kind: 'build' });
  }

  /** "Zkusit znovu" after a failure without a usable round. */
  function retry(id) {
    const job = need(id, ['failed']);
    job.hook = null;
    enqueue(job, { kind: 'build' });
  }

  /** "Vrátit předchozí kolo": the newest round is dropped, the one before runs again. */
  async function back(id) {
    const job = need(id, ['review']);
    const at = job.rounds.findIndex((r) => r.n === job.round);
    if (at < 1) throw httpError(409, 'Předchozí kolo není.');
    if (run?.id === job.id) throw httpError(409, 'Zrovna se na tom pracuje.');
    const gone = job.rounds.splice(at);
    job.askAccept = false;
    job.thread.push({ who: 'Návrat', text: `Zpět na kolo ${job.rounds.at(-1).n}.` });
    touch(job);
    await showRound(job, job.rounds.at(-1).n);
    for (const r of gone) rmSync(roundDir(job, r.n), { recursive: true, force: true });
  }

  function runJob(id, name) {
    const job = need(id, ['review']);
    touch(job); save();
    if (!plugins.runJob(job.pluginId, String(name || ''))) throw httpError(404, 'Taková úloha u kandidáta není.');
  }

  async function restart(id) {
    const job = need(id, ['review', 'paused']);
    touch(job);
    if (!job.rounds.length) throw httpError(409, 'Není co spustit.');
    await showRound(job, job.round);
  }

  /** From the chat ("přijmi to"): the card asks for the button. Never accepts by itself. */
  function askAccept(id) { const job = need(id, ['review']); touch(job); set(job, { askAccept: true }); return job; }

  /* ---- accept / reject ----------------------------------------------------------------- */

  async function accept(id, { ticks = [] } = {}) {
    const job = need(id, ['review']);
    const left = mustTick(job).filter((c) => !ticks.includes(c));
    if (left.length) throw httpError(400, `Nejdřív potvrď schopnosti: ${left.join(', ')}.`);
    if (plugins.get(`${job.pluginId}@candidate`)?.status !== 'running') throw httpError(409, 'Kandidát neběží — nejdřív ho spusť znovu nebo oprav.');
    if (!!plugins.get(job.pluginId) === job.isNew) throw httpError(409, job.isNew ? 'Plugin s tímhle jménem mezitím vznikl.' : 'Plugin mezitím zmizel.');
    touch(job);
    set(job, { stage: 'accepting', error: null, askAccept: false, pending: null, steps: ['Kontroluji soubory', 'Vyměňuji verzi', 'Zapisuji do gitu'], cur: 0 });
    try {
      // The live plugin moved on since the gate: what passed then may not fit now.
      if (liveHash(job) !== job.check.liveHash) {
        const g = await gate.check(job.pluginId);
        if (!g.ok) throw new Error(`Živá verze se mezitím změnila a kandidát teď neprošel kontrolou: ${g.problems.join('; ').slice(0, 400)}`);
        if (g.hash !== job.check.hash) throw new Error('Soubory kandidáta se od kontroly změnily.');
      }
      const clean = await dirtyBefore(job.pluginId);
      set(job, { cur: 1 });
      const r = await plugins.accept(job.pluginId, { hash: job.check.hash });
      if (!r.ok) throw new Error(r.rolledBack ? `Nová verze nenaběhla (${r.error}). Vrátila jsem předchozí verzi i její data.` : r.error);
      set(job, { cur: 2 });
      job.commit = clean.ok ? await commit(job) : { ok: false, error: clean.error };
      job.version = plugins.get(job.pluginId)?.version || null;
      finish(job);
      log(`${job.pluginId} přijat${job.commit.ok ? `, commit ${job.commit.sha}` : ` — bez commitu: ${job.commit.error}`}`);
    } catch (e) {
      set(job, { stage: 'review', steps: [], cur: 0, error: e.message });
      throw httpError(409, e.message);
    }
  }

  function finish(job) {
    rmSync(path.join(buildsDir, job.id), { recursive: true, force: true });
    set(job, { stage: 'done', doneAt: iso(now()), rounds: [], steps: [], cur: 0, error: null, migs: null });
    const old = jobs.filter((j) => j.stage === 'done').slice(0, -10);
    if (old.length) { jobs = jobs.filter((j) => !old.includes(j)); save(); }
  }

  /** "Zamítnout" / "Zastavit a zahodit": the code goes to the archive, folder and data go away. */
  async function reject(id) {
    const job = need(id, OPEN.filter((s) => s !== 'accepting'));
    if (ASKING.includes(job.stage)) return cancel(id);
    jobs = jobs.filter((j) => j !== job);            // a run in flight is no longer alive()
    if (run?.id === job.id) run.abort.abort();
    save();
    let archived = null;
    const dir = candDir(job);
    if (existsSync(dir)) {
      archived = path.join(buildsDir, 'archive', `${job.pluginId}-${iso(now()).replace(/[:.]/g, '-')}`);
      mkdirSync(path.dirname(archived), { recursive: true });
      cpSync(dir, archived, { recursive: true, filter: sourceFilter(dir) });
      const all = readdirSync(path.dirname(archived)).map((f) => ({ f, at: f.slice(-24) })).sort((a, b) => a.at.localeCompare(b.at));
      for (const { f } of all.slice(0, -20)) rmSync(path.join(path.dirname(archived), f), { recursive: true, force: true });
    }
    await plugins.reject(job.pluginId);
    rmSync(path.join(buildsDir, job.id), { recursive: true, force: true });
    log(`${job.pluginId}: kandidát zamítnut, kód v ${archived || '—'}`);
    return { archived };
  }

  /** A finished card the owner has read. */
  function dismiss(id) { const job = need(id, ['done']); jobs = jobs.filter((j) => j !== job); save(); }

  /** needs_hook → a core-lane request with the agent's words (its own popup asks again). */
  function toCore(id) {
    const job = need(id, ['needs_hook']);
    const r = deps.coreRequest({
      title: `Skeleton — ${job.short}`.slice(0, 80), short: job.short.slice(0, 40), slug: `skeleton-${job.pluginId}`,
      request: job.hook, bullets: ['Doplnit do skeletonu, co plugin potřebuje', `Popsat to v SKELETON-API.md, aby šel plugin ${job.pluginId} dokončit`],
      area: 'Skeleton pluginů', platforms: job.platforms, view: 'main',
    }, job.sessionId);
    if (!r.ok) throw httpError(409, r.text);
    touch(job); save();
  }

  /* ---- git --------------------------------------------------------------------------------- */

  function git(args) {
    return new Promise((resolve, reject) => {
      execFile('git', ['-c', 'user.name=Kacey', '-c', 'user.email=kacey@localhost', ...args],
        { cwd: cfg.repo, timeout: 60000, maxBuffer: 16 << 20, windowsHide: true },
        (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').slice(-2).join(' '))) : resolve(String(stdout).trim())));
    });
  }
  /** The plugin's folder inside the checkout, or null when the plugins are not in it. */
  async function pathspec(id) {
    const top = realpathSync.native(await git(['rev-parse', '--show-toplevel']));
    const rel = path.relative(top, path.join(realpathSync.native(plugins.pluginsDir), id)).replace(/\\/g, '/');
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
  }

  /** Were there uncommitted changes in the plugin's folder already? Then the commit is the owner's. */
  async function dirtyBefore(id) {
    try {
      const spec = await pathspec(id);
      if (!spec) return { ok: false, error: 'plugins/ není v gitu, ze kterého Kacey běží' };
      if (await git(['status', '--porcelain', '--', `:(literal)${spec}`])) return { ok: false, error: 've složce pluginu už byly neuložené změny' };
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message.slice(0, 200) }; }
  }

  /* Only this folder: `commit --only -- <path>` leaves whatever else is staged or changed alone. */
  async function commit(job) {
    try {
      const spec = `:(literal)${await pathspec(job.pluginId)}`;
      await git(['add', '-A', '--', spec]);
      const version = plugins.get(job.pluginId)?.version || '';
      await git(['commit', '--only', '-m', `${job.isNew ? 'Plugin' : 'Změna pluginu'} ${job.pluginId} ${version} — ${job.title}`, '--', spec]);
      return { ok: true, sha: (await git(['rev-parse', '--short', 'HEAD'])) };
    } catch (e) { return { ok: false, error: e.message.slice(0, 200) }; }
  }

  /* ---- lifecycle ------------------------------------------------------------------------------ */

  /** Candidates nobody touched for IDLE_DAYS stop running; folder and data stay. */
  async function pauseIdle() {
    const limit = now().getTime() - IDLE_DAYS * 86400000;
    for (const job of jobs.filter((j) => j.stage === 'review' && Date.parse(j.touchedAt) < limit)) {
      await plugins.hold(job.pluginId);
      if (job.stage === 'review') set(job, { stage: 'paused' });
      log(`${job.pluginId}: kandidát ${IDLE_DAYS} dní bez zájmu — uspán`);
    }
  }

  /**
   * After a start of Kacey. The host has already loaded the approved candidates
   * and undone a cut-off accept; the jobs follow. Never throws.
   */
  async function init() {
    jobs = (kv.get(KV, []) || []).filter((j) => j && j.id && j.pluginId);
    const cut = 'Práci přerušil restart Kacey.';
    for (const job of [...jobs]) {
      try {
        if (job.stage === 'accepting') {
          const live = plugins.get(job.pluginId);
          let same = false;
          try { same = !!live && plugins.treeHash(live.dir) === job.check?.hash; } catch { /* not the same */ }
          if (live && (same || !plugins.entry(job.pluginId))) {
            if (plugins.entry(job.pluginId)) await plugins.reject(job.pluginId);
            // the swap was finished, only the end of it was cut off
            job.commit = { ok: false, error: 'přerušil to restart' };
            job.version = plugins.get(job.pluginId).version;
            finish(job);
          } else await failed(job, `${cut} Plugin zůstal ve verzi před přijetím.`);
        } else if (['building', 'checking'].includes(job.stage)) {
          await plugins.hold(job.pluginId);
          await failed(job, cut);
        } else if (job.stage === 'review' && plugins.get(`${job.pluginId}@candidate`)?.status !== 'running' && !plugins.entry(job.pluginId)?.hash) {
          await showRound(job, job.round, job.error);
        }
      } catch (e) { log(`${job.pluginId}: obnova po startu: ${e.message}`); set(job, { stage: 'failed', error: `${cut} (${e.message})`, steps: [] }); }
      if (stopped) return;
    }
    await pauseIdle();
    save();
    pump();
  }

  function stop() { stopped = true; try { run?.abort.abort(); } catch { /* gone */ } run = null; }

  return {
    snapshot, request, cancel, start, feedback, dropFeedback, refine, retry, back, runJob, restart, askAccept, accept, reject, dismiss, toCore,
    pauseIdle, pump, init, stop,
    get: byId, running: () => !!run,
    refresh: () => { if (!stopped) deps.changed?.(); },
    _test: { setAgent(fn) { testAgent = fn; }, gate },
  };
}

function humanError(err) {
  const t = String(err?.message || err);
  if (/rate.?limit|429/i.test(t)) return 'Došel limit Claude.';
  if (/authentication|not logged in|invalid api key|401/i.test(t)) return 'Claude tu není přihlášený.';
  if (/ECONN|ENOTFOUND|fetch failed|network/i.test(t)) return 'Server se nedostal ke Claude.';
  return `Nepovedlo se: ${t.slice(0, 300)}`;
}
