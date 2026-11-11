/* =========================================================================
   voice — the shell, as the Kacey 1 voice modules knew it.

   These modules (recognition, barge, commands, wake, wake-panel, the pickers)
   were written against the shell's own files: core/state.js, core/dom.js,
   ui/orb.js, ui/log.js, voice/tts.js, voice/chime.js, net/protocol.js … A
   plugin imports only /js/sdk/kit.js, so this file gives them the same names
   out of the kit and the moved code keeps its shape.

   `dom` resolves elements on every read: the composer's mic button is the
   shell's, the wake switch and the voice select are this plugin's own markup
   (view.html), mounted after boot.
   ========================================================================= */

import { kit } from '/js/sdk/kit.js';

export var state = kit.state;
export var t = kit.t;
export var $ = kit.$;
export var KIOSK = kit.KIOSK;
export var EMBED = kit.EMBED;
export var bus = kit.bus;
export var say = kit.say;

export var dom = {
  get micBtn() { return $('mic'); },
  get micNote() { return $('micNote'); },
  get input() { return $('input'); },
  get wakeBtn() { return $('wake'); },
  get voiceSel() { return $('voice'); }
};

/* localStorage keys — the same ones as in Kacey 1, so nothing is lost. */
export var LS_VOICE = 'kacey.voice';
export var LS_WAKE = 'kacey.wake';
export var LS_WAKE_MODE = 'kacey.wake.mode';    // 'voice' (my recording) | 'asr' (transcript)

/* orb / log */
export function syncOrb() { return kit.orb.sync(); }
export function setMicLevel(v) { return kit.orb.setMicLevel(v); }
export function showAlert(message, alsoInLog) { return kit.chatLog.showAlert(message, alsoInLog); }
export function flashHint(text, busy, ms) { return kit.chatLog.flashHint(text, busy, ms); }
export function endAssistant(quiet) { return kit.chatLog.endAssistant(quiet); }

/* core TTS and audio */
export function cancelSpeech() { return kit.voice.stop(); }
export function primeTTS() { return kit.voice.prime(); }
export function feedTTS(text) { return kit.voice.feed(text); }
export function flushTTS() { return kit.voice.flush(); }
export function hasSynth() { return kit.voice.hasSynth(); }
export function mediaVolumeWorks() { return kit.voice.mediaVolumeWorks(); }
export function applySpeechVolume(percent) { return kit.voice.setVolume(percent); }
export function playWakeChime() { return kit.voice.chime(); }
export function playCloseChime() { return kit.voice.closeChime(); }
export var WAKE_CHIME_MS = kit.voice.WAKE_CHIME_MS;

/* the wire */
export function submit(text) { return kit.submit(text); }
export function sendInterrupt() { return kit.sendInterrupt(); }
export function serverHas(name) { return kit.serverHas(name); }
export function noteInteraction(kind) { return kit.noteInteraction(kind); }
export function castTranscript(text) { return kit.castTranscript(text); }

/* routing */
export function currentView() { return kit.currentView(); }
export function onEnter(view, fn) { return kit.onEnter(view, fn); }

/* the dictation sink lives in core (kit.dictation), so a plugin may set it first */
export function dictationSink() { return kit.dictation.sink(); }
