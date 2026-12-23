/* =========================================================================
   Kacey — frontend entry point.

   Vanilla JS, native ES modules, no build step and no dependencies. The browser
   loads this one file and resolves the rest; there is nothing to compile and
   nothing to install.

   This file does one job: boot. Restore preferences, subscribe the orb's
   followers, wire the DOM, start the transport — in that order, because the
   order is the only part of it that can be wrong.

   Everything else is in js/, grouped by what a module talks to:

     core/   nothing outside itself
       state.js       the shared state bag, the storage keys, the mock switch
       i18n.js        every user-visible string, in both languages
       dom.js         the elements of the main chrome
       bus.js         where the orb's followers subscribe

     ui/     the DOM — what is on screen and how it is labelled
       router.js      which of the eleven views is showing
       toast.js       the one-line confirmations
       orb.js         the state machine every other module reports into
       log.js         the transcript, the status line, the alert strip
       telemetry.js   the HUD rails
       labels.js      re-labelling the chrome when language or mute changes
       theme.js       day and evening, by the sun
       attachments.js images on the way to Kacey: paste, paperclip, drop
       calendar.js    the month grid, the day lane, and the Today panel
       psheet.js      panels that become bottom sheets on a phone

     views/  one module per screen, all of them reading the same store
       main.js        the rail beside the chat
       (tasks: the list, focus mode and the runner are plugins/tasks)
       (gallery: the photos are plugins/gallery; whiteboards: plugins/whiteboards)
       (the brief, the morning screen, proposals, the rules and the night view:
        plugins/night-and-morning)
       settings.js    Nastavení (route `controller`): the core settings
                      (sources, memory sections, core tool permissions —
                      /api/settings) and this device's voice, language, look

     voice/  the speakers (the microphone is the voice plugin's)
       sentences.js   sentence boundaries — pure, no DOM, no state
       chime.js       the two confirmation sounds (and the shared AudioContext)
       tts.js         speaking the reply aloud: browser engine or XTTS
       voicecast.js   the music visual's corner widget (voicebridge)
       (dictation, the hands-free loop, the wake word, barge-in, the spoken
        commands, the voice / STT pickers and Hlasitost Kacey are
        plugins/voice — the shell reaches them through core/voicehooks.js)

     net/    the wire
       transport-socket.js / transport-mock.js  two takes on one interface
       protocol.js    the frame pipeline both transports feed

     Kacey 2 (docs/redesign/SKELETON-API.md §5) — the plugin shell:
       core/plugins.js  the client plugin registry and loader (/api/plugins/client)
       core/layout.js   the layout mesh: pages of blocks, #page/<id>
       sdk/kit.js       what plugin clients import
       views/plugins.js the Pluginy page

     debug.js  window.kacey / window.kaceyWake — reaches across all four, which
               is exactly why it sits outside them.

   (wake-voice.js, wake-worklet.js and closing.js — classic scripts the tests
   evaluate — moved with the voice UX to plugins/voice/client/, which loads them.)
   ========================================================================= */

import { state, MOCK, EMBED, LANGS, LS_LANG, LS_MUTED, LS_VOICE } from './js/core/state.js';
import * as store from './js/core/store.js';
import { t } from './js/core/i18n.js';
import * as dom from './js/core/dom.js';
import * as bus from './js/core/bus.js';
import { syncOrb, startAmpLoop, stopAmpLoop } from './js/ui/orb.js';
import { followOrbHint } from './js/ui/log.js';
import { updateTelemetry } from './js/ui/telemetry.js';
import { applyLangToUI, applyMuteToUI } from './js/ui/labels.js';
import { cancelSpeech, primeTTS, stopSynth } from './js/voice/tts.js';
import { voiceInput } from './js/core/voicehooks.js';
import { initTheme } from './js/ui/theme.js';
import {
  submit, interrupt, startTransport, stopTransport, resumeTransport
} from './js/net/protocol.js';
import { initRouter } from './js/ui/router.js';
import { initSheets } from './js/ui/psheet.js';
import { initAttachments } from './js/ui/attachments.js';
import { initShare } from './js/ui/share.js';
import { initMain } from './js/views/main.js';
import { initSettings } from './js/views/settings.js';
import { installDebugSurface } from './js/debug.js';
import { initActivity, followSpeaking } from './js/net/activity.js';
import { initVoicecast, followListening } from './js/voice/voicecast.js';
import { initSidenav } from './js/ui/sidenav.js';
import { initHistory } from './js/ui/history.js';
import { initClock } from './js/core/clock.js';
import { initPluginsPage } from './js/views/plugins.js';
import { loadPlugins, pluginsShown } from './js/core/plugins.js';
import { initLayout, registerCoreBlock } from './js/core/layout.js';
import { onRoute } from './js/ui/router.js';

/* =======================================================================
   1. THE ORB'S FOLLOWERS

   Registered first, and in this order, so nothing that runs during boot can
   change the orb before the things that track it are listening.
   ======================================================================= */

