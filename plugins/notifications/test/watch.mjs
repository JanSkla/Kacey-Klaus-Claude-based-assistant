// Hlídač zpráv through the real PluginHost (Kacey 1.0.24 test/watchers.mjs): naming the app out
// loud, adding (once per person and app), switching off, deleting, matching what the phone sends,
// firing once and only once with `alerts` in the frozen POST /api/notify, the fired row kept for a
// day, the Kacey 1 import of kacey_watcher, and Kacey's app_watch (the dialog, list, pause, remove).
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);
const { appChoices, matches, resolveApp, MAX } = await import(pathToFileURL(path.join(PLUGIN, 'server', 'watch.js')).href);

const root = path.join(HERE, '.tmp', `watch-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'notifications', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1.0.24's table with one watcher waiting and one that fired just now. */
const NOW = new Date().toISOString();
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(readFileSync(path.join(HERE, 'legacy-watcher.sql'), 'utf8'));
const ins = legacy.prepare(`INSERT INTO kacey_watcher (watcher_id, who, package, app_label, origin, active, fired_at, hit_who, hit_app, hit_text, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
ins.run('wt_old1', 'Máma', 'com.whatsapp', 'WhatsApp', 'kacey', 0, null, null, null, null, NOW, NOW);
ins.run('wt_old2', 'petr', null, 'Kdekoli', 'page', 1, NOW, 'petr.k', 'Instagram', 'ahoj', NOW, NOW);
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const IG = 'com.instagram.android';
let at = Date.now() - 3600000;
let seq = 0;
const dm = (sender, body, extra = {}) => ({
  key: `0|${IG}|1|dm|${sender}`, package: IG, app: 'Instagram', channel: 'ig_direct',
  posted_at: (at += 1000), title: sender, text: `${body} #${seq++}`, sender, message: true, ...extra,
});

await test('an app is found by the words the owner says, or by what the phone has sent', () => {
  assert.deepEqual(resolveApp('Instagram'), { package: IG, app: 'Instagram' });
  assert.deepEqual(resolveApp('insta'), { package: IG, app: 'Instagram' });
  assert.deepEqual(resolveApp('WhatsAppu'), { package: 'com.whatsapp', app: 'WhatsApp' });
  assert.deepEqual(resolveApp('kdekoli'), { package: null, app: 'Kdekoli' });
  assert.deepEqual(resolveApp(''), { package: null, app: 'Kdekoli' });
  assert.equal(resolveApp('Discord'), null);
  assert.deepEqual(resolveApp('discord', [{ package: 'com.discord', app: 'Discord' }]), { package: 'com.discord', app: 'Discord' });
});

await test('the dialog offers the known apps, Instagram first, then other apps that sent messages', () => {
  const choices = appChoices([
    { package: 'com.discord', app: 'Discord', messages: 4 },
    { package: 'com.spotify.music', app: 'Spotify', messages: 0 },
    { package: IG, app: 'Instagram', messages: 9 },
    { package: 'com.x.unnamed', app: 'com.x.unnamed', messages: 2 },
  ]).map((c) => c.app);
  assert.equal(choices[0], 'Instagram');
  assert.ok(choices.includes('Discord'));
  assert.ok(!choices.includes('Spotify') && !choices.includes('com.x.unnamed'));
  assert.equal(choices.filter((c) => c === 'Instagram').length, 1);
});

await test('the name is found at the start of a word in the thread, the sender or the title', () => {
  const w = { who: 'petr', package: IG };
  const row = (o) => ({ package: IG, kind: 'message', conversation: '', sender: null, title: '', ...o });
  assert.ok(matches(w, row({ sender: 'petr.k' })));
  assert.ok(matches(w, row({ conversation: 'Petr Novák' })));
  assert.ok(matches({ who: 'novak', package: IG }, row({ title: 'Petr Novák' })));
  assert.ok(matches({ who: 'Chata', package: IG }, row({ conversation: 'Chata 🏔', sender: 'Jana' })));
  assert.ok(!matches({ who: 'ja', package: IG }, row({ sender: 'Tonja' })), 'not inside a word');
  assert.ok(!matches(w, row({ sender: 'Já', conversation: 'Petr' })), "the owner's own reply");
  assert.ok(!matches(w, row({ sender: 'petr.k', package: 'com.whatsapp' })), 'another app');
  assert.ok(!matches(w, row({ sender: 'petr.k', kind: 'notification' })), 'a like is not him writing');
  assert.ok(matches({ who: 'petr', package: 'com.discord' }, row({ package: 'com.discord', kind: 'notification', title: 'Petr' })), 'not a known messenger: any notification');
  assert.ok(matches({ who: 'petr', package: null }, row({ package: 'com.whatsapp', sender: 'Petr' })), 'kdekoli');
  assert.ok(!matches({ who: 'petr', package: null }, row({ package: 'com.whatsapp', kind: 'notification', title: 'Petr' })));
});

const b = await boot(ws, { http: true });
try {
  const { skel, url, frames } = b;
  const api = async (method, p, body) => {
    const r = await fetch(url + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const list = async () => (await api('GET', '/api/watchers')).watchers;
  const clear = async () => { for (const w of await list()) await api('DELETE', `/api/watchers/${w.id}`); frames.length = 0; };
  const send = (...items) => api('POST', '/api/notify', { items });
  const tool = async (args, turn) => {
    const out = await skel.host.callTool('notifications', 'app_watch', args, turn);
    return { text: out.content.map((c) => c.text).join('\n'), isError: !!out.isError };
  };

  await test('Kacey 1 watchers are imported as they were', async () => {
    assert.equal(skel.host.get('notifications')?.status, 'running', JSON.stringify(skel.host.get('notifications')?.error));
    assert.deepEqual((await list()).map((w) => [w.id, w.who, w.active, w.origin, w.hit && w.hit.who]),
      [['wt_old1', 'Máma', false, 'kacey', null], ['wt_old2', 'petr', true, 'page', 'petr.k']]);
  });

  await test('added cleaned and announced; the same person in the same app is not added twice', async () => {
    await clear();
    const a = (await api('POST', '/api/watchers', { who: '  @petr.k ', app: 'Instagram' })).watcher;
    assert.match(a.id, /^wt_[A-Za-z0-9_-]+$/);
    assert.deepEqual([a.who, a.app, a.active, a.fired_at, a.hit], ['petr.k', 'Instagram', true, null, null]);
    assert.deepEqual(frames.filter((f) => f.type === 'watchers').map((f) => f.watchers.map((w) => w.id)), [[a.id]]);
    assert.equal((await api('PATCH', `/api/watchers/${a.id}`, { active: false })).watcher.active, false);
    const again = (await api('POST', '/api/watchers', { who: 'PETR.K', app: 'insta' })).watcher;
    assert.deepEqual([again.id, again.active], [a.id, true], 'the same watcher, switched back on');
    assert.notEqual((await api('POST', '/api/watchers', { who: 'petr.k', app: 'kdekoli' })).watcher.id, a.id);
    assert.equal((await list()).length, 2);
  });

  await test('a name and a known app are required, at most twenty wait, an unknown id is refused', async () => {
    await clear();
    assert.match((await api('POST', '/api/watchers', { who: ' ' })).error, /Chybí, koho hlídat/);
    assert.match((await api('POST', '/api/watchers', { who: 'a' })).error, /moc krátké/);
    assert.equal((await api('POST', '/api/watchers', { who: 'petr', app: 'Discord' })).status, 400);
    for (let i = 0; i < MAX; i++) await api('POST', '/api/watchers', { who: `člověk ${i}`, app: 'Instagram' });
    assert.match((await api('POST', '/api/watchers', { who: 'navíc', app: 'Instagram' })).error, /Víc než 20/);
    assert.equal((await api('PATCH', '/api/watchers/wt_none', { active: true })).status, 404);
    assert.equal((await api('DELETE', '/api/watchers/wt_none')).status, 404);
  });

  await test('the first message fires once: alerts for the phone, watch_hit for the pages', async () => {
    await clear();
    const w = (await api('POST', '/api/watchers', { who: 'petr', app: 'Instagram' })).watcher;
    const off = (await api('POST', '/api/watchers', { who: 'jana', app: 'Instagram' })).watcher;
    await api('PATCH', `/api/watchers/${off.id}`, { active: false });
    assert.deepEqual((await send(dm('martina', 'čau'))).alerts, [], 'someone else');
    assert.deepEqual((await send(dm('jana', 'ahoj'))).alerts, [], 'switched off');
    frames.length = 0;
    const out = await send(dm('petr.k', 'jdeš večer?'));
    assert.deepEqual([out.ok, out.stored, out.duplicate, out.removed], [true, 1, 0, 0], 'the frozen answer is still there');
    assert.deepEqual(out.alerts.map((a) => [a.id, a.title]), [[w.id, 'petr.k ti píše · Instagram']]);
    assert.match(out.alerts[0].text, /^jdeš večer\?/);
    assert.deepEqual(Object.keys(out.alerts[0]).sort(), ['id', 'text', 'title']);
    const hit = frames.filter((f) => f.type === 'watch_hit');
    assert.equal(hit.length, 1);
    assert.equal(hit[0].watcher.hit.who, 'petr.k');
    assert.deepEqual((await send(dm('petr.k', 'haló?'))).alerts, [], 'it ended with the first message');
    assert.deepEqual((await list()).map((x) => x.id), [off.id, w.id], 'the ones still waiting come first');
    assert.match((await api('PATCH', `/api/watchers/${w.id}`, { active: false })).error, /skončil/);
  });

  await test('a sensitive message fires without its text; two in one batch, the earliest message shown', async () => {
    await clear();
    await api('POST', '/api/watchers', { who: 'banka', app: 'kdekoli' });
    const s = await send({ ...dm('Banka', 'kód 123456'), package: 'com.whatsapp', app: 'WhatsApp', key: 'k-bank', secret: true });
    assert.equal(s.alerts[0].text, 'Nová zpráva.');
    assert.ok(!JSON.stringify(await list()).includes('123456'));
    await clear();
    await api('POST', '/api/watchers', { who: 'petr', app: 'Instagram' });
    await api('POST', '/api/watchers', { who: 'jana', app: 'Instagram' });
    const early = dm('petr.k', 'první');
    const late = dm('petr.k', 'druhá');
    const two = await send(late, dm('jana', 'ahoj'), early);
    assert.equal(two.alerts.length, 2);
    assert.match(two.alerts.find((a) => a.title.startsWith('petr')).text, /^první/);
  });

  await test('a fired watcher stays a day, then goes', async () => {
    const T = skel.db.db;
    assert.ok((await list()).every((w) => w.fired_at));
    T.prepare('UPDATE p_notifications_watcher SET fired_at = ?').run('2020-01-01T00:00:00.000Z');
    assert.equal((await list()).length, 0);
  });

  await test('app_watch add opens the dialog in the chat, filled in, and starts nothing', async () => {
    await clear();
    const sent = [];
    const turn = { send: (f) => sent.push(f) };
    const out = await tool({ action: 'add', who: 'petr.k' }, turn);
    assert.ok(!out.isError, out.text);
    assert.deepEqual(sent.map(({ type, who, app }) => ({ type, who, app })), [{ type: 'watch_ask', who: 'petr.k', app: 'Instagram' }]);
    assert.match(out.text, /potvrdí tlačítkem Hlídat/);
    assert.equal((await list()).length, 0);
    await tool({ action: 'add', who: 'Chata', app: 'kdekoli' }, turn);
    assert.equal(sent.at(-1).app, 'kdekoli');
    const bad = await tool({ action: 'add', who: 'x', app: 'Nic takového' }, turn);
    assert.ok(bad.isError && /neznám/.test(bad.text));
  });

  await test('app_watch without a page starts it at once; list, pause, resume, remove', async () => {
    assert.ok(!(await tool({ action: 'add', who: 'petr.k', app: 'insta' })).isError);
    const [w] = await list();
    assert.equal(w.origin, 'kacey');
    assert.match((await tool({ action: 'list' })).text, new RegExp(`${w.id}: petr\\.k na Instagram — hlídám`));
    assert.match((await tool({ action: 'pause', id: w.id })).text, /^Vypnuto/);
    assert.match((await tool({ action: 'resume', id: w.id })).text, /^Zapnuto/);
    assert.ok((await tool({ action: 'pause' })).isError, 'no id');
    assert.match((await tool({ action: 'remove', id: w.id })).text, /smazán/);
    assert.match((await tool({ action: 'list' })).text, /Žádný hlídač/);
    assert.match((await tool({ action: 'remove', id: w.id })).text, /neznám. Nic se nezměnilo/);
  });
} finally {
  await b.close();
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`notifications watch: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
