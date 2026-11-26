// Hlídač zpráv — watchers.js over a real (throwaway) database: naming the
// app out loud, adding (once per person and app), switching off, deleting,
// the draft's kv entry moved into the table, matching what the phone sends
// (notifications.ingest), firing once and only once, the fired row kept for
// a day, and Kacey's app_watch (the dialog in the chat, list, pause, remove).
// Run: node test/watchers.mjs

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kacey-watchers-'));
process.env.KLAUS_DB = path.join(dir, 'test.db');
process.env.KACEY_STATE_PATH = path.join(dir, 'no-such-file.json');

const db = await import('../db.js');
const n = await import('../notifications.js');
const wt = await import('../watchers.js');
const { APP_TOOL_NAMES, makeWatch } = await import('../app-tools.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

const events = [];
wt.onEvent((ev) => events.push(ev));
const clear = () => db.open().exec('DELETE FROM kacey_watcher');
const text = (out) => out.content.map((c) => c.text).join('\n');

const IG = n.INSTAGRAM;
let at = Date.parse('2026-11-20T10:00:00Z');
let seq = 0;
const dm = (sender, body, extra = {}) => ({
  key: `0|${IG}|1|dm|${sender}`, package: IG, app: 'Instagram', channel: 'ig_direct',
  posted_at: (at += 1000), title: sender, text: body + ' #' + (seq++), sender, message: true, ...extra,
});
const send = (...items) => wt.check(n.ingest({ items }).fresh);

/* ---- the app, said out loud ------------------------------------------------- */

await test('an app is found by the words the owner says, or by what the phone has sent', () => {
  assert.deepEqual(wt.resolveApp('Instagram'), { package: IG, app: 'Instagram' });
  assert.deepEqual(wt.resolveApp('insta'), { package: IG, app: 'Instagram' });
  assert.deepEqual(wt.resolveApp('na WhatsAppu'.replace('na ', '')), { package: 'com.whatsapp', app: 'WhatsApp' });
  assert.deepEqual(wt.resolveApp('kdekoli'), { package: null, app: 'Kdekoli' });
  assert.deepEqual(wt.resolveApp(''), { package: null, app: 'Kdekoli' });
  assert.equal(wt.resolveApp('Discord'), null);
  assert.deepEqual(wt.resolveApp('discord', [{ package: 'com.discord', app: 'Discord' }]), { package: 'com.discord', app: 'Discord' });
});

await test('the dialog offers the known apps, Instagram first, then other apps that sent messages', () => {
  const choices = wt.appChoices([
    { package: 'com.discord', app: 'Discord', messages: 4 },
    { package: 'com.spotify.music', app: 'Spotify', messages: 0 },
    { package: IG, app: 'Instagram', messages: 9 },
    { package: 'com.x.unnamed', app: 'com.x.unnamed', messages: 2 },
  ]);
  assert.equal(choices[0].app, 'Instagram');
  assert.ok(choices.some((c) => c.app === 'Discord'));
  assert.ok(!choices.some((c) => c.app === 'Spotify'), 'no messages, not offered');
  assert.equal(choices.filter((c) => c.app === 'Instagram').length, 1);
  assert.ok(!choices.some((c) => c.app === 'com.x.unnamed'), 'a bare package is not a name');
});

/* ---- the list ---------------------------------------------------------------- */

await test("the draft's kv entry moves into the table once and goes", () => {
  db.kvSet('notify.watchers', [
    { id: 'wt_draft1', who: 'petr.k', package: IG, app: 'Instagram', origin: 'kacey', active: false, created_at: '2026-11-25T09:00:00.000Z' },
    { id: 'wt_draft2', who: 'staré', package: IG, app: 'Instagram', fired_at: '2026-11-25T09:30:00.000Z' },
    null,
  ]);
  const all = wt.list();
  assert.deepEqual(all.map((w) => [w.id, w.who, w.active, w.origin]), [['wt_draft1', 'petr.k', false, 'kacey']]);
  assert.equal(db.kvGet('notify.watchers', 'gone'), 'gone');
});

await test('a new watcher is cleaned and announced; the same person in the same app is not added twice', () => {
  clear();
  events.length = 0;
  const a = wt.add({ who: '  @petr.k ', package: IG, app: 'Instagram' });
  assert.match(a.id, /^wt_[A-Za-z0-9_-]+$/);
  assert.deepEqual([a.who, a.app, a.active, a.fired_at, a.hit], ['petr.k', 'Instagram', true, null, null]);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].watchers.map((w) => w.id), [a.id]);
  wt.setActive(a.id, false);
  const again = wt.add({ who: 'PETR.K', package: IG, app: 'Instagram' });
  assert.equal(again.id, a.id, 'the same watcher');
  assert.equal(again.active, true, 'and switched back on');
  const elsewhere = wt.add({ who: 'petr.k', package: null, app: 'Kdekoli' });
  assert.notEqual(elsewhere.id, a.id, 'another app is another watcher');
  assert.equal(wt.list().length, 2);
});

