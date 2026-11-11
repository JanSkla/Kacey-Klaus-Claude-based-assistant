/* =========================================================================
   THE PROTOCOL PIPELINE — one path in, one path out.

   Both transports feed onServer(), and everything the user says leaves through
   submit(). That is deliberate: the mock and the real WebSocket exercise
   exactly the same code, so anything that works in ?mock=1 works for real.

   The frame contract is in README.md. Two rules matter here:
     - `delta` is assistant speech, verbatim, and nothing else ever reaches it.
       The browser speaks it aloud, so a stray status line would be read out.
     - unknown frame types are ignored, not fatal. A newer server must not be
       able to break an older page.
   ========================================================================= */

import { state, MOCK, EMBED } from '../core/state.js';
import { t } from '../core/i18n.js';
import * as dom from '../core/dom.js';
import * as bus from '../core/bus.js';
import { syncOrb } from '../ui/orb.js';
import {
  addMessage, beginAssistant, appendDelta, endAssistant, sealPreamble,
  showAlert, flashHint, unlockHint, clearHintTimer
} from '../ui/log.js';
import { setModel, setMcp, noteTurn, noteTool, updateTelemetry } from '../ui/telemetry.js';
import { cancelSpeech, flushTTS, primeTTS } from '../voice/tts.js';
import {
  recognitionAvailable, stopRecognition, maybeResumeVoiceLoop, clearBaseText
} from '../voice/recognition.js';
import { pauseReply, stopAndEnd, endListening } from '../voice/commands.js';
import { attachments, hasAttachments, clearAttachments } from '../ui/attachments.js';
import { applyRemoteChange, noteVoiceVolume, reloadIfIdle, ORIGIN } from '../core/store.js';
import { receiveNightState, receiveMorning, refresh as refreshNight } from './nightapi.js';
import { makeSocketTransport } from './transport-socket.js';
import { makeMockTransport } from './transport-mock.js';
import { announceVoicePage, onVoiceWake, onVoiceStop } from '../voice/voicecast.js';
import { receiveUpgrade, noteVersion } from '../views/upgrade.js';
/* Kacey 2: frames this file does not know go to the plugins (server events,
   their own frame types, chat cards, toasts); every user turn carries the
   plugins' page context; the layout_edit tool's ops land in the mesh. */
import { dispatchFrame, collectTurnContext, setSender } from '../core/plugins.js';
import { applyLayoutOps, deviceRole } from '../core/layout.js';
import { say } from '../ui/toast.js';

/* The calendar is a plugin (plugins/calendar): it reloads on this bus event —
   one of Kacey's calendar tools finished, or a cemented routine day changed. */
function refreshCalendar() { bus.emit('calendar:refresh'); }

var transport = null;
var toolDepth = 0;

/* ---- asides -------------------------------------------------------------
   A question asked from somewhere other than the composer: the journal's side
   chat, and the daily brief. It goes to Kacey over the same socket and through
   the same session — she should remember it — but the answer belongs to the
   caller, not to the main transcript, and it must not be spoken.

   The session is strictly serial (one turn in flight at a time), so capturing
   "the next turn" is unambiguous: there is no other turn it could be. */
var aside = null;          // { buffer, done } while a turn is being captured

export function askAside(text, onReply) {
  var msg = String(text == null ? '' : text).trim();
  if (!msg) return false;
  if (aside) { onReply('Moment — ještě dokončuju předchozí odpověď.'); return false; }
  if (!transport || !transport.isOpen()) { onReply(t().errOfflineSend); return false; }

  aside = { buffer: '', done: onReply };
  noteTurn();
  var ok = transport.send({ type: 'user_message', text: msg, context: turnContext() });
  if (!ok) { aside = null; onReply(t().errOfflineSend); return false; }
  return true;
}

function endAside(message) {
  if (!aside) return;
  var reply = aside.buffer.trim() || message || '—';
  var done = aside.done;
  aside = null;
  try { done(reply); } catch (e) { console.error('[kacey] aside callback failed', e); }
}
var preambleDone = false;   // has this turn already split off its opening line?

/* The one line describing what we are connected to, built when `ready` arrives.
   It lives here because it is protocol knowledge, and it is read by the label
   code so a language change can repaint the pill without restarting a retry
   countdown. */
var info = '';
export function readyInfo() { return info; }

/* Which optional frames the server understands, from `ready`. A page must not
   send a frame the server does not know: the server answers with an error. */
var features = [];
export function serverHas(name) { return features.indexOf(name) !== -1; }

