/* =========================================================================
   The shared state bag, the localStorage keys, and the mock switch.

   Everything that more than one module needs to agree on lives here, and
   nowhere else — a second copy of "are we listening" is a bug waiting for a
   race to find it. Restoring these from localStorage is boot's job (app.js),
   not this module's: reading storage has to happen once, in a known order.
   ========================================================================= */

/* every persisted preference, in one place */
export var LS_LANG = 'kacey.lang';
export var LS_MUTED = 'kacey.muted';
export var LS_VOICE = 'kacey.voice';
/* kacey.wake / kacey.wake.mode (the wake word) are the voice plugin's keys now (plugins/voice). */
/* the look: 'auto' (follows the sun) | 'day' | 'evening'; what it was last time, for
   js/theme-boot.js; and the place the sun is worked out for (ui/theme.js) */
export var LS_THEME = 'kacey.theme';
export var LS_THEME_NOW = 'kacey.theme.now';
export var LS_PLACE = 'kacey.place';

export var LANGS = ['cs-CZ', 'en-US'];

export var MOCK = /(?:^|[?&])mock=1(?:&|$)/.test(location.search);
/* The bedside kiosk opens Kacey as ?kiosk=1 (docs/RUNBOOK-kaceybody.md). Only
   that page plays the morning brief by itself — a phone that happens to be
   open at 07:00 must not start talking too. */
export var KIOSK = /(?:^|[?&])kiosk=1(?:&|$)/.test(location.search);
/* A copy of the app framed in the self-update comparison (the self-build plugin's #upgrade view):
   silent, no microphone, no presence, and it shows no improvement chip of its
   own. The server starts its Claude session only if someone writes to it. */
export var EMBED = /(?:^|[?&])embed=1(?:&|$)/.test(location.search);

export var state = {
  lang: 'cs-CZ',
  muted: false,
  conn: 'connecting',      // connecting | online | offline
  streaming: false,        // a reply is in flight
  listening: false,        // recognition is actually running
  transcribing: false,     // the utterance is over and Whisper is writing it down
  heard: '',               // the words so far, while the owner speaks (the listening strip)
  micDesired: false,       // the user wants the mic on
  resumeVoiceLoop: false,  // last turn came from voice -> re-open the mic after TTS
  ttsPending: 0,           // utterances queued/being spoken
  ttsSuspendedRec: false,  // recognition was stopped by us because TTS started
  errorUntil: 0,
  sessionId: null,
  night: null,             // the server's last `night_state` (sleep, screen, run) — read-only
  voiceWarned: false,
  voice: 'Nova Hogarth'    // XTTS speaker, or 'browser' for the built-in engine
  // (The whiteboard on screen goes with each turn as the whiteboards plugin's turn context.)
};
