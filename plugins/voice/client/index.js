/* =========================================================================
   voice — client. The voice UX on top of core audio (Kacey 1:
   public/js/voice/{recognition,server-stt,barge,commands,wake,wake-panel,
   wake-monitor}.js, ui/voice-picker.js, ui/stt-picker.js, views/ttsvolume.js,
   the volume part of core/store.js, public/{wake-voice,wake-worklet,closing}.js,
   and the voice wiring of app.js / debug.js).

     voiceInput   the shell's mic button, Escape, a hidden tab, core TTS,
                  the music visual's "Mluv", the night view and kit.dictation
                  reach dictation through it (core/voicehooks.js)
     inputFilter  "počkej" / "ticho" / "to je vše" in the composer never reach Kacey
     block        voice.controls — the Controller's Hlas rows (its slot holds it)
     group        voice.voice — the same rows on the Pluginy page
     chip         voice.wakeoff — "slyším na „KC“" / "KC neposlouchá" in the header
     frames       stt (Přepis řeči switched), voice_volume (Hlasitost Kacey moved)

   Core keeps: TTS playback and sentences, the chimes and the shared
   AudioContext, the orb, the mute switch and the language, the voice bridge
   (voicecast). Wake templates stay per device (localStorage kacey.wake.voice.v2).
   ========================================================================= */

import { kit } from '/js/sdk/kit.js';
import * as markup from './markup.js';
import {
  SR, recognitionAvailable, micBlocked, startRecognition, stopRecognition, toggleMic,
  maybeResumeVoiceLoop, clearBaseText, disableMic, restartRecognition, followSttStatus
} from './recognition.js';
import { superviseBarge, stopBarge, noteSpoken, clearSpoken, bargeStatus } from './barge.js';
import { pauseReply, stopAndEnd, endListening } from './commands.js';
import {
  superviseWake, applyWakeUI, toggleWake, restoreWakePref, suspendWake,
  isWakePhrase, normalizeHeard, wakeStatus, feedWake
} from './wake.js';
import { initVoiceWake, openVoicePanel, setWakeMode, onVoiceDetect } from './wake-panel.js';
import { haltSttPolling } from './server-stt.js';
import { initVoicePicker } from './voice-picker.js';
import { initSttPicker } from './stt-picker.js';
import { initTtsVolume } from './ttsvolume.js';
import * as volume from './volume.js';