await test('a name is required, and at most twenty wait at once', () => {
  clear();
  assert.throws(() => wt.add({ who: '  ' }), /Chybí, koho hlídat/);
  assert.throws(() => wt.add({ who: 'a' }), /moc krátké/);
  for (let i = 0; i < wt.MAX; i++) wt.add({ who: 'člověk ' + i, package: IG, app: 'Instagram' });
  assert.throws(() => wt.add({ who: 'navíc', package: IG, app: 'Instagram' }), /Víc než 20/);
});

await test('switching off and on, deleting, and an unknown id', () => {
  clear();
  const a = wt.add({ who: 'Chata', package: 'com.whatsapp', app: 'WhatsApp' });
  assert.equal(wt.setActive(a.id, false).active, false);
  assert.equal(wt.setActive(a.id, true).active, true);
  assert.throws(() => wt.setActive('wt_none', true), /neznám/);
  assert.equal(wt.remove(a.id), true);
  assert.throws(() => wt.remove(a.id), /neznám/);
  assert.equal(wt.list().length, 0);
});

/* ---- matching ---------------------------------------------------------------- */

await test('the name is found at the start of a word in the thread, the sender or the title', () => {
  const w = { who: 'petr', package: IG };
  const row = (o) => ({ package: IG, kind: 'message', conversation: '', sender: null, title: '', ...o });
  assert.ok(wt.matches(w, row({ sender: 'petr.k' })));
  assert.ok(wt.matches(w, row({ conversation: 'Petr Novák' })));
  assert.ok(wt.matches({ who: 'novak', package: IG }, row({ title: 'Petr Novák' })));
  assert.ok(wt.matches({ who: 'Chata', package: IG }, row({ conversation: 'Chata 🏔', sender: 'Jana' })));
  assert.ok(!wt.matches({ who: 'ja', package: IG }, row({ sender: 'Tonja' })), 'not inside a word');
  assert.ok(!wt.matches(w, row({ sender: 'Já', conversation: 'Petr' })), "the owner's own reply");
  assert.ok(!wt.matches(w, row({ sender: 'petr.k', package: 'com.whatsapp' })), 'another app');
  assert.ok(!wt.matches(w, row({ sender: 'petr.k', kind: 'notification' })), "a like is not him writing");
  assert.ok(wt.matches({ who: 'petr', package: 'com.discord' }, row({ package: 'com.discord', kind: 'notification', title: 'Petr' })),
    'an app Kacey does not know as a messenger: any notification');
  assert.ok(wt.matches({ who: 'petr', package: null }, row({ package: 'com.whatsapp', sender: 'Petr' })), 'kdekoli');
  assert.ok(!wt.matches({ who: 'petr', package: null }, row({ package: 'com.whatsapp', kind: 'notification', title: 'Petr' })));
});

/* ---- firing ------------------------------------------------------------------ */

await test('the first message fires the watcher once: an alert for the phone, the hit kept on the row', () => {
  clear();
  const w = wt.add({ who: 'petr', package: IG, app: 'Instagram' });
  const off = wt.add({ who: 'jana', package: IG, app: 'Instagram' });
  wt.setActive(off.id, false);
  assert.deepEqual(send(dm('martina', 'čau')), [], 'someone else');
  assert.deepEqual(send(dm('jana', 'ahoj')), [], 'switched off');
  events.length = 0;
  const alerts = send(dm('petr.k', 'jdeš večer?'));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, w.id);
  assert.equal(alerts[0].title, 'petr.k ti píše · Instagram');
  assert.match(alerts[0].text, /^jdeš večer\?/);
  assert.equal(alerts[0].watcher.hit.who, 'petr.k');
  assert.ok(alerts[0].watcher.fired_at);
  assert.equal(events.length, 1, 'the list changed once');
  assert.deepEqual(send(dm('petr.k', 'haló?')), [], 'it ended with the first message');
  const [first, second] = wt.list();
  assert.equal(first.id, off.id, 'the ones still waiting come first');
  assert.equal(second.id, w.id);
  assert.throws(() => wt.setActive(w.id, false), /skončil/);
});

