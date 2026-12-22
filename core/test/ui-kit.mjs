// The UI building blocks, k.ui.* (public/js/sdk/ui.js, SKELETON-API.md §5.5):
// structure, text as text, state + callbacks, update() with the focus kept,
// render(spec), every class they emit defined in public/styles.css, and the
// catalogue (public/ui-kit.html) showing every one of them.
// Run: node core/test/ui-kit.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './_dom.mjs';

const document = install();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const ui = await import('../../public/js/sdk/ui.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n  ${err.stack}`); process.exitCode = 1; }
}
const cls = (n) => n.className;
const inPage = (n) => { document.body.textContent = ''; document.body.appendChild(n); return n; };
const tick = () => new Promise((r) => setTimeout(r, 0));

await test('card: head, body, foot in the shell\'s classes', () => {
  let went = 0;
  const c = ui.card({ title: 'Úložiště', meta: '3 soubory', body: ui.text('ahoj'), pad: true, foot: [{ label: 'Nahrát', kind: 'accent', onClick: () => went++ }, { label: 'Otevřít' }], class: 'x-recent', data: { plugin: 'x' } });
  assert.equal(c.outerHTML,
    '<section class="card x-recent" data-plugin="x"><div class="card__head"><h2 class="card__title">Úložiště</h2><span class="card__aside">3 soubory</span></div>' +
    '<div class="card__body card__body--pad stack"><p class="muted">ahoj</p></div>' +
    '<div class="card__foot row"><button class="btn btn--sm btn--accent" type="button">Nahrát</button><button class="btn btn--sm" type="button">Otevřít</button></div></section>');
  c.querySelector('.btn--accent').click();
  assert.equal(went, 1);
  const link = ui.card({ title: 'A', action: { label: 'Vše' } }).querySelector('.link');
  assert.ok(link.classList.contains('push'), 'the head\'s action is a link on the right');
});

await test('card: host — a cell gets a card, a slot is the card', () => {
  const cell = document.createElement('div');
  const c = ui.card({ host: cell, title: 'A' });
  assert.equal(cell.firstChild, c);
  ui.card({ host: cell, title: 'B' });
  assert.equal(cell.children.length, 1, 'a second one replaces it');
  const slot = document.createElement('section');
  slot.classList.add('card');
  assert.equal(ui.card({ host: slot, title: 'A', class: 'cal' }), slot);
  assert.equal(cls(slot), 'card cal');
});

await test('card.update: only the named parts, the focus and the body\'s node stay', () => {
  const box = ui.input({ label: 'Hledat' });
  const c = inPage(ui.card({ title: 'A', body: [box, ui.button({ label: 'Jeden' })], foot: [{ label: 'Dva' }] }));
  const body = c.querySelector('.card__body');
  box.focus();
  c.update({ title: 'B', meta: 'nové' });
  assert.equal(c.querySelector('.card__title').textContent, 'B');
  assert.equal(document.activeElement, box);
  c.update({ body: [box, 'text'] });
  assert.equal(c.querySelector('.card__body'), body);
  assert.equal(document.activeElement, box, 'the same node keeps the focus');
  c.querySelector('.card__foot').firstChild.focus();
  c.update({ foot: [{ label: 'Nový' }, { label: 'Dva' }] });
  assert.equal(document.activeElement.textContent, 'Dva', 'a rebuilt button gets it back');
  c.update({ foot: null });
  assert.equal(c.querySelector('.card__foot'), null);
});

await test('text is text everywhere', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const nodes = [
    ui.card({ title: evil, titleMeta: evil, meta: evil, sub: evil, body: evil, foot: [{ label: evil }] }),
    ui.section({ title: evil, meta: evil, children: evil }), ui.row({ title: evil, time: evil, meta: evil, leading: evil, trailing: evil }),
    ui.list({ items: [{ title: evil }] }), ui.list({ items: [], empty: evil }), ui.setting({ title: evil, meta: evil, state: evil }),
    ui.button(evil), ui.text(evil), ui.empty(evil), ui.empty({ title: evil, text: evil }), ui.loading(evil), ui.error(evil),
    ui.seg({ options: [evil] }), ui.chips({ options: [{ value: 1, label: evil, count: evil }] }), ui.stepper({ value: 1, text: evil }),
    ui.select({ options: [evil] }), ui.field({ label: evil, hint: evil, error: evil }), ui.readout([[evil, evil]]),
    ui.stats([{ label: evil, value: evil, meta: evil }]), ui.chatCard({ kicker: evil, title: evil, text: evil, chips: [evil] }),
    ui.render({ type: evil }), ui.render(evil),
  ];
  for (const n of nodes) {                       // the page has no parser: innerHTML would have thrown
    assert.equal(n.querySelector('img'), null);
    assert.ok(n.textContent.includes(evil), n.outerHTML);
  }
});

