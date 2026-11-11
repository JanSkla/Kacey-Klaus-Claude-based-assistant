/* =========================================================================
   Hlasitost Kacey — Controller → Hlas.

   How loud her own voice is, 0–100 % in steps of 5. Stored on the server
   (Kacey 2: this plugin's kv `volume`, volume.js), so it holds after a restart and on every device, and
   Kacey can set it herself when asked in the chat (app_voice_volume, which
   writes ttsVolumeBy: 'kacey' — the row then flashes and says so). The music
   is not touched: nowplayingd has its own volume in the mini player.

   The slider repaints as it moves and an XTTS sentence already playing
   follows it at once; the value is saved when it is let go (or by − / +),
   through volume.js setVolume → PUT /api/voice/volume, and the other pages
   follow. Offline it holds here and the meta line says it is not saved yet.
   ========================================================================= */

import { kit } from '/js/sdk/kit.js';
import {
  $, state, say, onEnter, primeTTS, cancelSpeech, feedTTS, flushTTS, applySpeechVolume, mediaVolumeWorks
} from './shell.js';
import * as store from './volume.js';

var STEP = kit.voicevolume.STEP;
var clampVolume = kit.voicevolume.clampVolume;
var volumeWords = kit.voicevolume.volumeWords;

var seen = null;           // the last value painted, to spot one that came from elsewhere
var dragging = false;
var inited = false;

/** 'v 21:04' today, 'včera 23:12', or '6. 10. 23:12' (Kacey 1: views/controller.js). */
function whenWord(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  var day = new Date(d); day.setHours(0, 0, 0, 0);
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var ago = Math.round((today - day) / 864e5);
  return ago === 0 ? 'v ' + hm : ago === 1 ? 'včera ' + hm : d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + hm;
}

function stored() { return store.volume().percent; }

function paint(v) {
  var range = $('ttsVolRange');
  if (!range) return;
  var words = volumeWords(v);
  range.value = String(v);
  range.style.setProperty('--v', v + '%');
  range.setAttribute('aria-valuetext', words);
  $('ttsVolNum').textContent = words;
  $('ttsVolDown').disabled = v <= 0;
  $('ttsVolUp').disabled = v >= 100;
  $('ttsVol').classList.toggle('is-silent', v === 0);
}

function meta(v) {
  var s = store.volume();
  if (store.unsaved()) return 'Offline — hlasitost platí tady, uložím ji, až se připojím.';
  if (!store.isLoaded()) return 'Server neodpovídá — uloženou hlasitost načtu, až se připojím.';
  if (state.muted) return 'Čtení nahlas je vypnuté — hlasitost se použije, až ho zapneš.';
  if (state.voice !== 'browser' && !mediaVolumeWorks()) return 'Na tomhle zařízení hlasitost řídí jen tlačítka telefonu.';
  if (v === 0) return 'Ticho — odpovědi poběží, ale nebude je slyšet.';
  if (s.by === 'kacey' && s.at) return 'Nastavila Kacey ' + whenWord(s.at) + ' · hudba má hlasitost vlastní.';
  return 'Jen její hlas — hudba má hlasitost vlastní.';
}

function render() {
  if (!$('ttsVol') || dragging) return;
  var v = stored();
  // Changed somewhere else (Kacey from the chat, the other device): show where it landed.
  if (seen !== null && v !== seen && store.volume().by === 'kacey') flash();
  seen = v;
  paint(v);
  $('ttsVol').classList.toggle('is-muted', !!state.muted);
  $('ttsVol').classList.toggle('is-off', store.unsaved() || !store.isLoaded());
  $('ttsVolMeta').textContent = meta(v);
}

function flash() {
  var row = $('ttsVol');
  row.classList.remove('is-new');
  void row.offsetWidth;    // restart the animation
  row.classList.add('is-new');
}

function commit(v) {
  v = clampVolume(v);
  seen = v;                // our own change: no flash
  store.setVolume(v);
  applySpeechVolume();
}

export function initTtsVolume() {
  var range = $('ttsVolRange');
  if (!range || inited) return;
  inited = true;

  range.addEventListener('input', function () {
    dragging = true;
    var v = Number(range.value);
    paint(v);
    // Heard straight away while she speaks; saved on release.
    applySpeechVolume(v);
  });
  range.addEventListener('change', function () {
    dragging = false;
    commit(Number(range.value));
  });
  $('ttsVolDown').addEventListener('click', function () { commit(stored() - STEP); });
  $('ttsVolUp').addEventListener('click', function () { commit(stored() + STEP); });
  // Released outside the page (a phone's thumb slides off): still saved.
  range.addEventListener('blur', function () { if (dragging) { dragging = false; commit(Number(range.value)); } });

  $('ttsVolTry').addEventListener('click', function () {
    if (state.muted) { say('Čtení nahlas je vypnuté — zapni „Číst odpovědi nahlas“.'); return; }
    primeTTS();
    cancelSpeech();
    feedTTS(stored() === 0 ? 'Teď mě neuslyšíš. ' : 'Takhle nahlas teď mluvím. ');
    flushTTS();
  });

  // The mute switch rewrites the meta line.
  if ($('mute')) $('mute').addEventListener('click', function () { setTimeout(render, 0); });

  onEnter('controller', render);
  store.onChange(render);
  render();
}
