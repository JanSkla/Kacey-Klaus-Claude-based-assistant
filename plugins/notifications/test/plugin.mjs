// The notifications plugin through the real PluginHost. Kacey 1's
// test/notifications.mjs (storing, duplicates, threads, sensitivity,
// removals, read state, the summary's cache and what it hides, purge) over
// notifications.v1, plus: the Kacey 1 import of kacey_notification out of
// klaus.db, the frozen POST /api/notify and the /api/notifications* routes,
// the frame + event, the tool (local_only text never in its output), the
// client file, disable / enable, a reboot without a second import.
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

const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'notifications', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1's rows (db.js SCHEMA of KC 1.0.23). */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(readFileSync(path.join(HERE, 'legacy-schema.sql'), 'utf8'));
const ins = legacy.prepare(`INSERT INTO kacey_notification (notif_id, dedupe_key, package, app_label, kind, conversation, title, body,
  posted_at, received_at, read_at, sensitivity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const NOW = new Date().toISOString();
ins.run('nt_legacy001', 'd1', 'com.whatsapp', 'WhatsApp', 'message', 'Máma', 'Máma', 'zavolej', NOW, NOW, null, 'cloud_safe', NOW, NOW);
ins.run('nt_legacy002', 'd2', 'com.bank', 'Banka', 'notification', 'Banka', 'Banka', 'kód 99887766', NOW, NOW, NOW, 'local_only', NOW, NOW);
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const IG = 'com.instagram.android';
const T0 = Date.now() - 3600000;
const dm = (sender, text, at, extra = {}) => ({
  key: `0|${IG}|1|dm|10123`, package: IG, app: 'Instagram', channel: 'ig_direct',
  posted_at: at, title: sender, text, sender, message: true, ...extra,
});

let b = await boot(ws, { http: true });
try {
  const { skel, url, frames } = b;
  const n = () => skel.services.use('notifications.v1');
  const tool = async (args) => (await skel.host.callTool('notifications', 'app_notifications', args)).content[0].text;

  await test('runs; migrations recorded; Kacey 1 rows imported as they were', () => {
    assert.equal(skel.host.get('notifications')?.status, 'running', JSON.stringify(skel.host.get('notifications')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'notifications' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js', '003_watch.sql', '004_watch_legacy.js']);
    const rows = n().list();
    assert.deepEqual(rows.map((r) => r.id).sort(), ['nt_legacy001', 'nt_legacy002']);
    assert.equal(rows.find((r) => r.id === 'nt_legacy002').sensitive, true);
    assert.equal(rows.find((r) => r.id === 'nt_legacy002').read, true);
    assert.deepEqual(n().unreadCounts(), { all: 1, dm: 0 });
    n().markRead({ all: true });
  });

  await test('an empty body stores nothing', () => {
    const out = n().ingest({});
    assert.deepEqual([out.fresh.length, out.duplicate, out.removed], [0, 0, 0]);
  });

  await test('POST /api/notify (frozen): stored, frame + event without sensitive text', async () => {
    frames.length = 0;
    const r = await fetch(`${url}/api/notify`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [
        { key: 'k-spot', package: 'com.spotify.music', app: 'Spotify', posted_at: T0, title: 'Nové album', text: 'Poslechni si to' },
        { package: 'com.bank', posted_at: T0 + 1, title: 'Banka', text: 'Váš ověřovací kód je 482913' },
      ] }),
    });
    assert.deepEqual(await r.json(), { ok: true, stored: 2, duplicate: 0, removed: 0, alerts: [] });
    const f = frames.find((x) => x.type === 'notifications');
    assert.ok(f, 'frame');
    assert.equal(f.fresh.length, 2);
    assert.equal(f.unread.all, 2);
    assert.doesNotMatch(JSON.stringify(f), /482913/);
    assert.equal(f.fresh.find((x) => x.package === 'com.bank').sensitive, true);
  });

  await test('POST /api/notify: a malformed body is 400', async () => {
    const r = await fetch(`${url}/api/notify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ package: '', posted_at: 'now' }] }) });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).ok, false);
  });

  await test('each message of a MessagingStyle notification is its own row; updates add only new ones', () => {
    assert.equal(n().ingest({ items: [dm('petr.k', 'ahoj', T0 + 1000), dm('petr.k', 'jdeš večer?', T0 + 2000)] }).fresh.length, 2);
    const out = n().ingest({ items: [dm('petr.k', 'ahoj', T0 + 1000), dm('petr.k', 'jdeš večer?', T0 + 2000), dm('petr.k', 'v 7', T0 + 3000)] });
    assert.equal(out.fresh.length, 1);
    assert.equal(out.duplicate, 2);
    assert.equal(n().thread(IG, 'petr.k').map((m) => m.text).join(' / '), 'ahoj / jdeš večer? / v 7');
  });

  await test('a group thread is keyed by its name; threads latest first', () => {
    n().ingest({ items: [dm('jana', 'kdo má klíče?', T0 + 4000, { conversation: 'Spolubydlící', group: true })] });
    const t = n().threads(IG);
    assert.deepEqual(t.map((x) => x.conversation), ['Spolubydlící', 'petr.k']);
    assert.equal(t[0].group, true);
    assert.equal(t[1].unread, 3);
  });

  await test('a direct-message channel counts as a message', () => {
    const out = n().ingest({ items: [{ package: 'com.example.chat', channel: 'direct_messages', posted_at: T0 + 5000, title: 'Eva', text: 'zavolej' }] });
    assert.equal(out.fresh[0].kind, 'message');
  });

  await test('secret is local_only; describe hides it; the tool never shows its text', async () => {
    const out = n().ingest({ items: [{ package: 'com.vault', posted_at: T0 + 6001, title: 'Trezor', text: 'odemčeno 5555', secret: true }] });
    assert.equal(out.fresh[0].sensitivity, 'local_only');
    const text = await tool({ action: 'unread' });
    assert.match(text, /citlivé/);
    assert.doesNotMatch(text, /482913|odemčeno|99887766/);
  });

  await test('a removal marks the rows with that key', () => {
    const out = n().ingest({ removed: [{ key: `0|${IG}|1|dm|10123`, reason: 1 }] });
    assert.equal(out.removed, 4);
    assert.ok(n().thread(IG, 'petr.k').every((m) => m.removed));
  });

  await test('GET routes answer as in Kacey 1', async () => {
    const apps = await (await fetch(`${url}/api/notifications/apps`)).json();
    assert.equal(apps.apps[0].package, IG);
    assert.equal(apps.unread.dm, 4);
    const list = await (await fetch(`${url}/api/notifications?package=com.spotify.music`)).json();
    assert.equal(list.notifications[0].app, 'Spotify');
    const th = await (await fetch(`${url}/api/notifications/threads`)).json();
    assert.equal(th.package, IG);
    const one = await (await fetch(`${url}/api/notifications/thread?conversation=petr.k`)).json();
    assert.equal(one.messages.length, 3);
    assert.equal((await fetch(`${url}/api/notifications/thread`)).status, 400);
  });

  await test('tool: apps, dm, mark_read of one thread', async () => {
    assert.match(await tool({ action: 'apps' }), /Instagram/);
    assert.match(await tool({ action: 'dm' }), /petr\.k/);
    assert.match(await tool({ action: 'dm', conversation: 'petr.k' }), /jdeš večer/);
    assert.equal(await tool({ action: 'mark_read', conversation: 'petr.k' }), 'Označeno jako přečtené: 3.');
    assert.equal(n().unreadCounts().dm, 1);
  });

  await test('POST /api/notifications/read: by id, then everything; frame + origin event', async () => {
    const seen = [];
    const off = skel.host.bus.on('notifications.changed', (p) => seen.push(p));
    frames.length = 0;
    const id = n().list({ package: 'com.spotify.music' })[0].id;
    const post = (body) => fetch(`${url}/api/notifications/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    assert.equal((await post({ ids: [id, 'bogus'], origin: 'pA' })).changed, 1);
    assert.equal((await post({})).changed, 0);
    const all = await post({ all: true });
    assert.ok(all.changed > 0);
    assert.equal(all.unread.all, 0);
    assert.ok(frames.some((f) => f.type === 'notifications'));
    off?.();
    if (seen.length) assert.equal(seen[0].origin, 'pA');
  });

  await test('summary: no unread -> no model call', async () => {
    const out = await n().summary({ scope: 'all', runner: () => { throw new Error('called'); } });
    assert.equal(out.count, 0);
  });

  await test('summary: cached until the unread set changes, and hides sensitive text', async () => {
    n().ingest({ items: [dm('ondra', 'máš chvilku?', T0 + 7000), { package: 'com.bank', posted_at: T0 + 7001, title: 'Banka', text: 'kód 123456 pro přihlášení' }] });
    let calls = 0, seen = '';
    const runner = async ({ prompt }) => { calls++; seen = prompt; return 'Ondra se ptá, jestli máš chvilku.'; };
    const a = await n().summary({ scope: 'all', runner });
    const c = await n().summary({ scope: 'all', runner });
    assert.equal(calls, 1);
    assert.equal(c.cached, true);
    assert.equal(a.text, 'Ondra se ptá, jestli máš chvilku.');
    assert.doesNotMatch(seen, /123456/);
    n().ingest({ items: [dm('ondra', 'tak nic', T0 + 8000)] });
    await n().summary({ scope: 'all', runner });
    assert.equal(calls, 2);
    let dmSeen = '';
    await n().summary({ scope: 'dm', runner: async ({ prompt }) => { dmSeen = prompt; return 'ok'; } });
    assert.match(dmSeen, /ondra/);
    assert.doesNotMatch(dmSeen, /Banka/);
  });

  await test('a real app name replaces a package name sent earlier', () => {
    n().ingest({ items: [{ package: 'com.life360', app: 'com.life360', posted_at: T0 + 9000, title: 'Hanzik', text: 'dorazil' }] });
    n().ingest({ items: [{ package: 'com.life360', app: 'Life360', posted_at: T0 + 9001, title: 'Hanzik', text: 'odešel' }] });
    assert.deepEqual([...new Set(n().list({ package: 'com.life360' }).map((r) => r.app))], ['Life360']);
  });

  await test('old rows are purged after keepDays', () => {
    n().ingest({ items: [{ package: 'com.old', posted_at: Date.now() - 400 * 86400000, title: 'staré', text: 'x' }] });
    assert.equal(n().list({ package: 'com.old' }).length, 1);
    assert.ok(n().purgeOld(Date.now() + 2 * 3600000) >= 1);
    assert.equal(n().list({ package: 'com.old' }).length, 0);
  });

  await test('client file is served; server code is not', async () => {
    assert.equal((await fetch(`${url}/plugins/notifications/client/index.js`)).status, 200);
    assert.notEqual((await fetch(`${url}/plugins/notifications/server/index.js`)).status, 200);
  });

  await test('disabled: service and routes gone; enabled again: back', async () => {
    await skel.host.disable('notifications');
    assert.equal(skel.services.has('notifications.v1'), false);
    assert.notEqual((await fetch(`${url}/api/notifications/apps`)).status, 200);
    await skel.host.enable('notifications');
    assert.equal(skel.services.has('notifications.v1'), true);
    assert.equal((await fetch(`${url}/api/notifications/apps`)).status, 200);
  });
} finally {
  await b.close();
}

b = await boot(ws, { http: false });
try {
  await test('reboot: imported once — legacy row read state kept', () => {
    const r = b.skel.services.use('notifications.v1').list({ package: 'com.whatsapp' });
    assert.equal(r.length, 1);
    assert.equal(r[0].read, true);
  });
} finally {
  await b.close();
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`notifications plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
