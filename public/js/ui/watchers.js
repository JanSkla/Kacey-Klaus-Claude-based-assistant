/* =========================================================================
   HLÍDAČ ZPRÁV — "dej vědět, až mi napíše Petr na Instagramu".

   The list lives on the server (watchers.js, /api/watchers) and has its own
   screen, `watch`: switch off, delete, + Hlídat. A watcher is started in the
   dialog #watchSheet — Kacey opens it in the chat when asked (app_watch, a
   `watch_ask` frame, filled in), and the owner's Hlídat starts it. A watcher
   ends with the first message.

   When one fires the server sends a `watch_hit` frame to every open page.
   A page someone can see answers with a short flash of the whole window and
   a chime; the phone rings on its own (the relay, Android). A page in a
   background tab stays quiet — the toast is still there when it is back.
   ========================================================================= */

import * as bus from '../core/bus.js';
import { $ } from '../core/dom.js';
import { el, fill } from '../core/el.js';
import { say } from './toast.js';
import { go, onEnter } from './router.js';
import { isOnline } from '../net/protocol.js';
import { playWatchChime } from '../voice/chime.js';

var list = [];
var apps = [{ package: 'com.instagram.android', app: 'Instagram' }];
var loaded = false;
var failed = false;
var fresh = {};               // id → true while a just-fired row is washed in

var FLASH_MS = 900;

function pad(n) { return ('0' + n).slice(-2); }
function clock(iso) {
  var d = new Date(iso);
  var t = pad(d.getHours()) + ':' + pad(d.getMinutes());
  var today = new Date();
  if (d.toDateString() === today.toDateString()) return t;
  today.setDate(today.getDate() - 1);
  return (d.toDateString() === today.toDateString() ? 'včera ' : d.getDate() + '. ' + (d.getMonth() + 1) + '. ') + t;
}
function quote(text, max) {
  var s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return '„' + (s.length > max ? s.slice(0, max - 1) + '…' : s) + '“';
}
function where(w) { return w.package ? w.app : 'kdekoli'; }

function active() { return list.filter(function (w) { return w.active && !w.fired_at; }).length; }

/* ---- the card ------------------------------------------------------------ */

function row(w) {
  var hit = !!w.fired_at;
  var cls = 'li.watch' + (hit ? '.is-hit' : w.active ? '' : '.is-off') + (fresh[w.id] ? '.is-new' : '');
  var meta = hit
    ? [where(w), w.hit && w.hit.text ? quote(w.hit.text, 60) : 'nová zpráva'].join(' · ')
    : where(w) + ' · ' + (w.active ? 'hlídám od ' + clock(w.created_at) : 'vypnuto');

  return el(cls, { 'data-id': w.id }, [
    el('span.watch__dot', { 'aria-hidden': 'true' }),
    el('span.watch__text', [el('b', hit && w.hit ? w.hit.who : w.who), el('em', meta)]),
    hit
      ? el('span.watch__state', { title: 'Hlídač skončil po první zprávě' }, 'zpráva ' + clock(w.fired_at))
      : el('button.switch', {
        type: 'button', 'aria-pressed': String(!!w.active),
        'aria-label': (w.active ? 'Vypnout hlídání: ' : 'Zapnout hlídání: ') + w.who,
        title: w.active ? 'Vypnout — zůstane v seznamu' : 'Zapnout',
        onclick: function () { toggle(w); },
      }, el('span.switch__knob')),
    el('button.watch__x', {
      type: 'button', 'aria-label': 'Smazat hlídač ' + w.who, title: 'Smazat',
      onclick: function () { remove(w); },
    }, '×'),
  ]);
}

function render() {
  var n = active();
  var count = n ? n + ' ' + (n < 5 ? 'aktivní' : 'aktivních') : '';
  $('watchMeta').textContent = count;
  if ($('navBadgeWatch')) $('navBadgeWatch').textContent = n ? String(n) : '';
  if ($('moreWatchMeta')) $('moreWatchMeta').textContent = count;
  if (failed && !list.length) {
    fill($('watchList'), el('li.watchlist__empty', isOnline()
      ? ['Hlídače se nenačetly. ', el('button.link', { type: 'button', onclick: load }, 'Zkusit znovu')]
      : 'Jsi offline — hlídače ukážu, až se připojím.'));
    return;
  }
  if (!loaded) { fill($('watchList'), el('li.watchlist__empty', 'Načítám…')); return; }
  fill($('watchList'), list.length
    ? list.map(row)
    : el('li.watchlist__empty', [
      'Nikoho nehlídám. Řekni v chatu ', el('q', 'KC, dej vědět, až mi napíše Petr na Instagramu'),
      ', nebo klepni na + Hlídat.',
    ]));
}

function fillApps() {
  var sel = $('watchApp');
  var keep = sel.value || 'Instagram';
  fill(sel, apps.map(function (a) { return el('option', { value: a.app }, a.app); })
    .concat(el('option', { value: 'kdekoli' }, 'Kdekoli — jakákoli aplikace')));
  sel.value = keep;
}

/* ---- the wire ------------------------------------------------------------ */