bus.on('orb', updateTelemetry);
/* (barge-in follows the orb too: the voice plugin subscribes when it loads.) */
bus.on('orb', followOrbHint);
bus.on('orb', followSpeaking);
bus.on('orb', followListening);

/* =======================================================================
   2. PERSISTED PREFERENCES

   All defaults are usable, so a browser in private mode (where reading
   localStorage throws) is not a broken one.
   ======================================================================= */

try {
  var savedLang = localStorage.getItem(LS_LANG);
  if (savedLang && LANGS.indexOf(savedLang) !== -1) state.lang = savedLang;
  state.muted = localStorage.getItem(LS_MUTED) === '1';
  var savedVoice = localStorage.getItem(LS_VOICE);
  if (savedVoice) state.voice = savedVoice;
} catch (e) { /* private mode: defaults are fine */ }

/* A framed copy in the comparison never speaks and never listens. */
if (EMBED) { state.muted = true; document.documentElement.classList.add('is-embed'); }

/* =======================================================================
   3. WIRING

   The voice plugin's voiceprint sheet closes on Escape before Settings does:
   it listens on window in the capture phase, which runs before this
   document-level one whenever the plugin loads.
   ======================================================================= */

initAttachments();
initTheme();           // day or evening, now and at the next switch

/* The views. initRouter() goes last: routing to the opening view runs that
   view's enter hook, which renders — and it must find every listener already
   attached.

   Everything below draws from js/core/store.js, which is still empty at this
   point — store.load() lands later and re-renders through its subscribers, so
   nothing here has to wait for the network. */
/* The night (brief, morning, proposals, rules, the night view) is the
   night-and-morning plugin's; it provides the client service night.v1 the
   tasks plugin's "why" panel uses. */
initSettings(restartSession);
initMain();
initSidenav();
if (!EMBED) { initActivity(); initVoicecast(); }
initSheets();
// Improving the app (the job chip, popup, comparison): the self-build plugin's client.
initHistory();
initPluginsPage();    // the core view 'plugins' (Pluginy)
initCoreBlocks();     // the chat and the rail, lent to the layout mesh's pages
initClock();          // after every view: they listen for 'day' and 'clock' on the bus
/* The plugins load over the network; the router does not wait for them — a
   hash naming a plugin view opens once that view registers (router.js). */
var pluginsIn = loadPlugins().catch(function (e) { console.warn('[kacey] plugins did not load', e); });
initLayout({ container: document.getElementById('layoutHost') })
  .catch(function (e) { console.warn('[kacey] layout mesh did not start', e); });
initRouter();
initShare();          // after the router: a share lands in the chat view

/* The opening animation (js/loading.js) goes once the views, the plugins with
   their styles and the day's data are in; one of them failing does not end the
   wait for the others. The connection says for itself in the header how it is. */
Promise.allSettled([pluginsIn, store.load()]).then(pluginsShown).catch(function () {}).then(function () {
  if (window.kaceyLoading) window.kaceyLoading.done();
});

/* ---- Kacey 2: the core blocks of the layout mesh ----------------------

   The home view (#main) stays exactly as it was. Layout pages (#page/<id>,
   core/layout.js) can place the chat ('core.chat') and the rail ('core.rail':
   the Dnes and Dnešní úkoly cards plus "Další na řadě") — the SAME nodes, so
   the conversation, the composer and the microphone keep one home. They are
   lent to the page only while a page is on screen and go back to their place
   in #main as soon as it is not; a comment node marks each place. */
function lendable(nodes, grow) {
  nodes = nodes.filter(Boolean);
  grow = grow || [];
  var marks = nodes.map(function (n) {
    var m = document.createComment(' kacey: home slot ');
    n.parentNode.insertBefore(m, n);
    return m;
  });
  var inner = null;
  var lent = {
    place: function () {
      if (!inner || !onMeshPage) return;
      nodes.forEach(function (n, i) {
        if (n.parentNode === inner) return;
        /* In the cell (a flex column) the column grows as it did in #main's grid. */
        n.style.flex = grow[i] ? '1 1 auto' : '0 0 auto';
        n.style.minHeight = '0';
        inner.appendChild(n);
      });
    },
    restore: function () {
      nodes.forEach(function (n, i) {
        var m = marks[i];
        n.style.flex = '';
        n.style.minHeight = '';
        if (m.parentNode && m.nextSibling !== n) m.parentNode.insertBefore(n, m.nextSibling);
      });
    },
    mount: function (el) { inner = el; lent.place(); },
    /* Only the cell currently holding the nodes gives them back: on a page
       switch the new cell mounts before the old one unmounts. */
    unmount: function (el) { if (inner !== el) return; inner = null; lent.restore(); }
  };
  return lent;
}

/* Declared without a value: initCoreBlocks() runs (hoisted) before these lines. */
var onMeshPage;
var lentBlocks;

