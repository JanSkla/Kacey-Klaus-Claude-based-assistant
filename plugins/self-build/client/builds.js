/* =========================================================================
   self-build — the page Vylepšení (#builds) and the comparison of a plugin's
   two versions (#compare).

   The server owns the builds (server/pluginlane.js) and sends them as `builds`
   frames. On the page: what is being built as a panel, its way so far, the
   remarks; beside it what it asks for and what was done before. The core lane's
   job (upgrade.js) stands on the same page. Elsewhere: the header chip, the
   window with the brief, Nové vylepšení, Kacey's notices in the chat, and
   "úprava: …" — a build pinned to the chat.
   ========================================================================= */

import { el, fill, go, currentView, composer, submit, surfaces, openModal } from '/js/sdk/kit.js';
import { openBrief, closeBrief, platforms } from './brief.js';
import { page as corePage, jobView, stepRows, notice, systemLine } from './upgrade.js';

var PIN = 'kacey.build';
var ASKING = ['confirm', 'questions'];
var BUSY = ['queued', 'building', 'checking', 'accepting'];

var k = null;
var enabled = false, builds = [], started = false;
var P = null, C = null;            // the parts of the page and of the comparison
var shown = null;                  // 'builds' | 'compare' while one of them is on screen
var chosen = null;                 // the build (or 'core') the page shows
var pin = null;                    // the build pinned to the chat
var remark = {};                   // build id -> the text box (it keeps what is typed)
var ticks = {};                    // build id -> { capability: true }
var cmp = { key: '', what: '', side: 'new', release: [] };
var WEB = window.matchMedia('(min-width: 761px)');

export function init(kit) {
  k = kit;
  try { pin = sessionStorage.getItem(PIN); } catch (e) { /* private mode */ }
  surfaces.onChange(function () { if (shown === 'compare') paintStage(true); });
  corePage.paint = function () { paintChip(); if (shown === 'builds') paintPage(); };
  corePage.open = function () { show('core'); };
  corePage.note = function (text) { k.viewNote('upgrade', text); };
}

function byId(id) { return builds.filter(function (b) { return b.id === id; })[0] || null; }
function pinned() { return pin ? byId(pin) : null; }
function asking(b) { return ASKING.indexOf(b.stage) !== -1; }
function current() {
  var b = byId(chosen);
  if (b && !asking(b)) return b;
  return pinned() || builds.filter(function (x) { return !asking(x) && x.stage !== 'done'; }).pop() || null;
}

/* ---- the wire ------------------------------------------------------------------ */

function post(b, action, body) {
  return k.api.json('builds/' + b.id + '/' + action, { method: 'POST', body: body || {} }).then(function (r) {
    if (r.builds) receive(r);
    if (!r.ok) { k.ui.toast(r.error || 'Nepovedlo se to.'); return false; }
    return r;
  }, function () { k.ui.toast('Kacey neodpovídá, zkus to za chvíli.'); return false; });
}

export function refresh() {
  k.api.json('builds').then(function (r) { if (r.ok) receive(r); }, function () { /* the next reconnect asks again */ });
}

/** What is being built, newest state: [{ pluginId, name, isNew, stage }]. */
export function list() {
  return builds.map(function (b) { return { pluginId: b.pluginId, name: b.name, isNew: b.isNew, stage: b.stage }; });
}

export function receive(msg) {
  var before = {};
  builds.forEach(function (b) { before[b.id] = b; });
  enabled = !!msg.enabled;
  builds = msg.builds || [];
  if (pin && started && (!pinned() || pinned().stage === 'done')) setPin(null);
  builds.forEach(function (b) { changed(before[b.id], b); });
  Object.keys(before).forEach(function (id) { if (!byId(id)) closeBrief(id); });
  started = true;
  k.events.emit('self-build.builds');
  paint();
}

/* What a change of state says in the chat; the first frame after a load only
   opens a popup that is still waiting. */
