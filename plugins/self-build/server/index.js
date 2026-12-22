/**
 * self-build — server. Improving Kacey from the chat.
 *
 * Kacey 1: selfupdate.js (the job), server.js (/api/upgrade/*, the /preview/
 * proxy, upgradeRoute, the `upgrade` frame on connect, the history's upgrade
 * marks), app-tools.js (app_upgrade_request + setUpgradeHandler + VIEW_NAMES),
 * config.js (SELFUPDATE, UPGRADE_*, PREVIEW_PORT …), frameproxy.js.
 *
 * Today this is the CORE LANE only (DECISIONS D9): the whole-app flow — a git
 * worktree on kaceyFeature/<slug>, a coding agent, a live preview of the
 * branch on PORT+10 framed at /preview/, compare, refine, approve, switch =
 * merge + the core restart. The PLUGIN LANE (a strict plugin coding agent
 * writing plugins/.candidates/<id>/, candidates side by side, hot accept)
 * comes next: the manifest already declares `plugins.manage` for it, and the
 * job model keeps a `lane` free (every job here is lane 'core').
 *
 *   routes   /api/upgrade, /api/upgrade/{start,cancel,refine,restore,rev,approve,discard,switch}
 *            /preview/*  (the branch's preview through Kacey's origin; its
 *            WebSocket /preview/ws through ctx.ws.upgrade)
 *   tool     app_upgrade_request (its `view` enum = the view registry, rebuilt
 *            when plugins come and go)
 *   frame    upgrade  { enabled, job, last, switching? }
 *   service  selfbuild.v1  (README.md)
 *   history  ctx.history.tags: the chats that asked for an improvement → "vylepšení"
 */

import express from 'express';
import { z } from 'zod';

import { readConfig } from './config.js';
import { createCoreLane } from './corelane.js';

let lane = null;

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
      'změnu navrhne programátorský agent na vlastní větvi a pán ji porovná vedle běžící verze. ' +
      'Otázky (questions) přidej jen tehdy, když rozsah nejde rozumně odhadnout — nejvýš tři, každá s výchozí volbou.',
    schema: {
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
      const r = lane.request(args, turn?.sessionId || null);
      return r.text;
    },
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
    broadcast: (frame) => ctx.frames.broadcast(frame),
    views: () => targetViews(ctx),
    restart: (reason) => ctx.system.restart(reason),
    restartRequired: (text) => ctx.restartRequired(text),
  });
  const mine = lane;
  ctx.onStop(() => mine.stop());

  /* ---- the tool ---------------------------------------------------------- */
  ctx.tools.instructions('Novou funkci nebo změnu aplikace samotné předáš přes app_upgrade_request ' +
    '(otevře pánovi okno se zadáním). Data — úkoly, rutinu, deník, kalendář — tímhle neměň.');
  defineRequestTool(ctx);
  // The `view` enum follows the registry: rebuilt when a plugin comes or goes
  // (open chats pick it up at their next turn — the session is recycled anyway).
  ctx.events.on('plugin.enabled', () => defineRequestTool(ctx));
  ctx.events.on('plugin.disabled', () => defineRequestTool(ctx));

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
  const preview = ctx.frameProxy({ prefix: '/preview', target: lane.previewUrl, waiting: WAITING });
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
        (s.job ? `úloha „${s.job.short}“ (${s.job.stage})` : 'žádná úloha'),
    };
  });

  lane.init();
  ctx.log(`core lane ${cfg.enabled ? 'on' : 'off'} (repo ${cfg.repo}, preview :${cfg.previewPort})`);
}

export async function stop() {
  lane = null;
}
