/* =========================================================================
   stickies — client entry (Kacey 1: public/js/ui/stickies.js, the
   #stickyAll / #stickyBtn header markup of index.html, the Lístečky rules of
   styles.css, the `stickies` case of net/protocol.js, initStickies() in app.js).

   - header chip `buttons`: the bin (Smazat všechny lístečky + its question)
     and the note button (Nový lísteček); desktop only (.desk-only);
   - overlay `notes`: the notes layer in the skeleton's #overlayLayer;
   - the `stickies` frame (Kacey, another desktop) reloads the notes; the
     page's own changes are skipped by `origin`.
   ========================================================================= */

import { initStickies, disposeStickies, onFrame } from './stickies.js';

export default function register(k) {
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = k.base + 'view.css';
  link.setAttribute('data-plugin', k.id);
  document.head.appendChild(link);
  k.onDispose(function () { if (link.parentNode) link.parentNode.removeChild(link); });

  var chipEl = null;
  k.headerChip({ id: 'buttons', order: 50, mount: function (node) { chipEl = node; } });
  k.overlay({
    id: 'notes',
    mount: function (layerHost) { if (chipEl) initStickies(chipEl, layerHost, k.alive); },
    unmount: function () { disposeStickies(); }
  });
  k.on('stickies', onFrame);
}
