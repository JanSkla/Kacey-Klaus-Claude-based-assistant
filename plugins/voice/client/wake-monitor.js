/* =========================================================================
   WAKE WORD TEST — the window "Test budicího slova".

   While it is open the wake listener runs as a test bench: every sound it
   cuts out of the room is logged with its score against the threshold, a
   match chimes, and dictation is NOT started — so "KC" can be said again and
   again and the numbers read off.

   wake.js (the transcript path) and wake-panel.js (the voice path) report
   here; this module only draws, and opens and closes the window.
   ========================================================================= */

import { $ } from './shell.js';
import { ui } from '/js/sdk/kit.js';

var MAX_ROWS = 14;
var isOpen = false;
var onToggle = null;       // the supervisor looks again when the window opens or closes
var before = null;         // where the focus goes back to

/** True while the window is open: the wake listener is a test bench then. */
export function monitorOn() {
  return isOpen && !document.hidden;
}

export function openMonitor(open) {
  var box = $('wmPanel');
  if (!box || isOpen === !!open) return;
  isOpen = !!open;
  box.hidden = !isOpen;
  $('wmOpen').setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    before = document.activeElement;
    $('wmLog').textContent = '';
    score(null);
    $('wmDone').focus({ preventScroll: true });
  } else if (before && before.isConnected) before.focus({ preventScroll: true });
  if (onToggle) onToggle();
}

/** Once per page (wake-panel.js initVoiceWake). */
export function initMonitor(toggled) {
  onToggle = toggled;
  var box = $('wmPanel');
  if (!box) return;
  $('wmOpen').addEventListener('click', function () { openMonitor(true); });
  $('wmClose').addEventListener('click', function () { openMonitor(false); });
  $('wmDone').addEventListener('click', function () { openMonitor(false); });
  box.addEventListener('click', function (ev) { if (ev.target === box) openMonitor(false); });
}

export function monitorLevel(v) {
  if (!monitorOn()) return;
  $('wmLevel').style.width = Math.round(v * 100) + '%';
}

/** Which engine is listening, or why none is. */
export function monitorEngine(text) {
  var el = $('wmEngine');
  if (el && el.textContent !== text) el.textContent = text;
}

function hhmmss(d) {
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
}
function two(n) { return n.toFixed(2).replace('.', ','); }

/** The big number: the distance, six squares (three or more is a match), the threshold. */
function score(info) {
  var dist = info && isFinite(info.score) ? info.score : null;
  var thr = info ? info.threshold || 0 : 0;
  $('wmScore').textContent = dist === null ? '—' : two(dist);
  var on = dist === null || !thr ? 0 : Math.max(0, Math.min(6, Math.round(6 * (1 - dist / (2 * thr)))));
  Array.prototype.forEach.call($('wmBoxes').children, function (b, i) { b.classList.toggle('is-on', i < on); });
  $('wmSay').textContent = !info ? 'zatím nic' : 'práh ' + two(thr) + (info.hit ? ', poznáno' : dist === null ? ', úplně jiný zvuk' : ', nepoznáno');
}

/** One line in the log. kind: 'hit' | 'miss' | 'quiet' | 'heard'. */
export function monitorLog(kind, text, meta) {
  if (!monitorOn()) return;
  var log = $('wmLog');
  log.insertBefore(ui.row({ title: text, meta: meta || null, trailing: hhmmss(new Date()), past: kind !== 'hit' }), log.firstChild);
  while (log.children.length > MAX_ROWS) log.removeChild(log.lastChild);
}

/** A voice-engine segment, as wake-voice.js scored it. */
export function monitorScore(info) {
  if (!monitorOn()) return;
  var len = two(info.ms / 1000) + ' s';
  if (info.quiet) {
    monitorLog('quiet', 'Moc tiché vůči místnosti', len + ', o ' + Math.round(info.over) + ' dB nad šumem, potřebuju 8');
    return;
  }
  score(info);
  var line = len + ', ' + (isFinite(info.score) ? two(info.score) : 'mimo rozsah');
  if (!info.hit && isFinite(info.score) && info.score <= info.threshold) line += ', shoda, ale hned po předchozí';
  monitorLog(info.hit ? 'hit' : 'miss', info.hit ? '„KC“ poznáno' : 'Nepoznáno', line);
}
