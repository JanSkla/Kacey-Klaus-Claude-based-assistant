// The photo store — server/gallery.js (saving, describing, the search,
// restarts), server/vectors.js (the built-in embedder) and server/describe.js.
// Ported from Kacey 1 test/gallery.mjs: the same cases against createGallery()
// on a throwaway database (the plugin's own table, migrations/001_init.sql)
// and folder; the model call is swapped for a stand-in. Kacey's two tools
// are exercised through the real PluginHost in test/plugin.mjs.
// Run: node plugins/gallery/test/gallery.mjs

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import * as vectors from '../server/vectors.js';
import { createGallery, sniff } from '../server/gallery.js';
import { parseDescription, makeDescriber } from '../server/describe.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(path.join(os.tmpdir(), 'kacey-gallery-'));
const photosDir = path.join(tmp, 'photos');

/* The plugin's table, as the skeleton would make it (p_gallery_photo). */
const raw = new DatabaseSync(path.join(tmp, 'kacey.db'));
const sql = readFileSync(path.join(HERE, '..', 'migrations', '001_init.sql'), 'utf8').replace(/\{\{t:(\w+)\}\}/g, 'p_gallery_$1');
raw.exec(sql);
const db = {
  t: (n) => `p_gallery_${n}`,
  get: (s, ...p) => raw.prepare(s).get(...p),
  all: (s, ...p) => raw.prepare(s).all(...p),
  run: (s, ...p) => raw.prepare(s).run(...p),
};

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]).toString('base64');
const PDF = Buffer.from('%PDF-1.7 not a photo at all').toString('base64');
const png = { media_type: 'image/png', data: PNG };

const events = [];
const embedder = vectors.createEmbedder(() => ({ url: '', model: '' }));
const gallery = createGallery({ db, dir: photosDir, embedder, onEvent: (ev) => events.push(ev) });

const files = () => (existsSync(photosDir) ? readdirSync(photosDir) : []);
const row = (id) => db.get('SELECT * FROM p_gallery_photo WHERE photo_id = ?', id);
async function settled(id) {
  for (let i = 0; i < 100; i++) {
    const p = gallery.get(id);
    if (p.status !== 'describing') return p;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`${id} still describing`);
}

const DOG = { title: 'Pes na zahradě u chalupy', caption: 'Hnědý pes leží v trávě před dřevěnou chalupou.', tags: ['pes', 'zahrada', 'chalupa'], keywords: ['zvíře', 'mazlíček', 'léto', 'venku', 'tráva'] };
const RECEIPT = { title: 'Účtenka z Alzy', caption: 'Pokladní doklad za sluchátka.', tags: ['účtenka', 'dokument', 'nákup'], keywords: 'paragon, elektronika, alza, cena' };
const SNOW = { title: 'Hřeben v zimě', caption: 'Zasněžené hory pod modrou oblohou.', tags: ['hory', 'sníh'], keywords: ['zima', 'krajina', 'příroda', 'výlet'] };

/* ---- vectors ---------------------------------------------------------------- */

await test('fold drops case and diacritics', () => {
  assert.equal(vectors.fold('Účtenka z ALZY, 2026!'), 'uctenka z alzy 2026');
});

await test('the built-in embedder: Czech cases land near each other, unrelated words do not', () => {
  const a = vectors.localEmbed('chalupa');
  const b = vectors.localEmbed('na chalupě');
  const c = vectors.localEmbed('účtenka elektronika');
  assert.ok(vectors.cosine(a, b) > 0.5, `chalupa ~ na chalupě: ${vectors.cosine(a, b)}`);
  assert.ok(vectors.cosine(a, b) > vectors.cosine(a, c) + 0.3);
});

await test('a vector survives the database blob', () => {
  const v = vectors.localEmbed('pes na zahradě');
  const back = vectors.fromBlob(vectors.toBlob(v));
  assert.equal(back.length, v.length);
  assert.ok(Math.abs(vectors.cosine(v, back) - 1) < 1e-6);
});

await test('the embedder reads its settings on every call; a dead service falls back to the built-in one', async () => {
  let url = '';
  const warned = [];
  const e = vectors.createEmbedder(() => ({ url, model: '' }), (...a) => warned.push(a.join(' ')));
  assert.deepEqual(e.describeIndex(), { model: vectors.LOCAL_MODEL, remote: false });
  url = 'http://127.0.0.1:9';          // nothing listens there
  assert.deepEqual(e.describeIndex(), { model: vectors.DEFAULT_REMOTE_MODEL, remote: true });
  const r = await e.embed('pes');
  assert.equal(r.model, vectors.LOCAL_MODEL);
  assert.ok(warned.length >= 1);
});

/* ---- the describer ----------------------------------------------------------- */

