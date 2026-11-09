/* =========================================================================
   THE JOURNAL.

   One entry at a time, dictated or typed, autosaved. The microphone here is
   doing a different job from the one in the composer: the words are the entry,
   not a request, so the journal registers a dictation sink and the transcript
   lands in the textarea instead of being sent to Kacey.

   Dictation is continuous, which the recogniser is not: it finalises after a
   pause and stops. A supervisor re-opens it, the same pattern the wake word
   and the barge-in listener use, because a single start attempt loses the race
   with the engine winding down.

   "konec" ends the session. It is checked here rather than in closing.js
   because it only means that while the journal is recording — the rest of the
   time it is an ordinary word.

   Kacey 2: the journal plugin's editor (plugins/journal/client). Imports only
   the kit and the plugin's own files; the microphone comes through the kit's
   dictation sink, the side chat through askAside.
   ========================================================================= */

import { $, el, fill, state, store, currentView, say, openSheet, askAside, dictation } from '/js/sdk/kit.js';
import { wordCount, derivedTitle, newId } from '../shared/journal.js';

var k = null;              // the plugin's client ctx (index.js)
var wired = false;

var STOP_WORDS = /^\s*(konec|finish|hotovo|dokončit|to je vše)\s*[.!]?\s*$/i;

var currentId = null;
var dictating = false;
var started = 0;
var clockTimer = 0;
var supervisor = 0;
var saveTimer = 0;
var interimText = '';
var chat = [];
var draft = null;          // a started session with nothing written in it yet
var ownSink = false;       // the dictation sink is this view's (never clear somebody else's)

/* ---- entries ------------------------------------------------------------ */

function entries() { return store.data.journal.entries || []; }

function entryById(id) {
  return entries().filter(function (e) { return e.id === id; })[0] || null;
}

function writeEntries(next) {
  store.patch('journal', Object.assign({}, store.data.journal, { entries: next }));
}

/**
 * Begin a session.
 *
 * Nothing is written yet. An entry only reaches the store once it has words in
 * it (see commit() below) — opening the journal, looking at it and leaving must
 * not leave an empty "rozepsané" card behind in the library, which is exactly
 * what it used to do on every visit.
 */
export function newEntry() {
  currentId = null;
  draft = {
    id: newId(),
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    title: '',
    text: '',
    tags: [],
    unfinished: true
  };
  chat = [{ who: 'Kacey', text: 'Nahrávám. Řekni „konec“, až budeš hotov.' }];
  renderAll();
  return draft;
}

/** Write the pending draft into the store. First words only. */
function commit(text) {
  if (!draft) return null;
  var entry = Object.assign({}, draft, {
    text: text, title: derivedTitle(text), updated: new Date().toISOString()
  });
  draft = null;
  currentId = entry.id;
  writeEntries(entries().concat([entry]));
  return entry;
}

/** The entry being written, whether or not it has reached the store. */
function activeEntry() {
  return draft || entryById(currentId);
}

function openEntry(id) {
  draft = null;              // an unwritten session is discarded, not filed
  currentId = id;
  stopDictation();
  renderAll();
}

function saveText(text) {
  var hasWords = String(text || '').trim().length > 0;

  // Nothing written yet, and nothing stored yet: there is nothing to save.
  if (!currentId && !hasWords) { $('jSaved').textContent = 'nová relace'; return; }

  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    if (!currentId) {
      if (!hasWords) return;
      commit(text);
      renderUnfinished();
    } else {
      writeEntries(entries().map(function (e) {
        return e.id === currentId
          ? Object.assign({}, e, { text: text, title: derivedTitle(text), updated: new Date().toISOString() })
          : e;
      }));
    }
    $('jSaved').textContent = 'uloženo právě teď';
  }, 600);
  $('jSaved').textContent = 'ukládám…';
}

/* ---- dictation ---------------------------------------------------------- */

function appendDictated(text) {
  var area = $('jText');
  var base = area.value.replace(/\s+$/, '');
  area.value = (base ? base + ' ' : '') + text;
  area.scrollTop = area.scrollHeight;
  saveText(area.value);
  paintStats();
}

export function startDictation() {
  if (!dictation.available()) { say('Mikrofon není k dispozici.'); return; }
  if (!currentId && !draft) newEntry();
  dictating = true;
  ownSink = true;
  started = Date.now();

  dictation.setSink(function (text, isFinal) {
    if (!isFinal) { interimText = text; paintRecState(); return; }
    interimText = '';
    if (STOP_WORDS.test(text)) { finish(); return; }
    appendDictated(text);
    paintRecState();
  });

  dictation.start();

  clearInterval(clockTimer);
  clockTimer = setInterval(paintClock, 1000);
  /* Re-open the microphone after each utterance. Polled rather than hooked to
     onend: the engine can refuse a start while it is still winding down, and
     nothing would ask again. */
  clearInterval(supervisor);
  supervisor = setInterval(function () {
    if (!dictating) return;
    if (state.listening || state.ttsPending > 0 || state.streaming || document.hidden) return;
    dictation.start();
  }, 700);

  paintClock(); paintRecState();
}