export function onServer(msg) {
  switch (msg.type) {
    case 'ready':
      info = t().readyInfo(
        typeof msg.model === 'string' ? msg.model : '?',
        Array.isArray(msg.mcpServers) ? msg.mcpServers.filter(function (s) { return typeof s === 'string'; }) : []
      );
      dom.connLabel.textContent = t().online;
      dom.conn.title = info;
      setModel(typeof msg.model === 'string' ? msg.model : '?');
      // The server's release; an old server without one shows a dash.
      var ver = document.getElementById('topVersion');
      if (ver) ver.textContent = typeof msg.version === 'string' ? msg.version : '—';
      setMcp(msg.mcpServers);
      features = Array.isArray(msg.features) ? msg.features.filter(function (f) { return typeof f === 'string'; }) : [];
      flashHint(info, false, 4200);
      if (!EMBED) announceVoicePage(true);
      // A new release came up under this page (the switch): reload into it.
      noteVersion(typeof msg.version === 'string' ? msg.version : '');
      break;

    case 'upgrade':
      /* Improving the app from the chat (selfupdate.js): the job's state. */
      if (!EMBED) receiveUpgrade(msg);
      break;

    case 'voice_wake':
      /* The music visual's "Mluv" (voicebridge.js). Only a kiosk page
         listens; voicecast.js decides. */
      onVoiceWake();
      break;

    case 'voice_stop':
      onVoiceStop();
      break;

    case 'night_state':
      /* Sleep, screen, lightsd, the night run and the morning, as the server
         sees them (docs/DREAM.md). The night's views subscribe in nightapi.js. */
      receiveNightState(msg);
      break;

    case 'morning':
      /* The sunrise peaked: the morning screen opens (views/morning.js
         decides whether this page plays the brief — only the kiosk does). */
      receiveMorning(msg);
      break;

    case 'session':
      state.sessionId = typeof msg.sessionId === 'string' ? msg.sessionId : null;
      if (state.sessionId) dom.conn.title = info + ' · ' + state.sessionId;
      updateTelemetry();
      break;

    case 'thinking':
      if (aside) { state.streaming = true; syncOrb(); break; }
      state.streaming = true;
      preambleDone = false;          // a fresh turn may open with its own line
      dom.stopBtn.hidden = false;
      dom.sendBtn.hidden = true;
      beginAssistant();
      syncOrb();
      break;

    case 'delta':
      if (aside) { aside.buffer += (typeof msg.text === 'string' ? msg.text : ''); break; }
      if (!state.streaming) { state.streaming = true; dom.stopBtn.hidden = false; dom.sendBtn.hidden = true; }
      appendDelta(typeof msg.text === 'string' ? msg.text : '');
      syncOrb();
      break;

    case 'tool':
      if (aside) {
        if (msg.phase === 'start') noteTool(msg.name);
        else if (/calendar/i.test(String(msg.name || ''))) refreshCalendar();
        break;
      }
      if (msg.phase === 'start') {
        // Only the FIRST tool of a turn splits the bubble. toolDepth returns
        // to 0 after every tool, so it cannot be used for this — a second
        // lookup would chop the answer itself into fragments.
        if (!preambleDone) { preambleDone = true; sealPreamble(); }
        toolDepth++;
        noteTool(msg.name);
        flashHint(t().tool(String(msg.name || '')), true, 12000);
      }
      else {
        toolDepth = Math.max(0, toolDepth - 1);
        if (!toolDepth) { unlockHint(); clearHintTimer(); syncOrb(); }
        // She writes the calendar through conversation, so an open viewer must
        // pick that up rather than sit on stale rows.
        if (/calendar/i.test(String(msg.name || ''))) refreshCalendar();
      }
      break;

    case 'done':
      if (aside) { state.streaming = false; endAside(); syncOrb(); bus.emit('chat.turnEnd', { ok: true, aside: true }); break; }
      toolDepth = 0;
      unlockHint();
      flushTTS();
      endAssistant();
      /* v2.0 (web-search): a plugin that collected something during the turn
         puts its card under the answer now (k.showChatCard). */
      bus.emit('chat.turnEnd', { ok: true, aside: false });
      // muted? then nothing will speak — reopen the mic straight away
      if (state.ttsPending === 0) setTimeout(maybeResumeVoiceLoop, 250);
      break;

    case 'error':
      if (aside) {
        state.streaming = false;
        endAside(typeof msg.message === 'string' && msg.message ? msg.message : t().errRec);
        syncOrb();
        bus.emit('chat.turnEnd', { ok: false, aside: true });
        break;
      }
      toolDepth = 0;
      unlockHint();
      cancelSpeech();
      endAssistant(true);
      bus.emit('chat.turnEnd', { ok: false, aside: false });
      showAlert(typeof msg.message === 'string' && msg.message ? msg.message : t().errRec, true);
      state.resumeVoiceLoop = false;
      break;

    /* 'web' (what a web search found or a page she read) is the web-search
       plugin's frame: the default branch hands it to the plugin layer, which
       collects it and draws the sources card on chat.turnEnd. */

    /* 'gallery' (a photo saved, described or deleted, or the photos Kacey found
       for this chat) is the gallery plugin's frame: the default branch hands it
       to the plugin layer (k.on + its chat card). */

    /* 'whiteboard' (a board made, changed, renamed or deleted, Kacey's edit for
       this chat, or Kacey asking this page to open one) is the whiteboards
       plugin's frame: the default branch hands it to the plugin layer. */

    /* 'stickies' (a sticky note made, changed or deleted by Kacey or another
       page) is the stickies plugin's frame: the default branch hands it to
       the plugin layer. */

    /* 'storage' (a file uploaded, deleted or put back in the Úložiště, or Kacey
       asking this page to open it) is the storage plugin's frame: the default
       branch hands it to the plugin layer. */

    case 'stt':
      /* Přepis řeči switched to the other Whisper — from another page or by
         Kacey (stt.js on the server, voice/server-stt.js and ui/stt-picker.js here). */
      bus.emit('stt', msg);
      break;

    case 'voice_volume':
      /* Hlasitost Kacey moved on another page (PUT /api/voice/volume):
         follow it quietly — views/ttsvolume.js repaints, tts.js reads it. */
      noteVoiceVolume(msg);
      break;

    case 'screen_lock':
      /* The screen lock was pressed on another page (POST /api/screen/lock):
         every header shows the same state — plugins/bedside-kiosk (lock chip). */
      bus.emit('screen_lock', msg);
      break;

    case 'app_changed':
      /* Kacey 2: a section written through PUT /api/app/:section comes back
         with the writer's origin (store.ORIGIN). This page's own save: skip
         the echo. Another page's save: reload quietly (unless this page has edits on their way out), no "changed by Kacey". */
      if (msg.origin && msg.origin === ORIGIN) break;
      if (msg.origin) { reloadIfIdle(); break; }
      /* Kacey edited the app through her own tools. Reload the section she
         touched and offer to put it back — a routine imported from a
         screenshot is the case this exists for, and a wrong one is expensive
         to repaint by hand. */
      /* The night's own sections are not in the app document: reload them
         where they live. Proposals change at night and when they expire —
         nobody needs a toast for that; a rule Kacey wrote does get one. */
      if (msg.section === 'rules' || msg.section === 'proposals') refreshNight(msg.section);
      /* The routine on concrete dates: the overrides come with the app
         document (below); a cemented day Kacey amended comes with the month. */
      if (msg.section === 'routine_days') refreshCalendar();
      if (msg.section !== 'proposals') applyRemoteChange(typeof msg.section === 'string' ? msg.section : null, msg.undo, msg.quiet === true);
      break;

    case 'event':
      /* A server bus event (plugin.enabled, clock.day, <plugin>.<x>, …). */
      dispatchFrame(msg);
      break;

    case 'layout_ops':
      /* Kacey's layout_edit tool: applied here (and saved) like a hand edit,
         so the page's "Vrátit" undoes it. A frame for another device role
         (layout_edit with role) is not this page's. */
      receiveLayoutOps(msg);
      break;

    default:
      /* A plugin's frame type or chat card, or a core toast; anything nobody
         handles is ignored, not fatal. */
      dispatchFrame(msg);
      break;
  }
}

