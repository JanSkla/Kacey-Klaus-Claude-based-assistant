/* =========================================================================
   THE MAIN VIEW's own furniture.

   The chat, the composer and the microphone are wired in app.js — they are the
   app, not a view. What is left here is the day beside it: what is next, the
   phone's window with today's lists, the listening bar and Kacey's state.

   Everything on this rail is derived. Nothing is a stored copy of something
   else, so it cannot disagree with the view it is summarising.
   ========================================================================= */

import { $ } from '../core/dom.js';
import { state } from '../core/state.js';
import { orbState } from '../ui/orb.js';
import * as bus from '../core/bus.js';
import { submit } from '../net/protocol.js';
import { go } from '../ui/router.js';
import { useService } from '../core/plugins.js';
import * as store from '../core/store.js';
import { sky, wave } from '../sdk/ui.js';
import { openSheet } from '../ui/psheet.js';
import * as dom from '../core/dom.js';
import { today } from '../core/clock.js';
import { dayWords } from '../core/due.js';
import { say } from '../ui/toast.js';

/* The panel is core (the layout's core.rail block) and reads the plugins'
   client services when they are on — the way the server's /api/next reads
   their server services: calendar.v1 (the calendar plugin) for what is next,
   tasks.v1 (the tasks plugin) for the count when there is no calendar. */
function nextUp() {
  var s = useService('calendar.v1');
  return s && s.nextUp ? s.nextUp() : null;
}

function two(n) { return ('0' + n).slice(-2); }

/** What the blue panel says: { big, title, when, sub }. */
function nextCard() {
  var cal = useService('calendar.v1');
  if (cal && cal.nextCard) return cal.nextCard();
  var now = new Date(), tasks = useService('tasks.v1');
  var n = tasks ? tasks.taskSummary().due : 0;
  return {
    big: now.getHours() + ':' + two(now.getMinutes()), title: dayWords(today()),
    sub: n ? n + (n === 1 ? ' úkol' : n < 5 ? ' úkoly' : ' úkolů') + ' na dnes' : ''
  };
}

/* A new day reloads the app document: the night run wrote tasks and the
   morning since boot. When it cannot — offline, or edits of this page still
   on their way out — it stays owed and is tried again whenever the page comes
   back, and every minute. */
var owed = false;
var reloading = false;
var HEARD_MAX = 140;           // characters of the words so far the listening strip shows

function reloadForDay() {
  if (reloading) return Promise.resolve(null);
  reloading = true;
  return store.reloadIfIdle().then(function (fresh) {
    reloading = false;
    owed = fresh !== true;
    return fresh;
  });
}

/* Kacey's state in the header: a word beside its square. While she only waits, the
   voice plugin's chip says whether she hears „KC“, and this one steps back (.conn, styles.css). */
var STATE_SHORT = {
  idle: 'připravená', listening: 'poslouchám', thinking: 'přemýšlím',
  speaking: 'mluvím', offline: 'offline', error: 'chyba', boot: 'startuju'
};

function paintRail() {
  $('stateShort').textContent = STATE_SHORT[orbState()] || STATE_SHORT.idle;

  $('listeningStrip').hidden = !state.listening;
  $('listeningStrip').toggleAttribute('data-busy', !!state.transcribing);
  // The words so far, as they are said: their tail, so the strip stays a strip.
  var heard = state.listening ? state.heard : '';
  $('listeningStrip').toggleAttribute('data-heard', !!heard);
  $('listeningWords').textContent = heard.length > HEARD_MAX ? '…' + heard.slice(-HEARD_MAX).replace(/^\S*\s/, '') : heard;
  $('mic').setAttribute('aria-pressed', String(state.listening));

  var card = nextCard();
  $('nextBig').textContent = card.big;
  $('nextTitle').textContent = card.title;
  $('nextWhen').textContent = card.when || '';
  $('nextMeta').textContent = card.sub || '';
  $('askNext').hidden = $('askNextM').disabled = !nextUp();
  // The phone's task dock talks too: its button mirrors this one.
  if ($('taskMic')) {
    $('taskMic').setAttribute('aria-label', state.listening ? 'Přestat nahrávat' : 'Mluvit');
    $('taskMic').setAttribute('aria-pressed', String(state.listening));
  }
}

export function initMain() {
  $('nextSky').replaceWith(sky({ id: 'nextSky', class: 'nextup__sky' }));
  $('listeningWave').appendChild(wave());

  /* On a phone today's calendar and tasks are a window; on the web they are
     always there, under what is next. */
  $('todayOpen').addEventListener('click', function () {
    openSheet($('daySheet'), function () { $('todayOpen').focus({ preventScroll: true }); });
    $('daySheet').querySelector('[data-psheet-close]').focus({ preventScroll: true });
  });

  /* The listening bar stands over the field, so its Stop is the microphone's. */
  $('micStop').addEventListener('click', function () { dom.micBtn.click(); });

  function askNext() {
    var next = nextUp();
    if (!next) return;
    go('main');
    submit('Co potřebuju na "' + next.title + '"?');
  }
  $('askNext').addEventListener('click', askNext);
  $('askNextM').addEventListener('click', askNext);

  /* The rail follows the orb, exactly like the telemetry rails did: one
     subscription, and it cannot drift from the state everything else reads. */
  bus.on('orb', paintRail);
  bus.on('calendar:painted', paintRail);   // the calendar plugin drew fresh data: "next up" may differ
  store.onChange(paintRail);
  paintRail();
  setInterval(paintRail, 30000);           // "za 40 minut"

  /* The clock (core/clock.js): back from the background, "next up" may have
     passed; a new day also reloads the app document (reloadForDay) and says
     so, once, in a toast. */
  bus.on('clock', function () {
    paintRail();
    if (owed) reloadForDay();
  });
  setInterval(function () { if (owed) reloadForDay(); }, 60000);
  bus.on('day', function (d) {
    paintRail();
    var day = 'Nový den — ' + dayWords(d.to) + '.';
    reloadForDay().then(function (fresh) {
      if (fresh === true) say(day + ' Přehled jsem obnovila.');
      else if (fresh === false) say(day + ' Jsem offline — přehled obnovím, až se připojím.');
      else say(day);   // edits still saving: the reload follows once they are out
    });
  });
}
