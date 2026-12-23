/* =========================================================================
   timers — the running timers and the Časovače screen (Kacey 1:
   public/js/views/timers.js).

   Running timers live in the browser and nowhere else: a timer is about the
   next twenty minutes, and one that survived a reload three hours later would
   be a lie. The saved presets DO persist (the `timers` app section) — those
   are a preference.

   A finished timer says so out loud through the same chime the rest of the app
   uses, because the point of a kitchen timer is that you are not looking at
   the screen.
   ========================================================================= */

import { el, fill, mmss, store, say, toast, ui, voice } from '/js/sdk/kit.js';
import { QUICK, quickLabel } from '../shared/presets.js';

var running = [];          // { id, label, total, left, running }
var customMin = 25, customSec = 0;
var ticker = 0;
var ticking = false;       // a repaint from the clock: only the numbers move
var root = null;           // the view's section (null until mounted)
var listeners = new Set(); // repaint hooks (the block)

function $(id) { return root ? root.querySelector('#' + id) : null; }
function saved() { return (store.data.timers && store.data.timers.presets) || []; }

export function startTimer(secs, name) {
  running = [{ id: Date.now() + Math.random(), label: String(name || '').trim(), total: secs, left: secs, running: true }]
    .concat(running);
  tick();
  render();
  say('Časovač spuštěn: ' + (name || mmss(secs)));
}

function anyRunning() { return running.some(function (t) { return t.running && t.left > 0; }); }

function tick() {
  clearInterval(ticker);
  if (!anyRunning()) return;
  ticker = setInterval(function () {
    var finished = [];
    running = running.map(function (t) {
      if (!t.running || t.left <= 0) return t;
      var left = t.left - 1;
      if (left <= 0) finished.push(t.label || mmss(t.total));
      return Object.assign({}, t, { left: Math.max(0, left), running: left > 0 });
    });
    if (finished.length) {
      if (voice.chime) voice.chime();
      say('Časovač doběhl: ' + finished.join(', '));
    }
    ticking = true;
    try { render(); } finally { ticking = false; }
    if (!anyRunning()) clearInterval(ticker);
  }, 1000);
}

export function toggle(id) {
  running = running.map(function (x) {
    if (x.id !== id) return x;
    return x.left === 0 ? Object.assign({}, x, { left: x.total, running: true }) : Object.assign({}, x, { running: !x.running });
  });
  tick(); render();
}
export function addMinute(id) {
  running = running.map(function (x) {
    return x.id === id ? Object.assign({}, x, { left: x.left + 60, total: x.total + 60, running: true }) : x;
  });
  tick(); render();
}
export function remove(id) {
  var at = running.findIndex(function (x) { return x.id === id; });
  if (at < 0) return;
  var t = running[at];
  running = running.filter(function (x) { return x.id !== id; });
  tick(); render();
  if (t.left > 0) toast('Časovač zrušen.', { action: { label: 'Vrátit', run: function () { running.splice(Math.min(at, running.length), 0, t); tick(); render(); } } });
}

/* A saved one goes, and can come back where it was. */
function forget(p) {
  var before = saved();
  function put(list) { store.patch('timers', Object.assign({}, store.data.timers || {}, { presets: list })); render(); }
  put(before.filter(function (x) { return x.label !== p.label; }));
  toast(p.label + ' smazáno.', { action: { label: 'Vrátit', run: function () {
    var now = saved();
    if (!now.some(function (x) { return x.label === p.label; })) put(now.concat([p]));
  } } });
}

/* ---- rendering ---------------------------------------------------------- */

function name(t) { return t.label || 'Časovač ' + mmss(t.total); }
function word(t) { return t.left === 0 ? 'hotovo' : t.running ? 'běží' : 'pozastaveno'; }
function verb(t) { return t.left === 0 ? 'Znovu' : t.running ? 'Pauza' : 'Pokračovat'; }

