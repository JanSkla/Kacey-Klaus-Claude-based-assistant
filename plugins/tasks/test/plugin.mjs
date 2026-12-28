// The tasks plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import out of klaus.db — an old-shaped kacey_task, the proposal
// join, the suppress list, kv tasks.rev / checklists / settings.taskTags),
// the tasks.v1 service, the legacy app sections with the 409 contract and
// the app_changed broadcast, Kacey's tools (app_changed with undo), describe,
// the event, disable / enable, a reboot without a second import, and the
// client files being served.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

/* A workspace inside the repo (so the copied plugin resolves zod and finds public/js/core). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'tasks', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1 rows: a task table from before the tags (and with a task_group
   row from before due dates), proposals, suppress, kv. */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_task (
  task_id TEXT PRIMARY KEY, label TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
  due_at TEXT, duration_min INTEGER, sensitivity TEXT NOT NULL DEFAULT 'cloud_safe', sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, task_group TEXT,
  origin TEXT NOT NULL DEFAULT 'user', rule_id TEXT, source_key TEXT, reason TEXT, note TEXT)`);
const ins = legacy.prepare(`INSERT INTO kacey_task (task_id, label, meta, done, due_at, duration_min, sensitivity, sort_order, created_at, updated_at, task_group, origin, rule_id, source_key, reason, note)
  VALUES (?, ?, '', ?, ?, ?, ?, ?, 'c', 'u', ?, ?, ?, ?, ?, ?)`);
ins.run('t_flat', 'Uklidit koupelnu', 0, '2026-11-09T15:00', 30, 'cloud_safe', 0, null, 'user', null, null, null, null);
ins.run('t_old', 'Zavolat mámě', 1, null, null, 'local_only', 1, 'today', 'user', null, null, null, null);
ins.run('tr_gym', 'Sbalit tašku', 0, '2026-11-10T20:00', null, 'cloud_safe', 2, null, 'rule', 'rl_gym', 'r:rl_gym|cal:ev_1', 'Posilovna', 'pozn');
ins.run('tp_abc', 'Koupit dárek', 0, '2026-11-11', null, 'cloud_safe', 3, null, 'dream', null, 'p:pr_abc', 'Narozeniny', null);
legacy.exec(`CREATE TABLE kacey_proposal (proposal_id TEXT PRIMARY KEY, final_task_id TEXT, decided_at TEXT, about_start TEXT, about_event TEXT)`);
legacy.prepare(`INSERT INTO kacey_proposal VALUES ('pr_abc', 'tp_abc', '2026-11-09T07:12:00.000Z', '2026-11-12T10:00:00.000Z', 'ev_9')`).run();
legacy.exec(`CREATE TABLE kacey_dream_suppress (source_key TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at TEXT NOT NULL)`);
legacy.prepare(`INSERT INTO kacey_dream_suppress VALUES ('r:rl_gym|rt:4-28', 'merged', 'x')`).run();
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
const kv = legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
kv.run('tasks.rev', '41', 'x');
kv.run('checklists', JSON.stringify({ tr_gym: [{ id: 'c1', label: 'Boty', done: true }, { label: '' }] }), 'x');
kv.run('settings', JSON.stringify({ hue: 200, taskTags: [{ id: 'prace', name: 'Práce' }, { id: 'byt', name: 'Domácnost', hint: 'úklid' }] }), 'x');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('tasks.v1');

  await test('runs; migrations recorded; Kacey 1 tasks imported in every old shape', () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.tasks, 'running', JSON.stringify(skel.host.get('tasks')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'tasks' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js', '003_lists_tags.sql', '004_lists_tags_from_kv.js']);
    const t = Object.fromEntries(svc().list().map((x) => [x.id, x]));
    assert.deepEqual(Object.keys(t), ['t_flat', 't_old', 'tr_gym', 'tp_abc']);
    assert.equal(t.t_flat.tag, 'byt', 'no tag column: guessed from the text');
    assert.equal(t.t_flat.duration, 30);
    assert.match(t.t_old.due_at, /^\d{4}-\d{2}-\d{2}$/, 'task_group "today" became a date');
    assert.equal(t.t_old.sensitivity, 'local_only');
    assert.equal(t.t_old.done, true);
    assert.deepEqual([t.tr_gym.origin, t.tr_gym.rule_id, t.tr_gym.source_key, t.tr_gym.reason, t.tr_gym.note],
      ['rule', 'rl_gym', 'r:rl_gym|cal:ev_1', 'Posilovna', 'pozn']);
    assert.deepEqual(t.tp_abc.proposal, { decided_at: '2026-11-09T07:12:00.000Z', about_start: '2026-11-12T10:00:00.000Z', about_event: 'ev_9' });
    assert.deepEqual(svc().generator.suppressedKeys(), ['r:rl_gym|rt:4-28']);
    assert.equal(svc().rev(), 41);
    assert.deepEqual(svc().checklists(), { tr_gym: [{ id: 'c1', label: 'Boty', note: '', done: true }] });
    assert.deepEqual(svc().tags().map((g) => g.name), ['Práce', 'Domácnost']);
  });

  await test('legacy app sections: read, write with base_rev, 409 on a stale copy, app_changed with origin', () => {
    const doc = skel.appSections.read();
    assert.equal(doc.tasksRev, 41);
    assert.equal(doc.tasks.length, 4);
    assert.deepEqual(doc.taskTags.map((g) => g.id), ['prace', 'byt']);
    assert.ok(doc.checklists.tr_gym);
    const before = b.frames.length;
    const out = skel.appSections.write('tasks', doc.tasks.map((x) => ({ id: x.id, label: x.label, due_at: x.due_at, done: true, tag: x.tag })), { origin: 'pA', rev: 41 });
    assert.equal(out.tasksRev, 42);
    assert.ok(out.value.every((x) => x.done));
    assert.equal(svc().get('tr_gym').origin, 'rule', 'a page cannot drop the generation columns');
    const f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.deepEqual(f, { type: 'app_changed', section: 'tasks', origin: 'pA' });
    assert.throws(() => skel.appSections.write('tasks', [], { origin: 'pB', rev: 41 }), (e) => e.code === 'CONFLICT' && e.rev === 42);
    assert.equal(svc().list().length, 4, 'nothing written');
    skel.appSections.write('taskTags', [{ id: 'prace', name: ' Práce ' }, { id: 'x', name: 'práce' }], { origin: 'pA' });
    assert.deepEqual(svc().tags(), [{ id: 'prace', name: 'Práce' }]);
    skel.appSections.write('checklists', { t_flat: [{ label: 'Kbelík' }], bad: 'x' }, { origin: 'pA' });
    assert.deepEqual(Object.keys(svc().checklists()), ['t_flat']);
    assert.throws(() => skel.appSections.write('tasksRev', 1), (e) => e.code === 'READ_ONLY');
  });

  await test('the event tasks.changed reaches the browsers', async () => {
    const before = b.frames.length;
    svc().add({ label: 'Vynést odpad' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const ev = b.frames.slice(before).find((x) => x.type === 'event' && x.name === 'tasks.changed');
    assert.ok(ev, 'tasks.changed');
    assert.equal(ev.payload.what, 'tasks');
  });

  await test("Kacey's tools through the host: app_changed with the undo; describe for app_read", async () => {
    const before = b.frames.length;
    const out = await skel.host.callTool('tasks', 'app_task_add', { label: 'Zaplatit nájem', due: '2026-11-12', tag: 'Práce' });
    assert.ok(!out.isError, JSON.stringify(out));
    assert.match(out.content[0].text, /Přidáno: .*\[Práce\] Zaplatit nájem/);
    const f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.equal(f.section, 'tasks');
    assert.ok(Array.isArray(f.undo) && f.undo.length === 5, 'the list before, for Vrátit zpět');
    const upd = await skel.host.callTool('tasks', 'app_task_update', { id: 't_flat', remove: true });
    assert.match(upd.content[0].text, /Smazáno/);
    const tags = await skel.host.callTool('tasks', 'app_task_tags', { action: 'add', name: 'Zdraví', hint: 'doktor' });
    assert.ok(!tags.isError);
    const list = await skel.host.callTool('tasks', 'app_task_list', { task: 'tr_gym', action: 'add', items: ['Ručník'] });
    assert.match(list.content[0].text, /Přidáno do seznamu/);
    const d = skel.describe().filter((x) => x.plugin === 'tasks');
    assert.equal(d.length, 1);
    assert.equal(d[0].raw, true);
    assert.match(d[0].text, /^ŠTÍTKY \(za pomlčkou/);
    assert.match(d[0].text, /- Zdraví — doktor/);
    assert.match(d[0].text, /TASKS:\n.*\(tr_gym\)/s);
    assert.match(d[0].text, /\(tr_gym\)[^\n]*\n    seznam 0 z 1 hotovo: \[ \] \(c\w+\) Ručník/);
    const llm = skel.llm();
    assert.ok(llm.allowedTools.includes('mcp__tasks__app_task_add'));
    assert.equal(llm.toolAliases['mcp__kacey-app__app_task_list'], 'mcp__tasks__app_task_list');
    assert.ok(llm.persona.some((p) => p.id === 'tasks' && /Štítky úkolů/.test(p.text)));
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/tasks.js', 'client/runwins.js', 'client/windows.js', 'client/view.html', 'client/task.html', 'client/focus.html', 'client/view.css', 'shared/tasklist.js']) {
      const r = await fetch(`${url}/plugins/tasks/${f}`);
      assert.equal(r.status, 200, f);
    }
    const s = await fetch(`${url}/plugins/tasks/server/store.js`);
    assert.notEqual(s.status, 200);
    const c = await j(`${url}/api/plugins/client`);
    assert.ok(c.body.plugins.some((p) => p.id === 'tasks'));
  });

  await test('disabled: no service, no sections; enabled again', async () => {
    await skel.host.disable('tasks');
    assert.equal(skel.services.has('tasks.v1'), false);
    assert.equal(skel.appSections.has('tasks'), false);
    await skel.host.enable('tasks');
    assert.equal(skel.services.has('tasks.v1'), true);
    assert.equal(skel.appSections.has('tasks'), true);
  });
} finally {
  await b.close();
}

await test('reboot keeps the data, no second import', async () => {
  b = await boot(ws, { http: false });
  try {
    const n = b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'tasks'`).get().n;
    assert.equal(n, 4);
    const ids = b.skel.services.use('tasks.v1').list().map((x) => x.id);
    assert.ok(!ids.includes('t_flat'), 'the deleted task stays deleted');
    assert.ok(ids.includes('tr_gym'));
  } finally { await b.close(); }
});

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`tasks plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
