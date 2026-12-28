// Does this version take over a Kacey 2 database whole? (docs/redesign/MIGRATION.md, KC 2.0.19)
//
//   node tools/data-check.mjs <folder with copies of kacey.db and klaus.db> [checkout to start, default: this one]
//
// Give it COPIES: the server is started on them as a preview (KACEY_PREVIEW=1: no night run, screen,
// lights, music or self-build) and changes them. Files are taken from the checkout's data/ folder.
// Prints counts only, never what the records say. Exit code 0 = all there.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHistory } from '../plugins/night-and-morning/server/history.js';
import { readLists, readTags } from '../plugins/tasks/server/lists.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] || '');
const checkout = path.resolve(process.argv[3] || REPO);
const file = path.join(dir, 'kacey.db');
if (!process.argv[2] || !existsSync(file)) { console.error('usage: node tools/data-check.mjs <folder with kacey.db, klaus.db>'); process.exit(2); }
const DEAD = 'http://127.0.0.1:9';
const PORT = 18099;

let problems = 0;
const check = (ok, line) => { if (!ok) problems++; console.log(`  ${ok ? 'ok    ' : 'CHYBA '} ${line}`); };
const open = () => new DatabaseSync(file, { readOnly: true });
const kv = (db, k) => { const r = db.prepare('SELECT value FROM core_kv WHERE key = ?').get(k); return r ? JSON.parse(r.value) : null; };
const counts = (db) => Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'p\\_%' ESCAPE '\\' OR name LIKE 'core\\_%' ESCAPE '\\')").all()
  .map(({ name }) => [name, db.prepare(`SELECT count(*) n FROM "${name}"`).get().n]));
const plugin = (db, id) => ({ t: (n) => `p_${id}_${n}`, all: (q, ...p) => db.prepare(q).all(...p), get: (q, ...p) => db.prepare(q).get(...p) });
const files = (root) => (existsSync(root) ? readdirSync(root, { recursive: true }).map(String).filter((f) => statSync(path.join(root, f)).isFile()).sort() : []);
const md5 = (f) => createHash('md5').update(readFileSync(f)).digest('hex');

let db = open();
const before = { counts: counts(db), lists: kv(db, 'tasks:checklists') || {}, tags: kv(db, 'tasks:tags'), history: kv(db, 'night-and-morning:morning.history') || {},
  night: kv(db, 'night-and-morning:night.log') || {}, chats: kv(db, 'chat.sessions') || [] };
const off = new Set(db.prepare('SELECT id FROM core_plugin WHERE enabled = 0').all().map((r) => r.id));
const stored = db.prepare('SELECT file_id FROM p_storage_file').all().map((r) => r.file_id);
db.close();

const out = openSync(path.join(dir, 'server.log'), 'w');
const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KACEY_PREVIEW: '1', KACEY_SELFUPDATE: 'off', KACEY_WEATHER: 'off',
  KLAUS_DB: path.join(dir, 'klaus.db'), KACEY_DB: file, KACEY_DATA_DIR: path.join(dir, 'data'), LIGHTSD_URL: DEAD, KACEY_NOWPLAYING_URL: DEAD,
  XTTS_URL: DEAD, KACEY_STT_URL: DEAD, KACEY_EMBED_URL: DEAD, PYTHON_BIN: 'python-off', KACEY_MONITOR_CMD: '' };
