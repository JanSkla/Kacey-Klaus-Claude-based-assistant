/* =========================================================================
   The morning checklist editor — one component, two places.

   Nastavení → Ranní checklist: the default list for the coming mornings,
   one-offs marked "jen zítra". The morning screen's "Upravit" (a window):
   today's list, one-offs marked "jen dnes", and an add row that picks how
   long a new item lasts.

   A line is the item's words (they can be rewritten in place), Výš, Níž
   (also Alt+↑/↓) and Odebrat. The component only draws and reports; what an
   edit means (which list it changes, what it saves) belongs to the caller:
     items     [{ key, label, once?, note? }]
     onRename(key, label) · onRemove(key) · onMove(key, toIndex) · onAdd(label, once)
   Labels are committed on change (blur or Enter); an emptied label snaps back.
   ========================================================================= */

import { el, fill, ui, checklist } from '/js/sdk/kit.js';

var MAX_LABEL = checklist.MAX_LABEL;

/** Draws the rows of `items` into `host`. opts.badge: the word for a one-off. */
export function renderRows(host, items, opts) {
  var fixed = items.filter(function (i) { return !i.once; }).length;   // one-offs come after, and stay there

  fill(host, items.map(function (item, index) {
    var input = el('input.checkedit__input', { type: 'text', value: item.label, maxlength: String(MAX_LABEL), 'aria-label': 'Položka ' + (index + 1) });
    input.addEventListener('change', function () {
      var v = input.value.trim();
      if (!v) { input.value = item.label; return; }
      if (v !== item.label) opts.onRename(item.key, v);
    });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); return; }
      if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && !item.once) {
        ev.preventDefault();
        var to = index + (ev.key === 'ArrowUp' ? -1 : 1);
        if (to >= 0 && to < fixed) opts.onMove(item.key, to);
      }
    });
    function move(dir, label) {
      var to = index + dir;
      return el('button.linkbtn', {
        type: 'button', 'aria-label': label + ': ' + item.label, disabled: item.once || to < 0 || to >= fixed,
        onclick: function () { opts.onMove(item.key, to); }
      }, label);
    }
    return el('div.checkedit__row', { 'data-key': item.key }, [
      input,
      item.once ? el('span.muted-3', { title: item.note || '' }, opts.badge || 'jen zítra') : null,
      move(-1, 'Výš'), move(1, 'Níž'),
      el('button.linkbtn.linkbtn--danger', { type: 'button', 'aria-label': 'Odebrat: ' + item.label, onclick: function () { opts.onRemove(item.key); } }, 'Odebrat')
    ]);
  }));
}

/**
 * The add row: a field, how long it lasts (opts.once: the word for the one
 * morning; without it every item is for good), Přidat, and opts.extra beside it.
 */
export function addRow(opts) {
  var once = false;
  var field = ui.field({ label: 'Nová položka', maxlength: MAX_LABEL, onEnter: add });
  var seg = opts.once ? ui.seg({ label: 'Platnost', value: 'always', options: [{ value: 'always', label: 'Vždy' }, { value: 'once', label: opts.once }],
    onChange: function (v) { once = v === 'once'; } }) : null;
  function add() {
    var v = field.control.value.trim();
    if (v) opts.onAdd(v, once);
    field.control.value = '';
    field.control.focus();
  }
  return el('div.checkedit__add', [field, seg, el('div.row', [ui.button({ label: 'Přidat', onClick: add }), opts.extra || null])]);
}