function initCoreBlocks() {
  var home = document.querySelector('.view[data-view="main"]');
  if (!home) return;
  var chat = lendable([home.querySelector('.col--chat')], [true]);
  var rail = lendable([home.querySelector('.col--day')], [true]);
  lentBlocks = [chat, rail];
  registerCoreBlock('core.chat', { title: 'Chat', minSpan: 4, prefSpan: 8, rows: 'fill', mount: chat.mount, unmount: chat.unmount });
  registerCoreBlock('core.rail', { title: 'Dnes, úkoly a další na řadě', minSpan: 3, prefSpan: 4, rows: 'fill', mount: rail.mount, unmount: rail.unmount });
  onRoute(function (view) {
    onMeshPage = typeof view === 'string' && view.indexOf('page/') === 0;
    lentBlocks.forEach(function (b) { if (onMeshPage) b.place(); else b.restore(); });
  });
}

/* Restarting the session: drop the socket and open a new one. The server binds
   one Claude session per connection, so this is the whole of it. */
function restartSession() {
  stopTransport();
  state.sessionId = null;
  setTimeout(function () { startTransport(); }, 150);
}

dom.form.addEventListener('submit', function (ev) {
  ev.preventDefault();
  submit(dom.input.value);
});

dom.input.addEventListener('input', function () {
  dom.input.classList.remove('is-interim');
  state.resumeVoiceLoop = false;      // typing opts out of the hands-free loop
});

dom.sendBtn.addEventListener('click', primeTTS);
// Any first interaction counts — tapping the orb or the page is enough, so a
// voice-only user who never touches the send button still gets audio unlocked.
document.addEventListener('pointerdown', primeTTS, { once: true });
document.addEventListener('keydown', primeTTS, { once: true });
dom.stopBtn.addEventListener('click', interrupt);
dom.micBtn.addEventListener('click', function () { primeTTS(); voiceInput.toggle(); });

/* The microphone is the voice plugin's (plugins/voice): the mic zone shows
   only while it is there. */
function followVoiceInput(present) {
  var zone = dom.micBtn && dom.micBtn.closest ? dom.micBtn.closest('.miczone') : null;
  if (zone) zone.hidden = !present;
  if (!present) {
    dom.micBtn.disabled = true;
    state.listening = false;
    state.micDesired = false;
    state.resumeVoiceLoop = false;
    syncOrb();
  }
}
voiceInput.onChange(followVoiceInput);
followVoiceInput(voiceInput.present());

dom.muteBtn.addEventListener('click', function () {
  state.muted = !state.muted;
  try { localStorage.setItem(LS_MUTED, state.muted ? '1' : '0'); } catch (e) {}
  if (state.muted) cancelSpeech(); else primeTTS();
  applyMuteToUI();
});
// The header's "bez hlasu" / "KC neposlouchá" chips turn the voice back on.
document.getElementById('mutedChip').addEventListener('click', function () { dom.muteBtn.click(); });
/* The voice plugin's voice select changed: the meta line names the voice. */
bus.on('voice:picked', applyMuteToUI);

dom.langSel.addEventListener('change', function () {
  var v = dom.langSel.value;
  if (LANGS.indexOf(v) === -1) return;
  state.lang = v;
  try { localStorage.setItem(LS_LANG, v); } catch (e) {}
  state.voiceWarned = false;
  cancelSpeech();
  applyLangToUI();
  voiceInput.restart();            // a running recogniser restarts in the new language
  syncOrb();
});

/* ---- the wake button, its long-press and the supervisors ---------------
   The wake switch, the voiceprint panel, the wake and barge-in supervisors
   (1.5 s / 300 ms polls) are the voice plugin's now (plugins/voice). */

/* ---- global keys and page lifecycle ----------------------------------- */

document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') {
    if (state.listening) { voiceInput.toggle(); return; }
    interrupt();
  }
});

document.addEventListener('visibilitychange', function () {
  document.body.classList.toggle('is-hidden', document.hidden);
  if (document.hidden) {
    state.micDesired = false;
    voiceInput.stop(true);           // mobile browsers kill it anyway
    stopAmpLoop();
  } else {
    startAmpLoop();
  }
});

dom.reduceMotion.addEventListener && dom.reduceMotion.addEventListener('change', function () {
  if (dom.reduceMotion.matches) stopAmpLoop(true);
  else startAmpLoop();
});

window.addEventListener('pagehide', function () {
  stopSynth();
  voiceInput.stop(true);
  stopTransport();
});

// Restored from the back/forward cache (or a hidden pane that fired pagehide):
// pagehide killed the transport permanently, so bring it back.
window.addEventListener('pageshow', resumeTransport);

/* =======================================================================
   4. BOOT
   ======================================================================= */

/* Mic availability (no engine, an insecure page) is decided by the voice
   plugin when it registers — never a dead button. */

applyLangToUI();
if (MOCK) dom.mockBadge.hidden = false;
// the page can be loaded while already backgrounded — visibilitychange never fires then
document.body.classList.toggle('is-hidden', document.hidden);

startTransport();
syncOrb();

installDebugSurface();