function api(method, url, body) {
  return fetch(url, {
    method: method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).then(function (r) {
    return r.json().then(function (d) {
      if (!r.ok || d.ok === false) throw new Error(d.error || 'Server neodpověděl.');
      return d;
    });
  });
}

function take(d) {
  if (Array.isArray(d.watchers)) list = d.watchers;
  loaded = true; failed = false;
  render();
}

function load() {
  return api('GET', '/api/watchers').then(function (d) {
    if (Array.isArray(d.apps) && d.apps.length) apps = d.apps;
    fillApps();
    take(d);
  }).catch(function () { failed = true; loaded = true; render(); });
}

function offline() {
  say('Jsi offline — hlídače změním, až se připojím.');
}

/* The server's sentence, or a plain one when the request never got there. */
function why(e) {
  return e instanceof TypeError ? 'Spojení se přerušilo — nic se nezměnilo.' : e.message;
}

function create(who, app) {
  return api('POST', '/api/watchers', { who: who, app: app }).then(function (d) {
    take(d);
    return d.watcher;
  });
}

function toggle(w) {
  if (!isOnline()) return offline();
  var on = !w.active;
  w.active = on; render();                    // answer the press at once
  api('PATCH', '/api/watchers/' + encodeURIComponent(w.id), { active: on }).then(take)
    .catch(function (e) { w.active = !on; render(); say(why(e)); });
}

function remove(w) {
  if (!isOnline()) return offline();
  api('DELETE', '/api/watchers/' + encodeURIComponent(w.id)).then(function (d) {
    take(d);
    if (w.fired_at) return say('Hlídač smazán.');
    say('Hlídač ' + w.who + ' smazán.', {
      label: 'Vrátit',
      run: function () { create(w.who, w.package ? w.app : 'kdekoli').catch(function (e) { say(why(e)); }); },
    });
  }).catch(function (e) { say(why(e)); });
}

/* ---- the dialog: Hlídat zprávy ------------------------------------------- */

/* `ask` is Kacey's `watch_ask` ({ who, app }) — she filled it in from the
   chat, and says so; without it the dialog opens empty (+ Hlídat). */
function openAdd(open, ask) {
  var sheet = $('watchSheet');
  if (!open) { sheet.hidden = true; return; }
  fillApps();
  var app = ask && ask.app ? ask.app : 'Instagram';
  var sel = $('watchApp');
  if (![].some.call(sel.options, function (o) { return o.value === app; })) {
    sel.insertBefore(el('option', { value: app }, app), sel.firstChild);
  }
  sel.value = app;
  $('watchWho').value = ask && ask.who ? ask.who : '';
  $('watchAskFrom').hidden = !ask;
  sheet.hidden = false;
  if (ask && ask.who) sheet.querySelector('[type="submit"]').focus(); else $('watchWho').focus();
}

function submitAdd(ev) {
  ev.preventDefault();
  var who = $('watchWho').value.trim();
  if (!who) { $('watchWho').focus(); return; }
  if (!isOnline()) return offline();
  var app = $('watchApp').value;
  var btn = $('watchAdd').querySelector('[type="submit"]');
  if (btn.disabled) return;
  btn.disabled = true;
  create(who, app).then(function (w) {
    openAdd(false);
    say('Hlídám ' + w.who + (w.package ? ' · ' + w.app : ' · kdekoli') + '. Až napíše, telefon pípne a tady to blikne.',
      null, function () { go('watch'); });
  }).catch(function (e) { say(why(e)); })
    .then(function () { btn.disabled = false; });
}

/* ---- the signal ---------------------------------------------------------- */

var flashTimer = 0;
export function flash() {
  var f = $('watchFlash');
  if (!f) return;
  clearTimeout(flashTimer);
  f.hidden = true;
  void f.offsetWidth;                         // restart the animation on a second hit
  f.hidden = false;
  flashTimer = setTimeout(function () { f.hidden = true; }, FLASH_MS);
}

function hit(msg) {
  var w = msg && msg.watcher;
  if (!w) return;
  fresh[w.id] = true;
  setTimeout(function () { delete fresh[w.id]; render(); }, 2400);
  var i = list.findIndex(function (x) { return x.id === w.id; });
  if (i >= 0) list[i] = w; else list.unshift(w);
  render();

  // "If the screen is open": a page nobody can see does not blink or ring.
  if (document.visibilityState === 'visible') { flash(); playWatchChime(false); }
  var who = (w.hit && w.hit.who) || w.who;
  var text = w.hit && w.hit.text ? ' — ' + quote(w.hit.text, 80) : '';
  say(who + ' ti píše · ' + (w.hit && w.hit.app || where(w)) + text, null, function () { go('watch'); });
}

export function initWatchers() {
  if (!$('watchCard')) return;
  var sheet = $('watchSheet');
  $('watchAddBtn').addEventListener('click', function () { openAdd(true); });
  $('watchAddM').addEventListener('click', function () { openAdd(true); });
  $('watchAddCancel').addEventListener('click', function () { openAdd(false); });
  $('watchAskClose').addEventListener('click', function () { openAdd(false); });
  $('watchAdd').addEventListener('submit', submitAdd);
  sheet.addEventListener('click', function (ev) { if (ev.target === sheet) openAdd(false); });
  // Capture phase, like the other sheets: Escape closes this, not the conversation.
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !sheet.hidden) {
      openAdd(false);
      ev.stopImmediatePropagation();
      ev.preventDefault();
    }
  }, true);
  bus.on('watch_ask', function (msg) { openAdd(true, msg); });
  $('watchTry').addEventListener('click', function () {
    flash();
    playWatchChime(true);
    say('Takhle tě upozorním, až se někdo ozve. Telefon k tomu pípne vlastním oznámením.');
  });

  bus.on('watchers', function (msg) { if (Array.isArray(msg.watchers)) take(msg); });
  bus.on('watch_hit', hit);
  // Back from offline (or the server restarted): read the list again.
  var away = false;
  bus.on('conn', function (st) {
    if (st === 'offline') { away = true; return; }
    if (st !== 'online') return;
    if (away || failed) { away = false; load(); }
  });
  onEnter('watch', load);
  fillApps();
  render();
  load();                     // the badge in DALŠÍ and Víc, before anyone opens the screen
}