await test('describe: the JSON in the answer; no model, a candidate or a huge photo is a Czech reason', async () => {
  assert.deepEqual(parseDescription('Tady: {"title":"A","tags":["b"]} hotovo'), { title: 'A', tags: ['b'] });
  assert.throws(() => parseDescription('nic'), /nevrátil JSON/);
  const calls = [];
  const live = makeDescriber({ candidate: false, llm: { run: async (o) => { calls.push(o); return { text: JSON.stringify(DOG) }; } } });
  assert.equal((await live(png)).title, DOG.title);
  assert.deepEqual(calls[0].images, [png], 'the picture goes with the prompt');
  assert.equal(calls[0].maxTurns, 1);
  assert.equal(calls[0].mcp, 'none');
  await assert.rejects(makeDescriber({ candidate: false, llm: null })(png), /není k dispozici/);
  await assert.rejects(makeDescriber({ candidate: true, llm: { run: async () => ({ text: '{}' }) } })(png), /náhled/);
  await assert.rejects(live({ media_type: 'image/png', data: 'A'.repeat(8 * 1024 * 1024) }), /moc velká/);
});

/* ---- saving ------------------------------------------------------------------- */

await test('sniff reads the bytes, not the label', () => {
  assert.equal(sniff(Buffer.from(PNG, 'base64')), 'image/png');
  assert.equal(sniff(Buffer.from(JPEG, 'base64')), 'image/jpeg');
  assert.equal(sniff(Buffer.from(PDF, 'base64')), null);
});

await test('not a photo, or nothing at all, is refused and nothing is written', async () => {
  await assert.rejects(gallery.save({ image: { media_type: 'image/jpeg', data: PDF } }), /není fotka/);
  await assert.rejects(gallery.save({ image: { media_type: 'image/png', data: '' } }), /prázdná/);
  await assert.rejects(gallery.save({}), /prázdná/);
  assert.equal(files().length, 0);
  assert.equal(db.get('SELECT COUNT(*) n FROM p_gallery_photo').n, 0);
});

let dogId;
await test('from the chat, with Kacey\'s description: ready at once, stored with its vector', async () => {
  // A PNG labelled as JPEG is stored as what it is.
  const p = await gallery.save({ image: { media_type: 'image/jpeg', data: PNG }, source: 'chat', name: '../IMG_1.png', meta: DOG });
  dogId = p.id;
  assert.equal(p.status, 'ready');
  assert.equal(p.source, 'chat');
  assert.equal(p.media_type, 'image/png');
  assert.equal(p.name, '.._IMG_1.png', 'no path in a name');
  assert.deepEqual(p.tags, ['pes', 'zahrada', 'chalupa']);
  assert.match(p.url, /^\/gallery-files\/p.+\.png$/);
  assert.ok(existsSync(path.join(photosDir, row(p.id).file)));
  assert.equal(row(p.id).embed_model, vectors.LOCAL_MODEL);
  assert.ok(row(p.id).embedding.length === 512 * 4);
  assert.ok(!('keywords' in p) && !('embedding' in p), 'the page never sees the vector or keywords');
  assert.deepEqual(events.slice(-2).map((e) => e.event), ['added', 'ready']);
});

await test('from the Galerie screen: "describing", then the model\'s description', async () => {
  gallery.setDescriber(async () => RECEIPT);
  const p = await gallery.save({ image: { media_type: 'image/jpeg', data: JPEG }, thumb: png, name: 'alza.jpg', width: 3000, height: 4000 });
  assert.equal(p.status, 'describing');
  assert.match(p.thumb_url, /-t\.png$/);
  const done = await settled(p.id);
  assert.equal(done.status, 'ready');
  assert.equal(done.title, 'Účtenka z Alzy');
  assert.equal(done.width, 3000);
  assert.equal(events.at(-1).event, 'ready');
});

let snowId;
await test('a description that fails is kept as "failed" and a retry describes it', async () => {
  gallery.setDescriber(async () => { throw new Error('model nevrátil JSON'); });
  const p = await gallery.save({ image: png, taken_at: '2026-01-10T09:00:00Z' });
  snowId = p.id;
  const failed = await settled(p.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /JSON/);
  assert.equal(failed.taken_at, '2026-01-10T09:00:00.000Z');

  gallery.setDescriber(async () => SNOW);
  assert.equal(gallery.retry(p.id).status, 'describing');
  assert.equal((await settled(p.id)).title, 'Hřeben v zimě');
  assert.throws(() => gallery.retry('p-none'), /Taková fotka není/);
});

await test('an empty description from the model is a failure, not a blank photo', async () => {
  gallery.setDescriber(async () => ({ title: '', caption: '', tags: [] }));
  const p = await gallery.save({ image: png });
  assert.equal((await settled(p.id)).status, 'failed');
  gallery.remove(p.id);
});

await test('unusable words from the chat fall back to the model', async () => {
  gallery.setDescriber(async () => ({ ...SNOW, title: 'Jiný hřeben' }));
  const p = await gallery.save({ image: png, source: 'chat', meta: { title: 'X', caption: '', tags: [] } });
  assert.equal(p.status, 'describing');
  assert.equal((await settled(p.id)).title, 'Jiný hřeben');
  gallery.remove(p.id);
});

