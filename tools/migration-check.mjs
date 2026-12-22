// Would Kacey 2 take over this Kacey 1 database whole? (docs/redesign/MIGRATION.md)
//
//   node tools/migration-check.mjs [path to klaus.db]      default: $KLAUS_DB
//
// Reads klaus.db only: it is copied (VACUUM INTO) to a temporary folder, this checkout is started
// on the copy as a preview on 127.0.0.1 (KACEY_PREVIEW=1: no night run, screen, lights, music or
// self-build; no model is called), and every Kacey 1 row is looked up in the new kacey.db by its
// key and compared column by column. The folder is deleted at the end. Exit code 0 = all there.

import { spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2] || process.env.KLAUS_DB;
if (!source) { console.error('usage: node tools/migration-check.mjs <klaus.db>'); process.exit(2); }

const DEAD = 'http://127.0.0.1:9';   // the discard port: refused at once

/* Kacey 1 table -> [Kacey 2 table, key columns]. */
const TABLES = {
  kacey_task: ['p_tasks_task', ['task_id']],
  kacey_dream_suppress: ['p_tasks_suppress', ['source_key']],
  kacey_journal_entry: ['p_journal_entry', ['entry_id']],
  kacey_routine_block: ['p_routine_block', ['day', 'slot']],
  kacey_routine_override: ['p_routine_override', ['id']],
  kacey_routine_day: ['p_routine_day', ['date']],
  kacey_ruleset: ['p_night_and_morning_ruleset', ['ruleset_id']],
  kacey_rule: ['p_night_and_morning_rule', ['rule_id']],
  kacey_dream_run: ['p_night_and_morning_dream_run', ['logical_date']],
  kacey_proposal: ['p_night_and_morning_proposal', ['proposal_id']],
  kacey_event_flag: ['p_calendar_event_flag', ['event_id']],
  kacey_event_response: ['p_calendar_event_response', ['event_id']],
  kacey_notification: ['p_notifications_item', ['notif_id']],
  kacey_watcher: ['p_notifications_watcher', ['watcher_id']],
  kacey_photo: ['p_gallery_photo', ['photo_id']],
  kacey_whiteboard: ['p_whiteboards_board', ['board_id']],
  kacey_sticky: ['p_stickies_sticky', ['sticky_id']],
  kacey_file: ['p_storage_file', ['file_id']],
};

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const columns = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);

