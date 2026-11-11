/* =========================================================================
   The console / automation surface.

   Two globals, and they exist because the interesting paths cannot be reached
   by hand: a wake word needs a microphone and the right room, a barge-in needs
   a reply already being spoken. These let a headless browser — or you, at 2am —
   drive them directly and read back what the app currently believes.

   Nothing here is load-bearing. Each subsystem reports its own status through
   an exported function, so a new flag shows up in the readout by being added
   next to the flags it belongs with, rather than by being remembered here.
   ========================================================================= */

import { state } from './core/state.js';
import { orbState } from './ui/orb.js';
import { submit, onServer, onConn } from './net/protocol.js';
/* window.kaceyWake and the voice entries of window.kacey (classifyClosing,
   endListening, pauseReply, stopAndEnd, barge) are added by the voice plugin
   (plugins/voice/client/index.js) while it is loaded. */

export function installDebugSurface() {
  window.kacey = {
    state: state,
    send: submit,
    inject: onServer,
    conn: onConn,
    orb: orbState,
    night: function () { return state.night; }   // the last night_state frame
  };
}
