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
       theme.js       one hue drives the whole interface
       voice-picker.js the voice select, and its fallback when XTTS is down
       attachments.js images on the way to Kacey: paste, paperclip, drop
       calendar.js    the month grid, the day lane, and the Today panel
       psheet.js      panels that become bottom sheets on a phone
       stickies.js    lístečky: sticky notes over every page, desktop only

     views/  one module per screen, all of them reading the same store
       main.js        the rail beside the chat
       (tasks: the list, focus mode and the runner are plugins/tasks)
       journal.js     dictation, autosave, the side chat
       library.js     every entry, filtered and searchable
       gallery.js     photos on kaceybody, described by Kacey, searched by meaning
       whiteboard.js  one board full screen: cards, areas, images, documents, arrows
       boards.js      the named boards, and Kacey's board edits in the chat
       brief.js       the spoken daily brief
       timers.js      timers and their presets
       controller.js  sources, memory sections, tool permissions
       routine.js     the painted week the calendar lane draws underneath
       lights.js      frames lightsd, the separate lights app

     voice/  the microphone and the speakers, and who may hold them
       sentences.js   sentence boundaries — pure, no DOM, no state
       chime.js       the two confirmation sounds
       tts.js         speaking the reply aloud: browser engine or XTTS
       recognition.js dictation — the microphone the user presses
       commands.js    "to je vše" / "ticho" — said to the interface, not to Kacey
       barge.js       hearing "ticho" while she is still talking
       wake.js        the wake word, and which detector holds the microphone
       wake-panel.js  the voice-template detector and its tuning sheet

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

   wake-voice.js, wake-worklet.js and closing.js are NOT modules. They stay
   classic scripts loaded before this one (see index.html) because the Node
   tests in test/ load them by evaluating the source, and the worklet is fetched
   by relative URL at runtime.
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
import {
  SR, toggleMic, startRecognition, stopRecognition, disableMic
} from './js/voice/recognition.js';
import { superviseBarge } from './js/voice/barge.js';
import { superviseWake, applyWakeUI, toggleWake, restoreWakePref } from './js/voice/wake.js';
import { initVoiceWake, openVoicePanel } from './js/voice/wake-panel.js';
import { initTheme } from './js/ui/theme.js';
import { initVoicePicker } from './js/ui/voice-picker.js';
import { initSttPicker } from './js/ui/stt-picker.js';
import {
  submit, interrupt, startTransport, stopTransport, resumeTransport, askAside
} from './js/net/protocol.js';
import { initCalendar } from './js/ui/calendar.js';
import { initRouter } from './js/ui/router.js';
import { initSheets } from './js/ui/psheet.js';
import { initAttachments } from './js/ui/attachments.js';
import { initShare } from './js/ui/share.js';
import { initMain } from './js/views/main.js';
import { initJournal } from './js/views/journal.js';
import { initLibrary } from './js/views/library.js';
import { initGallery } from './js/views/gallery.js';
import { initWhiteboard } from './js/views/whiteboard.js';
import { initBoards } from './js/views/boards.js';
import { initStorage } from './js/views/storage.js';
import { initBrief } from './js/views/brief.js';
import { initTimers } from './js/views/timers.js';
import { initController } from './js/views/controller.js';
import { initRoutine } from './js/views/routine.js';
import { initLights } from './js/views/lights.js';
import { installDebugSurface } from './js/debug.js';
import { initActivity, followSpeaking } from './js/net/activity.js';
import { initVoicecast, followListening } from './js/voice/voicecast.js';
import { initMiniPlayer } from './js/views/miniplayer.js';
import { initMorning } from './js/views/morning.js';
import { initNightView } from './js/views/nightview.js';
import { initProposals } from './js/views/proposals.js';
import { initRules } from './js/views/rules.js';
import { initSidenav } from './js/ui/sidenav.js';
import { initStickies } from './js/ui/stickies.js';
import { initScreenLock } from './js/ui/screenlock.js';
import { initUpgrade } from './js/views/upgrade.js';
import { initHistory } from './js/ui/history.js';
import { initClock } from './js/core/clock.js';
import { initPluginsPage } from './js/views/plugins.js';
import { loadPlugins, provideService } from './js/core/plugins.js';
import { editRule } from './js/views/rules.js';
import { night } from './js/net/nightapi.js';
import { ruleOrigin } from './js/core/rulewords.js';
import { openDay } from './js/ui/calendar.js';
import { initLayout, registerCoreBlock } from './js/core/layout.js';
import { onRoute } from './js/ui/router.js';

/* =======================================================================
   1. THE ORB'S FOLLOWERS

   Registered first, and in this order, so nothing that runs during boot can
   change the orb before the things that track it are listening.
   ======================================================================= */

bus.on('orb', updateTelemetry);
bus.on('orb', superviseBarge);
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

restoreWakePref();     // the wake word owns its own key

/* A framed copy in the comparison never speaks and never listens. */
if (EMBED) { state.muted = true; document.documentElement.classList.add('is-embed'); }

/* =======================================================================
   3. WIRING

   initVoiceWake() before initTheme(): both register a capture-phase Escape
   handler, and with the voiceprint sheet open on top of Settings the inner one
   has to win. Whoever registers first gets to stop propagation.
   ======================================================================= */

initVoicePicker();
initSttPicker();
initAttachments();
initVoiceWake();
initTheme();           // restores the hue, wires the presets, paints once

/* The views. initRouter() goes last: routing to the opening view runs that
   view's enter hook, which renders — and it must find every listener already
   attached.

   Everything below draws from js/core/store.js, which is still empty at this
   point — store.load() lands later and re-renders through its subscribers, so
   nothing here has to wait for the network. */
