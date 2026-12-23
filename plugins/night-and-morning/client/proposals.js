/* =========================================================================
   PROPOSAL REVIEW — one card at a time.

   What the night's reasoning pass suggested for the day's unusual events
   (docs/DREAM.md §11). The task, its suggested due time, why, the event it is
   about and how sure Kacey is. Přijmout / Upravit (a window) / Zamítnout. Accepting makes
   a task with origin 'dream'; every decision is kept — they are what the
   learning loop learns from. After the last one, back to the morning.
   ========================================================================= */

import { $, el, fill, ui, go, currentView, say, due, isPhone } from '/js/sdk/kit.js';
import { night, onNight, loadProposals, decideProposal, loadOffers, closeOffer } from './nightapi.js';
import { editRuleDraft } from './rules.js';
import { ruleSummary, note } from './host.js';

var addDays = due.addDays, logicalToday = due.logicalToday, dueLabel = due.dueLabel;

var session = [];          // this sitting's proposals, in order, with what was decided
var cursor = 0;
var backTimer = 0;
var busy = false;
var offer = null;          // { kind, count, draft, decided } after an accept that made a kind "regular"
var offered = [];          // kinds already offered in this sitting

function pending() { return night.proposals.filter(function (p) { return p.status === 'pending'; }); }

/* A sitting starts with whatever is pending, and keeps its order while you go
   through it — a list that reshuffled under your thumb would be worse than
   useless. Decided ones stay in `session` for the summary. */
function startSession() {
  var ids = session.map(function (p) { return p.proposal_id; });
  pending().forEach(function (p) { if (ids.indexOf(p.proposal_id) === -1) session.push({ proposal_id: p.proposal_id, p: p, result: null }); });
  session = session.filter(function (s) { return s.result || pending().some(function (p) { return p.proposal_id === s.proposal_id; }); });
  cursor = session.findIndex(function (s) { return !s.result; });
  if (cursor < 0) cursor = session.length;
}

function current() { return offer ? offer.decided : (session[cursor] || null); }

function confidence(c) { return c >= 0.7 ? 'vysoká' : c >= 0.45 ? 'střední' : 'nízká'; }

var WD = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];

