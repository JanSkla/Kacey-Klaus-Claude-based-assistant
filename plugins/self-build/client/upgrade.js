/* =========================================================================
   self-build — the core lane on the page (Kacey 1 public/js/views/upgrade.js,
   Claude Design "Kacey Self-Update").

   The server owns the job (server/corelane.js) and sends it as `upgrade`
   frames; this paints it, everywhere it shows:

     - the window with the brief and its questions (brief.js), Zrušit zadání
       and Zahodit návrh;
     - the header chip: čeká na potvrzení → 3/5 → ke zkoušce → 2/4 → připraveno;
     - its place on the page Vylepšení (jobView(), drawn by builds.js);
     - a progress card and Kacey's short notices in the chat;
     - Porovnání (#upgrade): the running app and the branch's live preview, one
       at a time or beside each other, the revisions and a new one;
     - the toasts "Návrh je připravený k porovnání." and "Nová verze aplikace
       je připravená." — the latter's "Přepnout teď" merges and restarts, and
       the page reloads into the new version on its own.

   Nothing here decides anything: every button is one POST to /api/upgrade/*,
   and the answer comes back as the next frame.

   Kacey 2: the chip is a header chip, the popup / toasts / switch screen an
   overlay, the comparison a view (index.js); the chat log and the composer
   are reached through the kit (chatLog.append, composer.text/setText). The
   element ids are Kacey 1's.
   ========================================================================= */

import { $, el, fill, go, currentView, chatLog, composer, openModal, confirm, ui as kitUi } from '/js/sdk/kit.js';
import { openBrief, closeBrief, platforms } from './brief.js';

var snap = { enabled: false, job: null, last: null };
var job = null;
var prevStage = null;
var started = false;          // the first frame has been painted

/* What only this page holds. */
var ui = {
  show: 'new',           // 'old' | 'new' | 'both' (the web only)
  split: 0.5,
  toast: null,           // 'review' | 'ready'
  toastFor: null,        // the job id the toast was dismissed for
  card: null,            // the progress card in the chat
};
/* The page Vylepšení (builds.js): draw it again, show the core job on it. */
export var page = { paint: function () {}, open: function () {}, note: function () {} };

var BUSY = ['drafting', 'refining', 'finalizing', 'switching'];
var PHONE = window.matchMedia ? window.matchMedia('(max-width: 760px)') : { matches: false };

/* ---- the wire ------------------------------------------------------------ */

function post(action, body) {
  return fetch('/api/upgrade/' + action, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (data) {
      if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
      if (data.job !== undefined) receiveUpgrade(data);
      return data;
    });
  }).catch(function (err) { chatLog.showAlert(err.message); throw err; });
}

/* ---- the frame ------------------------------------------------------------ */

function receiveUpgrade(msg) {
  var before = prevStage;
  snap = { enabled: !!msg.enabled, job: msg.job || null, last: msg.last || null };
  job = snap.job;
  var stage = job ? job.stage : null;
  if (msg.switching) showSwitching(msg.switching);
  if (started) transition(before, stage);
  else boot(stage);
  prevStage = stage;
  started = true;
  paint();
}

/* The first frame after a page load: open what is waiting, say nothing new. */
function boot(stage) {
  if (asking(stage)) brief();
  if (stage === 'drafting' || stage === 'finalizing') ensureCard();
  if (stage === 'ready') ui.toast = 'ready';
  var flag = null;
  try { flag = sessionStorage.getItem('kacey.switched'); sessionStorage.removeItem('kacey.switched'); } catch (e) { /* private mode */ }
  if (flag && snap.last) {
    systemLine('Přepnuto na KC ' + snap.last.version + ' · ' + snap.last.short);
    notice('Hotovo, nová verze běží: ' + snap.last.title + '.', viewLabel(snap.last.view, snap.last.viewTitle), function () { go(snap.last.view); });
  }
  try {
    var draft = sessionStorage.getItem('kacey.draft');
    sessionStorage.removeItem('kacey.draft');
    if (draft && !composer.text()) composer.setText(draft);
  } catch (e) { /* private mode */ }
}

function asking(stage) { return stage === 'confirm' || stage === 'questions'; }

