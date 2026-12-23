/* =========================================================================
   The conversation history: a page of its own (#history, behind Chat). The
   earlier conversations grouped by day, the current one marked; one tagged
   "vylepšení" asked for an app improvement. The field above filters their
   names, here, without asking the server. Picking one repaints the log from
   its transcript and reconnects with ?resume=<id>, so Kacey picks it up where
   it ended. "Nová konverzace" starts a fresh session.

   The server keeps the list (/api/chat/sessions); the transcripts are the
   Claude SDK's own.
   ========================================================================= */

import { $ } from '../core/dom.js';
import * as dom from '../core/dom.js';
import { state, EMBED } from '../core/state.js';
import { el, fill } from '../core/el.js';
import { addMessage, showAlert } from './log.js';
import { reconnect } from '../net/protocol.js';
import { replayChatCard } from '../core/plugins.js';
import { go, onEnter } from './router.js';
import { icon } from '../core/icons.js';

var list = [];             // the last answer, for the field above it

function load() {
  if (!list.length) fill($('histList'), el('p.empty', 'Načítám…'));
  fetch('/api/chat/sessions').then(function (r) { return r.json(); }).then(function (data) {
    list = Array.isArray(data.sessions) ? data.sessions : [];
    paint();
  }, function () { fill($('histList'), el('p.empty', 'Historii se nepodařilo načíst.')); });
}

function startOfDay(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

function dayGroup(iso) {
  var days = Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 86400000);
  if (days <= 0) return 'Dnes';
  if (days === 1) return 'Včera';
  var now = new Date(), monday = startOfDay(now);
  monday.setDate(monday.getDate() - ((now.getDay() + 6) % 7));
  if (new Date(iso) >= monday) return 'Tento týden';
  var lastMonday = new Date(monday); lastMonday.setDate(lastMonday.getDate() - 7);
  if (new Date(iso) >= lastMonday) return 'Minulý týden';
  return 'Dřív';
}

function messages(n) { return n + (n === 1 ? ' zpráva' : n >= 2 && n <= 4 ? ' zprávy' : ' zpráv'); }

var DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];

function when(iso, group) {
  var d = new Date(iso);
  if (Date.now() - d < 5 * 60000) return 'teď';
  if (group === 'Dnes' || group === 'Včera') return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  if (group === 'Tento týden') return DAYS[d.getDay()] + ' ' + d.getDate() + '. ' + (d.getMonth() + 1) + '.';
  return d.getDate() + '. ' + (d.getMonth() + 1) + '.';
}

/* Small letters without accents, so "zubar" finds "Zubař". */
function plain(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

function paint() {
  var cur = state.sessionId, q = plain($('histQuery').value.trim());
  if (!list.length) { fill($('histList'), el('p.empty', 'Zatím žádné uložené konverzace.')); return; }
  var shown = q ? list.filter(function (c) { return plain(c.title || 'Konverzace').indexOf(q) !== -1; }) : list;
  if (!shown.length) { fill($('histList'), el('p.empty', 'Žádná konverzace se tak nejmenuje.')); return; }
  var out = [], last = '';
  shown.forEach(function (c) {
    var g = dayGroup(c.updated_at || c.started_at);
    if (g !== last) { out.push(el('h2.histpage__day', g)); last = g; }
    /* Kacey 2: the plugins' tags (ctx.history.tags — the self-build plugin marks
       a chat that asked for an app improvement "vylepšení"). */
    var tags = Array.isArray(c.tags) ? c.tags : [];
    var inner = [
      el('span.histrow__line', [el('span.histrow__title', c.title || 'Konverzace')].concat(tags.map(function (t) { return el('span.histrow__tag', String(t)); }))),
      el('span.histrow__meta', when(c.updated_at || c.started_at, g) + ', ' + messages(c.count || 0))
    ];
    out.push(el('button.histrow' + (c.id === cur ? '.is-current' : ''), {
      type: 'button', 'aria-current': c.id === cur ? 'true' : null,
      onclick: function () { if (c.id === cur) go('main'); else resume(c.id); }
    }, inner));
  });
  fill($('histList'), out);
}

function resume(id) {
  go('main');
  fetch('/api/chat/sessions/' + encodeURIComponent(id)).then(function (r) {
    return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status); return d; });
  }).then(function (data) {
    dom.log.textContent = '';
    (data.messages || []).forEach(function (m) {
      /* A stored plugin frame (Kacey 2, §5.3 chatCard; the server's
         skeleton.historyCards — e.g. the web-search sources card): its card,
         if a running plugin draws that frame type. */
      if (m.role === 'card' && m.frame) replayChatCard(m.frame);
      else addMessage(m.role === 'user' ? 'user' : 'assistant', m.text);
    });
    reconnect(id);
  }, function (err) { showAlert(err.message); });
}

function fresh() {
  go('main');
  dom.log.textContent = '';
  reconnect(null);
}

export function initHistory() {
  if (EMBED) { $('histBtn').hidden = true; $('chatLinks').hidden = true; return; }
  $('newChat').addEventListener('click', fresh);
  $('histNew').addEventListener('click', fresh);
  $('histQuery').addEventListener('input', paint);
  $('histFind').insertBefore(icon('find', 16), $('histQuery'));
  onEnter('history', function () { $('histQuery').value = ''; load(); });
}
