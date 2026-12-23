/* =========================================================================
   journal — shared, isomorphic helpers (server AND browser, no build step).

   The shape of one entry is the one Kacey 1's app document used (appstate.js
   readJournal), so the ported views keep working unchanged:

     { id, created, updated, title, text, tags: [..], unfinished, sensitivity }

   `sensitivity` is new on the wire (Kacey 1 kept it only in the table):
   'local_only' (the default — the journal is the most private thing in the
   app) or 'cloud_safe'. Nothing here sends anything anywhere; the server
   uses it to decide what an LLM-facing reader may see.
   ========================================================================= */

export var MAX_TITLE = 200;
export var MAX_TAG = 40;
export var MAX_TAGS = 30;
export var MAX_TEXT = 200000;

/** Word count as the journal shows it ("123 slov"). */
export function wordCount(text) {
  var trimmed = String(text || '').trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/* The title is the first few words of the entry: asking for one up front is
   the fastest way to stop somebody writing anything at all. (journal.js
   derivedTitle and app-tools.js journalAdd used the same rule.) */
export function derivedTitle(text) {
  var first = String(text || '').trim().split(/[.\n]/)[0] || '';
  var words = first.split(/\s+/).slice(0, 6).join(' ');
  return words || 'Bez názvu';
}

/** A fresh entry id, as Kacey 1 made them ('j' + ms). */
export function newId(now) {
  return 'j' + (typeof now === 'number' ? now : Date.now());
}

function cleanTags(tags) {
  if (!Array.isArray(tags)) return [];
  var out = [];
  for (var i = 0; i < tags.length && out.length < MAX_TAGS; i++) {
    var t = String(tags[i] == null ? '' : tags[i]).trim().slice(0, MAX_TAG);
    if (t && out.indexOf(t) === -1) out.push(t);
  }
  return out;
}

/**
 * Clean one entry as it arrives from a client or a tool. `prev` is the stored
 * entry with the same id (or null): fields the input leaves out keep their
 * stored value, `created` never moves, and a missing sensitivity stays what it
 * was — local_only for a new entry.
 */
export function normalizeEntry(input, prev, nowIso) {
  var e = input && typeof input === 'object' ? input : {};
  var p = prev || null;
  var stamp = nowIso || new Date().toISOString();
  var id = String(e.id || (p && p.id) || newId()).slice(0, 64);
  var has = function (k) { return Object.prototype.hasOwnProperty.call(e, k) && e[k] !== undefined; };
  var text = has('text') ? String(e.text == null ? '' : e.text).slice(0, MAX_TEXT) : (p ? p.text : '');
  var title = has('title') ? String(e.title == null ? '' : e.title).slice(0, MAX_TITLE) : (p ? p.title : '');
  var sens = has('sensitivity') ? e.sensitivity : (p ? p.sensitivity : 'local_only');
  return {
    id: id,
    created: p ? p.created : String(e.created || stamp),
    updated: String(e.updated || stamp),
    title: title,
    text: text,
    tags: has('tags') ? cleanTags(e.tags) : (p ? p.tags.slice() : []),
    unfinished: has('unfinished') ? !!e.unfinished : (p ? !!p.unfinished : false),
    sensitivity: sens === 'cloud_safe' ? 'cloud_safe' : 'local_only'
  };
}

/** One line of the journal as Kacey reads it (Kacey 1 app_read, section journal). Titles only, never the text. */
export function describeLine(e) {
  return '- (' + e.id + ') ' + String(e.created || '').slice(0, 16) + ' "' + (e.title || 'bez názvu') + '"' + (e.unfinished ? ' [rozepsané]' : '');
}

/** The whole JOURNAL block of app_read. */
export function describeEntries(entries) {
  var list = entries || [];
  return list.length ? list.map(describeLine).join('\n') : '(žádné)';
}

/** Tags derived from the entries, commonest first, then alphabetical (library filters). */
export function allTags(entries, limit) {
  var seen = {};
  (entries || []).forEach(function (e) {
    (e.tags || []).forEach(function (t) { seen[t] = (seen[t] || 0) + 1; });
  });
  return Object.keys(seen).sort(function (a, b) {
    return seen[b] - seen[a] || (a < b ? -1 : 1);
  }).slice(0, limit == null ? 6 : limit);
}

/** The first two sentences — enough to recognise an entry, short enough to scan. */
export function excerpt(text) {
  var t = String(text || '').trim();
  if (!t) return 'Prázdný zápis.';
  var cut = t.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
  return cut.length > 220 ? cut.slice(0, 217) + '…' : cut;
}

/**
 * The library's month note: a real observation computed from the entries.
 * `now` is a Date. Returns the sentence.
 */
export function monthNote(entries, now) {
  var n = now || new Date();
  var thisMonth = (entries || []).filter(function (e) {
    var d = new Date(e.created);
    return !isNaN(d) && d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear();
  });
  if (!thisMonth.length) return 'Tenhle měsíc zatím nic.';
  var late = thisMonth.filter(function (e) {
    var h = new Date(e.created).getHours();
    return h >= 22 || h < 2;
  }).length;
  return thisMonth.length + ' zápisů' + (late ? '. ' + late + ' z nich mezi 22:00 a 02:00.' : '.');
}

/** "Dnes 21:40" / "3. 11. 21:40" (library cards, export). */
export function whenLabel(iso, now) {
  var d = new Date(iso);
  if (isNaN(d)) return '—';
  var today = now || new Date();
  var clock = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === today.toDateString()) return 'Dnes ' + clock;
  return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + clock;
}

/** The Markdown export (library "Export"): one file, built locally. */
export function toMarkdown(entries, now) {
  var text = (entries || []).map(function (e) {
    return '## ' + (e.title || 'Bez názvu') + '\n\n' +
      '*' + whenLabel(e.created, now) + (e.tags && e.tags.length ? ' · ' + e.tags.join(', ') : '') + '*\n\n' +
      (e.text || '') + '\n';
  }).join('\n---\n\n');
  return '# Deník\n\n' + text;
}

/* ---- words for the screens ------------------------------------------------ */

var DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
var DAYS_SHORT = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
var MONTHS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];

/** "úterý 22. prosince", with the year when it is not this one. */
export function dayTitle(iso, now) {
  var d = new Date(iso), n = now || new Date();
  if (isNaN(d)) return '';
  return DAYS[d.getDay()] + ' ' + d.getDate() + '. ' + MONTHS[d.getMonth()] + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '');
}

/** "ne 20. 12.", with the year when it is not this one. */
export function shortDay(iso, now) {
  var d = new Date(iso), n = now || new Date();
  if (isNaN(d)) return '';
  return DAYS_SHORT[d.getDay()] + ' ' + d.getDate() + '. ' + (d.getMonth() + 1) + '.' + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '');
}

/** Tags are kept in small letters and shown with a capital. */
export function tagWord(t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }
