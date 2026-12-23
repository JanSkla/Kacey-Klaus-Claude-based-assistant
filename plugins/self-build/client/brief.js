/* =========================================================================
   self-build — the brief in a window, for both lanes (builds.js, upgrade.js):
   what Kacey is going to do, what it touches, her questions with the usual
   answers already chosen, and room for a word more. Closing the window decides
   nothing: the brief waits in the header chip and opens again with what was
   chosen and typed.
   ========================================================================= */

import { el, fill, openModal, ui } from '/js/sdk/kit.js';

var kept = {};          // job id -> { ans: [[n]], note }
var win = null;         // { id, close }

export function platforms(list) {
  return (list || []).map(function (p) { return p === 'telefon' ? 'telefon' : 'počítač'; })
    .join(', ').replace(/^./, function (c) { return c.toUpperCase(); });
}

export function closeBrief(id) {
  if (!win || (id && win.id !== id)) return;
  var w = win;
  win = null;
  w.close();
}

/**
 * job: { id, title, request, bullets, questions: [{ title, options, multi, def }] }
 * o: { title, facts: [[label, value]], note, go: label, start({ answers, note }), edit(), cancel() }
 */
export function openBrief(job, o) {
  if (win && win.id === job.id) return;
  closeBrief();
  var st = kept[job.id] = kept[job.id] || { ans: job.questions.map(function (q) { return q.def.slice(); }), note: job.note || '' };
  var mine = win = { id: job.id, close: null };
  var modal = openModal({
    title: o.title, wide: true,
    onClose: function () { if (win === mine) win = null; },
    mount: function (body) {
      fill(body, [
        el('b.brief-title', job.title),
        el('p.muted-3', '„' + job.request + '“'),
        el('h3.sideh', 'Co udělám'),
        el('ul.brief-list', job.bullets.map(function (x) { return el('li', x); })),
        ui.readout({ class: 'brief-facts', rows: o.facts })
      ].concat(job.questions.map(function (q, i) { return question(q, i, st); }), [
        ui.field({ label: 'Něco dalšího k zadání', control: ui.input({ value: st.note, maxlength: 2000, onInput: function (v) { st.note = v; } }) }),
        el('p.muted-3', o.note)
      ]));
    },
    actions: [
      { label: o.go, kind: 'accent', run: function () { o.start({ answers: st.ans, note: st.note }); } },
      { label: 'Upravit zadání', run: o.edit },
      { label: 'Zrušit', kind: 'dangerghost', run: o.cancel }
    ]
  });
  mine.close = modal.close;
  modal.el.querySelector('.btn--accent').focus({ preventScroll: true });
}

/* One question: at least one answer always stays chosen. */
function question(q, i, st) {
  var box = el('div.chips.touch', { role: 'group', 'aria-label': q.title }, q.options.map(function (label, n) {
    return el('button.chip', { type: 'button', onclick: function () {
      var cur = st.ans[i], at = cur.indexOf(n);
      if (!q.multi) st.ans[i] = [n];
      else if (at === -1) cur.push(n);
      else if (cur.length > 1) cur.splice(at, 1);
      paint();
    } }, label);
  }));
  function paint() {
    [].forEach.call(box.children, function (b, n) { b.setAttribute('aria-pressed', String(st.ans[i].indexOf(n) !== -1)); });
  }
  paint();
  return el('div.brief-q', [el('h3.sideh', [q.title, q.multi ? el('span.muted-3', 'můžeš vybrat víc') : null]), box]);
}
