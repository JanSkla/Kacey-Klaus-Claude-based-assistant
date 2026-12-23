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

import { $, el, fill, ui, state, store, currentView, go, say, openSheet, askAside, dictation, isPhone } from '/js/sdk/kit.js';
import { wordCount, derivedTitle, newId, allTags, dayTitle, shortDay, tagWord } from '../shared/journal.js';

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
var saved = '';            // what the line over the text says about saving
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
  chat = [];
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
  if (!currentId && !hasWords) { saved = ''; return; }

  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    if (!currentId) {
      if (!hasWords) return;
      commit(text);
      renderOthers();
    } else {
      writeEntries(entries().map(function (e) {
        return e.id === currentId
          ? Object.assign({}, e, { text: text, title: derivedTitle(text), updated: new Date().toISOString() })
          : e;
      }));
    }
    saved = 'uloženo';
    paintStats();
  }, 600);
  saved = 'ukládám';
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
    say('Prázdný zápis, není co uložit.');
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
  say('Zápis dokončen, ' + slov(text) + '.');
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

function inView(sel) {
  var root = document.querySelector('.view[data-view="journal"]');
  return root ? [].slice.call(root.querySelectorAll(sel)) : [];
}

/** "1 slovo", "3 slova", "34 slov". */
function slov(text) {
  var n = wordCount(text);
  return n + (n === 1 ? ' slovo' : n >= 2 && n <= 4 ? ' slova' : ' slov');
}

function paintClock() {
  if (!$('jClock')) return;
  var secs = dictating ? Math.floor((Date.now() - started) / 1000) : 0;
  $('jClock').textContent = $('jBandClock').textContent = ('0' + Math.floor(secs / 60)).slice(-2) + ':' + ('0' + (secs % 60)).slice(-2);
}

function paintRecState() {
  var note = $('jRecState');
  if (!note) return;
  var words = $('jText').value.trim();
  note.textContent = !dictating ? (words ? 'Pozastaveno. Diktování naváže na text.' : 'Připraveno. Řekni „konec“ pro ukončení.')
    : interimText ? interimText : 'Nahrávám. Řekni „konec“ pro ukončení.';
  $('jBand').hidden = !dictating;
  $('jBand').toggleAttribute('data-heard', !!interimText);
  $('jHeard').textContent = interimText.length > 44 ? '…' + interimText.slice(-44).replace(/^\S*\s/, '') : interimText;
  inView('[data-dictate]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(dictating));
    b.querySelector('[data-dictate-label]').textContent = dictating ? 'Pauza' : 'Diktovat';
  });
}

function paintStats() {
  var entry = activeEntry();
  var when = entry ? entry.created : new Date().toISOString();
  $('jStats').textContent = [slov($('jText').value), entry && !entry.unfinished && saved !== 'ukládám' ? 'dokončeno' : saved].filter(Boolean).join(', ');
  $('jTitle').textContent = dayTitle(when);
  $('jTitle').title = timeLabel(when) + (entry && entry.title ? ', ' + entry.title : '');
}

