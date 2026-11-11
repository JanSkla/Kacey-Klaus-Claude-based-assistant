/* =========================================================================
   Voice input — the shell's seam to whoever owns the microphone (Kacey 2,
   v2.0 addition, plugin voice).

   The voice UX (dictation, the hands-free loop, the wake word, barge-in and
   the spoken commands) is a plugin: plugins/voice. The shell still has places
   that must reach it — the composer's mic button, Escape, a hidden tab, the
   reconnect, core TTS telling barge-in what it is saying, the music visual's
   "Mluv", the night view, kit.dictation — and none of them may import a
   plugin. They call `voiceInput` here; the plugin registers the real thing
   with `voiceInput.register(api)` and gets it back when it is disposed. Until
   then every call is a harmless no-op and available() is false.

   Also here, because they must outlive the plugin's load order:
     - the dictation sink (kit.dictation.setSink): a plugin (the journal) may
       set it before the voice plugin has registered;
     - the input filters (kit.inputFilter): text the composer is about to send
       that is really a command TO the interface ("ticho", "to je vše") is
       taken out by a filter and never reaches Kacey or the log.

   No imports: core/tts.js, net/protocol.js and ui/labels.js all read it.
   ========================================================================= */

var provider = null;
var changeListeners = [];

function call(name, args, fallback) {
  var p = provider;
  if (!p || typeof p[name] !== 'function') return fallback;
  try { return p[name].apply(p, args || []); }
  catch (e) { console.error('[kacey] voice input ' + name + ' failed', e); return fallback; }
}

function changed() {
  for (var i = 0; i < changeListeners.length; i++) {
    try { changeListeners[i](!!provider); } catch (e) { console.error('[kacey] voice input listener failed', e); }
  }
}

export var voiceInput = {
  /** Install the microphone's owner. Returns unregister(). One at a time: the last one wins. */
  register: function (api) {
    var mine = api || null;
    provider = mine;
    changed();
    return function () {
      if (provider !== mine) return;
      provider = null;
      changed();
    };
  },
  /** Whether a provider is registered. */
  present: function () { return !!provider; },
  /** fn(present) when a provider comes or goes. */
  onChange: function (fn) { if (typeof fn === 'function') changeListeners.push(fn); },

  /** Dictation can start on this page (an engine exists and the mic is not refused). */
  available: function () { return !!call('available', [], false); },
  /** The microphone was refused (permission, hardware). */
  blocked: function () { return !!call('blocked', [], false); },
  /** One utterance of dictation. */
  start: function () { call('start', []); },
  /** Let go of the dictation mic (hard = abort, drop what was heard). */
  stop: function (hard) { call('stop', [hard !== false]); },
  /** The mic button: start or stop. */
  toggle: function () { call('toggle', []); },
  /** Hands-free loop: re-open the mic after a voice-started reply, when it may. */
  resumeLoop: function () { call('resumeLoop', []); },
  /** Forget the composer prefix dictation would prepend (the composer was cleared). */
  clearBaseText: function () { call('clearBaseText', []); },
  /** Core TTS: this text is being spoken now (barge-in's self-hearing guard). */
  noteSpoken: function (text) { call('noteSpoken', [String(text == null ? '' : text)]); },
  /** Core TTS: the spoken reply was dropped. */
  clearSpoken: function () { call('clearSpoken', []); },
  /** Language changed: restart a running recogniser in the new one. */
  restart: function () { call('restart', []); }
};

/* ---- the dictation sink --------------------------------------------------
   By default a finished utterance is submitted to Kacey. A plugin that takes
   the microphone for something else (the journal: the words are the entry)
   sets a sink and gets the text instead. One sink at a time; null gives the
   composer back. */

var sink = null;
export function setDictationSink(fn) { sink = typeof fn === 'function' ? fn : null; }
export function dictationSink() { return sink; }

/* ---- input filters ----------------------------------------------------------
   fn(text) -> true when the text was handled here and must not be sent. */

var filters = [];

export function addInputFilter(fn) {
  if (typeof fn !== 'function') return function () {};
  filters.push(fn);
  return function () {
    var i = filters.indexOf(fn);
    if (i !== -1) filters.splice(i, 1);
  };
}

export function runInputFilters(text) {
  for (var i = 0; i < filters.length; i++) {
    try { if (filters[i](text) === true) return true; }
    catch (e) { console.error('[kacey] input filter failed', e); }
  }
  return false;
}