for (const k of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'KACEY_RESTART_CMD', 'KACEY_STORAGE_DIR', 'KACEY_BRIEF_AUDIO_DIR']) delete env[k];
const t0 = Date.now();
const child = spawn(process.execPath, ['server.js'], { cwd: checkout, env, stdio: ['ignore', out, out] });
closeSync(out);
const gone = new Promise((r) => child.once('exit', r));
const log = () => readFileSync(path.join(dir, 'server.log'), 'utf8');
try {
  let plugins = null, lists = null;
  while (!plugins && child.exitCode === null && Date.now() - t0 < 50000) {
    try {
      plugins = (await (await fetch(`http://127.0.0.1:${PORT}/api/plugins`)).json()).plugins;
      lists = (await (await fetch(`http://127.0.0.1:${PORT}/api/app`)).json()).checklists;
    } catch { plugins = null; await new Promise((r) => setTimeout(r, 200)); }
  }
  if (!plugins) throw new Error(`Kacey nenaběhla:\n${log().slice(-2500)}`);
  console.log(`Node ${process.version}, běží po ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const p of plugins) if (p.status !== 'running' && !off.has(p.id)) check(false, `plugin ${p.id}: ${p.status}`);
  check(isDeepStrictEqual(lists, before.lists), `seznamy, jak je dostane stránka: ${Object.keys(before.lists).length}`);

  db = open();
  const after = counts(db);
  const small = Object.entries(before.counts).filter(([t, n]) => !(after[t] >= n) && t !== 'p_notifications_item');
  check(!small.length, `tabulky z dřívějška: ${Object.keys(before.counts).length}${small.length ? `, ubylo v ${small.map((x) => x[0]).join(', ')}` : ''}`);
  console.log(`         oznámení: ${before.counts.p_notifications_item} -> ${after.p_notifications_item} (starší 30 dnů se mažou vždy)`);
  if (after.core_chat !== undefined) {
    const tasks = plugin(db, 'tasks'), night = createHistory(plugin(db, 'night_and_morning'));
    const items = (o) => Object.values(o).reduce((n, l) => n + l.length, 0);
    check(isDeepStrictEqual(readLists(tasks), before.lists), `seznamy úkolů v tabulkách: ${Object.keys(before.lists).length}, položek ${items(before.lists)}`);
    check(before.tags === null || isDeepStrictEqual(readTags(tasks), before.tags), `štítky: ${before.tags?.length ?? 'výchozí'}`);
    const now = night.mornings();
    const same = (a, b) => Object.keys({ ...a, ...b }).every((k) => isDeepStrictEqual(a[k] ?? null, b[k] ?? null));
    const odd = Object.keys(before.history).filter((d) => !now[d] || !same({ labels: {}, ...before.history[d] }, now[d])   /* the oldest days kept no labels */);
    check(!odd.length, `historie rán: ${Object.keys(before.history).length} dnů${odd.length ? `, jiných ${odd.length} (${odd.slice(0, 4).join(', ')})` : ''}`);
    check(Object.keys(before.night).every((d) => same(before.night[d], night.nightLog(d))), `časy usínání: ${Object.keys(before.night).length} nocí`);
    const chats = db.prepare('SELECT session_id AS id, title, count, started_at, updated_at FROM core_chat ORDER BY updated_at DESC').all();
    check(chats.length === before.chats.length && before.chats.every((c) => same(c, { ...chats.find((x) => x.id === c.id) })), `konverzace: ${before.chats.length}`);
    const from = path.join(checkout, 'data'), to = path.join(dir, 'data', 'plugins');
    check(stored.every((id) => !existsSync(path.join(from, 'storage', id)) || (existsSync(path.join(to, 'storage', 'files', id)) && md5(path.join(from, 'storage', id)) === md5(path.join(to, 'storage', 'files', id)))),
      `soubory Úložiště ve složce pluginu: ${stored.length}`);
    const wav = files(path.join(from, 'brief-audio'));
    check(wav.every((f) => existsSync(path.join(to, 'night-and-morning', 'brief-audio', f))), `zvuk briefu ve složce pluginu: ${wav.length}`);
  }
  check(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && !db.prepare('PRAGMA foreign_key_check').all().length, 'databáze je celá');
  db.close();
  const errors = log().split('\n').filter((l) => /selhal|TypeError|SQLITE|migrace .* /i.test(l)).slice(0, 8);
  if (errors.length) console.log(`V logu:\n  ${errors.join('\n  ').slice(0, 1500)}`);
} catch (err) { problems++; console.error(err.message); } finally { child.kill(); await gone; }
console.log(problems ? `Problémů: ${problems}.` : 'Všechno je na místě.');
process.exitCode = problems ? 1 : 0;