function changed(was, b) {
  if (asking(b) && !was) { brief(b); return; }
  if (!asking(b)) closeBrief(b.id);
  if (!started) return;
  var open = function () { show(b.id); };
  if (was && b.stage !== was.stage) {
    if (asking(was)) notice('Pouštím se do toho: ' + b.short + '. Až bude co ukázat, ozvu se.', 'Sledovat', open);
    else if (b.stage === 'review' && was.stage !== 'accepting') {
      notice(b.error ? b.short + ': ' + b.error : b.short + ' je ke zkoušce' + (b.round > 1 ? ' (kolo ' + b.round + ')' : '') + '. Běží vedle, nic se zatím nemění.', 'Otevřít', open);
      if (!shown) k.ui.toast(b.short + ' je ke zkoušce.', { open: open });
    } else if (b.stage === 'needs_hook') notice(b.short + ': plugin na to nestačí, chybí něco v jádře.', 'Podívat se', open);
    else if (b.stage === 'failed') notice(b.short + ': ' + b.error, 'Otevřít', open);
    else if (b.stage === 'done') systemLine('Přijato: ' + b.name + ' ' + (b.version || ''));
  }
  if (b.pending && (!was || !was.pending || was.pending.at !== b.pending.at) && !shown) {
    var text = b.pending.text;
    notice('Úprava „' + b.short + '“: ' + text, 'Spustit úpravu', function () { refine(b, text); });
  }
  if (b.askAccept && !(was && was.askAccept)) compare(b.id);
}

function refine(b, text) {
  return post(b, 'refine', { text: text }).then(function (r) {
    if (r && remark[b.id]) { remark[b.id].update({ value: '' }); remark[b.id].seen = ''; }
    return r;
  });
}

/* ---- the chat's context ("úprava: …") --------------------------------------------- */

export function turnContext() { var b = pinned(); return b ? { build: b.id } : null; }

function setPin(id) {
  pin = id;
  try { if (id) sessionStorage.setItem(PIN, id); else sessionStorage.removeItem(PIN); } catch (e) { /* private mode */ }
  paint();
}

/* ---- the header chip ------------------------------------------------------------------ */

var chipEl = null;
export function mountChip(node) { chipEl = node; paintChip(); }

function paintChip() {
  if (!chipEl) return;
  var active = builds.filter(function (b) { return b.stage !== 'done' && b.stage !== 'paused'; });
  var on = pinned();
  var b = on || active.filter(asking)[0] || active.filter(function (x) { return x.stage === 'building' || x.stage === 'checking'; })[0] || active[active.length - 1];
  var core = jobView();
  k.nav.badge('builds', String(active.length + (core ? 1 : 0) || ''));
  var toTry = active.concat(core || []).filter(function (x) { return x.stage === 'review' || x.waiting; }).length;
  k.viewNote('builds', toTry ? toTry + ' ke zkoušce' : '');
  if (!b) { fill(chipEl, []); return; }
  var ready = active.filter(function (x) { return x.stage === 'review'; }).length;
  fill(chipEl, el('span.upchipwrap', [
    el('button.upchip', {
      type: 'button', 'data-st': BUSY.indexOf(b.stage) !== -1 ? 'busy' : b.stage === 'failed' || b.stage === 'needs_hook' ? 'failed' : 'review',
      title: b.title + ', ' + stateWord(b),
      onclick: function () { if (asking(b)) brief(b); else show(b.id); },
    }, on ? 'úprava: ' + b.short : 'Vylepšení: ' + (b.stage === 'review' ? ready + ' ke zkoušce' : stateWord(b, true))),
    on ? el('button.upchip__x', { type: 'button', 'aria-label': 'Ukončit úpravu v chatu', title: 'Ukončit úpravu v chatu', onclick: function () { setPin(null); } }, '×') : null,
  ]));
}

function stateWord(b, short) {
  switch (b.stage) {
    case 'confirm': case 'questions': return short ? 'potvrď zadání' : 'čeká na potvrzení zadání';
    case 'queued': return 've frontě (' + b.place + '.)';
    case 'building': case 'checking': case 'accepting':
      return short ? (b.cur + 1) + '/' + (b.steps.length || 1) : { building: 'píše se', checking: 'kontroluje se', accepting: 'přijímá se' }[b.stage];
    case 'review': return b.candidate && b.candidate.status !== 'running' ? 'zkouška neběží' : 'ke zkoušce';
    case 'done': return 'přijato, verze ' + b.version;
    case 'needs_hook': return 'chybí něco v jádře';
    case 'paused': return 'uspáno';
    default: return 'nepovedlo se';
  }
}

/* ---- the windows ------------------------------------------------------------------- */

