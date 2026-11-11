/* =========================================================================
   Where an answer from the web came from.
   (Kacey 1: public/js/ui/websources.js, KC 1.0.23.)

   Kacey never reads an address aloud, so the sources of a turn that went to
   the web are shown here instead: one quiet card under her answer, with the
   pages she read first and the search hits after. The `web` frames arrive
   while she is still working (server/index.js); the card is drawn once the
   turn is done, so it lands under the answer, not between the preamble and
   the answer. A conversation reopened from the history brings the same
   frames back as one `{ type: 'web', frames }` chat card (client/index.js).

   Every address is a plain link to a new tab. Titles and hosts go in as
   text — they come from the open web. The merging lives in shared/websrc.js.
   ========================================================================= */

import { el, toast } from '/js/sdk/kit.js';
import { newTurn, addFrame, summary, metaOf } from '../shared/websrc.js';

var SHOWN = 3;            // the rest behind "Další zdroje"

var pending = null;       // the `web` frames of the turn in progress

/** One `web` frame from the server. */
export function noteWeb(msg) {
  if (!msg || typeof msg !== 'object') return;
  (pending || (pending = [])).push(msg);
}

/** A turn that ended in an error (or a side question) leaves nothing behind. */
export function dropWeb() { pending = null; }

/* Offline, a new tab would only show the browser's own error page. */
function follow(ev) {
  if (navigator.onLine !== false) return;
  ev.preventDefault();
  toast('Jsi offline — stránka se otevře, až se připojíš.');
}

function row(s) {
  return el('li', el('a.webchat__src' + (s.read && !s.ok ? '.is-failed' : ''),
    { href: s.url, target: '_blank', rel: 'noopener noreferrer', title: s.url, onclick: follow }, [
      el('span.webchat__title', s.title),
      el('span.webchat__host', metaOf(s))
    ]));
}

/** The `.webchat` card for one collected turn (no `li` around it). */
export function webCard(t) {
  var sum = summary(t);
  var list = sum.sources;
  var rows = el('ul.webchat__list', list.slice(0, SHOWN).map(row));
  var more = list.length > SHOWN
    ? el('button.link.webchat__more', {
        type: 'button',
        onclick: function (ev) {
          list.slice(SHOWN).forEach(function (s) { rows.appendChild(row(s)); });
          ev.currentTarget.remove();
        }
      }, 'Další zdroje (' + (list.length - SHOWN) + ')')
    : null;

  return el('div.webchat' + (sum.failed ? '.is-err' : ''), [
    el('p.webchat__kicker', sum.kicker),
    list.length ? rows : el('p.webchat__empty', sum.empty),
    more
  ]);
}

/** A collector filled with the frames of one turn (history card). */
export function turnOf(frames) {
  var t = newTurn();
  (Array.isArray(frames) ? frames : []).forEach(function (f) { addFrame(t, f); });
  return t;
}

/**
 * The turn is done: the frames it collected (for one `{ type: 'web', frames }`
 * card, client/index.js k.showChatCard), or null when it did not go to the web.
 */
export function flushWeb() {
  var frames = pending;
  pending = null;
  return frames && frames.length ? frames : null;
}