/* ---- the search -------------------------------------------------------------------- */

await test('no question: everything, newest first, with the tags counted', async () => {
  const r = await gallery.list();
  assert.equal(r.total, 3);
  assert.equal(r.photos[0].id, snowId);
  assert.equal(r.describing, 0);
  assert.equal(r.index.vectors, 3);
  assert.equal(r.index.remote, false);
  assert.ok(r.tags.some((t) => t.name === 'účtenka' && t.count === 1));
  assert.equal((await gallery.list({ limit: 1 })).photos.length, 1);
});

await test('by meaning: the dog for "zvíře", the receipt for "paragon z alzy", the ridge for "hory v zimě"', async () => {
  assert.equal((await gallery.list({ q: 'nějaké zvíře na chalupě' })).photos[0].id, dogId);
  assert.equal((await gallery.list({ q: 'paragon z alzy' })).photos[0].title, 'Účtenka z Alzy');
  const snow = await gallery.list({ q: 'hory v zimě' });
  assert.equal(snow.photos[0].id, snowId);
  assert.ok(snow.photos[0].score > 0);
});

await test('nothing like it: an empty list, not the whole gallery', async () => {
  const r = await gallery.list({ q: 'kvantový počítač' });
  assert.equal(r.photos.length, 0);
  assert.equal(r.total, 3);
});

await test('by tag, with or without diacritics', async () => {
  const r = await gallery.list({ tag: 'Uctenka' });
  assert.deepEqual(r.photos.map((p) => p.title), ['Účtenka z Alzy']);
});

await test('a photo still being described is listed but not searched', async () => {
  let release;
  gallery.setDescriber(() => new Promise((r) => { release = r; }));
  const p = await gallery.save({ image: png });
  assert.ok((await gallery.list()).photos.some((x) => x.id === p.id));
  assert.equal((await gallery.list()).describing, 1);
  assert.equal(gallery.pending(), 1);
  assert.ok(!(await gallery.list({ q: 'pes' })).photos.some((x) => x.id === p.id));
  release(DOG);
  await settled(p.id);
  gallery.remove(p.id);
});

await test('vectors from another embedder are made again on the next search', async () => {
  db.run(`UPDATE p_gallery_photo SET embed_model = 'old-model' WHERE photo_id = ?`, dogId);
  await gallery.list({ q: 'pes' });
  assert.equal(row(dogId).embed_model, vectors.LOCAL_MODEL);
});

/* ---- restarts, files and deleting ------------------------------------------------------- */

await test('after a restart, a photo left "describing" is described again from its file', async () => {
  gallery.setDescriber(async () => RECEIPT);
  db.run(`UPDATE p_gallery_photo SET status = 'describing' WHERE photo_id = ?`, snowId);
  assert.equal(gallery.resumeInterrupted(), 1);
  assert.equal((await settled(snowId)).title, 'Účtenka z Alzy');
  assert.equal(gallery.resumeInterrupted(), 0);
});

await test('a stuck photo whose file is gone ends "failed", not for ever "describing"', async () => {
  const p = await gallery.save({ image: png, meta: DOG });
  rmSync(path.join(photosDir, row(p.id).file));
  db.run(`UPDATE p_gallery_photo SET status = 'describing' WHERE photo_id = ?`, p.id);
  gallery.resumeInterrupted();
  assert.equal(gallery.get(p.id).status, 'failed');
  assert.match(gallery.get(p.id).error, /chybí/);
  gallery.remove(p.id);
});

await test('locate serves plain names from the folders only', () => {
  const f = row(dogId).file;
  assert.deepEqual(gallery.locate(f), { dir: photosDir, file: f });
  assert.equal(gallery.locate('../' + f), null);
  assert.equal(gallery.locate('.hidden'), null);
  assert.equal(gallery.locate('nope.png'), null);
});

await test('a second folder is read (Kacey 1 files), never written or deleted', async () => {
  const other = path.join(tmp, 'old');
  const g2 = createGallery({ db, dir: path.join(tmp, 'own'), readDirs: [path.join(tmp, 'own'), photosDir], embedder, filesUrl: '/p/gallery@candidate/files/' });
  assert.ok(g2.locate(row(dogId).file), 'the live folder is read');
  assert.match(g2.get(dogId).url, /^\/p\/gallery@candidate\/files\//);
  assert.ok(!existsSync(other));
});

await test('deleting takes the row and both files', async () => {
  const p = await gallery.save({ image: png, thumb: png, meta: SNOW });
  const before = files().length;
  assert.equal(gallery.remove(p.id), true);
  assert.equal(files().length, before - 2);
  assert.equal(gallery.get(p.id), null);
  assert.equal(gallery.remove(p.id), false);
  assert.deepEqual(events.at(-1), { event: 'removed', photo: { id: p.id } });
});

gallery.setDescriber(null);
gallery.stop();
raw.close();
try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
console.log(`gallery: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