function brief(b) {
  openBrief(b, {
    title: b.isNew ? 'Nový plugin' : 'Změna pluginu ' + b.name, go: b.isNew ? 'Vytvořit plugin' : 'Spustit změnu',
    facts: [['Kde', b.isNew ? 'nový plugin, zbytek aplikace zůstane, jak je' : 'jen plugin ' + b.name + (b.liveVersion ? ' ' + b.liveVersion : '')],
      ['Oblast', b.area], ['Zařízení', platforms(b.platforms)], ['Označení', b.pluginId]].filter(function (f) { return f[1]; }),
    note: b.isNew ? 'Nejdřív poběží jen na zkoušku vedle současné verze. Natrvalo se přidá, až ho přijmeš.'
      : 'Nová verze poběží vedle té současné na kopii dat. Vyměním ji, až ji přijmeš.',
    start: function (a) { post(b, 'start', a); },
    edit: function () { post(b, 'cancel').then(function (r) { if (!r) return; go('main'); composer.setText(b.request); composer.focus(); }); },
    cancel: function () { post(b, 'cancel').then(function (r) { if (r) systemLine('Zadání zrušeno · nic se nezměnilo'); }); },
  });
}

/* Nové vylepšení: the words go to Kacey in the chat, she answers with the brief. */
function openNew() {
  var text = k.ui.input({ kind: 'area', rows: 4, maxlength: 3000, placeholder: 'Popiš novou věc nebo změnu' });
  var what = 'new', where = ['telefon', 'počítač'], name = '';
  var which = el('select.input', { onchange: function () { name = which.value; } });
  var pickRow = k.ui.field({ label: 'Který plugin', control: which });
  pickRow.hidden = true;
  fetch('/api/plugins').then(function (r) { return r.json(); }).then(function (d) {
    var names = (d.plugins || []).filter(function (p) { return !/@candidate$/.test(p.key || p.id) && p.id !== 'self-build'; }).map(function (p) { return p.name; })
      .sort(function (a, b) { return a.localeCompare(b, 'cs'); });
    fill(which, names.map(function (n) { return el('option', { value: n }, n); }));
    name = names[0] || '';
  }).catch(function () { /* the field stays empty; the words are enough */ });
  openModal({
    title: 'Nové vylepšení',
    mount: function (body) {
      fill(body, enabled ? [
        k.ui.field({ label: 'Co udělám', control: text }),
        el('div.row', k.ui.seg({ label: 'Co to je', value: what, options: [{ value: 'new', label: 'Nový plugin' }, { value: 'change', label: 'Změna pluginu' }],
          onChange: function (v) { what = v; pickRow.hidden = v !== 'change'; } })),
        pickRow,
        el('h3.sideh', 'Kde to má být'),
        k.ui.chips({ multi: true, label: 'Kde to má být', value: where, options: [{ value: 'telefon', label: 'Telefon' }, { value: 'počítač', label: 'Počítač' }], onChange: function (v) { where = v; } }),
        el('p.muted-3', 'Nejdřív poběží jen na zkoušku vedle současné verze. Natrvalo se přidá, až ho přijmeš. Zadání ti ještě ukážu k potvrzení.')
      ] : [el('p', 'Vylepšování aplikace je na tomhle serveru vypnuté.')]);
      setTimeout(function () { if (enabled) text.focus(); }, 0);
    },
    actions: enabled ? [
      { label: 'Spustit', kind: 'accent', run: function (close) {
        var said = text.value.trim();
        if (!said) { k.ui.toast('Napiš, co mám udělat.'); text.focus(); return; }
        close();
        go('main');
        submit((what === 'new' ? 'Vytvoř mi nový plugin: ' : 'Uprav plugin ' + name + ': ') + said +
          (where.length === 1 ? '\nMá to být jen na zařízení: ' + where[0] + '.' : ''));
      } },
      { label: 'Zrušit' },
    ] : [{ label: 'Zavřít' }],
  });
}

function reject(b) {
  k.ui.confirm('Návrh i jeho zkušební data se smažou. ' + (b.isNew ? 'Aplikace' : 'Současná verze') + ' zůstane, jak je. Kód si schovám do archivu.',
    { title: 'Zahodit návrh', ok: 'Zahodit', cancel: 'Nechat', danger: true }).then(function (yes) {
    if (yes) post(b, 'reject').then(function (r) { if (r) systemLine('Zahozeno: ' + b.short + ' · kód je v archivu'); });
  });
}

/* ---- the page Vylepšení ------------------------------------------------------------- */