await test('button: kinds, href, update', () => {
  assert.equal(cls(ui.button({ label: 'A', kind: 'dangerfill', size: 'lg', block: true })), 'btn btn--lg btn--dangerfill btn--block');
  assert.equal(ui.button({ label: 'A', submit: true }).getAttribute('type'), 'submit');
  const a = ui.button({ label: 'Web', href: 'https://example.org' });
  assert.equal(a.tagName, 'A');
  assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x']) assert.equal(ui.button({ label: 'x', href: bad }).getAttribute('href'), null, bad);
  const b = ui.button({ label: 'A', pressed: false });
  b.update({ busy: true, label: 'Ukládám…', pressed: true });
  assert.ok(b.disabled);
  assert.equal(b.getAttribute('aria-pressed'), 'true');
  assert.equal(b.update({ busy: false }).disabled, false);
  assert.equal(b.textContent, 'Ukládám…');
});

await test('switch: role, state, callback, busy while it saves, back when it fails', async () => {
  const seen = [];
  const s = ui.switch({ on: false, label: 'Světla', onChange: (v) => { seen.push(v); } });
  assert.equal(s.getAttribute('role'), 'switch');
  assert.equal(s.getAttribute('aria-checked'), 'false');
  assert.equal(s.getAttribute('aria-label'), 'Světla');
  s.click();
  assert.equal(s.getAttribute('aria-checked'), 'true');
  s.click();
  assert.deepEqual(seen, [true, false]);

  let fail;
  const f = inPage(ui.switch({ on: false, label: 'X', onChange: () => new Promise((_, no) => { fail = no; }) }));
  f.focus();
  f.click();
  assert.equal(f.getAttribute('aria-checked'), 'true');
  assert.ok(f.disabled && f.classList.contains('is-busy'));
  const err = console.error; console.error = () => {};
  fail(new Error('síť')); await tick();
  console.error = err;
  assert.equal(f.getAttribute('aria-checked'), 'false');
  assert.equal(f.disabled, false);
  assert.equal(document.activeElement, f, 'the focus is back');
  assert.equal(f.update({ on: true }).getAttribute('aria-checked'), 'true');
});

await test('seg and chips: one, many, none; the buttons keep their node', async () => {
  const seen = [];
  const s = ui.seg({ label: 'Pohled', options: [{ value: 1, label: 'Den' }, { value: 7, label: 'Týden' }], value: 1, onChange: (v) => { seen.push(v); } });
  const [day, week] = s.children;
  assert.equal(day.getAttribute('aria-pressed'), 'true');
  week.click(); week.click();
  assert.deepEqual(seen, [7], 'the value as given, and only on a change');
  assert.equal(day.getAttribute('aria-pressed'), 'false');
  s.update({ options: [{ value: 7, label: 'Týden!' }, { value: 1, label: 'Den' }] });
  assert.equal(s.children[0], week);
  assert.equal(week.textContent, 'Týden!');
  const r = ui.seg({ options: ['a', 'b'], value: 'a', onChange: () => Promise.resolve(false) });
  r.children[1].click(); await tick();
  assert.equal(r.children[0].getAttribute('aria-pressed'), 'true', 'refused: back to a');

  const many = [];
  const c = ui.chips({ options: ['a', 'b'], multi: true, onChange: (v) => { many.push(v); } });
  c.children[0].click(); c.children[1].click(); c.children[0].click();
  assert.deepEqual(many, [['a'], ['a', 'b'], ['b']]);
  const one = ui.chips({ options: ['a', 'b'], value: 'a' });
  one.children[0].click();
  assert.equal(one.querySelectorAll('[aria-pressed="true"]').length, 0);
});

