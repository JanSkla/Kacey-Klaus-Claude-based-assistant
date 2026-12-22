/* =========================================================================
   self-build — the plugin lane on the page (SKELETON-API.md §8).

   The server owns the builds (server/pluginlane.js) and sends them all as one
   `builds` frame; every button here is one POST to /p/self-build/builds/:id/*.

     - the popup: the brief of a new plugin or a change, with its questions;
     - the header chip: how far a build is, or "úprava: <název>" while the
       build is pinned to the chat (what is said then goes with that build);
     - the view #builds: steps, the comparison, the thread of rounds with the
       box for the next remark, and the acceptance with what has to be ticked.

   Blocks are compared live, side by side (a phone switches between them);
   whole views in one frame with a switch.
   ========================================================================= */

import { el, fill, go, currentView, composer, surfaces } from '/js/sdk/kit.js';
import { dlg, dlgHead, dlgFoot, platforms, notice, systemLine, stepList } from './upgrade.js';

var PIN = 'kacey.build';
var ASKING = ['confirm', 'questions'];
var BUSY = ['queued', 'building', 'checking', 'accepting'];

var k = null;
var enabled = false, builds = [], started = false;
var root = null, shown = false, cards = null;
var chosen = null;                 // the build the view shows
var modal = { open: false, id: null, ans: [], note: '' };
var pin = null;                    // the build pinned to the chat
var remark = {};                   // build id -> the text box (it keeps what is typed)
var ticks = {};                    // build id -> { capability: true }
var cmp = { key: '', what: '', side: 'new', release: [] };

export function init(kit) {
  k = kit;
  try { pin = sessionStorage.getItem(PIN); } catch (e) { /* private mode */ }
  surfaces.onChange(function () { if (shown) paintCompare(true); });
}

function byId(id) { return builds.filter(function (b) { return b.id === id; })[0] || null; }
function pinned() { return pin ? byId(pin) : null; }
function current() { return byId(chosen) || pinned() || builds.filter(function (b) { return ASKING.indexOf(b.stage) === -1; }).pop() || null; }

/* ---- the wire ------------------------------------------------------------------ */

function post(b, action, body) {
  return k.api.json('builds/' + b.id + '/' + action, { method: 'POST', body: body || {} }).then(function (r) {
    if (r.builds) receive(r);
    if (!r.ok) { k.ui.toast(r.error || 'Nepovedlo se to.'); return false; }
    return r;
  }, function () { k.ui.toast('Kacey neodpovídá — zkus to za chvíli.'); return false; });
}

export function refresh() {
  k.api.json('builds').then(function (r) { if (r.ok) receive(r); }, function () { /* the next reconnect asks again */ });
}

export function receive(msg) {
  var before = {};
  builds.forEach(function (b) { before[b.id] = b; });
  enabled = !!msg.enabled;
  builds = msg.builds || [];
  if (pin && started && (!pinned() || pinned().stage === 'done')) setPin(null);
  builds.forEach(function (b) { changed(before[b.id], b); });
  started = true;
  paint();
}

/* What a change of state says in the chat; the first frame after a load only
   opens a popup that is still waiting. */