function renderPresets() {
  fill($('timerPresets'), QUICK.map(function (secs) {
    return el('button.chip', { type: 'button', onclick: function () { startTimer(secs, ''); } }, quickLabel(secs));
  }));
  var list = saved();
  fill($('namedPresets'), list.length ? list.map(function (p) {
    return ui.row({ title: p.label, onClick: function () { startTimer(p.secs, p.label); }, trailing: [
      el('span', p.secs % 60 ? mmss(p.secs) : quickLabel(p.secs)),
      el('button.linkbtn.linkbtn--danger', { type: 'button', 'aria-label': 'Smazat ' + p.label, onclick: function () { forget(p); } }, 'Smazat')
    ] });
  }) : el('p.muted-3', 'Zatím nic. Pojmenuj vlastní časovač a uloží se sem.'));
}

/* The newest one is the panel, the others are rows under it. */
var panel = null;
function renderActive() {
  var host = $('activeTimers');
  if (!host) return;
  function act(t) {
    return [{ label: verb(t), kind: 'accent', onClick: function () { toggle(t.id); } },
      { label: '+1 min', onClick: function () { addMinute(t.id); } },
      { label: t.left === 0 ? 'Zavřít' : 'Zrušit', onClick: function () { remove(t.id); } }];
  }
  // Every second only the numbers change: rebuilding the buttons would drop the focus.
  var key = running.map(function (t) { return t.id + word(t) + t.total; }).join('|');
  if (host.getAttribute('data-key') !== key || !host.firstChild) {
    host.setAttribute('data-key', key);
    var first = running[0];
    fill(host, first ? [ui.panel({ number: el('span', { 'data-left': first.id }), title: name(first), text: word(first), actions: act(first) }),
      running.length > 1 ? el('div.lines', running.slice(1).map(function (t) {
        return ui.row({ title: name(t), meta: word(t), trailing: [el('span.timers__left', { 'data-left': t.id })].concat(act(t).map(function (a) {
          return el('button.linkbtn', { type: 'button', onclick: a.onClick }, a.label);
        })) });
      })) : null] : null);
    host.hidden = !first;
  }
  running.forEach(function (t) {
    var n = host.querySelector('[data-left="' + t.id + '"]');
    if (n) n.textContent = mmss(t.left);
  });
}

var steps = null;
function renderCustom() {
  var host = $('customLength');
  if (!host.firstChild) {
    steps = {
      min: ui.stepper({ label: 'Minuty', text: '', onStep: function (d) { customMin = Math.min(600, Math.max(0, customMin + d)); render(); } }),
      sec: ui.stepper({ label: 'Sekundy', text: '', onStep: function (d) { customSec = (customSec + 60 + d * 15) % 60; render(); } })
    };
    fill(host, [ui.setting({ title: 'Minuty', control: steps.min }), ui.setting({ title: 'Sekundy', control: steps.sec })]);
  }
  steps.min.update({ text: String(customMin) });
  steps.sec.update({ text: String(customSec) });
  $('timerGo').textContent = 'Spustit ' + mmss(customMin * 60 + customSec);
}

/* The header and the menu say how many run. */
var note = null, noted = null;
export function onCount(fn) { note = fn; noted = null; }
function count() {
  var n = running.filter(function (t) { return t.running; }).length;
  if (note && n !== noted) { noted = n; note(n); }
}

export function render() {
  count();
  if ($('timerPresets')) { if (!ticking) { renderPresets(); renderCustom(); } renderActive(); }
  listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error('[plugin timers]', e); } });
}

/** A repaint hook (the block); returns the unsubscribe. */
export function onRender(fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }

/* ---- wiring ------------------------------------------------------------- */

export function mountView(section) {
  root = section;
  if (!$('timerPresets')) return;

  $('customTimer').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var secs = customMin * 60 + customSec;
    if (secs < 5) { say('Nastav aspoň pět sekund.'); return; }
    var called = $('timerLabel').value.trim();
    startTimer(secs, called);
    // A named custom timer is worth keeping; an anonymous one is not.
    var list = saved();
    if (called && !list.some(function (p) { return p.label === called; })) {
      store.patch('timers', Object.assign({}, store.data.timers || {}, {
        presets: list.concat([{ label: called, secs: secs }])
      }));
    }
    $('timerLabel').value = '';
    render();
  });
  render();
}

export function unmountView() { root = null; }

/** Running timers, for anything that wants to show them elsewhere. */
export function activeTimers() { return running; }

export function dispose() { clearInterval(ticker); ticker = 0; listeners.clear(); note = null; root = null; }