function timeLabel(iso) {
  var d = new Date(iso);
  return isNaN(d) ? '' : 'začato v ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* Beside the entry: the unfinished ones (the web), the last few (the phone). */
function renderOthers() {
  function line(e) {
    return ui.row({ key: e.id, title: e.title || 'Bez názvu', trailing: e.unfinished && isPhone() ? 'nedokončené' : shortDay(e.created),
      tip: slov(e.text), onClick: function () { openEntry(e.id); } });
  }
  var others = entries().filter(function (e) { return e.id !== currentId; }).slice().reverse();
  var open = others.filter(function (e) { return e.unfinished; });
  fill($('jUnfinished'), open.length ? open.map(line) : el('p.muted-3', 'Nic dalšího nedokončeného.'));
  fill($('jEarlier'), others.length ? others.slice(0, 5).map(line) : el('p.muted-3', 'Zatím žádný dřívější zápis.'));
  fill($('jActions'), menuLines(false));
}

function entryWord(n) { return n + (n === 1 ? ' zápis' : n >= 2 && n <= 4 ? ' zápisy' : ' zápisů'); }

/** What can be done from here: the column on the web, the "⋯" window on the phone. */
function menuLines(phone, close) {
  function line(title, fn, meta, trailing) {
    return ui.row({ title: title, meta: meta, trailing: trailing, onClick: function () { if (close) close(); fn(); } });
  }
  var entry = activeEntry(), tags = (entry && entry.tags) || [], n = entries().length;
  var open = phone ? entries().filter(function (e) { return e.unfinished && e.id !== currentId; }).slice(-3).reverse() : [];
  return [
    phone ? line('Zeptat se na zápisy', openChat, 'KC chat') : null,
    line('Nový zápis', function () { stopDictation(); newEntry(); $('jText').focus(); }),
    line(phone || tags.length ? 'Štítky zápisu' : 'Přidat štítek', openTags, null, tags.length ? String(tags.length) : null)
  ].concat(open.map(function (e) { return line('Nedokončené: ' + (e.title || 'Bez názvu'), function () { openEntry(e.id); }); }),
    [line('Knihovna deníku', function () { go('library'); }, null, entryWord(n))]);
}

/** The phone's "⋯". */
export function openMenu() {
  var win = ui.sheet({ title: 'Deník', mount: function (body, close) { fill(body, el('div.lines', menuLines(true, close))); } });
  return win;
}

function openChat() { openSheet($('jChatCard')); renderChat(); $('jChatInput').focus(); }

/* ---- tags ---------------------------------------------------------------
   Under the title as chips; pressing one, or "Přidat štítek", opens the
   window with every tag the journal knows. The library filters by the same
   ones. A tag given before the first word waits in the draft. */

function setTags(tags) {
  if (draft) { draft.tags = tags; renderTags(); renderOthers(); return; }
  writeEntries(entries().map(function (e) {
    return e.id === currentId ? Object.assign({}, e, { tags: tags }) : e;
  }));
}

function renderTags() {
  var entry = activeEntry(), tags = (entry && entry.tags) || [];
  fill($('jTags'), tags.map(function (t) {
    return el('button.chip', { type: 'button', title: 'Štítky zápisu', onclick: openTags }, tagWord(t));
  }).concat(el('button.jr__add', { type: 'button', onclick: openTags }, 'Přidat štítek')));
}

function openTags() {
  if (!activeEntry()) newEntry();
  function mine() { var e = activeEntry(); return (e && e.tags) || []; }
  function toggle(t) {
    var has = mine().indexOf(t) !== -1;
    setTags(has ? mine().filter(function (x) { return x !== t; }) : mine().concat([t]));
    paint();
  }
  var chips = el('div.chips', { role: 'group', 'aria-label': 'Štítky' });
  function paint() {
    var on = mine(), known = allTags(entries(), 40);
    fill(chips, on.filter(function (t) { return known.indexOf(t) === -1; }).concat(known).map(function (t) {
      return el('button.chip', { type: 'button', 'aria-pressed': String(on.indexOf(t) !== -1), onclick: function () { toggle(t); } }, tagWord(t));
    }));
  }
  var field = ui.field({ label: 'Nový štítek', maxlength: 40, onEnter: add });
  function add() {
    var t = field.control.value.trim().toLowerCase();
    field.control.value = '';
    if (t && mine().indexOf(t) === -1) toggle(t);
    field.control.focus();
  }
  ui.sheet({ title: 'Štítky zápisu', mount: function (body, close) {
    paint();
    fill(body, [chips, field, el('div.row', [ui.button({ label: 'Přidat', onClick: add }), ui.button({ label: 'Hotovo', kind: 'accent', onClick: close })])]);
  } });
}

function renderAll() {
  if (!$('jText')) return;
  var entry = activeEntry();
  if (entry && document.activeElement !== $('jText')) $('jText').value = entry.text || '';
  if (!entry) $('jText').value = '';
  if (saved !== 'ukládám') saved = currentId ? 'uloženo' : '';
  paintStats(); paintClock(); paintRecState(); renderOthers(); renderChat(); renderTags();
  if (k && k.viewNote) k.viewNote('journal', dayTitle(new Date().toISOString()));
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

  inView('[data-dictate]').forEach(function (b) { b.addEventListener('click', toggleDictation); });
  inView('[data-finish]').forEach(function (b) { b.addEventListener('click', finish); });
  $('jBandStop').addEventListener('click', stopDictation);
  $('jBandWave').appendChild(ui.wave());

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