/** A local stamp of an ISO instant: '2026-10-08T10:30'. */
function stampOf(iso) {
  var d = new Date(iso);
  var pad = function (n) { return ('0' + n).slice(-2); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + (String(iso).length > 10 ? 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '');
}

/** "st 10:30", "dnes 20:00", "zítra", "so 27. 9." (a day without a time keeps its date). */
function shortWhen(stamp) {
  var date = stamp.slice(0, 10), time = stamp.slice(11, 16);
  var today = logicalToday();
  var p = date.split('-').map(Number);
  var day = date === today ? 'dnes' : date === addDays(today, 1) ? 'zítra'
    : WD[new Date(p[0], p[1] - 1, p[2], 12).getDay()] + (time ? '' : ' ' + p[2] + '. ' + p[1] + '.');
  return day + (time ? ' ' + time : '');
}

/** "Zubař, st 10:30" — the event and when it starts. */
function aboutText(p) {
  if (!p.about_start) return p.about_title;
  return p.about_title + ', ' + shortWhen(stampOf(p.about_start));
}

/* ---- rendering ------------------------------------------------------------------ */

function renderHead() {
  var total = session.length;
  var decided = session.filter(function (s) { return s.result; }).length;
  note('proposals', total ? Math.min(decided + (cursor < total ? 1 : 0), total) + '/' + total : '');
}

function renderCard() {
  var s = current();
  var live = !!s;
  $('pLive').hidden = !live;
  $('pFinal').hidden = live || !session.length;
  $('pEmpty').hidden = live || !!session.length;
  if (!live) { renderFinal(); return; }

  var p = s.p;
  var last = offer ? offer.decided : session.slice(0, cursor).reverse().find(function (x) { return x.result && x.result !== 'rejected'; });
  $('pAccepted').hidden = !last || (!offer && session.indexOf(last) !== cursor - 1);
  if (last) $('pAccepted').textContent = 'Přijato: ' + last.p.label + (last.p.due_at ? ', ' + (isPhone() ? shortWhen(last.p.due_at) : dueLabel(last.p.due_at)) : '');

  $('pActs').hidden = !!offer;
  $('pOffer').hidden = !offer;
  if (offer) $('pOfferSum').textContent = offerSummary(offer);

  $('pName').textContent = p.label;
  $('pDue').textContent = p.due_at ? dueLabel(p.due_at) : 'bez termínu';
  $('pWhy').textContent = p.reason || '';
  $('pEvent').textContent = aboutText(p);
  $('pConf').textContent = confidence(Number(p.confidence) || 0);
}

function count(n, one, few, many) { return n + ' ' + (n === 1 ? one : n > 1 && n < 5 ? few : many); }

/* "2 přijaty, 1 zamítnut, 1 nové pravidlo" — the parts that are not zero. */
function renderFinal() {
  if (!session.length) return;
  var acc = session.filter(function (s) { return s.result === 'accepted' || s.result === 'edited'; }).length;
  var rej = session.filter(function (s) { return s.result === 'rejected'; }).length;
  var ruled = session.filter(function (s) { return s.ruled; }).length;
  var parts = [];
  if (acc) parts.push(count(acc, 'přijat', 'přijaty', 'přijato'));
  if (rej) parts.push(count(rej, 'zamítnut', 'zamítnuty', 'zamítnuto'));
  if (ruled) parts.push(count(ruled, 'nové pravidlo', 'nová pravidla', 'nových pravidel'));
  $('pFinalSum').textContent = parts.join(', ') || '0 přijato';
  fill($('pResults'), session.map(function (s) {
    var res = s.result === 'rejected' ? 'zamítnuto' : (s.result === 'edited' ? 'upraveno' : 'přijato') + (s.ruled ? ' a pravidlo' : '');
    return ui.row({ title: s.p.label, trailing: [res] });
  }));
  clearTimeout(backTimer);
  backTimer = setTimeout(function () { if (currentView() === 'proposals' && !current()) go('morning'); }, 3000);
}

function render() {
  if (!$('pLive') || currentView() !== 'proposals') return;
  renderHead(); renderCard();
}

/* ---- the offer (docs/DREAM.md §13) ------------------------------ */

/* "Vlak → večer předem 20:00 → Vytisknout jízdenku, přijato 4× za 30 dní". */
function offerSummary(o) {
  return ruleSummary(o.draft) + ', přijato ' + o.count + '× za 30 dní';
}

/* After an accept: is this kind now "regular"? Then the card stays up with
   the offer instead of moving on. */
function maybeOffer(s) {
  var kind = s.p.kind;
  if (!kind || offered.indexOf(kind) !== -1) return Promise.resolve(false);
  return loadOffers().then(function (list) {
    var o = list.find(function (x) { return x.kind === kind; });
    if (!o) return false;
    offered.push(kind);
    offer = { kind: o.kind, count: o.count, draft: o.draft, decided: s };
    return true;
  });
}

/* Going to write the rule leaves this view; the session waits for the way
   back, and the proposal it came from is marked "a pravidlo" once it is saved. */
var detour = false;

function endOffer(reason) {
  var o = offer;
  offer = null;
  if (!o) return;
  if (reason === 'declined') closeOffer(o.kind, 'declined');
  render();
  if (reason === 'rule') {
    detour = true;
    editRuleDraft(o.draft, o.kind, function () {
      o.decided.ruled = true;
      // Back to the cards when some still wait, else back to the morning.
      go(session.some(function (s) { return !s.result; }) ? 'proposals' : 'morning');
    });
  }
}

/* ---- deciding -------------------------------------------------------------------- */

function decide(action, change) {
  var s = current();
  if (!s || busy) return Promise.resolve();
  busy = true;
  return decideProposal(s.proposal_id, Object.assign({ action: action }, change || {})).then(function (out) {
    s.result = action === 'accept' ? 'accepted' : action === 'edit' ? 'edited' : 'rejected';
    if (out && out.proposal) s.p = out.proposal;
    cursor++;
    return s.result === 'rejected' ? false : maybeOffer(s);
  }).then(function () { render(); })
    .catch(function (e) { say('Nepovedlo se: ' + e.message); })
    .finally(function () { busy = false; });
}

/* "Upravit návrh": the name, the day, the time; saving accepts it. */
function openEdit() {
  var s = current();
  if (!s) return;
  var at = s.p.due_at || '', today = logicalToday(), tomorrow = addDays(today, 1);
  var date = at.slice(0, 10) || today;
  var name = ui.field({ label: 'Název úkolu', value: s.p.label });
  var day = ui.field({ label: 'Datum', kind: 'date', value: date });
  var time = ui.field({ label: 'Čas', kind: 'time', value: at.slice(11, 16) });
  function word(d) { return d === today ? 'today' : d === tomorrow ? 'tomorrow' : 'other'; }
  var seg = ui.seg({ label: 'Den', value: word(date), options: [
    { value: 'today', label: 'Dnes' }, { value: 'tomorrow', label: 'Zítra' }, { value: 'other', label: 'Jiný den' }
  ], onChange: function (v) {
    if (v === 'other') { day.control.focus(); return; }
    day.control.value = v === 'today' ? today : tomorrow;
  } });
  day.control.addEventListener('change', function () { seg.update({ value: word(day.control.value) }); });
  ui.sheet({
    title: 'Upravit návrh',
    mount: function (body, close) {
      fill(body, [name, el('div.row', [seg]), el('div.fieldrow', [day, time]), el('div.row', [
        ui.button({ label: 'Uložit a přijmout', kind: 'accent', onClick: function () {
          var d = day.control.value || date, t = time.control.value;
          close();
          decide('edit', { label: name.control.value.trim() || s.p.label, due_at: d + (t ? 'T' + t : '') });
        } }),
        ui.button({ label: 'Zrušit úpravu', kind: 'link', onClick: close })
      ])]);
    }
  });
}

/** The view was entered (index.js k.view enter). */
export function enterProposals() {
  if (!$('pLive')) return;
  if (detour) { detour = false; render(); return; }   // back from writing a rule: the same session
  session = []; cursor = 0; offer = null; offered = [];
  loadProposals().then(function () { startSession(); render(); });
  render();
}

export function initProposals() {
  if (!$('pLive')) return;
  $('pAccept').addEventListener('click', function () { decide('accept'); });
  $('pEditBtn').addEventListener('click', openEdit);
  $('pReject').addEventListener('click', function () { decide('reject'); });
  $('pOfferYes').addEventListener('click', function () { endOffer('rule'); });
  $('pOfferNo').addEventListener('click', function () { endOffer('declined'); });

  onNight(function (what) {
    // Not mid-decision: the reload that follows our own decision would drop
    // the card before its result is recorded.
    if (what === 'proposals' && currentView() === 'proposals' && !busy) { startSession(); render(); }
  });
}