function transition(from, to) {
  if (from === to) return;
  if (!to) {
    // Gone: cancelled, discarded, or switched.
    closeBrief();
    removeCard();
    ui.toast = null;
    if (asking(from)) systemLine('Vylepšení zrušeno · nic se nezměnilo');
    else if (from !== 'switching') systemLine(ui.discarded || 'Návrh zahozen');
    ui.discarded = null;
    if (currentView() === 'upgrade') go('main');
    return;
  }
  if (asking(to)) { brief(); return; }
  if (to === 'drafting') {
    closeBrief();
    notice('Spouštím návrh na větvi ' + job.branch + '. Až bude náhled hotový, ozvu se. Zatím můžeš pokračovat.');
    ensureCard();
  }
  if (to === 'review' && (from === 'drafting' || from === 'refining' || from === 'finalizing')) {
    removeCard();
    if (from === 'drafting') {
      notice('Návrh je hotový. Porovnej celou aplikaci před a po.', 'Otevřít porovnání', openCompare);
      if (currentView() !== 'upgrade') showToast('review');
    }
    if (from === 'finalizing') notice(job.error || 'Dokončení se nepovedlo.', 'Otevřít porovnání', openCompare);
  }
  if (to === 'finalizing') {
    if (currentView() === 'upgrade') go('main');
    notice('Na pozadí to dodělávám načisto: data, ukládání, telefon, testy. Dám vědět.');
    ensureCard();
  }
  if (to === 'ready') {
    removeCard();
    notice('Nová verze KC ' + job.versionTo + ' je připravená.', 'Přepnout teď', switchNow);
    showToast('ready');
  }
  if (to === 'failed') {
    removeCard();
    systemLine(job.error || 'Vylepšení se nepovedlo.');
  }
}

/* ---- Kacey's notices in the chat ------------------------------------------- */

/* A line from Kacey that the page writes, not the model: the job's milestones,
   with at most one action. They are not in the conversation she remembers. */
function notice(text, actLabel, act) {
  var bubble = el('div.msg__bubble.msg__bubble--act', [el('span', text)]);
  if (actLabel) {
    bubble.appendChild(el('button.btn.btn--outlineaccent.msg__act', { type: 'button', onclick: act }, actLabel));
  }
  chatLog.append(el('li.msg.msg--assistant.msg--notice', [el('p.msg__who', 'Kacey'), bubble]));
}

function systemLine(text) {
  chatLog.append(el('li.msg.msg--rule', { role: 'note' }, [el('span', text)]));
}

/* The progress card: a window lying in the chat, the steps as lines. */
function ensureCard() {
  if (ui.card && ui.card.isConnected) return;
  ui.card = el('li.box.upcard', { 'aria-live': 'polite' });
  chatLog.append(ui.card);
  paintCard();
}

function removeCard() {
  if (ui.card) ui.card.remove();
  ui.card = null;
}

function paintCard() {
  if (!ui.card || !job) return;
  var steps = job.steps || [];
  fill(ui.card, [
    el('p.box__head', job.short),
    el('div.lines.upcard__steps', stepRows(steps.map(function (label, i) { return { label: label, done: i < job.cur, now: i === job.cur }; }))),
    el('div.row.upcard__foot', [
      el('span.muted-3', 'Aplikace běží dál beze změny.'),
      el('button.linkbtn', { type: 'button', onclick: function () { page.open(); } }, 'Podrobnosti'),
      el('button.linkbtn.linkbtn--danger', { type: 'button', onclick: askDiscard }, 'Zastavit')
    ]),
  ]);
}

/* The way of a job as lines: [{ label, done, now, meta }]. */
export function stepRows(rows) {
  return rows.map(function (r) {
    return kitUi.row({
      title: r.label + (r.now ? '…' : ''), done: r.done, trailing: r.meta || null,
      leading: el('span.check.upstep' + (r.now ? '.is-now' : ''), { 'aria-hidden': 'true', 'aria-pressed': String(!!r.done) })
    });
  });
}

/* ---- the chip and the job on the page Vylepšení ----------------------------- */

function progress() {
  var of = (job.steps || []).length;
  return of ? Math.min(job.cur + 1, of) + '/' + of : '';
}

