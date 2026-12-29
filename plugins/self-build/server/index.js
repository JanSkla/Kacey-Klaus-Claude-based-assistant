/**
 * self-build — server. Improving Kacey from the chat.
 *
 * Kacey 1: selfupdate.js (the job), server.js (/api/upgrade/*, the /preview/
 * proxy, upgradeRoute, the `upgrade` frame on connect, the history's upgrade
 * marks), app-tools.js (app_upgrade_request + setUpgradeHandler + VIEW_NAMES),
 * config.js (SELFUPDATE, UPGRADE_*, PREVIEW_PORT …), frameproxy.js.
 *
 * Two lanes (DECISIONS D9). The PLUGIN LANE (pluginlane.js, SKELETON-API §8)
 * is the usual one: a strict coding agent writes a new plugin or a change to
 * one as a candidate, a gate checks it, it runs beside the live version, the
 * owner compares, comments and accepts it without a restart. The CORE LANE
 * (corelane.js) is for the skeleton and the shell: a git worktree on
 * kaceyFeature/<slug>, a live preview of the branch on PORT+10 framed at
 * /preview/, compare, refine, approve, switch = merge + the core restart.
 *
 *   routes   /api/upgrade, /api/upgrade/{start,cancel,refine,restore,rev,approve,discard,switch}
 *            /preview/*  (the branch's preview through Kacey's origin; its
 *            WebSocket /preview/ws through ctx.ws.upgrade)
 *            /p/self-build/builds, /p/self-build/builds/:id/{start,cancel,feedback,refine,
 *            retry,back,restart,run-job,accept,reject,dismiss,core}  (the plugin lane)
 *   tools    build_feedback, build_accept (both only fill the card: the owner confirms there)
 *   tool     app_upgrade_request (its `view` enum = the view registry, rebuilt
 *            when plugins come and go)
 *   frame    upgrade  { enabled, job, last, switching? }
 *   frame    builds   { enabled, builds: [...] }  (the plugin lane)
 *   service  selfbuild.v1  (README.md)
 *   history  ctx.history.tags: the chats that asked for an improvement → "vylepšení"
 */

import express from 'express';
import { z } from 'zod';

import { readConfig } from './config.js';
import { createCoreLane } from './corelane.js';
import { createPluginLane } from './pluginlane.js';

let lane = null;
let builds = null;

/** The views app_upgrade_request may target: the registry minus this plugin's own comparison. */
function targetViews(ctx) {
  let list = [];
  try { list = ctx.registry.views(); } catch { list = []; }
  const own = new Set((ctx.manifest.surfaces?.views || []).map((v) => v.id));
  const out = list.filter((v) => v && v.id && !own.has(v.id));
  return out.length ? out : [{ id: 'main', title: 'Chat' }];
}