function changed(was, b) {
  var asks = ASKING.indexOf(b.stage) !== -1;
  if (asks && !was) { openModal(b); return; }
  if (!started) return;
  var open = function () { show(b.id); };
  if (was && b.stage !== was.stage) {
    if (ASKING.indexOf(was.stage) !== -1) notice('Pouštím se do toho: ' + b.short + '. Až bude co ukázat, ozvu se.', 'Sledovat', open);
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
  if (b.askAccept && !(was && was.askAccept)) { show(b.id); setTimeout(function () { if (cards) cards.accept.scrollIntoView({ block: 'end' }); }, 0); }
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
  var pinOn = pinned();
  var b = pinOn || active.filter(function (x) { return ASKING.indexOf(x.stage) !== -1; })[0] ||
    active.filter(function (x) { return x.stage === 'building' || x.stage === 'checking'; })[0] || active[active.length - 1];
  if (!b) { fill(chipEl, []); return; }
  var busy = BUSY.indexOf(b.stage) !== -1;
  var more = active.length - (active.indexOf(b) === -1 ? 0 : 1);
  fill(chipEl, el('span.upchipwrap', [
    el('button.upchip.upchip--build', {
      type: 'button', 'data-st': busy ? 'busy' : b.stage === 'failed' || b.stage === 'needs_hook' ? 'failed' : 'review',
      title: b.title + ' — ' + stateWord(b),
      onclick: function () { if (ASKING.indexOf(b.stage) !== -1) openModal(b); else show(b.id); },
    }, [
      el('span.upchip__dot', { 'aria-hidden': 'true' }),
      el('span.upchip__name', [pinOn ? 'úprava: ' : null, b.short, pinOn ? null : el('span.desk-only', ' · ' + stateWord(b, true)), more > 0 ? ' +' + more : null]),
      busy && b.steps.length ? el('span.upchip__prog', { 'aria-hidden': 'true', style: 'width:' + Math.round(((b.cur + 0.5) / b.steps.length) * 100) + '%' }) : null,
    ]),
    pinOn ? el('button.upchip__x', { type: 'button', 'aria-label': 'Ukončit úpravu v chatu', title: 'Ukončit úpravu v chatu', onclick: function () { setPin(null); } }, '×') : null,
  ]));
}

function stateWord(b, short) {
  switch (b.stage) {
    case 'confirm': case 'questions': return short ? 'potvrď zadání' : 'čeká na potvrzení zadání';
    case 'queued': return 've frontě (' + b.place + '.)';
    case 'building': case 'checking': case 'accepting':
      return short ? (b.cur + 1) + '/' + (b.steps.length || 1) : { building: 'píše se', checking: 'kontroluje se', accepting: 'přijímá se' }[b.stage];
    case 'review': return b.candidate && b.candidate.status !== 'running' ? 'kandidát neběží' : 'ke zkoušce';
    case 'done': return 'přijato';
    case 'needs_hook': return 'chybí něco v jádře';
    case 'paused': return 'uspáno';
    default: return 'nepovedlo se';
  }
}

/* ---- the popup --------------------------------------------------------------------------- */

var modalEl = null;
export function mountDialog(layer) {
  modalEl = el('div.upmodal', { hidden: true });
  layer.appendChild(modalEl);
  document.addEventListener('keydown', onKey, true);
  paintModal();
}
export function unmountDialog() { document.removeEventListener('keydown', onKey, true); modalEl = null; }

// Escape puts the brief away; it waits in the chip.
function onKey(ev) { if (ev.key === 'Escape' && modal.open) { ev.stopPropagation(); closeModal(); } }

function openModal(b) {
  if (modal.id !== b.id) modal = { id: b.id, ans: b.questions.map(function (q) { return q.def.slice(); }), note: '' };
  modal.open = true;
  paintModal();
}
function closeModal() { modal.open = false; paintModal(); }

function paintModal() {
  if (!modalEl) return;
  var b = modal.open ? byId(modal.id) : null;
  if (!b || ASKING.indexOf(b.stage) === -1) { modalEl.hidden = true; modalEl.textContent = ''; modal.open = false; return; }
  var asks = b.questions.length > 0;
  var body = [
    el('div.updlg__block', [el('span.updlg__k', 'Co udělám'), el('ul.updlg__list', b.bullets.map(function (x) { return el('li', x); }))]),
    el('div.updlg__facts', [
      el('span.updlg__k', 'Kde'), el('span', b.isNew ? 'Nový plugin, zbytek aplikace zůstane, jak je' : 'Jen plugin ' + b.name + (b.liveVersion ? ' ' + b.liveVersion : '')),
      el('span.updlg__k', 'Plugin'), el('code.updlg__branch', b.pluginId),
      el('span.updlg__k', 'Oblast'), el('span', b.area),
      el('span.updlg__k', 'Platformy'), el('span', platforms(b.platforms)),
    ]),
  ];
  b.questions.forEach(function (q, i) {
    body.push(el('div.updlg__q', [
      el('span.updlg__qtitle', q.title),
      q.multi ? el('span.updlg__hint', 'Vyber jednu nebo víc možností.') : null,
      el('div.updlg__opts', { role: 'group', 'aria-label': q.title }, q.options.map(function (label, n) {
        return el('button.updlg__opt', { type: 'button', 'aria-pressed': String(modal.ans[i].indexOf(n) !== -1), onclick: function () { pick(q, i, n); } }, label);
      })),
    ]));
  });
  body.push(el('input.updlg__input', {
    type: 'text', placeholder: 'Něco dalšího k zadání…', value: modal.note, 'aria-label': 'Něco dalšího k zadání', oninput: function (ev) { modal.note = ev.target.value; },
  }));
  body.push(el('p.updlg__note', b.isNew
    ? 'Plugin nejdřív poběží jen na zkoušku. Natrvalo ho přidám, až ho přijmeš.'
    : 'Nová verze poběží vedle té současné na kopii dat. Vyměním ji, až ji přijmeš.'));
  modalEl.hidden = false;
  fill(modalEl, dlg('div.updlg', { text: b.isNew ? 'Nový plugin' : 'Změna pluginu ' + b.name },
    dlgHead({ text: (b.isNew ? 'NOVÝ PLUGIN' : 'ZMĚNA PLUGINU · ' + b.name.toUpperCase()) + (asks ? ' · UPŘESNĚNÍ' : '') }, b.title, '„' + b.request + '“', closeModal),
    el('div.updlg__body', body),
    dlgFoot([
      { label: 'Zrušit', run: function () { post(b, 'cancel').then(function (r) { if (r) systemLine('Zadání zrušeno · nic se nezměnilo'); }); } },
      { label: 'Upravit zadání', kind: 'mid', run: function () {
        post(b, 'cancel').then(function (r) { if (!r) return; go('main'); composer.setText(b.request); composer.focus(); });
      } },
      { label: b.isNew ? 'Vytvořit plugin' : 'Spustit změnu', kind: 'go', run: function () { post(b, 'start', { answers: modal.ans, note: modal.note }); } },
    ])));
  if (!modalEl.contains(document.activeElement)) modalEl.querySelector('.updlg__btn--go').focus();
}

function pick(q, i, n) {
  var cur = modal.ans[i];
  if (!q.multi) modal.ans[i] = [n];
  else if (cur.indexOf(n) === -1) cur.push(n);
  else if (cur.length > 1) cur.splice(cur.indexOf(n), 1);
  paintModal();
}

/* ---- the view -------------------------------------------------------------------------------- */

export function mountView(section) {
  root = section;
  cards = {
    pick: el('div.bpick'),
    head: k.ui.card({ title: 'Sestavení', pad: true }),
    compare: k.ui.card({ title: 'Porovnání' }),
    thread: k.ui.card({ title: 'Připomínky', pad: true }),
    accept: k.ui.card({ title: 'Přijetí', pad: true }),
  };
  cards.compare.classList.add('bcompare');
}
export function enterView(params) {
  shown = true;
  if (params && params.id && byId(params.id)) chosen = params.id;
  paintView();
}
/* The compared copies stop with the view, and borrowed blocks go back to their pages. */
export function leaveView() { shown = false; dropCompare(); }

function show(id) {
  chosen = id;
  if (currentView() === 'builds') paintView(); else go('builds');
}

function paint() { paintChip(); paintModal(); if (shown) paintView(); }

function paintView() {
  if (!root) return;
  var list = builds.filter(function (b) { return ASKING.indexOf(b.stage) === -1; });
  var b = current();
  if (!b || ASKING.indexOf(b.stage) !== -1) {
    dropCompare();
    fill(root, k.ui.card({ pad: true, body: k.ui.empty({
      title: 'Nic se nestaví',
      text: enabled ? 'Řekni mi v chatu, co má umět nový plugin nebo co změnit na některém z těch, co už máš.' : 'Vylepšování aplikace je na tomhle serveru vypnuté.',
      actions: [{ label: 'Do chatu', kind: 'accent', onClick: function () { go('main'); } }],
    }) }));
    return;
  }
  chosen = b.id;
  fill(cards.pick, list.length > 1 ? k.ui.chips({
    kind: 'filter', label: 'Sestavení', value: b.id, options: list.map(function (x) { return { value: x.id, label: x.short + ' · ' + stateWord(x) }; }),
    onChange: function (id) { chosen = id || b.id; paintView(); },
  }) : []);
  paintHead(b);
  var review = b.stage === 'review';
  if (review) { paintThread(b); paintAccept(b); } else if (canRemark(b)) paintThread(b);
  // The cards are put in only when their set changes: moving them would lose the caret in the box.
  var remarks = canRemark(b), key = review + '|' + remarks;
  if (root.__key !== key || !cards.head.isConnected) {
    root.__key = key;
    fill(root, [cards.pick, cards.head, review ? cards.compare : null,
      remarks ? el('div.bcols' + (review ? '' : '.bcols--one'), review ? [cards.thread, cards.accept] : [cards.thread]) : null]);
  }
  if (review) paintCompare(); else dropCompare();
}

function canRemark(b) { return ['review', 'failed', 'needs_hook', 'paused'].indexOf(b.stage) !== -1; }

function paintHead(b) {
  var busy = BUSY.indexOf(b.stage) !== -1;
  var body = [], foot = [];
  if (busy && b.steps.length) body.push(stepList(b.steps, b.cur, 'ol.upsteps.bsteps'));
  if (b.stage === 'queued') body.push(k.ui.text({ text: 'Nejdřív dodělám, co je před tím. Dělám vždycky jen jednu věc.', kind: 'muted' }));
  if (b.stage === 'accepting') body.push(k.ui.text({ text: 'Vyměňuji verzi…', kind: 'muted' }));
  if (b.error) body.push(k.ui.error({ text: b.error, inline: true }));
  if (b.stage === 'review' && b.candidate && b.candidate.status !== 'running') {
    body.push(k.ui.error({ text: 'Kandidát neběží' + (b.candidate.error ? ': ' + b.candidate.error : '.') + ' Současné verze se to netýká.', inline: true, onRetry: function () { post(b, 'restart'); }, retryLabel: 'Spustit znovu' }));
  }
  if (b.stage === 'review' && !b.error) {
    body.push(k.ui.text({ text: (b.rounds.length ? b.rounds[b.rounds.length - 1].summary : '') || 'Hotovo, vyzkoušej to.' }));
  }
  if (b.stage === 'needs_hook') {
    body.push(k.ui.text({ text: 'Tohle plugin sám nezvládne. V jádře aplikace chybí:' }), k.ui.text({ text: b.hook, kind: 'strong' }));
    foot.push({ label: 'Zadat změnu jádra', kind: 'accent', onClick: function () { return post(b, 'core'); } });
  }
  if (b.stage === 'paused') {
    body.push(k.ui.text({ text: 'Dva týdny na to nikdo nesáhl, tak jsem kandidáta uspala. Data zůstala.', kind: 'muted' }));
    foot.push({ label: 'Probudit', kind: 'accent', onClick: function () { return post(b, 'restart'); } });
  }
  if (b.stage === 'failed') foot.push({ label: 'Zkusit znovu', kind: 'accent', onClick: function () { return post(b, 'retry'); } });
  if (b.stage === 'done') {
    body.push(k.ui.text({ text: 'Přijato, verze ' + b.version + ' běží.' }));
    body.push(k.ui.text({ kind: 'muted', text: b.commit && b.commit.ok ? 'Uloženo v gitu (' + b.commit.sha + ').' : 'V gitu to uložené není: ' + ((b.commit && b.commit.error) || 'neznámý důvod') + '.' }));
    foot.push({ label: 'Hotovo', kind: 'outline', onClick: function () { return post(b, 'dismiss'); } });
  } else if (b.stage !== 'accepting') {
    if (canRemark(b)) {
      foot.push(pin === b.id ? { label: 'Ukončit úpravu v chatu', kind: 'outline', onClick: function () { setPin(null); } }
        : { label: 'Upravovat v chatu', kind: 'outline', onClick: function () { setPin(b.id); go('main'); composer.focus(); } });
    }
    foot.push({ label: busy ? 'Zastavit a zahodit' : 'Zamítnout', kind: 'dangerghost', onClick: function () { reject(b); } });
  }
  cards.head.update({
    title: b.title, meta: stateWord(b),
    sub: k.ui.text({ kind: 'muted', text: (b.isNew ? 'nový plugin ' : 'změna pluginu ' + b.name + ' · ') + b.pluginId +
      (b.candidate && b.candidate.version ? ' · ' + (b.liveVersion ? b.liveVersion + ' → ' : '') + b.candidate.version : '') }),
    body: body, foot: foot,
  });
}

function reject(b) {
  k.ui.confirm('Kandidát i jeho zkušební data se smažou. Kód si schovám do archivu.' + (b.isNew ? '' : ' Současná verze zůstane, jak je.'),
    { title: 'Zahodit ' + b.short + '?', ok: 'Zahodit', cancel: 'Ponechat', danger: true }).then(function (yes) {
    if (yes) post(b, 'reject').then(function (r) { if (r) systemLine('Zahozeno: ' + b.short + ' · kód je v archivu'); });
  });
}

/* ---- the thread ---- */

function paintThread(b) {
  var box = remark[b.id];
  if (!box) {
    box = remark[b.id] = k.ui.input({ kind: 'area', rows: 3, maxlength: 4000, label: 'Připomínka', placeholder: 'Co má být jinak?' });
    box.seen = '';
  }
  // A remark from the chat lands in the box, to be confirmed or edited.
  if (b.pending && box.seen !== b.pending.at) { box.seen = b.pending.at; box.update({ value: b.pending.text }); }
  var at = b.rounds.map(function (r) { return r.n; }).indexOf(b.round);
  cards.thread.update({
    meta: b.round ? 'kolo ' + b.round : '',
    body: [
      el('div.uprefine__list', b.thread.map(function (t) {
        return el('div.uprefine__item' + (/^Kacey/.test(t.who) ? '.is-kacey' : ''), [el('span.uprefine__who', t.who), el('p.uprefine__said', t.text)]);
      })),
      b.pending ? k.ui.text({ text: 'Připomínka z chatu čeká na tvoje potvrzení.', kind: 'small' }) : null,
      box,
    ],
    foot: [
      { label: 'Spustit úpravu', kind: 'accent', onClick: function () {
        var text = (box.querySelector('textarea') || box).value.trim();
        if (!text) { k.ui.toast('Napiš, co má být jinak.'); return; }
        return refine(b, text);
      } },
      b.pending ? { label: 'Zahodit připomínku', kind: 'ghost', onClick: function () { box.update({ value: '' }); return post(b, 'feedback', {}); } } : null,
      b.stage === 'review' && at > 0 ? { label: 'Vrátit kolo ' + b.rounds[at - 1].n, kind: 'ghost', onClick: function () {
        k.ui.confirm('Kolo ' + b.round + ' se zahodí a poběží zase kolo ' + b.rounds[at - 1].n + '.', { title: 'Vrátit předchozí kolo?', ok: 'Vrátit' })
          .then(function (yes) { if (yes) post(b, 'back'); });
      } } : null,
    ].filter(Boolean),
  });
}

/* ---- the acceptance: what it adds, the ticks, the button ---- */

var CAPS = {
  db: 'vlastní tabulky v databázi', kv: 'pamatuje si drobnosti', files: 'ukládá si soubory', net: 'chodí na internet', schedule: 'spouští se podle času',
  llm: 'ptá se Claude', secrets: 'čte tajné klíče', 'memory.read': 'čte moji paměť', 'memory.write': 'zapisuje do mojí paměti',
  'calendar.write': 'zapisuje do kalendáře', 'notifications.read': 'čte oznámení z telefonu', 'audio.speak': 'mluví nahlas',
  'audio.mic': 'poslouchá mikrofon', 'device.screen': 'ovládá obrazovku zařízení', 'process.spawn': 'spouští programy',
};
var KINDS = [['tools', 'Nástroje v chatu'], ['routes', 'Adresy'], ['jobs', 'Naplánované úlohy'], ['sideEffects', 'Zásahy ven'], ['surfaces', 'Na obrazovce']];

var PLACES = { views: 'obrazovka', blocks: 'blok', headerChips: 'čip v hlavičce', chatCards: 'karta v chatu', overlays: 'plovoucí okno', takeovers: 'celá obrazovka', settingsGroups: 'nastavení' };
function placed(text) { return text.replace(/^\w+/, function (w) { return PLACES[w] || w; }); }

function paintAccept(b) {
  var d = b.check && b.check.diff, mine = ticks[b.id] = ticks[b.id] || {};
  var left = b.mustTick.filter(function (c) { return !mine[c]; });
  var body = [];
  if (b.askAccept) body.push(k.ui.text({ text: 'Mám to přijmout? Potvrď to tlačítkem dole.', kind: 'strong' }));
  if (b.mustTick.length) {
    body.push(k.ui.section({ title: 'Nová oprávnění', meta: 'zaškrtni, co smí', children: k.ui.list({ items: b.mustTick, row: function (c) {
      return { key: c, title: CAPS[c] || c.replace(/^host:/, 'služba '), meta: c,
        leading: k.ui.check({ on: !!mine[c], label: 'Povolit: ' + (CAPS[c] || c), onChange: function (on) { mine[c] = on; paintAccept(b); } }) };
    } }) }));
  }
  var rows = [];
  if (d) KINDS.concat([['capabilities', 'Oprávnění']]).forEach(function (kind) {
    var x = d[kind[0]];
    if (!x) return;
    if (kind[0] === 'surfaces') x = { added: x.added.map(placed), removed: x.removed.map(placed) };
    if (x.added.length && kind[0] !== 'capabilities') rows.push([kind[1], '+ ' + x.added.join(', ')]);
    if (x.removed.length) rows.push([kind[1], '− ' + x.removed.join(', '), 'warn']);
  });
  if (b.check) rows.push(['Testy', b.check.tests + ' v pořádku', 'ok']);
  body.push(k.ui.readout({ rows: rows }));
  if (b.check && b.check.kept.length) {
    body.push(k.ui.section({ title: 'Výjimky ze současné verze', meta: String(b.check.kept.length),
      children: k.ui.text({ text: 'Plugin už dnes sahá na: ' + b.check.kept.join('; ') + '. Kandidát je smí používat dál, nové si nepřidal.', kind: 'small' }) }));
  }
  if (b.jobs.length) {
    body.push(k.ui.section({ title: 'Úlohy na zkoušku', children: k.ui.list({ items: b.jobs, row: function (j) {
      return { key: j.name, title: j.name, meta: j.at ? 'denně v ' + j.at : j.ms ? 'každých ' + Math.round(j.ms / 1000) + ' s' : '',
        trailing: k.ui.button({ label: 'Spustit teď', kind: 'outline', size: 'sm', onClick: function () { return post(b, 'run-job', { name: j.name }).then(function (r) { if (r) k.ui.toast('Úloha ' + j.name + ' se spustila nanečisto.'); }); } }) };
    } }) }));
  }
  body.push(k.ui.text({ text: 'Dokud to nepřijmeš, kandidát nic neposílá ven a pracuje s vlastní kopií dat. Ta se přijetím zahodí.', kind: 'small' }));
  var up = b.candidate && b.candidate.status === 'running';
  cards.accept.classList.toggle('is-asking', !!b.askAccept);
  cards.accept.update({
    meta: left.length ? 'zbývá zaškrtnout ' + left.length : '', body: body,
    foot: [{ label: b.isNew ? 'Přijmout plugin' : 'Přijmout novou verzi', kind: 'accent', disabled: !up || left.length > 0,
      onClick: function () { return post(b, 'accept', { ticks: b.mustTick.filter(function (c) { return mine[c]; }) }); } }],
  });
}

/* ---- the comparison ---- */

function dropCompare() {
  cmp.release.forEach(function (f) { try { f(); } catch (e) { console.error('[self-build] compare', e); } });
  cmp.release = [];
  cmp.key = '';
}

function paintCompare(changedSurfaces) {
  var b = current();
  if (!b || b.stage !== 'review' || !cards) return;
  var newKey = b.pluginId + '@candidate';
  var up = b.candidate && b.candidate.status === 'running';
  var neu = up ? surfaces.blocks(newKey) : [], old = b.isNew ? [] : surfaces.blocks(b.pluginId);
  var newViews = up ? surfaces.views(newKey) : [], oldViews = b.isNew ? [] : surfaces.views(b.pluginId);
  var options = [];
  if (neu.length || old.length) options.push({ value: 'blocks', label: 'Bloky' });
  var viewIds = [];
  newViews.concat(oldViews).forEach(function (v) {
    if (viewIds.indexOf(v.viewId) === -1) { viewIds.push(v.viewId); options.push({ value: 'view:' + v.viewId, label: v.title }); }
  });
  if (!options.some(function (o) { return o.value === cmp.what; })) cmp.what = options.length ? options[0].value : '';
  var key = [b.id, b.check && b.check.hash, up, cmp.what, options.map(function (o) { return o.value; }).join(), old.length, neu.length].join('|');
  var stale = changedSurfaces && cmp.entries && cmp.entries.some(function (e) { return !e.live(); });
  if (cmp.key === key && !stale) return;
  dropCompare();
  cmp.key = key;
  cmp.entries = [];

  var view = cmp.what.indexOf('view:') === 0 ? cmp.what.slice(5) : null;
  var both = view ? has(newViews, view) && has(oldViews, view) : old.length && neu.length;
  var box = el('div.bcmp');
  var side = both ? cmp.side : (view ? has(newViews, view) : neu.length) ? 'new' : 'old';
  var body = [];
  if (options.length > 1) body.push(k.ui.chips({ kind: 'filter', label: 'Co porovnat', options: options, value: cmp.what, onChange: function (v) { if (v) cmp.what = v; cmp.key = ''; paintCompare(); } }));
  if (both) {
    body.push(k.ui.seg({ label: 'Verze', class: 'bcmp__ab' + (view ? '' : ' phone-only'), options: [{ value: 'old', label: 'Současná' }, { value: 'new', label: 'Kandidát' }], value: cmp.side,
      onChange: function (v) { cmp.side = v; box.setAttribute('data-show', v); if (view) frame(v); } }));
  }
  box.setAttribute('data-show', side);
  body.push(box);
  var doc = null;
  function frame(which) {
    if (!doc) { doc = el('iframe.bcmp__frame', { title: 'Porovnání obrazovky' }); fill(box, doc); }
    doc.src = '/?embed=1&r=' + String(b.check.hash).slice(0, 8) + '.' + which + '#' + view + (which === 'new' ? '@candidate' : '');
  }

  if (!options.length) {
    fill(box, k.ui.empty({ text: up ? 'Na obrazovce tenhle plugin nic nemá. Vyzkoušej ho v chatu, až ho přijmeš.' : 'Není co ukázat, kandidát neběží.' }));
  } else if (view) {
    frame(side);
    cmp.release.push(function () { doc.removeAttribute('src'); });
  }
  cards.compare.update({ title: b.isNew ? 'Ukázka' : 'Porovnání', body: [el('div.bcmp__wrap', body)] });
  if (view || !options.length) return;

  // Blocks: the old and the new one of each beside each other, both alive.
  var ids = [];
  old.concat(neu).forEach(function (e) { if (ids.indexOf(e.blockId) === -1) ids.push(e.blockId); });
  ids.forEach(function (id) {
    var pair = el('div.bcmp__pair' + (both ? '' : '.bcmp__pair--one'));
    box.appendChild(pair);
    [['old', old, 'Současná'], ['new', neu, 'Kandidát']].forEach(function (s) {
      if (!s[1].length) return;
      var entry = s[1].filter(function (e) { return e.blockId === id; })[0];
      var inner = el('div.bcmp__inner');
      pair.appendChild(el('div.bcmp__cell.bcmp__cell--' + s[0], [el('span.bcmp__tag', s[2] + (entry ? ' · ' + entry.title : '')), inner]));
      if (!entry) { fill(inner, k.ui.empty({ text: 'V téhle verzi není.' })); return; }
      cmp.entries.push(entry);
      cmp.release.push(surfaces.show(entry, inner));
    });
  });
}
function has(list, id) { return list.some(function (v) { return v.viewId === id; }); }
