/* =========================================================================
   gallery — client entry (Kacey 1: public/js/views/gallery.js, the gallery
   section and the #galSheet / #galCamera sheets of index.html, the gallery
   rules of styles.css, the `gallery` case of net/protocol.js).

   - view gallery (Galerie — grid, search by meaning, tag chips, upload, camera,
     drag-and-drop; nav order 40 with the photo count as its badge);
   - the photo sheet and the camera sheet (sheets.html), appended to <body>
     so a photo opens from the chat on any view;
   - chat card for the `gallery` frame: a photo Kacey saved, or the photos her
     search found;
   - the `gallery` frame keeps an open grid current (added / ready / failed /
     removed);
   - block recent (Nejnovější fotky) for the layout mesh;
   - client service gallery.v1 for other plugin UIs / the shell:
     { open(id), search(q, tag), upload(files), shoot(), snapshot() }.
   ========================================================================= */

import { el, fill, go } from '/js/sdk/kit.js';
import {
  initGallery, disposeGallery, load, onFrame, renderChatCard, openPhoto, openFromChat, showSearch,
  uploadFiles, shoot, pickFiles, snapshot, onListChange, fotek, dayLabel
} from './gallery.js';

export default async function register(k) {
  var view = k.view({
    id: 'gallery', template: './view.html', css: './view.css', className: 'view--wide',
    enter: function () { load(); }
  });

  k.chatCard('gallery', renderChatCard);
  k.on('gallery', onFrame);

  k.provide('gallery.v1', {
    open: function (id) { openFromChat({ id: id }); },
    search: showSearch,
    upload: uploadFiles,
    shoot: shoot,
    snapshot: snapshot
  });

  /* ---- block gallery.recent ------------------------------------------- */
  var hosts = new Set();

  function renderBlock(host) {
    var s = snapshot();
    var list = s.photos.slice(0, 6);
    var body;
    if (list.length) {
      body = el('div.gallery-recent__strip', list.map(function (p) {
        return el('button.gchat__hit', {
          type: 'button', title: p.title || 'Fotka',
          onclick: function () { openFromChat(p); }
        }, [
          el('img', { src: p.thumb_url, alt: p.title || '', loading: 'lazy' }),
          el('span', p.status === 'ready' ? p.title : p.status === 'failed' ? 'Bez popisu' : 'Popisuji…')
        ]);
      }));
    } else {
      body = el('p.muted-3.gallery-recent__empty', !s.loaded && s.stale ? 'Galerii se nepodařilo načíst.'
        : s.loaded ? 'Galerie je zatím prázdná.' : 'Načítám…');
    }
    var newest = list[0];
    fill(host, el('section.card.gallery-recent', { 'data-plugin': 'gallery' }, [
      el('div.card__head', [
        el('h2.card__title', 'Galerie'),
        el('span.muted.push', s.total ? fotek(s.total) + (newest ? ' · ' + dayLabel(newest.taken_at || newest.created_at) : '') : '')
      ]),
      el('div.gallery-recent__body', [body]),
      el('div.card__foot.row', [
        el('button.btn.btn--accent.btn--sm', { type: 'button', onclick: shoot }, 'Vyfotit'),
        el('button.btn.btn--sm', { type: 'button', onclick: function () { go('gallery'); } }, 'Galerie')
      ])
    ]));
  }

  k.block({
    id: 'recent',
    css: './view.css',
    mount: function (host) { hosts.add(host); renderBlock(host); },
    unmount: function (host) { hosts.delete(host); }
  });
  onListChange(function () { if (k.alive()) hosts.forEach(renderBlock); });

  /* The sheets: the plugin's own template, appended to <body> like any modal. */
  var holder = document.createElement('div');
  try {
    var res = await fetch(k.base + 'sheets.html', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    holder.innerHTML = await res.text();             // the plugin's own template, not user text
  } catch (e) {
    console.error('[plugin gallery] sheets.html', e);
  }
  var sheets = [];
  ['galSheet', 'galCamera'].forEach(function (id) {
    // A stale copy (a reload of this plugin on the same page) goes first: ids must stay unique.
    var old = document.getElementById(id);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var node = holder.querySelector('#' + id);
    if (node) { node.setAttribute('data-plugin', k.id); document.body.appendChild(node); sheets.push(node); }
  });

  if (view && view.mounted) await view.mounted;
  if (!k.alive()) return;
  initGallery(k);

  k.onDispose(function () {
    disposeGallery();
    hosts.clear();
    sheets.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
  });
}

/* For the shell's tests and the debug surface. */
export { openPhoto, pickFiles };