function defineRequestTool(ctx) {
  const views = targetViews(ctx);
  const ids = views.map((v) => v.id);
  ctx.tools.define({
    name: 'app_upgrade_request',
    description:
      'Pán chce NOVOU FUNKCI nebo ZMĚNU APLIKACE samotné (obrazovky, ovládání, chování Kacey jako programu) — ' +
      '„přidej funkci…“, „chci, aby úkoly šly třídit…“, „předělej kalendář…“. Neslouží pro data (přidat úkol, ' +
      'změnit rutinu, zapsat do deníku) — na ta máš jiné nástroje. Otevře pánovi okno se zadáním; po potvrzení ' +
      'změnu navrhne programátorský agent a pán ji porovná vedle běžící verze. ' +
      'Dvě dráhy (lane): "plugin" je VÝCHOZÍ — nový plugin, nebo změna existujícího; běží hned vedle současné verze a ' +
      'přijímá se bez restartu. "core" jen pro to, co plugin neumí: skeleton, chat, navigace, rozložení, společný vzhled. ' +
      'Mimo dosah obou jsou hlasové sidecary v Pythonu, aplikace pro Android a manifest či service worker PWA — ' +
      'tam nástroj nevolej a řekni to. ' +
      'Otázky (questions) přidej jen tehdy, když rozsah nejde rozumně odhadnout — nejvýš tři, každá s výchozí volbou.',
    schema: {
      lane: z.enum(['plugin', 'core']).describe('"plugin", kdykoli to plugin unese; "core" jen pro skeleton a společný rám aplikace'),
      plugin: z.string().min(2).max(31).optional().describe('lane plugin: id měněného pluginu, nebo ASCII id nového ("piti-vody"). Existující: ' +
        pluginList(ctx).map((p) => `${p.id} = ${p.name}`).join(', ')),
      new_plugin: z.boolean().optional().describe('true = vznikne nový plugin s tímhle id'),
      title: z.string().min(3).max(80).describe('Název vylepšení česky, „Oblast — co“: "Úkoly — třídění podle skupin"'),
      short: z.string().min(3).max(40).describe('Krátký název do čipu a karty: "Úkoly — skupiny"'),
      slug: z.string().min(2).max(40).describe('ASCII pro název větve: "ukoly-skupiny"'),
      request: z.string().min(3).max(1000).describe('Co pán řekl, jeho slovy'),
      bullets: z.array(z.string().min(3).max(120)).min(1).max(5).describe('„Co navrhnu“ — 2–4 konkrétní body'),
      area: z.string().min(2).max(120).describe('Kde se to projeví: "Úkoly · Dnešní úkoly na domovské"'),
      platforms: z.array(z.enum(['desktop', 'telefon'])).min(1).max(2),
      view: z.enum(ids).describe('Obrazovka, na které je změna nejlíp vidět (porovnání se otevře na ní): ' +
        views.map((v) => `${v.id} = ${v.title}`).join(', ')),
      questions: z.array(z.object({
        title: z.string().min(3).max(100).describe('Otázka: "Jak vznikají skupiny?"'),
        key: z.string().min(2).max(24).describe('Krátký popisek do shrnutí: "Skupiny"'),
        multi: z.boolean().describe('Jde vybrat víc možností'),
        options: z.array(z.string().min(1).max(60)).min(2).max(5),
        default: z.array(z.number().int().min(0).max(4)).min(1).max(5).describe('Index(y) výchozí volby'),
      })).max(3).optional(),
    },
    handler: async (args, turn) => {
      if (!lane || !lane.snapshot().enabled) return 'Vylepšování aplikace tu není zapnuté. Řekni to pánovi jednou větou.';
      const sessionId = turn?.sessionId || null;
      // Without a lane (an older chat): a named plugin means the plugin lane.
      const plugin = args.lane ? args.lane === 'plugin' : !!(args.plugin || args.new_plugin);
      const r = plugin ? builds.request(args, sessionId) : lane.request(args, sessionId);
      if (plugin && r.ok) lane.markSession(sessionId);
      return r.text;
    },
  });
}

/** The plugins a change can be asked for: live, without this one. */
function pluginList(ctx) {
  try { return ctx.plugins.list().filter((p) => !p.candidate && p.id !== ctx.id); } catch { return []; }
}

/** The build the owner has pinned to the chat ("úprava: …"), or null. */
function pinned(ctx, turn) {
  const id = turn?.uiContext?.[ctx.id]?.build;
  return (typeof id === 'string' && builds?.get(id)) || null;
}

function defineBuildTools(ctx) {
  const find = (args, turn) => {
    const open = builds.snapshot().filter((b) => !['done', 'confirm', 'questions'].includes(b.stage));
    if (args.plugin) return open.find((b) => b.pluginId === args.plugin) || null;
    const pin = pinned(ctx, turn);
    return pin ? open.find((b) => b.id === pin.id) || null : open.length === 1 ? open[0] : null;
  };
  const NONE = 'Nevím, ke kterému sestavení to patří. Zeptej se pána, nebo přidej plugin (id).';
  const act = (fn) => { try { return fn(); } catch (err) { return err.message; } };
  ctx.tools.define({
    name: 'build_feedback',
    description: 'Předá připomínku k rozpracovanému pluginu (kandidátovi) na jeho kartu: „ten graf udělej větší“, „přidej tlačítko zpět“. ' +
      'Nic nespustí — úpravu potvrdí pán na kartě.',
    schema: {
      text: z.string().min(3).max(2000).describe('Připomínka pánovými slovy, úplná a srozumitelná sama o sobě'),
      plugin: z.string().optional().describe('id pluginu, když není jasné, o které sestavení jde'),
    },
    handler: async (args, turn) => act(() => {
      const b = find(args, turn);
      if (!b) return NONE;
      builds.feedback(b.id, args.text);
      return `Připomínka je na kartě sestavení „${b.short}“. Řekni pánovi jednou větou, ať ji tam potvrdí — do té doby se nic neděje.`;
    }),
  });
  ctx.tools.define({
    name: 'build_accept',
    description: 'Jen když pán VÝSLOVNĚ řekne, že kandidáta přijímá („přijmi to“, „ber to“). Otevře na kartě potvrzení; ' +
      'přijetí samo neprovede. Nikdy ho nevolej z vlastního úsudku, že je hotovo.',
    schema: { plugin: z.string().optional().describe('id pluginu, když není jasné, o které sestavení jde') },
    handler: async (args, turn) => act(() => {
      const b = find(args, turn);
      if (!b) return NONE;
      builds.askAccept(b.id);
      return 'Na kartě čeká potvrzení. Řekni pánovi jednou větou, ať přijetí potvrdí tlačítkem.';
    }),
  });
}

