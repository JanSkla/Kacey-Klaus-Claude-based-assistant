// The layout mesh's pure half — public/js/core/layout.js `layoutOps`
// (SKELETON-API §5.4): span clamping, the default layout per role, and every
// op the "Upravit rozložení" editor and the layout_edit tool run.
// No browser: the module touches the DOM only when initLayout runs.
// Run: node core/test/layout-ops.mjs

import assert from 'node:assert/strict';
import { layoutOps, roleCols, gridCols } from '../../public/js/core/layout.js';

const { apply, clampSpan, clampRows, defaultLayout, normalize, renderSpan } = layoutOps;
let n = 0;
const t = (name, fn) => { fn(); n++; };

const blocks = [
  { id: 'core.chat', title: 'Chat', core: true },
  { id: 'core.rail', title: 'Panel', core: true },
  { id: 'tasks.today', title: 'Dnešní úkoly', minSpan: 3, prefSpan: 4, rows: 3 },
  { id: 'weather.now', title: 'Počasí', prefSpan: 3, rows: 2 },
  { id: 'tasks.view:tasks', title: 'Úkoly' },
  { id: 'tasks@candidate.today', title: 'Kandidát', candidate: true },
];
const env = { blocks, role: 'desktop' };

t('clampSpan', () => {
  assert.equal(clampSpan(8, 12), 8);
  assert.equal(clampSpan(20, 12), 12);
  assert.equal(clampSpan(0, 12), 1);
  assert.equal(clampSpan(-3, 4), 1);
  assert.equal(clampSpan(8, 4), 4);
  assert.equal(clampSpan(2.6, 12), 3);
  assert.equal(clampSpan(undefined, 8), 8);
  assert.equal(clampSpan('nonsense', 4), 4);
  assert.equal(clampSpan('5', 12), 5);
});

t('clampRows', () => {
  assert.equal(clampRows('fill'), 'fill');
  assert.equal(clampRows(0), 1);
  assert.equal(clampRows(99), 12);
  assert.equal(clampRows(undefined), 3);
});

t('roles and columns', () => {
  assert.equal(roleCols('desktop'), 12);
  assert.equal(roleCols('kiosk'), 12);
  assert.equal(roleCols('phone'), 4);
  assert.equal(roleCols('bubble'), 4);
  assert.equal(gridCols('desktop', 1400), 12);
  assert.equal(gridCols('desktop', 1100), 8);
  assert.equal(gridCols('desktop', 900), 8);
  assert.equal(gridCols('kiosk', 900), 12);
  assert.equal(gridCols('phone', 400), 4);
});

t('renderSpan scales a desktop layout to 8 columns', () => {
  assert.equal(renderSpan(8, 'desktop', 12), 8);
  assert.equal(renderSpan(8, 'desktop', 8), 5);
  assert.equal(renderSpan(4, 'desktop', 8), 3);
  assert.equal(renderSpan(12, 'desktop', 8), 8);
  assert.equal(renderSpan(1, 'desktop', 12, 3), 3);       // minSpan wins
  assert.equal(renderSpan(4, 'phone', 4), 4);
  assert.equal(renderSpan(2, 'phone', 4, 6), 2);          // minSpan is in twelfths, not for phone units
});

t('default layout: desktop', () => {
  const d = defaultLayout(blocks, 'desktop');
  assert.equal(d.pages.length, 1);
  assert.equal(d.pages[0].id, 'home');
  assert.deepEqual(d.pages[0].blocks.slice(0, 2), [
    { block: 'core.chat', span: 8, rows: 'fill' },
    { block: 'core.rail', span: 4, rows: 'fill' },
  ]);
  const ids = d.pages[0].blocks.map((b) => b.block);
  assert.deepEqual(ids, ['core.chat', 'core.rail', 'tasks.today', 'weather.now']);   // no views, no candidates
  assert.equal(d.pages[0].blocks[2].span, 4);
  assert.equal(d.pages[0].blocks[3].span, 3);
  assert.equal(d.pages[0].blocks[3].rows, 2);
});

t('default layout: no rail → chat full width; phone; bubble', () => {
  assert.deepEqual(defaultLayout([], 'kiosk').pages[0].blocks, [{ block: 'core.chat', span: 12, rows: 'fill' }]);
  const p = defaultLayout(blocks, 'phone').pages[0].blocks;
  assert.ok(p.every((b) => b.span === 4));
  assert.equal(p[0].block, 'core.chat');
  assert.equal(p[1].block, 'core.rail');
  assert.deepEqual(defaultLayout(blocks, 'bubble').pages[0].blocks, [{ block: 'core.chat', span: 4, rows: 'fill' }]);
  assert.equal(defaultLayout(blocks, 'nonsense').pages[0].blocks[0].span, 8);
});