function stateWord() {
  switch (job.stage) {
    case 'confirm': case 'questions': return 'potvrď zadání';
    case 'drafting': return progress() || 'navrhuji';
    case 'refining': return 'revize ' + (job.revs.length + 1);
    case 'finalizing': return 'dokončuji ' + progress();
    case 'review': return 'ke zkoušce';
    case 'ready': return 'nová verze připravená';
    case 'switching': return 'přepínám…';
    default: return 'nepovedlo se';
  }
}

function paintChip() {
  var chip = $('upChip');
  if (!chip) return;
  chip.hidden = !job;
  if (!job) return;
  chip.setAttribute('data-st', BUSY.indexOf(job.stage) !== -1 ? 'busy' : job.stage === 'failed' ? 'failed' : 'review');
  chip.title = job.title;
  chip.textContent = 'Vylepšení: ' + stateWord().trim();
}

function chipClick() {
  if (!job) return;
  if (asking(job.stage)) return brief();
  if (job.stage === 'review') return openCompare();
  page.open();
}

/** What the page Vylepšení shows of the core job, or null. */
export function jobView() {
  if (!job || asking(job.stage)) return null;
  var review = job.stage === 'review', ready = job.stage === 'ready', done = ready || job.stage === 'switching';
  var late = job.stage === 'finalizing' || done;              // approved already
  var steps = (job.steps || []).map(function (label, i) { return { label: label, done: i < job.cur, now: i === job.cur }; });
  var rows = [{ label: 'Zadání potvrzeno', done: true, meta: null }];
  if (!review && !late) rows = rows.concat(steps);
  else rows.push({ label: 'Návrh připravený, revize ' + job.viewRev, done: true });
  if (!late) rows.push({ label: 'Schválení', meta: review ? 'čeká na tebe' : null });
  else {
    rows.push({ label: 'Návrh schválený', done: true });
    if (!done) rows = rows.concat(steps);
    rows.push({ label: 'Přepnutí na KC ' + job.versionTo, meta: ready ? 'čeká na tebe' : null });
  }
  return {
    id: 'core', short: job.short, title: job.title, state: stateWord(), waiting: review || ready, failed: job.stage === 'failed', rows: rows,
    text: job.stage === 'failed' ? 'nepovedlo se to, aplikace se nezměnila' : ready ? 'nová verze čeká, aplikace zatím běží stará' : 'změna celé aplikace na větvi ' + job.branch,
    error: job.error || null,
    main: review ? { label: 'Porovnat', onClick: openCompare } : ready ? { label: 'Přepnout teď', onClick: switchNow } : null,
    actions: job.stage === 'switching' ? [] : [{ label: job.stage === 'failed' ? 'Zahodit' : 'Zastavit a zahodit', kind: 'dangerghost', onClick: askDiscard }]
  };
}

/* ---- the windows --------------------------------------------------------------- */

function brief() {
  var j = job;
  openBrief(j, {
    title: 'Vylepšení aplikace', go: 'Spustit návrh',
    facts: [['Kde', 'v jádru aplikace, nakonec se přepne celá verze'], ['Oblast', j.area], ['Zařízení', platforms(j.platforms)], ['Větev', j.branch]]
      .filter(function (f) { return f[1]; }),
    note: 'Pracuju na samostatné větvi. Současná verze běží dál beze změny, dokud návrh neschválíš.',
    start: function (a) { post('start', a).catch(function () {}); },
    // The request goes back into the composer, the window away.
    edit: function () {
      post('cancel').then(function () { go('main'); composer.setText(j.request); composer.focus(); }, function () {});
    },
    cancel: function () {
      confirm('Zadání i odpovědi se zahodí a návrh se nespustí. Aplikace zůstane, jak je.',
        { title: 'Zrušit zadání', ok: 'Zrušit zadání', cancel: 'Pokračovat', danger: true }).then(function (yes) { if (yes) post('cancel').catch(function () {}); });
    }
  });
}