export function stopDictation() {
  if (!dictating) { if (ownSink) { dictation.setSink(null); ownSink = false; } return; }
  dictating = false;
  interimText = '';
  clearInterval(clockTimer); clearInterval(supervisor);
  dictation.stop(true);
  dictation.setSink(null);
  ownSink = false;
  paintClock(); paintRecState();
}

function toggleDictation() { dictating ? stopDictation() : startDictation(); }

function finish() {
  stopDictation();
  var text = $('jText').value;

  if (!String(text).trim()) {
    // Nothing was said. End the session rather than filing a blank entry.
    draft = null; currentId = null;
    renderAll();
    say('Prázdný zápis — není co uložit.');
    return;
  }
  clearTimeout(saveTimer);
  if (!currentId) commit(text);
  writeEntries(entries().map(function (e) {
    return e.id === currentId
      ? Object.assign({}, e, {
          text: text, title: derivedTitle(text), unfinished: false,
          updated: new Date().toISOString()
        })
      : e;
  }));
  say('Zápis dokončen · ' + wordCount(text) + ' slov.');
  renderAll();
}

/* ---- the side chat ------------------------------------------------------
   A question asked while writing, answered without ending the session. It goes
   to Kacey through the same socket as everything else, but the reply belongs
   here rather than in the main transcript — so this keeps its own list and the
   main log is left alone. */

function renderChat() {
  fill($('jChat'), chat.map(function (m) {
    var mine = m.who === 'You' || m.who === 'Ty';
    return el('div.msg.msg--' + (mine ? 'user' : 'assistant'), [
      el('span.msg__who', mine ? 'Ty' : 'Kacey'),
      el('p.msg__bubble', m.text)
    ]);
  }));
  var box = $('jChat');
  box.scrollTop = box.scrollHeight;
}

/* ---- painting ----------------------------------------------------------- */

function dictateButtons() {
  var root = document.querySelector('.view[data-view="journal"]');
  return root ? root.querySelectorAll('[data-dictate]') : [];
}

function paintClock() {
  if (!$('jClock')) return;
  var secs = dictating ? Math.floor((Date.now() - started) / 1000) : 0;
  $('jClock').textContent = ('0' + Math.floor(secs / 60)).slice(-2) + ':' + ('0' + (secs % 60)).slice(-2);
}

function paintRecState() {
  var note = $('jRecState');
  if (!note) return;
  // Paused with words already written: say how to carry on.
  if (!dictating) {
    note.textContent = $('jText') && $('jText').value.trim() ? 'Pozastaveno · klepni na Pokračovat' : 'Připraveno · klepni na Diktovat nebo piš';
  }
  else if (interimText) { note.textContent = '… ' + interimText; }
  else { note.textContent = 'Nahrávám · řekni „konec“ pro ukončení'; }

  // Two of these: the editor's footer on desktop, the clock card on a phone.
  var btns = dictateButtons();
  for (var i = 0; i < btns.length; i++) {
    btns[i].setAttribute('aria-pressed', String(dictating));
    // With text already in the entry, dictating again carries on from it.
    // The phone's clock card says it short: "Diktovat" / "Pauza".
    var short = !!btns[i].closest('.card--pad');
    btns[i].querySelector('[data-dictate-label]').textContent = short ? (dictating ? 'Pauza' : 'Diktovat')
      : dictating ? 'Pauza diktování'
      : ($('jText') && $('jText').value.trim() ? 'Pokračovat v diktování' : 'Diktovat');
  }
}

function paintStats() {
  var entry = activeEntry();
  var text = $('jText').value;
  $('jStats').textContent = wordCount(text) + ' slov' + (entry && !entry.unfinished ? ' · dokončeno' : ' · končí na „konec“');
  $('jTitle').textContent = 'Deník' + (entry ? ' · ' + timeLabel(entry.created) + (entry.title ? ' · ' + entry.title : '') : '');
}

function timeLabel(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var today = new Date();
  var sameDay = d.toDateString() === today.toDateString();
  var clock = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return (sameDay ? 'dnes' : d.getDate() + '. ' + (d.getMonth() + 1) + '.') + ' ' + clock;
}

function renderUnfinished() {
  var list = entries().filter(function (e) { return e.unfinished; }).slice().reverse();
  fill($('jUnfinished'), list.length ? list.map(function (e) {
    return el('button.btn.btn--fn' + (e.id === currentId ? '.is-current' : ''), {
      type: 'button',
      onclick: function () { openEntry(e.id); }
    }, [
      el('span', [
        el('span.rowbtn__time', timeLabel(e.created)),
        el('span.rowbtn__title', (e.title || 'Bez názvu') + ' — ' + wordCount(e.text) + ' slov')
      ])
    ]);
  }) : el('p.muted-3.junfinished__empty', 'Nic nedokončeného.'));
}