await test('stepper, slider, select, input: numbers, bounds, callbacks', () => {
  const seen = [];
  const st = ui.stepper({ value: 14, min: 0, max: 15, format: (v) => v + ' min', onChange: (v) => { seen.push(v); } });
  const [less, num, more] = st.children;
  more.click(); more.click();
  assert.deepEqual(seen, [15]);
  assert.equal(num.textContent, '15 min');
  assert.ok(more.disabled && !less.disabled);
  const own = [];
  ui.stepper({ value: 0, text: '09:00', onStep: (d) => own.push(d) }).children[0].click();
  assert.deepEqual(own, [-1]);

  const sl = ui.slider({ value: 20, unit: '%', label: 'Hlasitost', onChange: (v) => { seen.push(v); } });
  const range = sl.firstChild;
  assert.equal(range.style.vars['--v'], '20%');
  range.value = '55'; range.dispatch('input');
  assert.equal(range.getAttribute('aria-valuetext'), '55 %');
  assert.equal(seen.at(-1), 15, 'not before it is let go');
  range.dispatch('change');
  assert.equal(seen.at(-1), 55);

  const se = ui.select({ options: [{ value: 5, label: 'pět' }, { value: 6, label: 'šest' }], value: 5, onChange: (v) => { seen.push(v); } });
  se.value = '6'; se.dispatch('change');
  assert.strictEqual(seen.at(-1), 6, 'the value as given in options');

  const n = ui.input({ kind: 'number', value: 3, onChange: (v) => { seen.push(v); } });
  n.value = '12'; n.dispatch('change');
  assert.strictEqual(seen.at(-1), 12);
  n.value = ''; n.dispatch('change');
  assert.strictEqual(seen.at(-1), null);
  assert.equal(ui.input({ kind: 'area' }).tagName, 'TEXTAREA');
});

await test('field: the caption, the hint and the error belong to the control', () => {
  const f = ui.field({ label: 'Název', hint: 'krátce' });
  const box = f.querySelector('input'), cap = f.querySelector('label');
  assert.equal(cap.getAttribute('for'), box.id);
  assert.ok(box.getAttribute('aria-describedby').endsWith('-hint'));
  f.update({ error: 'Chybí název.' });
  assert.equal(box.getAttribute('aria-invalid'), 'true');
  assert.equal(f.querySelector('.field__err').textContent, 'Chybí název.');
  f.update({ error: null, value: 'x' });
  assert.equal(box.hasAttribute('aria-invalid'), false);
  assert.equal(box.value, 'x');
  const g = ui.field({ label: 'Pohled', control: ui.seg({ options: ['a'] }) });
  assert.equal(g.querySelector('.seg').getAttribute('aria-labelledby'), g.querySelector('.field__cap').id);
});

await test('row and list: button or not, slots, keyed focus', () => {
  assert.equal(ui.row({ title: 'A' }).tagName, 'DIV');
  let hit = 0;
  const r = ui.row({ title: 'A', meta: 'm', time: '10:00', now: true, onClick: () => hit++ });
  assert.equal(r.outerHTML, '<button class="rowbtn is-now" type="button"><span class="rowbtn__time">10:00</span><span class="rowbtn__title">A</span><span class="rowbtn__meta">m</span></button>');
  r.click();
  assert.equal(hit, 1);
  const s = ui.row({ title: 'A', leading: ui.check({ on: true, label: 'Hotovo' }), done: true, onClick() {} });
  assert.equal(cls(s), 'listrow');
  assert.equal(s.querySelector('.rowbtn').querySelector('.check'), null, 'no button in a button');

  const items = [{ id: 1, t: 'Běží' }, { id: 2, t: 'Běží' }];
  const l = inPage(ui.list({ items, row: (x) => ({ title: x.t, trailing: ui.button({ label: 'Pauza' }) }), empty: 'Nic.' }));
  l.querySelectorAll('.btn')[1].focus();
  l.update({ items: [{ id: 3, t: 'Nový' }, ...items] });
  assert.equal(document.activeElement.closest('[data-key]').getAttribute('data-key'), '2');
  l.update({ items: [] });
  assert.equal(l.firstChild.outerHTML, '<p class="empty">Nic.</p>');
});

await test('setting: the title labels the control; readout, stats, bar', () => {
  const s = ui.setting({ title: 'Noční běh', meta: 'po usnutí', state: 'zapnuto', tone: 'on', control: ui.switch({ on: true }) });
  assert.equal(s.querySelector('.switch').getAttribute('aria-label'), 'Noční běh');
  assert.equal(cls(s.querySelector('.srow__state')), 'srow__state is-on');
  s.update({ state: 'vypnuto', tone: null });
  assert.equal(cls(s.querySelector('.srow__state')), 'srow__state');
  assert.ok(ui.setting({ title: 'A', control: ui.slider({ value: 1 }) }).classList.contains('srow--wide'));

  const r = ui.readout([['LID', 'zavřené', 'warn'], { label: 'RUN', value: 'ok', tone: 'ok' }]);
  assert.ok(r.querySelectorAll('dd')[0].hasAttribute('data-warn'));
  assert.equal(r.update([['A', 'b']]).children.length, 1);

  const b = ui.bar({ value: 3, max: 12, label: 'Hotovo' });
  assert.equal(b.firstChild.style.width, '25%');
  assert.equal(b.update({ value: 99 }).firstChild.style.width, '100%');
  assert.equal(b.update({ value: 0, max: 0 }).firstChild.style.width, '0%');
  assert.equal(ui.stats([{ label: 'Kroky', value: 0 }]).querySelector('strong').textContent, '0');
});

