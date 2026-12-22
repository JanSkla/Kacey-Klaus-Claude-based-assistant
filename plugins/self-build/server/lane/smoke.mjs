/**
 * self-build, plugin lane — the smoke load: the candidate through the real
 * PluginHost, in the gate's own process (gate.js), on empty databases.
 *
 *   node smoke.mjs <root> <pluginsDir> <id> <dataDir>   → one JSON line { ok, error?, facts }
 *
 * <pluginsDir> holds the live version (if there is one), the providers it
 * requires and .candidates/<id>. The candidate starts, answers what it
 * registered, is accepted, starts again as the live plugin, and stops.
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pluginsDir, id, dataDir] = process.argv.slice(2);
const logs = [];
let over = false;
const done = (r) => {
  if (over) return;
  over = true;
  process.stdout.write(`\n${JSON.stringify(r)}\n`, () => process.exit(r.ok ? 0 : 1));
};
const fail = (error) => done({ ok: false, error: String(error).slice(0, 1500), logs: logs.slice(-15) });
process.on('uncaughtException', (e) => fail(`neošetřená chyba: ${e?.stack || e}`));
process.on('unhandledRejection', (e) => fail(`neošetřené odmítnutí: ${e?.stack || e}`));

try {
  const { createSkeleton } = await import(pathToFileURL(path.join(root, 'core', 'skeleton.js')).href);
  const { default: express } = await import('express');
  const skel = await createSkeleton({
    app: express(),
    log: (...a) => logs.push(a.map(String).join(' ').slice(0, 400)),
    config: { KACEY_DB: path.join(dataDir, 'kacey.db'), KLAUS_DB: path.join(dataDir, 'klaus.db'), KACEY_DATA_DIR: dataDir, pluginsDir },
  });
  await skel.start();
  const key = `${id}@candidate`;
  const rec = skel.host.get(key);
  if (!rec) throw new Error('kandidát se nenačetl');
  if (rec.status !== 'running') throw new Error(`kandidát nenaběhl: ${rec.error}`);
  const missing = rec.manifest.tools.filter((t) => !rec.reg.tools.has(t));
  if (missing.length) throw new Error(`nástroje z manifestu, které kód nedefinuje: ${missing.join(', ')}`);
  const undeclared = logs.filter((l) => /nedeklarovan/.test(l) && l.includes(`[${key}]`));
  if (undeclared.length) throw new Error(undeclared.join('; '));
  rec.reg.describe?.();
  await rec.reg.health?.();
  await skel.host.rescan();
  const r = await skel.host.acceptCandidate(id);
  if (!r.ok) throw new Error(`po přijetí nenaběhl: ${r.error}`);
  skel.llm({});                                   // its tool schemas turn into MCP tools
  const live = skel.host.get(id);
  const facts = { tools: [...live.reg.tools.keys()], jobs: skel.scheduler.list(id).map((j) => ({ name: j.name, kind: j.kind, at: j.at, ms: j.ms })) };
  await new Promise((res) => setTimeout(res, 300)); // a start that throws a moment later
  await skel.stop();
  done({ ok: true, facts });
} catch (e) { fail(e?.message || e); }