const WAITING = '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">' +
  '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#161616;color:#9a9a9a;font:14px Consolas,monospace">' +
  'Náhled ještě neběží.</body>';

export async function start(ctx) {
  const cfg = readConfig({ env: (n) => ctx.env(n), config: ctx.config, dir: ctx.dir });

  lane = createCoreLane({
    cfg,
    kv: ctx.kv,
    log: (...a) => ctx.log('[core lane]', ...a),
    broadcast: (frame) => { ctx.frames.broadcast(frame); builds?.pump(); },
    views: () => targetViews(ctx),
    restart: (reason) => ctx.system.restart(reason),
    restartRequired: (text) => ctx.restartRequired(text),
  });
  const mine = lane;
  ctx.onStop(() => mine.stop());

  const buildsFrame = () => ({ enabled: cfg.enabled, builds: builds ? builds.snapshot() : [] });
  builds = createPluginLane({
    cfg,
    kv: ctx.kv,
    plugins: ctx.plugins,
    log: (...a) => ctx.log('[plugin lane]', ...a),
    changed: () => ctx.frames.broadcast({ type: 'builds', ...buildsFrame() }),
    coreBusy: () => mine.agentBusy(),
    coreRequest: (spec, sessionId) => mine.request(spec, sessionId),
    // Tests only: a scripted stand-in for the coding agent.
    agent: process.env.KACEY_TEST === '1' ? globalThis.kaceyBuildAgent : null,
  });
  const mineBuilds = builds;
  ctx.onStop(() => mineBuilds.stop());
  // A candidate that crashed, was switched off, or came back: the card says so.
  ctx.plugins.onChange(() => mineBuilds.refresh());
  ctx.schedule.daily('04:10', () => mineBuilds.pauseIdle(), 'idle-candidates');

  /* ---- the tool ---------------------------------------------------------- */
  ctx.tools.instructions('Novou funkci nebo změnu aplikace samotné předáš přes app_upgrade_request ' +
    '(otevře pánovi okno se zadáním). Data — úkoly, rutinu, deník, kalendář — tímhle neměň.');
  defineRequestTool(ctx);
  // The `view` enum follows the registry: rebuilt when a plugin comes or goes
  // (open chats pick it up at their next turn — the session is recycled anyway).
  ctx.events.on('plugin.enabled', () => defineRequestTool(ctx));
  ctx.events.on('plugin.disabled', () => defineRequestTool(ctx));
  defineBuildTools(ctx);
  ctx.turn.context((turn) => {
    const b = pinned(ctx, turn);
    if (!b || !cfg.enabled) return '';
    return `Pán má v chatu připnuté sestavení „${b.short}“ (plugin ${b.pluginId}, stav ${b.stage}). Co říká k jeho vzhledu nebo chování, ` +
      'předej nástrojem build_feedback; nic z toho nedělej sama a o přijetí nerozhoduj. Na ostatní odpovídej normálně.';
  });

  /* ---- routes (Kacey 1 server.js, unchanged paths and answers) ----------- */
  const r = ctx.routes;
  const upJson = express.json({ limit: '32kb' });
  const upgradeRoute = (fn) => async (req, res) => {
    if (!cfg.enabled) return res.status(404).json({ error: 'Vylepšování aplikace je vypnuté.' });
    try {
      const out = await fn(req.body || {});
      res.json({ ok: true, ...(out || {}), ...lane.snapshot() });
    } catch (err) {
      if (!err.status) ctx.log(`upgrade: ${err.message}`);
      res.status(err.status || 500).json({ error: err.message });
    }
  };
  /* The plugin lane. Every step is the owner's own click on the card. */
  const buildRoute = (fn) => async (req, res) => {
    if (!cfg.enabled) return res.status(404).json({ ok: false, error: 'Vylepšování aplikace je vypnuté.' });
    try {
      const out = await fn(String(req.params.id || ''), req.body || {});
      return res.json({ ok: true, ...(out && out.archived !== undefined ? { archived: out.archived } : {}), ...buildsFrame() });
    } catch (err) {
      if (!err.status) ctx.log(`builds: ${err.stack || err.message}`);
      return res.status(err.status || 500).json({ ok: false, error: err.message });
    }
  };
  r.get('/builds', (_req, res) => res.json({ ok: true, ...buildsFrame() }));
  const step = (name, fn) => r.post(`/builds/:id/${name}`, upJson, buildRoute(fn));
  step('start', (id, b) => builds.start(id, { answers: b.answers, note: b.note }));
  step('cancel', (id) => builds.cancel(id));
  step('feedback', (id, b) => { if (b.text) builds.feedback(id, b.text); else builds.dropFeedback(id); });
  step('refine', (id, b) => builds.refine(id, { text: b.text }));
  step('retry', (id) => builds.retry(id));
  step('back', (id) => builds.back(id));
  step('restart', (id) => builds.restart(id));
  step('run-job', (id, b) => builds.runJob(id, b.name));
  step('accept', (id, b) => builds.accept(id, { ticks: Array.isArray(b.ticks) ? b.ticks.map(String) : [] }));
  step('reject', (id) => builds.reject(id));
  step('dismiss', (id) => builds.dismiss(id));
  step('core', (id) => builds.toCore(id));
  // eslint-disable-next-line no-unused-vars
  r.use('/builds', (err, _req, res, _next) => res.status(err.status || 400).json({ ok: false, error: err.message }));

  r.get('/api/upgrade', (_req, res) => res.json(lane.snapshot()));
  r.post('/api/upgrade/start', upJson, upgradeRoute((b) => lane.start({ answers: b.answers, note: b.note })));
  r.post('/api/upgrade/cancel', upJson, upgradeRoute(() => lane.cancel()));
  r.post('/api/upgrade/refine', upJson, upgradeRoute((b) => lane.refine({ text: b.text })));
  r.post('/api/upgrade/restore', upJson, upgradeRoute(() => lane.restorePrev()));
  r.post('/api/upgrade/rev', upJson, upgradeRoute((b) => lane.viewRev(Number(b.n))));
  r.post('/api/upgrade/approve', upJson, upgradeRoute(() => lane.approve()));
  r.post('/api/upgrade/discard', upJson, upgradeRoute((b) => lane.discard({ keep: b.keep === true })));
  r.post('/api/upgrade/switch', upJson, upgradeRoute(() => lane.switchNow()));
  // JSON errors (a bad JSON body) instead of Express's HTML page.
  // eslint-disable-next-line no-unused-vars
  r.use('/api/upgrade', (err, _req, res, _next) => res.status(err.status || 400).json({ error: err.message }));

  /* The branch's preview, framed in the comparison at /preview/ on this origin,
     not on its port (core/frameproxy.js says why). A preview process never
     serves one of its own (cfg.enabled is false there). */
  const preview = ctx.frameProxy({ prefix: '/preview', target: lane.previewUrl, waiting: WAITING, headers: lane.previewHeaders });
  r.use('/preview', (req, res) => (cfg.enabled ? preview.http(req, res) : res.status(404).end()));

  /* ---- service, history, health ------------------------------------------- */
  ctx.services.provide('selfbuild.v1', {
    snapshot: () => lane.snapshot(),
    sessionsWithUpgrade: () => lane.sessionsWithUpgrade(),
  });

  /* The preview's own WebSocket (/preview/ws) through Kacey's origin: the
     skeleton routes the upgrade here (ctx.ws.upgrade, under the declared
     /preview prefix). */
  ctx.ws.upgrade('/preview/', (req, socket, head) => {
    if (!cfg.enabled) { try { socket.destroy(); } catch { /* gone */ } return; }
    preview.upgrade(req, socket, head);
  });

  ctx.history.tags(() => {
    const out = {};
    for (const id of lane.sessionsWithUpgrade()) out[id] = 'vylepšení';
    return out;
  });

  ctx.health(() => {
    const s = lane.snapshot();
    return {
      ok: true,
      detail: `${cfg.enabled ? 'zapnuto' : cfg.preview ? 'vypnuto (náhled)' : 'vypnuto (KACEY_SELFUPDATE=off)'}; ` +
        `větve v ${cfg.upgradeDir}; náhled na :${cfg.previewPort}; ` +
        (s.job ? `úloha „${s.job.short}“ (${s.job.stage})` : 'žádná úloha') + `; sestavení pluginů: ${builds.snapshot().map((b) => `${b.pluginId} (${b.stage})`).join(', ') || 'žádné'}`,
    };
  });

  lane.init();
  if (cfg.enabled) mineBuilds.init().catch((err) => ctx.log(`plugin lane: ${err.message}`));
  ctx.log(`core lane ${cfg.enabled ? 'on' : 'off'} (repo ${cfg.repo}, preview :${cfg.previewPort})`);
}

export async function stop() {
  lane = null;
  builds = null;
}