export function mountView(section) {
  P = { top: el('div.upart'), thread: el('div.lines'), acts: el('div.row'), side: el('section') };
  P.talk = el('div.upart', [el('h2.sideh', 'Připomínky'), P.thread, el('div.upbox')]);
  P.main = el('section.col.page', { 'aria-label': 'Vylepšení' });
  fill(section, [P.main, el('aside.col.sidecol', [
    el('div.pagedock', k.ui.button({ label: 'Nové vylepšení', kind: 'accent', onClick: openNew })), P.side
  ])]);
}
export function enterView(params) {
  shown = 'builds';
  if (params && params.id && byId(params.id)) chosen = params.id;
  paintPage();
}
export function leaveView() { if (shown === 'builds') shown = null; }

function show(id) {
  chosen = id;
  if (currentView() === 'builds') paintPage(); else go('builds');
}
function compare(id) {
  chosen = id;
  if (currentView() === 'compare') paintCompare(); else go('compare');
}

function paint() {
  paintChip();
  if (shown === 'builds') paintPage();
  else if (shown === 'compare') paintCompare();
}

function at(iso) {
  var d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  return d.toDateString() === new Date().toDateString() ? d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2) : d.getDate() + '. ' + (d.getMonth() + 1) + '.';
}

/* The way of a plugin build as lines; what runs now shows its own steps. */
function wayOf(b) {
  var last = b.rounds[b.rounds.length - 1], ready = b.stage === 'review' || b.stage === 'accepting';
  var rows = [{ label: 'Zadání potvrzeno', done: true, meta: at(b.queuedAt || b.createdAt) }];
  if (b.stage === 'building' || b.stage === 'checking') {
    b.steps.forEach(function (label, i) { rows.push({ label: label, done: i < b.cur, now: i === b.cur }); });
  } else if (b.stage === 'done') {
    rows.push({ label: 'Přijato, verze ' + b.version, done: true, meta: at(b.doneAt) });
    return rows;
  } else {
    rows.push({ label: 'Sestaveno' + (b.round > 1 ? ', kolo ' + b.round : ''), done: !!last, meta: b.stage === 'queued' ? 've frontě (' + b.place + '.)' : last ? at(last.at) : null });
    rows.push({ label: 'Připraveno k porovnání', done: ready, meta: ready && last ? at(last.at) : null });
  }
  if (b.stage === 'accepting') b.steps.forEach(function (label, i) { rows.push({ label: label, done: i < b.cur, now: i === b.cur }); });
  else rows.push({ label: 'Přijetí', meta: b.stage === 'review' ? 'čeká na tebe' : null });
  return rows;
}

/* A plugin build in the same shape as the core lane's jobView(). */
function buildView(b) {
  var busy = BUSY.indexOf(b.stage) !== -1, last = b.rounds[b.rounds.length - 1];
  var up = b.stage === 'review' && b.candidate && b.candidate.status === 'running';
  var v = {
    id: b.id, short: b.short, title: b.title, state: stateWord(b), failed: b.stage === 'failed' || b.stage === 'needs_hook', rows: wayOf(b),
    text: up ? 'běží vedle na kopii dat, aplikace se nemění' : stateWord(b) + (b.isNew ? '' : ', plugin ' + b.name), says: [], error: b.error || null, main: null, actions: [],
  };
  if (b.stage === 'review' && !up) {
    v.error = 'Zkouška neběží' + (b.candidate && b.candidate.error ? ': ' + b.candidate.error : '.') + ' Současné verze se to netýká.';
    v.main = { label: 'Spustit znovu', onClick: function () { return post(b, 'restart'); } };
  } else if (b.stage === 'review') {
    v.main = { label: 'Porovnat', onClick: function () { compare(b.id); } };
    if (!b.error) v.says.push((last && last.summary) || 'Hotovo, vyzkoušej to.');
  } else if (b.stage === 'queued') v.says.push('Nejdřív dodělám, co je před tím. Dělám vždycky jen jednu věc.');
  else if (b.stage === 'needs_hook') {
    v.says.push('Tohle plugin sám nezvládne. V jádře aplikace chybí: ' + b.hook);
    v.main = { label: 'Zadat změnu jádra', onClick: function () { return post(b, 'core'); } };
  } else if (b.stage === 'paused') {
    v.says.push('Dva týdny na to nikdo nesáhl, tak jsem zkoušku uspala. Data zůstala.');
    v.main = { label: 'Probudit', onClick: function () { return post(b, 'restart'); } };
  } else if (b.stage === 'failed') v.main = { label: 'Zkusit znovu', onClick: function () { return post(b, 'retry'); } };
  else if (b.stage === 'done') {
    v.says.push(b.commit && b.commit.ok ? 'Uloženo v gitu (' + b.commit.sha + ').' : 'V gitu to uložené není: ' + ((b.commit && b.commit.error) || 'neznámý důvod') + '.');
    v.actions.push({ label: 'Skrýt z Dřív', onClick: function () { return post(b, 'dismiss'); } });
  }
  if (b.stage !== 'done' && b.stage !== 'accepting') {
    if (canRemark(b)) {
      v.actions.push({ label: 'Poslat připomínku', onClick: function () { return send(b); } });
      v.actions.push(pin === b.id ? { label: 'Ukončit úpravu v chatu', onClick: function () { setPin(null); } }
        : { label: 'Upravovat v chatu', onClick: function () { setPin(b.id); go('main'); composer.focus(); } });
    }
    v.actions.push({ label: busy || up ? 'Zastavit a zahodit' : 'Zahodit', kind: 'dangerghost', onClick: function () { reject(b); } });
  }
  return v;
}