initRoutine();
/* The calendar asks Kacey about a routine overlap through the conversation;
   handed in, so calendar.js and protocol.js do not import each other. */
initCalendar({ ask: submit });
/* SHIM until night-and-morning / calendar cutover: what the tasks plugin's
   "why" panel needs from features that are not plugins yet. */
provideService('night.v1', { get night() { return night; }, editRule: editRule, ruleOrigin: ruleOrigin });
provideService('calendar.v1', { openDay: openDay });
initJournal(askAside);
initLibrary();
initGallery();
initWhiteboard();
initBoards();
initStorage();
initBrief();
initTimers();
initController(restartSession);
initLights();
initMain();
initMorning();
initNightView();
initProposals();
initRules();
initSidenav();
initStickies();
initScreenLock();     // the header's screen lock (its state comes from the server)
if (!EMBED) { initActivity(); initVoicecast(); }
initMiniPlayer();
initSheets();
initUpgrade();
initHistory();
initPluginsPage();    // the core view 'plugins' (Pluginy)
initCoreBlocks();     // the chat and the rail, lent to the layout mesh's pages
initClock();          // after every view: they listen for 'day' and 'clock' on the bus
/* The plugins load over the network; the router does not wait for them — a
   hash naming a plugin view opens once that view registers (router.js). */
loadPlugins().catch(function (e) { console.warn('[kacey] plugins did not load', e); });
initLayout({ container: document.getElementById('layoutHost') })
  .catch(function (e) { console.warn('[kacey] layout mesh did not start', e); });
initRouter();
initShare();          // after the router: a share lands in the chat view

store.load();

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
  var rail = lendable([home.querySelector('.col--stack'), home.querySelector('.col--rail')], [true, false]);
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
dom.micBtn.addEventListener('click', toggleMic);

dom.muteBtn.addEventListener('click', function () {
  state.muted = !state.muted;
  try { localStorage.setItem(LS_MUTED, state.muted ? '1' : '0'); } catch (e) {}
  if (state.muted) cancelSpeech(); else primeTTS();
  applyMuteToUI();
});
// The header's "bez hlasu" / "KC neposlouchá" chips turn the voice back on.
document.getElementById('mutedChip').addEventListener('click', function () { dom.muteBtn.click(); });
document.getElementById('wakeOffChip').addEventListener('click', function () { toggleWake(); });
dom.voiceSel.addEventListener('change', applyMuteToUI);   // the meta line names the voice

dom.langSel.addEventListener('change', function () {
  var v = dom.langSel.value;
  if (LANGS.indexOf(v) === -1) return;
  state.lang = v;
  try { localStorage.setItem(LS_LANG, v); } catch (e) {}
  state.voiceWarned = false;
  cancelSpeech();
  applyLangToUI();
  if (state.listening) {           // restart recognition in the new language
    stopRecognition(true);
    setTimeout(function () { if (state.micDesired) startRecognition(); }, 260);
  }
  syncOrb();
});

/* ---- the wake button --------------------------------------------------- */

if (dom.wakeBtn) {
  /* Long-press reaches the voiceprint panel. A sixth icon in the top bar would
     crowd it, and the panel is also reachable from Settings. */
  var lpTimer = 0, lpFired = false;
  dom.wakeBtn.addEventListener('pointerdown', function () {
    lpFired = false;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(function () { lpFired = true; openVoicePanel(true); }, 550);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (evName) {
    dom.wakeBtn.addEventListener(evName, function () { clearTimeout(lpTimer); });
  });
  // Registered before the toggle below, so it can cancel it.
  dom.wakeBtn.addEventListener('click', function (ev) {
    if (!lpFired) return;
    lpFired = false;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  });

  dom.wakeBtn.addEventListener('click', toggleWake);
  applyWakeUI();
  // Dull but unwedgeable: re-evaluate rather than hooking every transition
  // (dictation start/stop, TTS, tab switch, reconnect, engine timeout).
  if (!EMBED) {
    setInterval(superviseWake, 1500);
    superviseWake();
  }
}

/* Barge-in gets its own, faster supervisor — and one that does not depend on
   the wake button existing, since it has nothing to do with it.

   syncOrb alone was not enough, and that is why "ticho" only worked after the
   reply: the single start attempt lands in the exact window where dictation
   has been told to stop but its onend has not fired yet, so the microphone is
   still taken and the start is refused. Nothing then asked again. A reply
   lasts seconds, so this polls in fractions of one. */
setInterval(superviseBarge, 300);

/* ---- global keys and page lifecycle ----------------------------------- */

document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') {
    if (state.listening) { toggleMic(); return; }
    interrupt();
  }
});

document.addEventListener('visibilitychange', function () {
  document.body.classList.toggle('is-hidden', document.hidden);
  if (document.hidden) {
    state.micDesired = false;
    stopRecognition(true);           // mobile browsers kill it anyway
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
  stopRecognition(true);
  stopTransport();
});

// Restored from the back/forward cache (or a hidden pane that fired pagehide):
// pagehide killed the transport permanently, so bring it back.
window.addEventListener('pageshow', resumeTransport);

/* =======================================================================
   4. BOOT
   ======================================================================= */

/* Mic availability is decided once, up front — never show a dead button.
   Speech recognition needs a secure context. Served from a desktop over plain
   http://<lan-ip> the API often exists but silently never fires, which reads as
   a broken mic rather than a browser policy — so say so plainly instead. */
if (!SR) disableMic(t().errUnsupported);
else if (!window.isSecureContext) disableMic(t().errInsecure);

applyLangToUI();
if (MOCK) dom.mockBadge.hidden = false;
// the page can be loaded while already backgrounded — visibilitychange never fires then
document.body.classList.toggle('is-hidden', document.hidden);

startTransport();
syncOrb();

installDebugSurface();