await test("a sensitive message fires too, but its text stays out", () => {
  clear();
  wt.add({ who: 'banka', package: null, app: 'Kdekoli' });
  const [a] = send({ ...dm('Banka', 'kód 123456'), package: 'com.whatsapp', app: 'WhatsApp', key: 'k-bank', secret: true });
  assert.equal(a.text, 'Nová zpráva.');
  assert.equal(a.watcher.hit.text, '');
});

await test('two watchers in one batch both fire; the earliest matching message is the one shown', () => {
  clear();
  wt.add({ who: 'petr', package: IG, app: 'Instagram' });
  wt.add({ who: 'jana', package: IG, app: 'Instagram' });
  const early = dm('petr.k', 'první');
  const late = dm('petr.k', 'druhá');
  const alerts = send(late, dm('jana', 'ahoj'), early);
  assert.equal(alerts.length, 2);
  assert.match(alerts.find((a) => a.watcher.who === 'petr').text, /^první/);
});

await test('a fired watcher stays a day, then goes', () => {
  clear();
  const w = wt.add({ who: 'petr', package: IG, app: 'Instagram' });
  send(dm('petr.k', 'ahoj'));
  assert.equal(wt.list().length, 1);
  db.open().prepare('UPDATE kacey_watcher SET fired_at = ? WHERE watcher_id = ?').run('2020-01-01T00:00:00.000Z', w.id);
  assert.equal(wt.list().length, 0);
});

await test('nothing new, or nothing to watch, fires nothing', () => {
  clear();
  assert.deepEqual(wt.check([]), []);
  assert.deepEqual(send(dm('petr.k', 'ahoj')), []);
});

/* ---- Kacey ------------------------------------------------------------------- */

await test('app_watch is allowed by name', () => {
  assert.ok(APP_TOOL_NAMES.some((x) => x.endsWith('__app_watch')));
  assert.equal(makeWatch({}).name, 'app_watch');
});

await test('app_watch add opens the dialog in the chat, filled in, and starts nothing', async () => {
  clear();
  const sent = [];
  const tool = makeWatch({ send: (f) => sent.push(f) });
  const out = await tool.handler({ action: 'add', who: 'petr.k' }, {});
  assert.ok(!out.isError, text(out));
  assert.deepEqual(sent, [{ type: 'watch_ask', who: 'petr.k', app: 'Instagram' }], 'Instagram when none is said');
  assert.match(text(out), /potvrdí tlačítkem Hlídat/);
  assert.equal(wt.list().length, 0);
  await tool.handler({ action: 'add', who: 'Chata', app: 'kdekoli' }, {});
  assert.equal(sent.at(-1).app, 'kdekoli');
  const bad = await tool.handler({ action: 'add', who: 'x', app: 'Discord' }, {});
  assert.ok(bad.isError);
  assert.match(text(bad), /neznám/);
});

await test('app_watch without a page starts it at once; list, pause, resume, remove', async () => {
  clear();
  const tool = makeWatch({});
  const added = await tool.handler({ action: 'add', who: 'petr.k', app: 'insta' }, {});
  assert.ok(!added.isError, text(added));
  const [w] = wt.list();
  assert.equal(w.origin, 'kacey');
  assert.match(text(await tool.handler({ action: 'list' }, {})), new RegExp(`${w.id}: petr\\.k na Instagram — hlídám`));
  assert.match(text(await tool.handler({ action: 'pause', id: w.id }, {})), /^Vypnuto/);
  assert.match(text(await tool.handler({ action: 'resume', id: w.id }, {})), /^Zapnuto/);
  assert.ok((await tool.handler({ action: 'pause' }, {})).isError, 'no id');
  assert.match(text(await tool.handler({ action: 'remove', id: w.id }, {})), /smazán/);
  assert.match(text(await tool.handler({ action: 'list' }, {})), /Žádný hlídač/);
  assert.match(text(await tool.handler({ action: 'remove', id: w.id }, {})), /neznám. Nic se nezměnilo/);
});

db.close();
rmSync(dir, { recursive: true, force: true });
console.log(`watchers: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
