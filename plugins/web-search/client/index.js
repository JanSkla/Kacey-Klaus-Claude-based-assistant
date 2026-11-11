/* =========================================================================
   web-search — client entry (Kacey 1: public/js/ui/websources.js, the `web`
   case of net/protocol.js and the `role: 'web'` branch of ui/history.js).

   Live:    k.on('web') collects the turn's lookups; the core client bus event
            'chat.turnEnd' { ok, aside } (protocol.js on `done` / `error`)
            draws ONE card under the answer (k.showChatCard), or drops them
            after an error or a side question (askAside: its answer is not in
            the transcript, so there is nothing to put the card under).
   History: the server's skeleton.historyCards (server/index.js
            ctx.history.cards) sends { role: 'card', frame: { type: 'web',
            frames } } per turn; the chatCard renderer draws it.
   A live single `web` frame has no `frames`, so the renderer returns null
   for it — no card per lookup.
   ========================================================================= */

import { dropWeb, flushWeb, noteWeb, turnOf, webCard } from './websources.js';

/* A plugin without views/blocks has no css hook: link view.css once
   (the same pattern as plugins/routine). */
function linkCss(k) {
  var href = new URL('view.css', location.origin + k.base).href;
  var links = document.querySelectorAll('link[data-plugin]');
  for (var i = 0; i < links.length; i++) if (links[i].href === href) return;
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute('data-plugin', k.id);
  document.head.appendChild(link);
  k.onDispose(function () { if (link.parentNode) link.parentNode.removeChild(link); });
}

export default function register(k) {
  linkCss(k);

  k.on('web', function (msg) {
    if (msg && Array.isArray(msg.frames)) return;   // a whole-turn card, not a live lookup
    noteWeb(msg);
  });

  k.events.on('chat.turnEnd', function (p) {
    p = p || {};
    if (p.ok === false || p.aside) { dropWeb(); return; }
    var frames = flushWeb();
    if (frames) k.showChatCard({ type: 'web', frames: frames });
  });

  k.onDispose(dropWeb);

  k.chatCard('web', function (frame) {
    if (!frame || !Array.isArray(frame.frames) || !frame.frames.length) return null;
    return webCard(turnOf(frame.frames));
  });
}