function paintPage() {
  if (!P) return;
  var core = jobView(), waiting = builds.filter(asking)[0];
  var b = chosen === 'core' && core ? null : current();
  var v = b ? buildView(b) : core;
  var open = builds.filter(function (x) { return !asking(x) && x.stage !== 'done'; }).map(function (x) { return { value: x.id, label: x.short + ', ' + stateWord(x) }; });
  if (core) open.push({ value: 'core', label: core.short + ', ' + core.state });
  if (v) chosen = v.id;

  fill(P.top, [
    waiting ? k.ui.setting({ title: waiting.short, meta: 'čeká, až potvrdíš zadání', control: k.ui.button({ label: 'Otevřít zadání', onClick: function () { brief(waiting); } }) }) : null,
    open.length > 1 || (open.length && b && b.stage === 'done') ? k.ui.chips({ kind: 'filter', label: 'Co se staví', value: chosen, options: open, onChange: function (id) { chosen = id || chosen; paintPage(); } }) : null,
  ].concat(!v ? [k.ui.empty({
    title: 'Nic se nestaví',
    text: enabled ? 'Řekni mi, co má umět nový plugin nebo co změnit na některém z těch, co už máš.' : 'Vylepšování aplikace je na tomhle serveru vypnuté.',
  })] : [
    k.ui.panel({
      class: 'panel--band uppanel', number: v.rows.filter(function (r) { return r.done; }).length + '/' + v.rows.length, title: v.title, text: v.text,
      children: v.main ? k.ui.button({ label: v.main.label, kind: 'accent', onClick: v.main.onClick }) : null,
    }),
    v.error ? el('p.upsay.is-err', { role: 'alert' }, v.error) : null,
  ], v ? (v.says || []).map(function (t) { return el('p.upsay', t); }) : [], v ? [el('h2.sideh', 'Postup'), el('div.lines', stepRows(v.rows))] : []));

  // The box for a remark is put in only when its build changes: moving it would lose the caret.
  var talk = b && canRemark(b) ? b.id : '', key = (v ? v.id : '') + '|' + talk;
  if (P.key !== key || (talk && !P.talk.contains(boxOf(b)))) {
    P.key = key;
    if (talk) fill(P.talk.lastChild, k.ui.field({ label: 'Co má být jinak?', control: boxOf(b) }));
    fill(P.main, [P.top, talk ? P.talk : null, v ? P.acts : null]);
  }
  if (talk) { offerPending(b); fill(P.thread, threadRows(b)); }
  fill(P.acts, v ? (talk && b.pending ? [k.ui.button({ label: 'Smazat připomínku', onClick: function () { boxOf(b).update({ value: '' }); return post(b, 'feedback', {}); } })] : [])
    .concat(v.actions.map(function (a) { return k.ui.button(a); })) : []);

  var asks = b && b.check ? wants(b) : [];
  var before = builds.filter(function (x) { return x.stage === 'done'; }).reverse();
  fill(P.side, [
    asks.length ? el('h2.sideh', 'Co si říká o přístup') : null,
    asks.length ? el('div.lines', asks.map(function (c) { return k.ui.row({ title: capWord(c) }); })) : null,
    before.length ? el('h2.sideh', 'Dřív') : null,
    before.length ? el('div.lines', before.map(function (x) {
      return k.ui.row({ title: x.short, meta: 'přijato, verze ' + x.version, trailing: at(x.doneAt), onClick: function () { chosen = x.id; paintPage(); } });
    })) : null,
  ]);
}