function askDiscard() {
  if (!job) return;
  var keep = false;
  openModal({
    title: 'Zahodit návrh', danger: true,
    mount: function (body) {
      fill(body, [
        el('p', ['Větev ', el('b', job.branch), ' se smaže i s revizemi a daty zkoušky. Běžící verze KC ' + job.versionFrom + ' zůstane, jak je.']),
        kitUi.setting({ title: 'Nechat větev v archivu', control: kitUi['switch']({ on: false, label: 'Nechat větev v archivu', onChange: function (on) { keep = on; } }) })
      ]);
    },
    actions: [
      { label: 'Zahodit', kind: 'danger', run: function (close) {
        close();
        ui.discarded = keep ? 'Návrh zahozen · větev je v archivu' : 'Návrh zahozen · větev smazána';
        post('discard', { keep: keep }).catch(function () {});
      } },
      { label: 'Nechat' }
    ]
  });
}

/* ---- the toasts ------------------------------------------------------------------ */

function showToast(kind) { ui.toast = kind; ui.toastFor = null; paintToast(); }

function paintToast() {
  var box = $('upToast');
  if (!box) return;
  var kind = ui.toast;
  var valid = job && ((kind === 'review' && job.stage === 'review') || (kind === 'ready' && job.stage === 'ready'));
  if (!valid || ui.toastFor === job.id + kind || currentView() === 'upgrade' && kind === 'review') { box.hidden = true; return; }
  box.hidden = false;
  box.setAttribute('data-kind', kind);
  $('upToastTitle').textContent = kind === 'ready' ? 'Nová verze aplikace je připravená.' : 'Návrh je připravený k porovnání.';
  $('upToastSub').textContent = kind === 'ready'
    ? 'KC ' + job.versionTo + ', ' + job.short + '. Chat i rozepsaný text zůstanou.'
    : job.short + ', revize ' + job.viewRev + '.';
  var goBtn = $('upToastGo');
  goBtn.textContent = kind === 'ready' ? 'Přepnout teď' : 'Porovnat';
}

/* ---- the switch -------------------------------------------------------------------- */

function switchNow() {
  if (!job || job.stage !== 'ready') return;
  ui.toastFor = job.id + 'ready';
  paintToast();
  showSwitching({ version: job.versionTo, restart: null });
  post('switch').catch(function () { var s = $('upSwitch'); if (s) s.hidden = true; });
}

function showSwitching(info) {
  var box = $('upSwitch');
  if (!box) return;
  box.hidden = false;
  $('upSwitchText').textContent = 'Přepínám na KC ' + info.version + '…';
  var note = $('upSwitchNote');
  note.hidden = info.restart !== 'manual';
  note.textContent = info.restart === 'manual'
    ? 'Nová verze je nahraná. Kacey se sama nerestartuje, na serveru spusť: sudo systemctl restart kacey'
    : '';
  // Keep what was being typed; the page reloads when the new version answers.
  try {
    sessionStorage.setItem('kacey.switched', '1');
    if (composer.text()) sessionStorage.setItem('kacey.draft', composer.text());
  } catch (e) { /* private mode */ }
}

var knownVersion = '';

/** From `ready`: a different version than this page met first means the switch happened. */
function noteVersion(v) {
  if (!v) return;
  if (knownVersion && v !== knownVersion) {
    try {
      sessionStorage.setItem('kacey.switched', '1');
      if (composer.text()) sessionStorage.setItem('kacey.draft', composer.text());
    } catch (e) { /* private mode */ }
    location.reload();
    return;
  }
  knownVersion = v;
}

/* ---- the comparison ------------------------------------------------------------------- */

function openCompare(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  ui.toastFor = job ? job.id + 'review' : null;
  paintToast();
  go('upgrade');
}

/* Through Kacey's own origin (server: ctx.frameProxy), so it works behind
   https and on a phone that cannot reach the preview's port. */
function previewURL() {
  return '/preview/?embed=1#' + job.view;
}

var frameKey = { old: '', neu: '' };