t('default layout: blocks with a place on it (home: [wide, phone])', () => {
  const placed = [
    ...blocks,
    { id: 'calendar.next', prefSpan: 6, rows: 1, home: [2, 1] },
    { id: 'gallery.recent', prefSpan: 3, rows: 2, home: [1, 2] },
  ];
  assert.deepEqual(defaultLayout(placed, 'desktop').pages[0].blocks, [
    { block: 'gallery.recent', span: 3, rows: 2 }, { block: 'calendar.next', span: 6, rows: 1 },
  ]);
  assert.deepEqual(defaultLayout(placed, 'phone').pages[0].blocks.map((b) => b.block + b.span), ['calendar.next4', 'gallery.recent4']);
  assert.deepEqual(defaultLayout(placed, 'bubble').pages[0].blocks, [{ block: 'core.chat', span: 4, rows: 'fill' }]);
});

t('columns: the same width stands under each other', () => {
  const col = (list, cols, lead) => layoutOps.columns(list.map(([span, h]) => ({ span, h })), cols, lead);
  // the default page: 3 · 6 · 3, the button on top of the right column
  assert.deepEqual(col([[3, 200], [6, 100], [3, 200], [3, 300], [6, 200], [3, 200], [6, 200], [3, 300]], 12, { x: 9, span: 3, h: 50 }),
    [0, 3, 9, 0, 3, 9, 3, 9]);
  // three thirds, then the lowest place that fits
  assert.deepEqual(col([[4, 300], [4, 300], [4, 300], [4, 100], [12, 100]], 12), [0, 4, 8, 0, 0]);
  // a full column does not hold the rest: past 160 px a free place wins
  assert.deepEqual(col([[8, 800], [4, 800], [4, 300], [4, 300]], 12), [0, 8, 8, 0]);
  // the phone is one column
  assert.deepEqual(col([[4, 10], [4, 10]], 4), [0, 0]);
});

t('narrow: a twelve-column page as two even columns', () => {
  const at = (list, lead) => layoutOps.narrow(list.map(([span, h]) => ({ span, h })), lead).map((p) => p.x + ':' + p.span);
  // the default page: the wide blocks left, the narrow ones right
  assert.deepEqual(at([[3, 200], [6, 100], [3, 200], [6, 200]], 50), ['5:3', '0:5', '5:3', '0:5']);
  // only narrow blocks: two halves, the shorter side first
  assert.deepEqual(at([[4, 300], [4, 100], [3, 100], [4, 300]]), ['0:4', '4:4', '4:4', '4:4']);
  // a wide one goes over both
  assert.deepEqual(at([[4, 300], [12, 400], [4, 100]]), ['0:4', '0:8', '0:4']);
});

t('normalize', () => {
  assert.equal(normalize(null, 'desktop'), null);
  assert.equal(normalize({ pages: [] }, 'desktop'), null);
  const x = normalize({ pages: [
    { id: 'Home', title: 'Domů', blocks: [{ block: 'core.chat', span: 30, rows: 0 }, { nope: 1 }, null] },
    { id: 'home', title: 'Dup' },
  ] }, 'desktop');
  assert.equal(x.pages[0].id, 'home');
  assert.deepEqual(x.pages[0].blocks, [{ block: 'core.chat', span: 12, rows: 1 }]);
  assert.equal(x.pages[1].id, 'home-2');
  assert.equal(x.pages[1].nav, true);
  // phone clamps to 4
  assert.equal(normalize({ pages: [{ id: 'home', blocks: [{ block: 'a.b', span: 8 }] }] }, 'phone').pages[0].blocks[0].span, 4);
});

const base = () => defaultLayout(blocks, 'desktop');

t('add', () => {
  const L0 = base();
  const L = apply(L0, { op: 'add', page: 'home', block: 'weather.now' }, env);
  assert.notEqual(L, L0);
  assert.equal(L0.pages[0].blocks.length, 4, 'input untouched');
  const last = L.pages[0].blocks.at(-1);
  assert.deepEqual(last, { block: 'weather.now', span: 3, rows: 2 });   // prefSpan/rows from the registry
  const L2 = apply(L0, { op: 'add', block: 'x.y', index: 0, span: 40, rows: 'fill' }, env);
  assert.deepEqual(L2.pages[0].blocks[0], { block: 'x.y', span: 12, rows: 'fill' });
  assert.throws(() => apply(L0, { op: 'add', page: 'home' }, env), /Chybí blok/);
  assert.throws(() => apply(L0, { op: 'add', page: 'nope', block: 'a.b' }, env), /neexistuje/);
});