await test('quickAdd: Enter adds, false keeps the text', async () => {
  const got = [];
  let answer = true;
  const f = ui.quickAdd({ placeholder: 'Přidat…', onAdd: (t) => { got.push(t); return answer; } });
  f.input.value = '  mléko ';
  f.dispatch('submit'); await tick();
  assert.deepEqual(got, ['mléko']);
  assert.equal(f.input.value, '');
  answer = false; f.input.value = 'x';
  f.dispatch('submit'); await tick();
  assert.equal(f.input.value, 'x');
});

const SPEC = {
  type: 'card', title: 'Voda', meta: 'dnes', pad: true,
  action: { label: 'Historie', onClick: 'history' },
  children: [
    { type: 'stats', items: [{ label: 'Vypito', value: '1,2 l' }] },
    { type: 'list', items: [{ title: 'Ráno', onClick: 'open', arg: 7 }] },
    { type: 'switch', on: false, label: 'Připomínat', onChange: 'remind' },
    { type: 'hologram' },
    { type: 'constructor' },
  ],
  foot: [{ label: '+ 250 ml', kind: 'accent', onClick: 'drink', arg: 250 }],
};

await test('render: the same blocks from data; an unknown type shows itself', () => {
  const got = [];
  const note = (n) => (v) => { got.push([n, v]); };
  const c = ui.render(JSON.parse(JSON.stringify(SPEC)), { on: { open: note('open'), remind: note('remind'), drink: note('drink') } });
  assert.equal(cls(c), 'card');
  c.querySelector('.rowbtn').click();
  c.querySelector('.switch').click();
  c.querySelector('.btn--accent').click();
  assert.deepEqual(got, [['open', 7], ['remind', true], ['drink', 250]]);
  assert.equal(c.querySelectorAll('.muted-3').map((n) => n.textContent).join(), 'Neznámý prvek „hologram“,Neznámý prvek „constructor“');
  const warn = console.warn; let said = ''; console.warn = (m) => { said = m; };
  c.querySelector('.link').click();
  console.warn = warn;
  assert.match(said, /history/);
});

/* ---- static ------------------------------------------------------------------ */

const src = read('public/js/sdk/ui.js');
const names = Object.keys(ui).filter((n) => typeof ui[n] === 'function');

await test('every class it emits is in styles.css, and it imports only el.js', () => {
  const css = read('public/styles.css');
  const found = new Set();
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^import .*$/gm, '').replace(/\/\/.*$/gm, '');
  for (const [, str] of code.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
    if (!/^(?:[a-z][a-z0-9]*)?(?:\.[a-z][\w-]*)+$/.test(str)) continue;
    for (const [, c] of str.matchAll(/\.([a-z][\w-]*)/g)) found.add(c);
  }
  for (const [, c] of code.matchAll(/(?:class: |classList\.\w+\()'([\w-]*\w)'/g)) found.add(c);
  for (const c of ['is-on', 'is-acc', 'is-planned']) found.add(c);      // setting's tones, built from a list
  assert.ok(found.size > 50, 'the scan sees the classes: ' + found.size);
  const missing = [...found].filter((c) => !new RegExp('\\.' + c + '(?![\\w-])').test(css));
  // Hooks without a rule of their own, there before the building blocks.
  assert.deepEqual(missing.filter((c) => !['gchat__body'].includes(c)), []);
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]), ['../core/el.js']);
  assert.doesNotMatch(code, /innerHTML|#[0-9a-f]{3,6}\b|\brgb\(/i, 'no HTML strings, no colours');
});

await test('k.ui and the kit carry it; the catalogue and the docs name every block', () => {
  const plugins = read('public/js/core/plugins.js');
  assert.match(plugins, /export var ui = Object\.freeze\(Object\.assign\(\{\}, blocks, \{/);
  assert.match(plugins, /\bui: ui,/);
  assert.match(read('public/js/sdk/kit.js'), /import \{ voice, ui, /);
  const page = read('public/ui-kit.html');
  const doc = read('docs/redesign/SKELETON-API.md');
  for (const n of names) {
    assert.match(page, new RegExp(`\\bui\\.${n}\\(`), `ui-kit.html shows ${n}`);
    assert.match(doc, new RegExp('`' + n + '`'), `SKELETON-API.md §5.5 has ${n}`);
  }
});

console.log(`ui-kit: ${passed} passed, ${names.length} building blocks`);