const dir = mkdtempSync(path.join(os.tmpdir(), 'kacey-migration-'));
let child = null;
let problems = 0;
const bad = (line) => { problems++; console.log(`  CHYBÍ  ${line}`); };
try {
  const klaus = path.join(dir, 'klaus.db');
  const src = new DatabaseSync(source, { readOnly: true });
  src.exec('PRAGMA busy_timeout = 10000');
  src.exec(`VACUUM INTO '${klaus.replace(/'/g, "''")}'`);
  src.close();
  console.log(`Node ${process.version}, kopie databáze ${(statSync(klaus).size / 1e6).toFixed(1)} MB`);

  const port = await freePort();
  const out = openSync(path.join(dir, 'server.log'), 'w');
  const env = {
    ...process.env, PORT: String(port), HOST: '127.0.0.1', KACEY_PREVIEW: '1', KACEY_SELFUPDATE: 'off', KACEY_WEATHER: 'off',
    KLAUS_DB: klaus, KACEY_DB: path.join(dir, 'kacey.db'), KACEY_DATA_DIR: path.join(dir, 'data'), KACEY_BRIEF_AUDIO_DIR: path.join(dir, 'brief-audio'),
    // Nothing here may reach the machine's real services: lightsd, nowplayingd, XTTS, STT, ollama, Python.
    LIGHTSD_URL: DEAD, KACEY_NOWPLAYING_URL: DEAD, XTTS_URL: DEAD, KACEY_STT_URL: DEAD, KACEY_EMBED_URL: DEAD, PYTHON_BIN: 'python-off', KACEY_MONITOR_CMD: '',
    KACEY_STORAGE_DIR: path.join(dir, 'storage'), KACEY_GALLERY_DIR: path.join(dir, 'gallery'), KACEY_WHITEBOARD_DIR: path.join(dir, 'whiteboard'),
  };
  delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.ANTHROPIC_API_KEY; delete env.KACEY_RESTART_CMD;
  const t0 = Date.now();
  child = spawn(process.execPath, ['server.js'], { cwd: REPO, env, stdio: ['ignore', out, out] });
  closeSync(out);
  const gone = new Promise((r) => child.once('exit', r));
  const log = () => readFileSync(path.join(dir, 'server.log'), 'utf8');
  let plugins = null;
  while (!plugins && Date.now() - t0 < 120000) {
    if (child.exitCode !== null) break;
    try { plugins = (await (await fetch(`http://127.0.0.1:${port}/api/plugins`)).json()).plugins; } catch { await wait(250); }
  }
  if (!plugins) throw new Error(`Kacey 2 nenaběhla:\n${log().slice(-3000)}`);
  const down = plugins.filter((p) => p.status !== 'running');
  console.log(`Kacey 2 běží po ${((Date.now() - t0) / 1000).toFixed(1)} s, pluginy ${plugins.length - down.length}/${plugins.length}`);
  for (const p of down) bad(`plugin ${p.id}: ${p.status} ${JSON.stringify(p.error || '')}`);

  const a = new DatabaseSync(klaus, { readOnly: true });
  const b = new DatabaseSync(path.join(dir, 'kacey.db'), { readOnly: true });
  const has = (db, t) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t);
  for (const { name } of a.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kacey\\_%' ESCAPE '\\' ORDER BY 1`).all()) {
    if (name === 'kacey_kv') continue;
    const n = a.prepare(`SELECT count(*) n FROM ${name}`).get().n;
    if (!TABLES[name]) { if (n) bad(`${name}: ${n} řádků, Kacey 2 tabulku nezná`); continue; }
    const [to, key] = TABLES[name];
    if (!has(b, to)) { bad(`${name}: tabulka ${to} nevznikla`); continue; }
    const mine = columns(a, name);
    const theirs = columns(b, to);
    const shared = mine.filter((c) => theirs.includes(c));
    const lost = mine.filter((c) => !theirs.includes(c));
    const find = b.prepare(`SELECT ${shared.join(', ')} FROM ${to} WHERE ${key.map((k) => `${k} = ?`).join(' AND ')}`);
    let missing = 0;
    const changed = {};
    for (const r of a.prepare(`SELECT ${shared.join(', ')} FROM ${name}`).iterate()) {
      const s = find.get(...key.map((k) => r[k]));
      if (!s) { missing++; continue; }
      for (const c of shared) if (r[c] !== s[c]) changed[c] = (changed[c] || 0) + 1;
    }
    const note = [lost.length && `sloupce navíc jen v Kacey 1: ${lost.join(', ')}`, Object.keys(changed).length && `jiné hodnoty: ${JSON.stringify(changed)}`].filter(Boolean).join('; ');
    if (missing) bad(`${name}: ${missing} z ${n} řádků${note ? ` (${note})` : ''}`);
    else console.log(`  ok     ${name}: ${n} řádků${note ? ` (${note})` : ''}`);
  }

  /* The small documents: how many items each list held, and holds now. */
  const kv = (db, t, k) => { const r = db.prepare(`SELECT value FROM ${t} WHERE key = ?`).get(k); try { return r ? JSON.parse(r.value) : null; } catch { return null; } };
  const size = (v) => {
    if (Array.isArray(v)) return v.length;
    if (!v || typeof v !== 'object') return v == null ? 0 : 1;
    const lists = Object.values(v).filter(Array.isArray);
    return lists.length ? lists.reduce((n, l) => n + l.length, 0) : Object.keys(v).length;
  };
  if (has(a, 'kacey_kv')) {
    for (const [from, to] of [['checklists', 'tasks:checklists'], ['timers.presets', 'timers:presets'], ['chat.sessions', 'chat.sessions'],
      ['morning.checklist', 'night-and-morning:morning.checklist'], ['morning.history', 'night-and-morning:morning.history'], ['routine.hours', 'routine:hours']]) {
      const x = size(kv(a, 'kacey_kv', from));
      const y = size(kv(b, 'core_kv', to));
      if (y < x) bad(`${from}: bylo ${x} položek, je ${y}`); else console.log(`  ok     ${from}: ${x} položek`);
    }
    const days = a.prepare(`SELECT count(*) n FROM kacey_kv WHERE key LIKE 'weather.%'`).get().n;
    const now = has(b, 'p_weather_day') ? b.prepare('SELECT count(*) n FROM p_weather_day').get().n : 0;
    if (now < days) bad(`počasí: bylo ${days} dnů, je ${now}`); else console.log(`  ok     počasí: ${days} dnů`);
  }
  a.close(); b.close();
  const errors = log().split('\n').filter((l) => /selhal|failed|error:|TypeError|SQLITE/i.test(l)).slice(0, 12);
  if (errors.length) console.log(`V logu:\n  ${errors.join('\n  ').slice(0, 2500)}`);
  child.kill();
  await gone;
  child = null;
} catch (err) {
  problems++;
  console.error(err.message);
} finally {
  if (child) child.kill();
  await wait(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(problems ? `Nalezeno problémů: ${problems}. Nepřecházej.` : 'Všechno je na místě.');
process.exitCode = problems ? 1 : 0;