function canRemark(b) { return ['review', 'failed', 'needs_hook', 'paused'].indexOf(b.stage) !== -1; }

/* ---- the remarks ---- */

function boxOf(b) {
  var box = remark[b.id];
  if (!box) {
    box = remark[b.id] = k.ui.input({ kind: 'area', rows: 4, maxlength: 4000, placeholder: 'Třeba ať je to větší' });
    box.seen = '';
  }
  return box;
}
// A remark from the chat lands in the box, to be confirmed or edited.
function offerPending(b) {
  var box = boxOf(b);
  if (b.pending && box.seen !== b.pending.at) { box.seen = b.pending.at; box.update({ value: b.pending.text }); }
}
function threadRows(b) {
  return b.thread.map(function (t) { return k.ui.row({ title: t.text, meta: t.who }); })
    .concat(b.pending ? [k.ui.row({ title: 'Připomínka z chatu čeká, až ji pošleš.' })] : []);
}
function send(b) {
  var text = boxOf(b).value.trim();
  if (!text) { k.ui.toast('Napiš, co má být jinak.'); boxOf(b).focus(); return false; }
  return refine(b, text);
}

/* ---- what it adds and may do ---- */

var CAPS = {
  db: 'vlastní tabulky v databázi', kv: 'pamatuje si drobnosti', files: 'ukládá si soubory', net: 'chodí na internet', schedule: 'spouští se podle času',
  llm: 'ptá se Claude', secrets: 'čte tajné klíče', 'memory.read': 'čte moji paměť', 'memory.write': 'zapisuje do mojí paměti',
  'calendar.write': 'zapisuje do kalendáře', 'notifications.read': 'čte oznámení z telefonu', 'audio.speak': 'mluví nahlas',
  'audio.mic': 'poslouchá mikrofon', 'device.screen': 'ovládá obrazovku zařízení', 'process.spawn': 'spouští programy',
};
var KINDS = [['tools', 'Nástroje v chatu'], ['routes', 'Adresy'], ['jobs', 'Naplánované úlohy'], ['sideEffects', 'Zásahy ven'], ['surfaces', 'Na obrazovce']];

var PLACES = { views: 'obrazovka', blocks: 'blok', headerChips: 'čip v hlavičce', chatCards: 'karta v chatu', overlays: 'plovoucí okno', takeovers: 'celá obrazovka', settingsGroups: 'nastavení' };
function placed(text) { return text.replace(/^\w+/, function (w) { return PLACES[w] || w; }); }

function capWord(c) { return (CAPS[c] || c.replace(/^host:/, 'služba ')).replace(/^./, function (x) { return x.toUpperCase(); }); }
/* Everything the new version may do that the one in use may not. */
function wants(b) { return b.isNew ? (b.check.diff.capabilities || { added: [] }).added : b.mustTick; }

function changes(b) {
  var d = b.check && b.check.diff, rows = [];
  if (d) KINDS.concat([['capabilities', 'Oprávnění']]).forEach(function (kind) {
    var x = d[kind[0]];
    if (!x) return;
    if (kind[0] === 'surfaces') x = { added: x.added.map(placed), removed: x.removed.map(placed) };
    if (x.added.length && kind[0] !== 'capabilities') rows.push([kind[1], '+ ' + x.added.join(', ')]);
    if (x.removed.length) rows.push([kind[1], '− ' + x.removed.join(', '), 'warn']);
  });
  if (b.check) rows.push(['Testy', b.check.tests + ' v pořádku', 'ok']);
  return rows;
}

function jobRow(b, j) {
  return k.ui.row({ title: j.name, meta: j.at ? 'denně v ' + j.at : j.ms ? 'každých ' + Math.round(j.ms / 1000) + ' s' : null,
    trailing: el('button.linkbtn', { type: 'button', onclick: function () {
      post(b, 'run-job', { name: j.name }).then(function (r) { if (r) k.ui.toast('Úloha ' + j.name + ' se spustila nanečisto.'); });
    } }, 'Spustit teď') });
}

/* ---- Porovnání (#compare) ---- */