function paintCompare() {
  if (!job || !viewReady) return;
  page.note(job.short + ', revize ' + job.viewRev);
  var err = $('upErr');
  err.hidden = !job.error || job.stage === 'failed';
  err.textContent = job.error || '';
  $('upSub').textContent = 'Obě verze běží živě vedle sebe: KC ' + job.versionFrom + ' a KC ' + job.versionTo +
    (job.summary ? ' (změněno: ' + job.summary + ')' : '') + '. Data zkoušky jsou jen kopie, náhled nemusí umět všechno.';

  var review = job.stage === 'review', ready = job.stage === 'ready';
  var asks = (job.hist || []).filter(function (h) { return / připomínka$/.test(h.who); });
  fill($('upRevs'), job.revs.map(function (r, i) {
    var row = kitUi.row({ title: 'Revize ' + r.n, meta: (i ? asks[i - 1] && asks[i - 1].text : job.request) || r.summary,
      onClick: function () { if (review && r.n !== job.viewRev) post('rev', { n: r.n }).catch(function () {}); } });
    if (r.n === job.viewRev) { row.classList.add('is-current'); row.setAttribute('aria-current', 'true'); }
    return row;
  }));
  fill($('upHist'), (job.hist || []).map(function (h) { return kitUi.row({ title: h.text, meta: h.who }); }));

  var approve = $('upApprove');
  approve.disabled = !(review || ready);
  approve.textContent = ready ? 'Přepnout teď' : 'Schválit a dokončit';
  var restore = $('upRestore');
  restore.hidden = job.revs.length < 2 || !review;
  restore.textContent = 'Vrátit revizi ' + (job.revs.length - 1);
  paintRefine();

  // The two frames: only reloaded when what they show changed.
  var oldKey = '/?embed=1#' + job.view;
  if (frameKey.old !== oldKey) { frameKey.old = oldKey; $('upOld').src = oldKey; }
  var newKey = job.preview.ready ? previewURL() + '|' + job.revs.length + '|' + job.viewRev + '|' + job.stage : '';
  if (job.preview.ready && frameKey.neu !== newKey) {
    frameKey.neu = newKey;
    $('upNew').src = previewURL().replace('#', '&r=' + job.revs.length + '.' + job.viewRev + '#');
  }

  var busy = $('upBusy');
  busy.hidden = !(job.stage === 'refining' || job.stage === 'finalizing' || !job.preview.ready);
  busy.textContent = !busy.hidden && job.steps && job.steps[job.cur] ? job.steps[job.cur] + '…' : 'Spouštím náhled…';

  var show = PHONE.matches && ui.show === 'both' ? 'new' : ui.show;
  var split = $('upSplit');
  split.setAttribute('data-show', show);
  split.style.gridTemplateColumns = show === 'both' ? 'minmax(0,' + ui.split + 'fr) 12px minmax(0,' + (1 - ui.split) + 'fr)' : '';
  [].forEach.call($('upSeg').children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-up-show') === show)); });
  scaleFrames();
}

function paintRefine() {
  if (!viewReady || !job) return;
  $('upRefineGo').disabled = !$('upRefineText').value.trim() || job.stage !== 'review';
}

/* Desktop: each version is drawn at 1440px wide and scaled to its pane. */
function scaleFrames() {
  if (!viewReady) return;
  [['upOldBody', 'upOld'], ['upNewBody', 'upNew']].forEach(function (pair) {
    var body = $(pair[0]), frame = $(pair[1]);
    if (!body || !frame) return;
    if (PHONE.matches) { frame.style.transform = ''; frame.style.width = ''; frame.style.height = ''; return; }
    var w = body.clientWidth, h = body.clientHeight;
    if (!w || !h) return;
    var scale = Math.max(0.05, w / 1440);
    frame.style.width = '1440px';
    frame.style.height = Math.round(h / scale) + 'px';
    frame.style.transform = 'scale(' + scale.toFixed(4) + ')';
  });
}

function wireSplit() {
  var handle = $('upHandle'), split = $('upSplit');
  handle.addEventListener('pointerdown', function (ev) {
    ev.preventDefault();
    split.classList.add('is-dragging');
    function move(e) {
      var r = split.getBoundingClientRect();
      ui.split = Math.min(0.8, Math.max(0.2, (e.clientX - r.left) / r.width));
      paintCompare();
    }
    function up() {
      split.classList.remove('is-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  handle.addEventListener('dblclick', function () { ui.split = 0.5; paintCompare(); });
  handle.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      ui.split = Math.min(0.8, Math.max(0.2, ui.split + (ev.key === 'ArrowLeft' ? -0.05 : 0.05)));
      paintCompare();
    }
  });
  if (window.ResizeObserver) new ResizeObserver(scaleFrames).observe(split);
}

function approveOrSwitch() {
  if (!job) return;
  if (job.stage === 'ready') return switchNow();
  post('approve').catch(function () {});
}

function submitRefine() {
  var box = $('upRefineText');
  var text = box.value.trim();
  if (!text) return;
  post('refine', { text: text }).then(function () {
    box.value = '';
    paintCompare();
  }, function () {});
}

/* ---- painting ---------------------------------------------------------------------------- */

/* Kacey 1 kept a hard-coded name list; the job now carries the view's title
   from the registry (viewTitle). */
function viewLabel(view, title) {
  return 'Otevřít ' + (title || view);
}

function paint() {
  paintChip();
  paintCard();
  paintToast();
  page.paint();
  if (currentView() === 'upgrade') {
    if (!job || ['review', 'refining', 'finalizing', 'ready'].indexOf(job.stage) === -1) go('main');
    else if (viewReady) paintCompare();
  }
}

/* ---- wiring (index.js calls these from the surfaces' mounts) --------------- */

var viewReady = false;

/* The "ready" notice and the switch: Kacey 1 public/index.html. */
var OVERLAY_HTML =
  '<div class="toast uptoast" id="upToast" role="status" hidden>' +
    '<div class="uptoast__text"><b id="upToastTitle"></b><span id="upToastSub"></span></div>' +
    '<button type="button" class="btn toast__action" id="upToastGo"></button>' +
    '<button type="button" class="toast__x" id="upToastLater" aria-label="Později">×</button>' +
  '</div>' +
  '<div class="upswitch" id="upSwitch" role="status" hidden>' +
    '<span class="upswitch__text" id="upSwitchText">Přepínám…</span>' +
    '<span class="upswitch__note" id="upSwitchNote" hidden></span>' +
  '</div>';

export function mountChip(node) {
  fill(node, el('button.upchip', { type: 'button', id: 'upChip', hidden: true, onclick: chipClick }));
  paintChip();
}

function onPhoneChange() { if (viewReady && currentView() === 'upgrade') paintCompare(); }

export function mountOverlay(node) {
  node.innerHTML = OVERLAY_HTML;            // static markup, no user text
  $('upToastGo').addEventListener('click', function () {
    if (ui.toast === 'ready') switchNow(); else openCompare();
  });
  $('upToastLater').addEventListener('click', function () {
    if (job) ui.toastFor = job.id + ui.toast;
    paintToast();
  });
  if (PHONE.addEventListener) PHONE.addEventListener('change', onPhoneChange);
  paintToast();
}

export function unmountOverlay() {
  closeBrief();
  if (PHONE.removeEventListener) PHONE.removeEventListener('change', onPhoneChange);
}

export function mountView() {
  $('upDiscard').addEventListener('click', askDiscard);
  $('upApprove').addEventListener('click', approveOrSwitch);
  $('upRefineText').addEventListener('input', paintRefine);
  $('upRefineText').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); submitRefine(); }
  });
  $('upRefineGo').addEventListener('click', submitRefine);
  $('upRestore').addEventListener('click', function () { post('restore').catch(function () {}); });
  $('upSeg').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-up-show]');
    if (b) { ui.show = b.getAttribute('data-up-show'); paintCompare(); }
  });
  wireSplit();
  viewReady = true;
}

export function enterView() {
  if (!job || ['review', 'refining', 'finalizing', 'ready'].indexOf(job.stage) === -1) { setTimeout(function () { go('main'); }, 0); return; }
  ui.toastFor = job.id + 'review';
  paintToast();
  paintCompare();
  requestAnimationFrame(scaleFrames);
}

/* Leaving the comparison stops the framed copies (two whole apps are not free). */
export function leaveView() {
  if (frameKey.old || frameKey.neu) {
    var o = $('upOld'), n = $('upNew');
    if (o) o.removeAttribute('src');
    if (n) n.removeAttribute('src');
    frameKey.old = ''; frameKey.neu = '';
  }
  setTimeout(paintToast, 0);
}

export function unmountView() { viewReady = false; }

/** The job as the server has it now — after a load and after every reconnect. */
export function refresh() {
  return fetch('/api/upgrade').then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
    if (data) receiveUpgrade(data);
  }, function () {});
}

export { receiveUpgrade, noteVersion, notice, systemLine };