export default async function register(k) {
  var state = kit.state;
  var t = kit.t;

  /* The styles first (the sheet needs them before any block mounts). */
  var cssHref = new URL(k.base + 'view.css', location.origin).href;
  var link = null;
  if (!document.querySelector('link[data-plugin][href="' + cssHref + '"]')) {
    link = kit.el('link', { rel: 'stylesheet', href: cssHref, 'data-plugin': k.id });
    document.head.appendChild(link);
  }
  k.onDispose(function () { if (link && link.parentNode) link.parentNode.removeChild(link); });

  var nodes = await markup.ready(k.base);
  if (!k.alive()) return;
  markup.setAlive(k.alive);
  var alive = markup.isAlive;
  markup.place();       // the sheet on <body>, the rows in the page (by id)

  /* ---- once per page: the Kacey 1 inits ------------------------------- */
  markup.oncePerPage('init', function () {
    restoreWakePref();     // the wake word owns its own key
    initVoiceWake();       // the voiceprint engine + sheet (needs window.KaceyWakeVoice)
    initVoicePicker();
    initSttPicker();
    initTtsVolume();
    followSttStatus();     // the mic follows Whisper's state

    /* The wake switch: long-press reaches the voiceprint panel (Kacey 1 app.js). */
    var wakeBtn = document.getElementById('wake');
    if (wakeBtn) {
      var lpTimer = 0, lpFired = false;
      wakeBtn.addEventListener('pointerdown', function () {
        lpFired = false;
        clearTimeout(lpTimer);
        lpTimer = setTimeout(function () { lpFired = true; openVoicePanel(true); }, 550);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (evName) {
        wakeBtn.addEventListener(evName, function () { clearTimeout(lpTimer); });
      });
      // Registered before the toggle below, so it can cancel it.
      wakeBtn.addEventListener('click', function (ev) {
        if (!lpFired) return;
        lpFired = false;
        ev.preventDefault();
        ev.stopImmediatePropagation();
      });
      wakeBtn.addEventListener('click', function () { if (alive()) toggleWake(); });
    }
    window.addEventListener('online', function () { if (alive()) volume.onOnline(); });
  });
  /* Back after a disable on this page: the engines may run again. */
  suspendWake(false);
  haltSttPolling(false);

  /* ---- the microphone's owner ------------------------------------------ */
  var unregister = kit.voiceInput.register({
    available: recognitionAvailable,
    blocked: micBlocked,
    start: startRecognition,
    stop: function (hard) { stopRecognition(hard); },
    toggle: toggleMic,
    resumeLoop: maybeResumeVoiceLoop,
    clearBaseText: clearBaseText,
    noteSpoken: noteSpoken,
    clearSpoken: clearSpoken,
    restart: restartRecognition
  });

  /* Mic availability, decided up front — never a dead button. Speech
     recognition needs a secure context; over plain http://<lan-ip> the API
     often exists but silently never fires, so say so plainly instead.
     (Whisper on kaceybody turns the button back on when it is ready.) */
  var mic = kit.$('mic');
  if (mic) {
    mic.removeAttribute('data-unavailable');
    mic.disabled = state.conn !== 'online';
    var note = kit.$('micNote');
    if (note) note.textContent = t().micHint;
  }
  if (!SR) disableMic(t().errUnsupported);
  else if (!window.isSecureContext) disableMic(t().errInsecure);

  /* ---- spoken commands typed or dictated into the composer --------------
     Before the transport, before the log: nothing about them reaches Kacey. */
  var offFilter = kit.inputFilter(function (text) {
    var cmd = window.KaceyClosing ? window.KaceyClosing.classify(text) : null;
    if (!cmd) return false;
    clearBaseText();
    if (cmd === 'interrupt') stopAndEnd();
    else if (cmd === 'pause') pauseReply();
    else endListening();
    return true;
  });
  k.onDispose(offFilter);

  /* ---- supervisors: dull but unwedgeable --------------------------------
     Re-evaluate rather than hook every transition (dictation start/stop, TTS,
     tab switch, reconnect, engine timeout). Barge-in gets its own, faster one:
     a reply lasts seconds, and a single start attempt can land in the window
     where dictation has been told to stop but has not let go yet. */
  var timers = [];
  if (!kit.EMBED) {
    timers.push(setInterval(superviseWake, 1500));
    superviseWake();
  }
  timers.push(setInterval(superviseBarge, 300));
  k.events.on('orb', superviseBarge);
  applyWakeUI();

  /* ---- frames ----------------------------------------------------------- */
  k.on('stt', function (msg) { kit.bus.emit('stt', msg); });   // server-stt.js + stt-picker.js listen
  k.on('voice_volume', volume.noteFrame);
  volume.load();

  /* ---- surfaces ------------------------------------------------------------ */
  k.block({
    id: 'controls', css: './view.css',
    mount: function (host, opts) {
      markup.lend(host, !!(opts && opts.size === 'slot'));
      applyWakeUI();
    },
    unmount: function (host) { markup.giveBack(host); }
  });
  k.nav.onEnter('controller', function () { markup.home(); });

  k.settingsGroup({
    id: 'voice',
    mount: function (host) { markup.lend(host, false); },
    unmount: function (host) { markup.giveBack(host); }
  });

  k.headerChip({
    id: 'wakeoff', order: 20,
    mount: function (node) {
      var chip = kit.el('button.statebtn#wakeOffChip', {
        type: 'button', hidden: true, onclick: function () { toggleWake(); }
      }, [kit.el('span.statebtn__sq', { 'aria-hidden': 'true' }), kit.el('span', '')]);
      node.appendChild(chip);
      applyWakeUI();
    }
  });

  /* The meta line of the core mute row names the voice. */
  kit.bus.emit('voice:picked');

  /* ---- the console / automation surface (Kacey 1 debug.js) -------------- */
  window.kaceyWake = {
    isWakePhrase: isWakePhrase,
    normalize: normalizeHeard,
    status: wakeStatus,
    setMode: setWakeMode,
    panel: openVoicePanel,
    // Run the voice trigger path without a microphone.
    fireVoice: function () { onVoiceDetect({ score: 0, threshold: 1, template: 0 }); return true; },
    // Simulate what the transcript engine would have heard.
    feed: feedWake
  };
  var extra = {
    classifyClosing: function (s) { return window.KaceyClosing ? window.KaceyClosing.classify(s) : null; },
    endListening: endListening,
    pauseReply: pauseReply,
    stopAndEnd: stopAndEnd,
    barge: bargeStatus
  };
  if (window.kacey) Object.assign(window.kacey, extra);

  /* ---- going away (switched off on the Pluginy page) ---------------------- */
  k.onDispose(function () {
    timers.forEach(clearInterval);
    unregister();
    state.micDesired = false;
    state.resumeVoiceLoop = false;
    try { stopRecognition(true); } catch (e) { /* already gone */ }
    try { stopBarge(true); } catch (e) { /* already gone */ }
    suspendWake(true);
    haltSttPolling(true);
    try { openVoicePanel(false); } catch (e) { /* not open */ }
    kit.voice.useVolume(null);           // core TTS back to 100 %
    if (window.kacey) Object.keys(extra).forEach(function (key) { delete window.kacey[key]; });
    delete window.kaceyWake;
  });
}
