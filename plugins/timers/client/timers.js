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

import { el, fill, mmss, store, say, voice } from '/js/sdk/kit.js';
import { QUICK, quickLabel } from '../shared/presets.js';

var running = [];          // { id, label, total, left, running }
var customMin = 25, customSec = 0;
var ticker = 0;
var root = null;           // the view's section (null until mounted)
var listeners = new Set(); // repaint hooks (the block)

function $(id) { return root ? root.querySelector('#' + id) : null; }
function saved() { return (store.data.timers && store.data.timers.presets) || []; }

export function startTimer(secs, name) {
  running = [{ id: Date.now() + Math.random(), label: String(name || '').trim(), total: secs, left: secs, running: true }]
    .concat(running);
  tick();
  render();
  say('Časovač spuštěn · ' + (name || mmss(secs)));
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
      say('Časovač doběhl · ' + finished.join(', '));
    }
    render();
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
  running = running.filter(function (x) { return x.id !== id; });
  tick(); render();
}

/* ---- rendering ---------------------------------------------------------- */

function renderPresets() {
  fill($('timerPresets'), QUICK.map(function (secs) {
    return el('button.btn', { type: 'button', onclick: function () { startTimer(secs, ''); } }, quickLabel(secs));
  }));
  var list = saved();
  fill($('namedPresets'), list.length ? list.map(function (p) {
    return el('button.btn', {
      type: 'button', onclick: function () { startTimer(p.secs, p.label); }
    }, [el('span', p.label), el('span.num.preset__time', mmss(p.secs))]);
  }) : el('p.muted-3', 'Žádné uložené. Pojmenuj vlastní časovač a uloží se sem.'));
}

function renderActive() {
  var host = $('activeTimers');
  if (!host) return;
  fill(host, running.length ? running.map(function (t) {
    var done = t.left === 0;
    return el('div.timercard' + (done ? '.is-done' : ''), [
      el('div.timercard__head', [
        el('b', t.label || ('časovač ' + mmss(t.total))),
        el('em', done ? 'hotovo' : t.running ? 'běží' : 'pozastaveno')
      ]),
      el('p.timercard__big', mmss(t.left)),
      el('span.bar', el('span.bar__fill', {
        style: 'width:' + Math.round(t.left / t.total * 100) + '%;' +
               'background:' + (t.running ? 'var(--acc)' : 'var(--ink3)') + ';transition:width 900ms linear'
      })),
      el('span.row', [
        el('button.btn.btn--sm', { type: 'button', onclick: function () { toggle(t.id); } },
          done ? 'Znovu' : t.running ? 'Pauza' : 'Pokračovat'),
        el('button.btn.btn--sm', { type: 'button', onclick: function () { addMinute(t.id); } }, '+1 min'),
        el('button.btn.btn--sm.btn--x.btn--dangerghost', {
          type: 'button', 'aria-label': 'Zrušit časovač', onclick: function () { remove(t.id); }
        }, '×')
      ])
    ]);
  }) : el('div.card.card--pad', [
    el('p.timers__emptytitle', 'Nic neběží.'),
    el('p.timers__emptytext', 'Vyber délku. Časovače běží dál, i když jsi jinde v aplikaci.')
  ]));

  $('timerCount').textContent = running.filter(function (t) { return t.running; }).length +
    ' běží · ' + running.length + ' celkem';
  $('customLabel').textContent = mmss(customMin * 60 + customSec);
}

export function render() {
  if ($('timerPresets')) { renderPresets(); renderActive(); }
  listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error('[plugin timers]', e); } });
}

/** A repaint hook (the block); returns the unsubscribe. */
export function onRender(fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }

/* ---- wiring ------------------------------------------------------------- */

export function mountView(section) {
  root = section;
  if (!$('timerPresets')) return;

  $('minDown').addEventListener('click', function () { customMin = Math.max(0, customMin - 1); render(); });
  $('minUp').addEventListener('click', function () { customMin = Math.min(600, customMin + 1); render(); });
  $('secDown').addEventListener('click', function () { customSec = (customSec + 45) % 60; render(); });
  $('secUp').addEventListener('click', function () { customSec = (customSec + 15) % 60; render(); });

  $('customTimer').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var secs = customMin * 60 + customSec;
    if (secs < 5) { say('Nastav aspoň pět sekund.'); return; }
    var name = $('timerLabel').value.trim();
    startTimer(secs, name);
    // A named custom timer is worth keeping; an anonymous one is not.
    var list = saved();
    if (name && !list.some(function (p) { return p.label === name; })) {
      store.patch('timers', Object.assign({}, store.data.timers || {}, {
        presets: list.concat([{ label: name, secs: secs }])
      }));
    }
    $('timerLabel').value = '';
  });
  render();
}

export function unmountView() { root = null; }

/** Running timers, for anything that wants to show them elsewhere. */
export function activeTimers() { return running; }

export function dispose() { clearInterval(ticker); ticker = 0; listeners.clear(); root = null; }
