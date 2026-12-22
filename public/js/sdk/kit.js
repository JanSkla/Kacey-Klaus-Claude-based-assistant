/* =========================================================================
   /js/sdk/kit.js — the only skeleton module a plugin client imports
   (SKELETON-API.md §5.2). Plugins import from here, their own client/ and
   shared/ folders, and nothing else of the shell: what is re-exported here is
   the client API the skeleton keeps stable.

     import { kit } from '/js/sdk/kit.js';          // everything, as one object
     import { el, $, toast, due } from '/js/sdk/kit.js';

   Pure helpers used by two or more plugins live in public/js/core/ and are
   re-exported below as namespaces (due, tasktags, checklist, routineDay,
   routineCats, clock). (board moved into plugins/whiteboards/shared; filekind into
   plugins/storage/shared.)
   ========================================================================= */

import { el, append, fill, hhmm, mmss } from '../core/el.js';
import { $ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { state, MOCK, KIOSK, EMBED } from '../core/state.js';
import * as store from '../core/store.js';
import * as bus from '../core/bus.js';
import { say, clear as clearToast } from '../ui/toast.js';
import { openSheet, closeSheet, isPhone, sheetOpen } from '../ui/psheet.js';
import { go, onEnter, onLeave, onRoute, currentView, currentRouteParams } from '../ui/router.js';
import * as due from '../core/due.js';
import * as tasktags from '../core/tasktags.js';
import * as checklist from '../core/checklist.js';
import * as routineDay from '../core/routine-day.js';
import * as routineCats from '../core/routine-cats.js';
import * as clock from '../core/clock.js';
import * as voicevolume from '../core/voicevolume.js';
import { askAside, isOnline, serverHas, submit, sendFrame } from '../net/protocol.js';
import { orbState, syncOrb, setMicLevel } from '../ui/orb.js';
import { showAlert, flashHint, endAssistant } from '../ui/log.js';
import { noteInteraction } from '../net/activity.js';
import { castTranscript } from '../voice/voicecast.js';
import { voiceInput, setDictationSink, dictationSink, addInputFilter } from '../core/voicehooks.js';
import { addFiles } from '../ui/attachments.js';
import { voice, ui, openModal, confirmSheet, collectTurnContext, surfaces } from '../core/plugins.js';
import { makeLinePlayer, clockText as lineClockText, secondsFor as lineSecondsFor } from '../views/lineplayer.js';

/** querySelectorAll as an array. `$` is by id (core/dom.js), as everywhere in Kacey. */
export function $$(selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
}

/** One toast line (ui/toast.js `say`): opts { action: { label, run }, open: fn }. */
export function toast(text, opts) {
  opts = opts || {};
  say(text, opts.action || null, opts.open || null);
}

/* v2.0 addition (plugin journal): the core dictation sink. While a sink is set,
   what the microphone hears goes to sink(text, isFinal) instead of the composer
   (one sink at a time; setSink(null) gives the composer back). start() asks for
   the microphone (one utterance — a continuous dictation re-opens it itself,
   watching state.listening), stop(hard) lets go of it. */
export var dictation = {
  available: function () { return voiceInput.available(); },
  setSink: setDictationSink,
  hasSink: function () { return !!dictationSink(); },
  sink: dictationSink,          // v2.0 addition (plugin voice): the sink itself, for the mic's owner
  start: function () { state.micDesired = true; voiceInput.start(); },
  stop: function (hard) { state.micDesired = false; voiceInput.stop(hard !== false); }
};
/* (Since plugin voice the microphone itself is the voice plugin's: without it
   available() is false and start() does nothing. The sink is kept in core, so
   a plugin may set it before the voice plugin has registered.) */

/* v2.0 additions (plugin voice) — the shell pieces the voice UX drives:
     voiceInput   core/voicehooks.js: register(api) makes a plugin the owner of
                  dictation (the mic button, Escape, a hidden tab, the music
                  visual's "Mluv", core TTS's barge-in notes all call it)
     inputFilter  inputFilter(fn(text) -> true = handled, do not send): text
                  the composer is about to send that is a command to the
                  interface ("ticho", "to je vše") never reaches Kacey or the log
     orb          { state, sync, setMicLevel } — re-derive the orb; the mic level
     chatLog      { showAlert, flashHint, endAssistant } — the strip and the log
     sendInterrupt()  stop the turn in flight (the core 'interrupt' frame)
     noteInteraction(kind)  presence: the owner did something here ('wake')
     castTranscript(text)   what the mic heard, to the music visual (voicecast) */
export function inputFilter(fn) { return addInputFilter(fn); }
export var orb = { state: orbState, sync: syncOrb, setMicLevel: setMicLevel };
export var chatLog = {
  showAlert: showAlert, flashHint: flashHint, endAssistant: endAssistant,
  /* v2.0 addition (plugin self-build): put a plugin's own <li> (a notice, a
     progress card, a rule line) at the end of the chat log and scroll to it. */
  append: function (node) {
    var log = $('log');
    if (!log || !node) return null;
    log.appendChild(node);
    var wrap = $('logwrap');
    if (wrap) wrap.scrollTop = wrap.scrollHeight;
    return node;
  }
};
export function sendInterrupt() { return sendFrame({ type: 'interrupt' }); }

/* v2.0 addition (plugin gallery): the chat composer, for a plugin that hands
   the owner something to ask about. composer.attach(files) puts image Files
   into the composer's attachments (same checks and downscale as the paperclip;
   resolves when they are in), composer.focus() puts the caret in the input. */
export var composer = {
  attach: function (files) { return addFiles(files); },
  focus: function () { var input = $('input'); if (input) input.focus(); },
  /* v2.0 additions (plugin self-build): read / replace what is typed in the
     composer (a request handed back for editing; the draft kept across the
     switch's reload). */
  text: function () { var input = $('input'); return input ? input.value : ''; },
  setText: function (text) { var input = $('input'); if (input) input.value = String(text == null ? '' : text); }
};

/* v2.0 addition (plugin night-and-morning): the line player — reads a brief
   line by line (core TTS, or the pre-rendered clips), with the progress and
   the clock the Brief view and the morning screen draw. It stays a core UI
   kit piece (views/lineplayer.js).
     linePlayer.make(onChange) -> player { setLines(lines, audio), play(on), playing(),
       finished(), index(), lines(), jump(i), restart(), stop(), totalSeconds(), elapsedSeconds() }
     linePlayer.clockText(secs) -> 'm:ss'   linePlayer.secondsFor(text) -> estimated secs */
export var linePlayer = { make: makeLinePlayer, clockText: lineClockText, secondsFor: lineSecondsFor };

export var psheet = { open: openSheet, close: closeSheet, isOpen: sheetOpen, isPhone: isPhone };
export var router = { go: go, onEnter: onEnter, onLeave: onLeave, onRoute: onRoute, currentView: currentView, params: currentRouteParams };

export {
  el, append, fill, hhmm, mmss,
  $, t, state, MOCK, KIOSK, EMBED,
  store, bus,
  say, clearToast,
  openSheet, closeSheet, isPhone,
  go, onEnter, onLeave, onRoute, currentView,
  due, tasktags, checklist, routineDay, routineCats, clock, voicevolume,
  askAside, isOnline, serverHas,
  submit, orbState,
  voice, ui, openModal, confirmSheet as confirm, collectTurnContext, surfaces,
  voiceInput, noteInteraction, castTranscript
};

export var kit = {
  el: el, append: append, fill: fill, hhmm: hhmm, mmss: mmss,
  $: $, $$: $$, t: t, state: state, MOCK: MOCK, KIOSK: KIOSK, EMBED: EMBED,
  store: store, bus: bus,
  ui: ui,          // the building blocks, the same object as k.ui (sdk/ui.js, SKELETON-API §5.5)
  toast: toast, say: say, clearToast: clearToast,
  psheet: psheet, openModal: openModal, confirm: confirmSheet,
  router: router, go: go, onEnter: onEnter, onLeave: onLeave, onRoute: onRoute, currentView: currentView,
  due: due, tasktags: tasktags, checklist: checklist, routineDay: routineDay, routineCats: routineCats,
  clock: clock, voicevolume: voicevolume,
  voice: voice,
  askAside: askAside, isOnline: isOnline, serverHas: serverHas,
  /* v2.0 additions: send a chat turn as the owner (the tasks dock), and the orb's state ('idle', 'thinking', …). */
  submit: submit, orbState: orbState,
  /* v2.0 additions: the dictation sink (plugin journal) and the chat composer (plugin gallery). */
  dictation: dictation, composer: composer,
  /* v2.0 additions (plugin voice). */
  voiceInput: voiceInput, inputFilter: inputFilter, orb: orb, chatLog: chatLog,
  sendInterrupt: sendInterrupt, noteInteraction: noteInteraction, castTranscript: castTranscript,
  /* v2.0 addition (plugin night-and-morning). */
  linePlayer: linePlayer,
  /* v2.0 addition (self-build plugin lane): another plugin's blocks and views on this page. */
  surfaces: surfaces
};

export default kit;