/* ---- tags ---------------------------------------------------------------
   The entry's tags sit above the text as chips; the library filters on the
   same list. Adding one opens a field in the strip rather than a browser
   prompt, which would steal focus from dictation and look like an error. */

var tagging = false;

function setTags(tags) {
  writeEntries(entries().map(function (e) {
    return e.id === currentId ? Object.assign({}, e, { tags: tags }) : e;
  }));
}

function renderTags() {
  var host = $('jTags');
  var entry = activeEntry();
  var tags = (entry && entry.tags) || [];
  host.hidden = !tags.length && !tagging;

  var nodes = tags.map(function (t) {
    return el('span.tag', [
      t,
      el('button.tag__x', {
        type: 'button', 'aria-label': 'Odebrat tag ' + t,
        onclick: function () { setTags(tags.filter(function (x) { return x !== t; })); }
      }, '×')
    ]);
  });

  if (tagging) {
    var input = el('input.input.tag__input', {
      type: 'text', placeholder: 'nový tag…', 'aria-label': 'Nový tag', autocomplete: 'off',
      onkeydown: function (ev) {
        if (ev.key === 'Escape') { ev.stopPropagation(); tagging = false; renderTags(); }
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        var tag = input.value.trim().toLowerCase();
        tagging = false;
        if (tag && tags.indexOf(tag) === -1) { setTags(tags.concat([tag])); say('Tag přidán · ' + tag); }
        else renderTags();
      },
      // isConnected: a re-render removing the field must not read as the user leaving it.
      onblur: function () { if (tagging && input.isConnected) { tagging = false; renderTags(); } }
    });
    nodes.push(input);
    fill(host, nodes);
    input.focus();
    return;
  }
  fill(host, nodes);
}

function renderAll() {
  if (!$('jText')) return;
  var entry = activeEntry();
  if (entry && document.activeElement !== $('jText')) $('jText').value = entry.text || '';
  if (!entry) $('jText').value = '';
  $('jSaved').textContent = currentId ? 'uloženo' : 'nová relace';
  paintStats(); paintClock(); paintRecState(); renderUnfinished(); renderChat(); renderTags();
}

/* ---- wiring ------------------------------------------------------------- */

export function initJournal(kctx) {
  k = kctx;
  if (!$('jText') || wired) return;
  wired = true;

  $('jText').addEventListener('input', function () {
    saveText($('jText').value);
    paintStats();
  });

  var dictateBtns = dictateButtons();
  for (var i = 0; i < dictateBtns.length; i++) dictateBtns[i].addEventListener('click', toggleDictation);
  // The side chat is a card beside the editor on desktop, a sheet on a phone.
  $('jChatOpen').addEventListener('click', function () {
    openSheet($('jChatCard'));
    renderChat();
    $('jChatInput').focus();
  });
  $('jFinish').addEventListener('click', finish);
  $('jNew').addEventListener('click', function () { newEntry(); say('Nová relace deníku.'); });
  $('jTag').addEventListener('click', function () {
    if (!currentId) { say('Nejdřív něco napiš — tagovat jde až uložený zápis.'); return; }
    tagging = true;
    renderTags();
  });

  $('jChatForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = $('jChatInput').value.trim();
    if (!text) return;
    $('jChatInput').value = '';
    chat = chat.concat([{ who: 'Ty', text: text }]);
    renderChat();
    askAside(text, function (reply) {
      chat = chat.concat([{ who: 'Kacey', text: reply }]);
      renderChat();
    });
  });

  store.onChange(function () {
    if (!k || !k.alive()) return;
    /* The open entry went away under us (deleted on another page, or Kacey's
       add was undone): forget it rather than writing into nothing. */
    if (currentId && !entryById(currentId)) { currentId = null; draft = null; }
    if (currentView() === 'journal') renderAll();
  });

  // The page was already on #journal when the plugin loaded (a reload lands on the same view).
  if (currentView() === 'journal') enterJournal();
}

/** The view is shown (index.js view.enter). Leaving it stops the dictation (view.leave). */
export function enterJournal() {
  if (!wired) return;
  if (!currentId && !draft) {
    // Resume the most recent unfinished entry rather than opening a blank
    // one on top of it — an interrupted session is the common case.
    var open = entries().filter(function (e) { return e.unfinished; }).pop();
    if (open) currentId = open.id; else newEntry();
  }
  renderAll();
}

/** The plugin is switched off on this page: let go of the microphone and the timers. */
export function disposeJournal() {
  stopDictation();
  clearTimeout(saveTimer); clearInterval(clockTimer); clearInterval(supervisor);
  wired = false;
}


/** Called by the library when it removes the entry currently open here. */
export function forgetEntry(id) {
  if (currentId === id) { currentId = null; draft = null; renderAll(); }
}

export { openEntry, entries };