/* The plugins' k.turnContext() data, { <pluginId>: data }; never fatal. */
function turnContext() {
  try {
    var ctx = collectTurnContext();
    return ctx && Object.keys(ctx).length ? ctx : undefined;
  } catch (e) {
    console.error('[kacey] turn context failed', e);
    return undefined;
  }
}

function receiveLayoutOps(msg) {
  if (!Array.isArray(msg.ops) || !msg.ops.length) return;
  if (typeof msg.role === 'string' && msg.role !== deviceRole()) return;
  Promise.resolve()
    .then(function () { return applyLayoutOps(msg.ops); })
    .then(function (r) {
      if (r && r.ok === false) say('Rozložení se nepodařilo změnit: ' + (r.error || 'neznámá chyba'));
    })
    .catch(function (e) {
      console.error('[kacey] layout ops failed', e);
      say('Rozložení se nepodařilo změnit.');
    });
}

var connCountdown = 0;

export function onConn(next, retryMs) {
  state.conn = next;
  dom.conn.setAttribute('data-state', next);
  clearInterval(connCountdown);

  if (next === 'online') {
    dom.connLabel.textContent = info ? t().online : t().connecting;
    dom.input.disabled = false;
    dom.sendBtn.disabled = false;
    if (recognitionAvailable()) dom.micBtn.disabled = false;
  } else if (next === 'connecting') {
    dom.connLabel.textContent = t().connecting;
    dom.input.disabled = false;      // let people type while we reconnect
    dom.sendBtn.disabled = true;
  } else {
    // offline: degrade visibly instead of failing silently
    cancelSpeech();
    stopRecognition(true);
    endAssistant(true);
    dom.input.disabled = true;
    dom.sendBtn.disabled = true;
    dom.micBtn.disabled = true;
    var left = Math.ceil((retryMs || 0) / 1000);
    var paint = function () {
      dom.connLabel.textContent = left > 0 ? t().reconnecting(left) : t().offline;
      if (left-- <= 0) clearInterval(connCountdown);
    };
    paint();
    if (left > 0) connCountdown = setInterval(paint, 1000);
  }
  syncOrb();
  // Screens that save on their own (the whiteboard) catch up when the server is back.
  bus.emit('conn', next);
}

