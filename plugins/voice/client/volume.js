/* =========================================================================
   Hlasitost Kacey — the stored value on this page (Kacey 1: the volume part
   of public/js/core/store.js, settings.ttsVolume / ttsVolumeBy / ttsVolumeAt).

   The server keeps it (this plugin's kv `volume`, GET/PUT /api/voice/volume)
   and every page follows through the `voice_volume` frame. A change here is
   set at once — her next sentence uses it (core TTS: kit.voice.useVolume) —
   and saved through its own door; offline it waits like a section does and
   goes out when the browser is back, or in a while.

   Kacey's own change (app_voice_volume) arrives as a `voice_volume` frame with
   by: 'kacey' and `was`: the page says where it landed and offers to put it
   back ("Vrátit na 70 %").
   ========================================================================= */

import { kit } from '/js/sdk/kit.js';

var vv = kit.voicevolume;

var cur = { percent: vv.DEFAULT_VOLUME, by: null, at: null };
var loaded = false;
var listeners = [];

var waiting = null;   // the value still to be saved, or null
var timer = 0;        // set while it waits for a connection
var sending = false;  // one request at a time, so the last value is the one that lands

export function volume() { return cur; }
export function isLoaded() { return loaded; }
export function unsaved() { return timer !== 0; }
export function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

function emit() {
  kit.voice.useVolume(cur.percent);
  for (var i = 0; i < listeners.length; i++) {
    try { listeners[i](cur); } catch (e) { console.error('[voice] volume listener failed', e); }
  }
}

function take(v) {
  cur = { percent: vv.clampVolume(v && v.percent), by: (v && v.by) || null, at: (v && v.at) || null };
}

/** Ask the server for the stored value. Resolves true when it answered. */
export function load() {
  return fetch('/api/voice/volume', { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (v) {
      if (waiting === null) take(v);
      loaded = true;
      emit();
      return true;
    })
    .catch(function () { emit(); return false; });
}

/** Set Kacey's volume (0–100) as the owner. */
export function setVolume(percent) {
  var v = vv.clampVolume(percent);
  cur = { percent: v, by: 'owner', at: new Date().toISOString() };
  emit();
  waiting = v;
  // Offline it goes out with the retry already waiting; otherwise now.
  if (!timer) send();
}

function send() {
  if (waiting === null || sending) return;
  var v = waiting;
  var waited = timer !== 0;
  clearTimeout(timer);
  timer = 0;
  sending = true;
  fetch('/api/voice/volume', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ percent: v })
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (out) {
      if (!res.ok) throw Object.assign(new Error((out && out.error) || 'HTTP ' + res.status), { refused: true });
      sending = false;
      loaded = true;
      if (waiting === v) waiting = null;
      else { send(); return; }   // moved again while this was on its way
      if (waited) { kit.say('Připojeno — hlasitost ' + vv.volumeWords(v) + ' je uložená.'); emit(); }
    });
  }).catch(function (err) {
    sending = false;
    console.warn('[voice] could not save the voice volume: ' + err.message);
    if (err.refused) {
      waiting = null;
      kit.say('Hlasitost se nepovedlo uložit: ' + err.message);
      load();               // show what the server holds
      return;
    }
    if (!waited) kit.say('Jsi offline — hlasitost platí tady, uložím ji, až se připojím.');
    timer = setTimeout(send, 15000);
    emit();
  });
}

export function onOnline() { if (timer) send(); }

/** A `voice_volume` frame: another page or Kacey moved it. Follow, unless
    this page has its own on the way; Kacey's change gets a toast with undo. */
export function noteFrame(msg) {
  if (!msg || waiting !== null) return;
  take(msg);
  loaded = true;
  emit();
  if (msg.by === 'kacey' && typeof msg.was === 'number' && vv.clampVolume(msg.was) !== cur.percent) {
    var was = vv.clampVolume(msg.was);
    kit.toast('Hlasitost Kacey · ' + vv.volumeWords(cur.percent) + ' — změnila Kacey.', {
      action: {
        label: 'Vrátit na ' + vv.volumeWords(was),
        run: function () {
          setVolume(was);
          kit.say('Hlasitost vrácena na ' + vv.volumeWords(was) + '.');
        }
      }
    });
  }
}