export function mountCompare(section) {
  C = { tools: el('div.row'), stage: el('div.bcmp'), dock: el('div.pagedock'), facts: el('section'), rounds: el('div.lines'), acts: el('div.row.upcmp__acts'), box: el('div.upbox') };
  fill(section, [
    el('section.col.page.page--full', { 'aria-label': 'Porovnání' }, [C.tools, C.stage, el('p.muted-3', 'Obě verze běží živě vedle sebe. Data zkoušky jsou jen kopie, přijetím se zahodí.')]),
    el('aside.col.sidecol', [C.dock, C.facts, el('section', [el('h2.sideh', 'Upravit zadáním'), C.rounds, C.box, C.acts])])
  ]);
}
export function enterCompare(params) {
  shown = 'compare';
  if (params && params.id && byId(params.id)) chosen = params.id;
  paintCompare();
}
/* The compared copies stop with the view, and borrowed blocks go back to their pages. */
export function leaveCompare() { if (shown === 'compare') shown = null; dropCompare(); }

function paintCompare() {
  var b = current();
  if (!C) return;
  if (!b || b.stage !== 'review') { dropCompare(); setTimeout(function () { if (currentView() === 'compare') go('builds'); }, 0); return; }
  k.viewNote('compare', b.short + (b.round > 1 ? ', revize ' + b.round : ''));
  var mine = ticks[b.id] = ticks[b.id] || {};
  var left = b.mustTick.filter(function (c) { return !mine[c]; });
  var up = b.candidate && b.candidate.status === 'running';

  fill(C.dock, [
    k.ui.button({ label: b.isNew ? 'Přijmout plugin' : 'Přijmout novou verzi', kind: 'accent', disabled: !up || left.length > 0, tip: left.length ? 'Nejdřív povol, co smí.' : null,
      onClick: function () { return post(b, 'accept', { ticks: b.mustTick.filter(function (c) { return mine[c]; }) }).then(function (r) { if (r) show(b.id); return r; }); } }),
    k.ui.button({ label: 'Zamítnout', kind: 'dangerghost', onClick: function () { reject(b); } }),
  ]);
  var kept = b.check ? b.check.kept : [];
  fill(C.facts, [
    b.askAccept ? el('p.upsay', 'Mám to přijmout? Potvrď to tlačítkem.') : null,
    b.mustTick.length ? el('h2.sideh', ['Co si říká o přístup', el('span.muted-3', left.length ? 'povol ' + left.length : 'povoleno')]) : null,
    b.mustTick.length ? el('div.lines', b.mustTick.map(function (c) {
      return k.ui.setting({ title: capWord(c), control: k.ui['switch']({ on: !!mine[c], label: 'Povolit: ' + capWord(c), onChange: function (on) { mine[c] = on; paintCompare(); } }) });
    })) : null,
    el('h2.sideh', 'Co se mění'),
    k.ui.readout({ rows: changes(b) }),
    kept.length ? el('details.plugwin__all', [el('summary', 'Výjimky ze současné verze (' + kept.length + ')'), el('p.muted-3', 'Plugin už dnes sahá na: ' + kept.join('; ') + '. Nová verze je smí používat dál, nové si nepřidala.')]) : null,
    b.jobs.length ? el('h2.sideh', 'Úlohy na zkoušku') : null,
    b.jobs.length ? el('div.lines', b.jobs.map(function (j) { return jobRow(b, j); })) : null,
  ]);

  var nth = b.rounds.map(function (r) { return r.n; }).indexOf(b.round);
  fill(C.rounds, b.rounds.map(function (r) {
    var row = k.ui.row({ title: 'Revize ' + r.n, meta: r.ask || b.request });
    if (r.n === b.round) { row.classList.add('is-current'); row.setAttribute('aria-current', 'true'); }
    return row;
  }));
  if (C.key !== b.id || !C.box.contains(boxOf(b))) { C.key = b.id; fill(C.box, k.ui.field({ label: 'Co mám na návrhu změnit?', control: boxOf(b) })); }
  offerPending(b);
  fill(C.acts, [
    k.ui.button({ label: 'Vytvořit revizi', onClick: function () { return send(b); } }),
    nth > 0 ? k.ui.button({ label: 'Vrátit revizi ' + b.rounds[nth - 1].n, onClick: function () {
      k.ui.confirm('Revize ' + b.round + ' se zahodí a poběží zase revize ' + b.rounds[nth - 1].n + '.', { title: 'Vrátit předchozí revizi', ok: 'Vrátit', cancel: 'Nechat' })
        .then(function (yes) { if (yes) post(b, 'back'); });
    } }) : null,
  ]);
  paintStage();
}