t('remove by index and by block', () => {
  const L = apply(base(), { op: 'remove', index: 1 }, env);
  assert.deepEqual(L.pages[0].blocks.map((b) => b.block), ['core.chat', 'tasks.today', 'weather.now']);
  const L2 = apply(base(), { op: 'remove', block: 'tasks.today' }, env);
  assert.deepEqual(L2.pages[0].blocks.map((b) => b.block), ['core.chat', 'core.rail', 'weather.now']);
  assert.throws(() => apply(base(), { op: 'remove', index: 9 }, env), /není/);
  assert.throws(() => apply(base(), { op: 'remove', block: 'ghost.x' }, env), /není/);
});

t('move', () => {
  const L = apply(base(), { op: 'move', from: 3, index: 0 }, env);
  assert.deepEqual(L.pages[0].blocks.map((b) => b.block), ['weather.now', 'core.chat', 'core.rail', 'tasks.today']);
  const L2 = apply(base(), { op: 'move', block: 'core.chat', index: 99 }, env);
  assert.equal(L2.pages[0].blocks.at(-1).block, 'core.chat');
  assert.throws(() => apply(base(), { op: 'move', block: 'core.chat' }, env), /index/);
  assert.throws(() => apply(base(), { op: 'move', index: 2 }, env), /není/);    // which block?
});

t('resize: absolute, relative, clamped, fill', () => {
  let L = apply(base(), { op: 'resize', index: 2, span: 6, rows: 4 }, env);
  assert.deepEqual(L.pages[0].blocks[2], { block: 'tasks.today', span: 6, rows: 4 });
  L = apply(L, { op: 'resize', block: 'tasks.today', span: '+2', rows: '-1' }, env);
  assert.deepEqual(L.pages[0].blocks[2], { block: 'tasks.today', span: 8, rows: 3 });
  L = apply(L, { op: 'resize', index: 2, span: 50, rows: 0 }, env);
  assert.deepEqual(L.pages[0].blocks[2], { block: 'tasks.today', span: 12, rows: 1 });
  L = apply(L, { op: 'resize', index: 2, rows: 'fill' }, env);
  assert.equal(L.pages[0].blocks[2].rows, 'fill');
  L = apply(L, { op: 'resize', index: 2, rows: '+1' }, env);        // fill counts as 6
  assert.equal(L.pages[0].blocks[2].rows, 7);
  const P = apply(defaultLayout(blocks, 'phone'), { op: 'resize', index: 0, span: 12 }, { blocks, role: 'phone' });
  assert.equal(P.pages[0].blocks[0].span, 4);
});

t('pages: add, rename, remove', () => {
  let L = apply(base(), { op: 'addPage', title: 'Kuchyně a dům' }, env);
  assert.equal(L.pages[1].id, 'kuchyne-a-dum');
  assert.equal(L.pages[1].title, 'Kuchyně a dům');
  assert.deepEqual(L.pages[1].blocks, []);
  L = apply(L, { op: 'addPage', title: 'Kuchyně a dům' }, env);
  assert.equal(L.pages[2].id, 'kuchyne-a-dum-2');
  L = apply(L, { op: 'add', page: 'kuchyne-a-dum', block: 'weather.now' }, env);
  assert.equal(L.pages[1].blocks.length, 1);
  L = apply(L, { op: 'renamePage', page: 'kuchyne-a-dum', title: 'Kuchyň' }, env);
  assert.equal(L.pages[1].title, 'Kuchyň');
  assert.equal(L.pages[1].id, 'kuchyne-a-dum', 'the id (and #page/ route) stays');
  L = apply(L, { op: 'removePage', page: 'kuchyne-a-dum-2' }, env);
  assert.deepEqual(L.pages.map((p) => p.id), ['home', 'kuchyne-a-dum']);
  assert.throws(() => apply(L, { op: 'removePage', page: 'home' }, env), /Domovskou/);
  assert.throws(() => apply(L, { op: 'addPage', title: '  ' }, env), /název/);
  assert.throws(() => apply(L, { op: 'renamePage', page: 'home', title: '' }, env), /název/);
  const first = apply(base(), { op: 'addPage', title: 'Ráno', index: 0 }, env);
  assert.equal(first.pages[0].id, 'rano');
});

t('reset and bad ops', () => {
  const L = apply(base(), { op: 'remove', index: 0 }, env);
  assert.deepEqual(apply(L, { op: 'reset' }, env), base());
  assert.throws(() => apply(base(), { op: 'explode' }, env), /Neznámá/);
  assert.throws(() => apply(base(), null, env), /Chybí operace/);
  // null layout = start from the default
  const fromNull = apply(null, { op: 'add', block: 'weather.now' }, env);
  assert.equal(fromNull.pages[0].blocks.length, 5);
});

console.log(`layout-ops: ${n} tests passed`);