/** Whether a turn can go to Kacey now (the task dock falls back to a local task). */
export function isOnline() { return !!transport && transport.isOpen(); }

export function submit(text) {
  var msg = String(text == null ? '' : text).trim();
  // An image on its own is a turn: "here, look at this".
  if (!msg && !hasAttachments()) return;

  primeTTS();

  /* Commands are intercepted here — before the transport, before the log,
     before telemetry — so nothing about them reaches Kacey or the transcript.
     Checked on the typed path too, so the composer accepts them as well. */
  var cmd = (!hasAttachments() && window.KaceyClosing)
    ? window.KaceyClosing.classify(msg) : null;
  if (cmd) {
    // The command IS the composer's contents here, so clear it outright.
    dom.input.value = '';
    clearBaseText();
    dom.input.classList.remove('is-interim');
    if (cmd === 'interrupt') stopAndEnd();
    else if (cmd === 'pause') pauseReply();
    else endListening();
    return;
  }

  cancelSpeech();                       // a new message always silences the old answer

  if (state.streaming) {
    transport.send({ type: 'interrupt' });
    endAssistant(true);
  }

  if (!transport.isOpen()) {
    showAlert(t().errOfflineSend);
    return;
  }

  noteTurn();

  var images = attachments();
  /* The transcript records that images went with the turn. The bytes are not
     shown again here — the attachment strip already showed them, and a chat
     log full of full-size screenshots is unreadable. */
  var label = images.length === 1 ? ' [1 obrázek]' : ' [' + images.length + ' obrázky]';
  addMessage('user', msg + (images.length ? (msg ? '' : 'Příloha') + label : ''));
  dom.input.value = '';
  dom.input.classList.remove('is-interim');

  var ok = transport.send({ type: 'user_message', text: msg, images: images, context: turnContext() });
  if (!ok) showAlert(t().errOfflineSend);
  else { clearAttachments(); syncOrb(); }
}

export function interrupt() {
  if (!state.streaming && state.ttsPending === 0) return;
  cancelSpeech();
  state.resumeVoiceLoop = false;
  if (state.streaming) transport.send({ type: 'interrupt' });
  endAssistant();
  flashHint(t().interrupted, false, 1800);
}

/* ---- the transport ------------------------------------------------------
   Owned here rather than in app.js: the pipeline is the only thing that talks
   to it, and `submit` has to be handed to the mock so ?say= can drive a turn. */

/* What the socket asks for: a framed copy, or a conversation to resume. */
var resumeId = null;

export function startTransport() {
  var query = EMBED ? 'embed=1' : resumeId ? 'resume=' + encodeURIComponent(resumeId) : '';
  transport = MOCK
    ? makeMockTransport(onServer, onConn, submit)
    : makeSocketTransport(onServer, onConn, query);
  onConn('connecting');
  transport.start();
  // plugin k.send() goes out through sendFrame (set at runtime, not at module
  // evaluation: core/plugins.js may evaluate after this module in an import cycle)
  setSender(sendFrame);
}

/** A new connection — a new Claude session, or `id` resumed from the history. */
export function reconnect(id) {
  resumeId = id || null;
  if (transport) transport.stop();
  state.sessionId = null;
  setTimeout(startTransport, 150);
}

/* One frame out from a caller that is not submit(): the interrupt sent when the
   user talks over a reply. False if there is nowhere to send it. */
export function sendFrame(obj) {
  return !!transport && transport.isOpen() && !!transport.send(obj);
}

export function stopTransport() { if (transport) transport.stop(); }

/* pagehide -> stop() is permanent, but pagehide also fires when the page enters
   the back/forward cache. pageshow revives it. */
export function resumeTransport() {
  if (transport && transport.resume) transport.resume();
}