function dropCompare() {
  cmp.release.forEach(function (f) { try { f(); } catch (e) { console.error('[self-build] compare', e); } });
  cmp.release = [];
  cmp.key = '';
}

/* What the plugin shows, in the old version, the new one, or both beside each other. */
function paintStage(changedSurfaces) {
  var b = current();
  if (!b || b.stage !== 'review' || !C) return;
  var newKey = b.pluginId + '@candidate';
  var up = b.candidate && b.candidate.status === 'running';
  var have = {
    old: { blocks: b.isNew ? [] : surfaces.blocks(b.pluginId), views: b.isNew ? [] : surfaces.views(b.pluginId) },
    new: { blocks: up ? surfaces.blocks(newKey) : [], views: up ? surfaces.views(newKey) : [] },
  };
  var options = [], seen = [];
  if (have.new.blocks.length || have.old.blocks.length) options.push({ value: 'blocks', label: 'Bloky' });
  have.new.views.concat(have.old.views).forEach(function (v) {
    if (seen.indexOf(v.viewId) === -1) { seen.push(v.viewId); options.push({ value: 'view:' + v.viewId, label: v.title }); }
  });
  if (!options.some(function (o) { return o.value === cmp.what; })) cmp.what = options.length ? options[0].value : '';
  var view = cmp.what.indexOf('view:') === 0 ? cmp.what.slice(5) : null;
  var sides = ['old', 'new'].filter(function (s) { return view ? has(have[s].views, view) : have[s].blocks.length; });
  var side = sides.length < 2 ? sides[0] : cmp.side === 'both' && !WEB.matches ? 'new' : cmp.side;

  var key = [b.id, b.check && b.check.hash, up, cmp.what, side, options.map(function (o) { return o.value; }).join(), have.old.blocks.length, have.new.blocks.length].join('|');
  var stale = changedSurfaces && cmp.entries && cmp.entries.some(function (e) { return !e.live(); });
  if (cmp.key === key && !stale) return;
  dropCompare();
  cmp.key = key;
  cmp.entries = [];

  var again = function () { paintStage(); };
  fill(C.tools, [
    sides.length > 1 ? k.ui.seg({ label: 'Verze', value: side, options: [{ value: 'old', label: 'Původní' }, { value: 'new', label: 'Nová' }].concat(WEB.matches ? [{ value: 'both', label: 'Vedle sebe' }] : []),
      onChange: function (v) { cmp.side = v; again(); } }) : null,
    options.length > 1 ? k.ui.chips({ kind: 'filter', label: 'Co porovnat', options: options, value: cmp.what, onChange: function (v) { if (v) cmp.what = v; again(); } }) : null,
  ]);
  C.stage.classList.toggle('bcmp--both', side === 'both');
  if (!options.length) {
    fill(C.stage, k.ui.empty({ text: up ? 'Na obrazovce tenhle plugin nic nemá. Vyzkoušej ho v chatu, až ho přijmeš.' : 'Není co ukázat, zkouška neběží.' }));
    return;
  }
  fill(C.stage, []);
  (side === 'both' ? sides : [side]).forEach(function (s) {
    var inside = el('div.bcmp__in' + (view ? '.bcmp__in--view' : ''));
    C.stage.appendChild(el('section.box.bcmp__box', [el('h2.box__head', s === 'new' ? 'Nová verze' : 'Původní verze'), inside]));
    if (view) {
      var doc = el('iframe.bcmp__frame', { title: s === 'new' ? 'Nová verze' : 'Původní verze', src: '/?embed=1&r=' + String(b.check.hash).slice(0, 8) + '.' + s + '#' + view + (s === 'new' ? '@candidate' : '') });
      inside.appendChild(doc);
      cmp.release.push(function () { doc.removeAttribute('src'); });
      return;
    }
    have[s].blocks.forEach(function (entry) {
      var stage = el('div.plugwin__stage.bcmp__block');
      inside.appendChild(stage);
      cmp.entries.push(entry);
      cmp.release.push(surfaces.show(entry, stage));
    });
  });
}
function has(list, id) { return list.some(function (v) { return v.viewId === id; }); }
