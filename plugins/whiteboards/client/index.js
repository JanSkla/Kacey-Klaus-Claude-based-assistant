/* =========================================================================
   whiteboards — client entry (Kacey 1: public/js/views/whiteboard.js,
   public/js/views/boards.js, the boards + board sections of index.html, the
   whiteboard rules of styles.css, the `whiteboard` case of net/protocol.js and
   state.pageBoard sent as user_message.board).

   - view boards (Whiteboardy — the gallery; nav order 45, the board count as
     its badge) and view board (one board over the whole window, no nav entry);
   - the `whiteboard` frame keeps an open board and the gallery current, and
     `open` (Kacey's app_whiteboard_manage) opens a board on this page;
   - chat card for the `whiteboard` frame's edited_chat (Kacey changed a board);
   - turn context: the board on screen { id, view, selected } — what "tady",
     "na plochu" and "tohle" mean (server: turn.uiContext.whiteboards);
   - block recent (Whiteboardy) for the layout mesh;
   - client service whiteboards.v1: { open(id), create(), current() }.
   ========================================================================= */

import { el, ui, go } from '/js/sdk/kit.js';
import {
  initWhiteboard, disposeWhiteboard, enter as enterBoard, leave as leaveBoard, onFrame as boardFrame,
  openBoard, newBoard, currentBoardId, turnContextData
} from './whiteboard.js';
import {
  initBoards, disposeBoards, load as loadBoards, onFrame as listFrame, renderChatCard, boardDrawing,
  onListChange, snapshot, whiteboardu, when
} from './boards.js';

export default async function register(k) {
  var list = k.view({
    id: 'boards', template: './boards.html', css: './view.css', className: 'view--wide',
    enter: function () { loadBoards(); }
  });
  var one = k.view({
    id: 'board', template: './board.html', css: './view.css', className: 'view--board',
    enter: function () { enterBoard(); },
    leave: function () { leaveBoard(); }
  });

  k.on('whiteboard', function (msg) { boardFrame(msg); listFrame(msg); });
  k.chatCard('whiteboard', renderChatCard);
  k.turnContext(function () { return turnContextData() || undefined; });

  k.provide('whiteboards.v1', {
    open: openBoard,
    create: newBoard,
    current: currentBoardId
  });

  /* ---- block whiteboards.recent --------------------------------------- */
  var hosts = new Set();

  function renderBlock(host) {
    var s = snapshot();
    var top = s.boards.slice(0, 4);
    var body;
    if (top.length) {
      body = el('div.wb-recent__list', top.map(function (b) {
        return el('button.wb-recent__tile', {
          type: 'button', title: b.name,
          onclick: function () { openBoard(b.id); }
        }, [
          el('span.wbtile__frame', boardDrawing(b.preview)),
          el('span.wb-recent__name', b.name)
        ]);
      }));
    } else {
      body = ui.empty({ inline: true, text: s.failed ? 'Whiteboardy se nepodařilo načíst.'
        : s.loaded ? 'Zatím žádný whiteboard.' : 'Načítám…' });
    }
    ui.card({
      host: host, class: 'wb-recent', data: { plugin: 'whiteboards' }, title: 'Whiteboardy',
      meta: el('span.muted.push', s.boards.length ? whiteboardu(s.boards.length) + ' · ' + when(s.boards[0].updated_at) : ''),
      pad: true, body: body,
      foot: [
        { label: 'Nový whiteboard', kind: 'accent', onClick: function () { newBoard(); } },
        { label: 'Všechny', onClick: function () { go('boards'); } }
      ]
    });
  }

  k.block({
    id: 'recent',
    css: './view.css',
    mount: function (host) { hosts.add(host); renderBlock(host); },
    unmount: function (host) { hosts.delete(host); }
  });
  onListChange(function () { if (k.alive()) hosts.forEach(renderBlock); });

  if (one && one.mounted) await one.mounted;
  if (list && list.mounted) await list.mounted;
  if (!k.alive()) return;
  initWhiteboard(k);
  initBoards(k);

  k.onDispose(function () {
    disposeWhiteboard();
    disposeBoards();
    hosts.clear();
  });
}
