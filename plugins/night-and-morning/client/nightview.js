/* =========================================================================
   THE NIGHT VIEW — the wake word from bed (Claude Design 5c / 5d).
   Kacey 1 views/nightview.js; in Kacey 2 the plugin's takeover "night"
   (k.takeover, above every layout).

   At night the wake word is a question, not getting up: the server keeps the
   sleep state and sets `sleep.night_wake` (sleep.js). While that is set the
   page shows only this — the time, what was asked, what Kacey said, "Zpět
   spát" — in the evening's colours whatever the look, no filled accent. After 20 s of quiet, or on "Zpět spát", the
   server turns the screen off; the night run is not touched.

   Taps in here are not interactions (net/activity.js skips `.nightview`):
   getting up is a tap anywhere else, or the screen going dark and a tap after.
   ========================================================================= */

import { el, state, voiceInput } from '/js/sdk/kit.js';
import { night, onNight } from './nightapi.js';

var QUIET_S = 20;

var root = null, refs = {}, quiet = 0, ticker = null, sent = false;
var showFn = function () {}, hideFn = function () {};

function hm(d) { return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }

/* The last thing asked and the last reply, read off the chat log, so this
   view needs no second copy of the conversation. */
function lastLines() {
  var log = document.getElementById('log');
  var pick = function (role) {
    var rows = log ? log.querySelectorAll('.msg--' + role + ' .msg__bubble') : [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var text = rows[i].textContent.trim();
      if (text) return text;
    }
    return '';
  };
  return { you: pick('user'), kacey: pick('assistant') };
}

/** The takeover's mount: the view's DOM inside the takeover element. */
export function mountNightView(host) {
  refs.clock = el('p.nightview__clock');
  refs.since = el('b');
  refs.dark = el('span');
  refs.you = el('p.nightview__said');
  refs.kacey = el('p.nightview__reply');
  root = el('div.nightview#nightView', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Noc' }, [
    refs.clock, refs.since, refs.dark,
    el('div.nightview__talk', [refs.you, refs.kacey]),
    el('div.nightview__acts', [
      el('button', { type: 'button', onclick: backToSleep }, 'Zpět spát'),
      el('button', { type: 'button', onclick: oneMore }, 'Ještě něco')
    ])
  ]);
  host.appendChild(root);
  if (on) paint();
}

/* "Noc, spánek od 22:58" / "Obrazovka je ztlumená, svítání v 6:10." */
function paint() {
  if (!root) return;
  var l = lastLines(), st = night.state || {}, s = st.sleep || {}, wake = st.lights && st.lights.wake_at;
  refs.clock.textContent = hm(new Date());
  refs.since.textContent = s.since ? (s.state === 'asleep' ? 'Noc, spánek od ' : 'Noc, usínání od ') + hm(new Date(s.since)) : 'Noc';
  refs.dark.textContent = 'Obrazovka je ztlumená' + (wake ? ', svítání v ' + String(wake).replace(/^0/, '') : '') + '.';
  refs.you.textContent = l.you;
  refs.kacey.textContent = l.kacey;
  refs.you.hidden = !l.you;
  refs.kacey.hidden = !l.kacey;
}

function busy() { return state.streaming || state.listening || state.micDesired || state.ttsPending > 0; }

function tick() {
  paint();
  quiet = busy() ? 0 : quiet + 1;
  if (quiet >= QUIET_S) backToSleep();
}

function backToSleep() {
  if (sent) return;
  sent = true;
  fetch('/api/night/back-to-sleep', { method: 'POST' }).catch(function () { sent = false; });
}

function oneMore() {
  quiet = 0;
  state.micDesired = true;
  voiceInput.start();       // dictation is the voice plugin's (a no-op without it)
}

var on = false;

function follow() {
  var s = night.state && night.state.sleep;
  var next = !!(s && s.night_wake);
  document.documentElement.classList.toggle('is-nightwake', next);
  if (next === on) return;
  on = next;
  clearInterval(ticker);
  if (on) {
    quiet = 0; sent = false;
    showFn();
    paint();
    ticker = setInterval(tick, 1000);
  } else {
    hideFn();
  }
}

/** show / hide: k.takeovers.show('night') / hide('night'). */
export function initNightView(show, hide) {
  showFn = show || showFn;
  hideFn = hide || hideFn;
  onNight(function (what) { if (what === 'state') follow(); });
}

/** The plugin is going away on this page: no dimming left behind. */
export function disposeNightView() {
  clearInterval(ticker);
  on = false;
  document.documentElement.classList.remove('is-nightwake');
}
