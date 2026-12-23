/* =========================================================================
   /js/sdk/ui.js — the UI building blocks, `k.ui.*` (SKELETON-API.md §5.5).

   DOM builders over core/el.js for the components of DESIGN.md §3: the same
   classes, no look of their own. Each takes one plain object of props and
   returns an element.

   Rules every builder follows:
     - text is set as text; a child is a node, a string, or an array of them
     - common props: class, id, data { k: v } -> data-k, tip -> title attribute
     - callbacks are on*; the stateful ones pass the new value first
     - `.update(patch)` on the element changes the given props in place and
       keeps the focus (every builder documented with "update")
     - a value change is drawn at once; when onChange returns a promise that
       rejects or resolves to false, the control goes back to what it was

   Pure: imports nothing but el.js and icons.js, so the catalogue (/ui-kit.html) and the
   tests run it without a session. toast / sheet / psheet / confirm /
   linePlayer join it on k.ui in core/plugins.js.
   ========================================================================= */

import { el, append } from '../core/el.js';

/** icon(name, size) -> <svg>; iconHtml(name, size) -> the same as markup. Names: core/icons.js. */
export { icon, iconHtml } from '../core/icons.js';

/* ---- helpers ------------------------------------------------------------ */

var FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]';

function isNode(x) { return !!(x && x.nodeType); }
function some(x) { return x != null && x !== false; }
/** A bare string (or number, node, array) is the shorthand for { [key]: it }. */
function props(p, key) {
  if (p == null) return {};
  if (typeof p !== 'object' || Array.isArray(p) || isNode(p)) { var o = {}; o[key] = p; return o; }
  return p;
}

function base(node, p) {
  if (p.class) String(p.class).split(/\s+/).forEach(function (c) { if (c) node.classList.add(c); });
  if (p.id) node.id = p.id;
  for (var key in p.data || {}) if (some(p.data[key])) node.setAttribute('data-' + key, String(p.data[key]));
  if (p.tip != null) node.setAttribute('title', p.tip);
  return node;
}

function kids(children) {
  var out = [];
  (function walk(c) {
    if (!some(c)) return;
    if (Array.isArray(c)) c.forEach(walk);
    else out.push(isNode(c) ? c : document.createTextNode(String(c)));
  })(children);
  return out;
}

/** Make `host` hold exactly `nodes`; the ones already in place are not moved. */
function sync(host, nodes) {
  Array.prototype.slice.call(host.childNodes).forEach(function (n) { if (nodes.indexOf(n) === -1) host.removeChild(n); });
  nodes.forEach(function (n, i) { if (host.childNodes[i] !== n) host.insertBefore(n, host.childNodes[i] || null); });
}

function sigOf(n) { return n.tagName + '|' + (n.getAttribute('aria-label') || n.textContent || ''); }
function focusables(root) { return Array.prototype.slice.call(root.querySelectorAll(FOCUSABLE)); }

/** Run fn (which redraws parts of `root`) and give the focus back to the same control. */
function keepFocus(root, fn) {
  var a = document.activeElement, spot = null;
  if (a && a !== root && root.contains(a)) {
    var row = a.closest('[data-key]');
    var scope = row && root.contains(row) ? row : root;
    var list = focusables(scope);
    spot = { key: scope === root ? null : row.getAttribute('data-key'), sig: sigOf(a), i: list.indexOf(a), n: list.length };
  }
  fn();
  if (!spot || document.activeElement === a) return;
  var to = root.contains(a) ? a : null;
  if (!to) {
    var where = spot.key == null ? root : Array.prototype.filter.call(root.querySelectorAll('[data-key]'),
      function (n) { return n.getAttribute('data-key') === spot.key; })[0];
    var now = where ? focusables(where) : [];
    to = now.filter(function (n) { return sigOf(n) === spot.sig; })[0] || (now.length === spot.n ? now[spot.i] : null);
  }
  if (to) to.focus({ preventScroll: true });
}

/** Draw `next`, tell onChange, and go back to `prev` when it fails. */
function commit(node, prev, next, paint, onChange) {
  paint(next);
  var r = onChange ? onChange(next, node) : null;
  if (!r || typeof r.then !== 'function') return null;
  return r.then(function (ok) { if (ok === false) paint(prev, next); },
    function (e) { console.error('[ui] onChange failed', e); paint(prev, next); });
}

function same(a, b) { return String(a) === String(b); }
function opt(o) { return o !== null && typeof o === 'object' ? o : { value: o, label: String(o) }; }
function pressed(on) { return on ? 'true' : 'false'; }

/* ---- buttons -------------------------------------------------------------- */

var KIND = {
  accent: '.btn--accent', outline: '.btn--outlineaccent', ghost: '.btn--ghostaccent', ok: '.btn--okfill',
  danger: '.btn--danger', dangerghost: '.btn--dangerghost', dangerfill: '.btn--dangerfill', fn: '.btn--fn'
};
var SIZE = { sm: '.btn--sm', lg: '.btn--lg' };
/* An address from data may not run code. */
var SAFE_HREF = /^(https?:|mailto:|tel:|[/#?.])/i;

/**
 * { label, kind, size: 'sm' | 'lg', block, onClick(ev), disabled, busy, pressed,
 *   submit, ariaLabel, href }. kind: accent (primary) · outline · ghost · ok ·
 * danger · dangerghost · dangerfill · fn (action list) · plain · link · muted (link).
 * href makes the link kinds an <a>. update({ label, disabled, busy, pressed }).
 */
export function button(p) {
  p = Object.assign({}, props(p, 'label'));
  var link = p.kind === 'link' || p.kind === 'muted' || p.href != null;
  var spec = link ? '.link.touch' + (p.kind === 'muted' ? '.link--muted' : '')
    : '.btn' + (SIZE[p.size] || '') + (KIND[p.kind] || '') + (p.block ? '.btn--block' : '');
  var node;
  if (p.href != null) {
    var href = String(p.href).trim(), out = /^https?:/i.test(href);
    node = el('a' + spec, { href: SAFE_HREF.test(href) ? href : null, target: out ? '_blank' : null, rel: out ? 'noopener noreferrer' : null });
  } else {
    node = el('button' + spec, { type: p.submit ? 'submit' : 'button' });
  }
  if (p.onClick) node.addEventListener('click', function (ev) { p.onClick(ev); });
  if (p.ariaLabel) node.setAttribute('aria-label', p.ariaLabel);
  base(node, p);
  function paint(patch) {
    if ('label' in patch) sync(node, kids(p.label));
    if ('disabled' in patch || 'busy' in patch) node.disabled = !!(p.disabled || p.busy);
    if (p.busy) node.setAttribute('aria-busy', 'true'); else node.removeAttribute('aria-busy');
    if (p.pressed != null) node.setAttribute('aria-pressed', pressed(p.pressed));
  }
  node.update = function (patch) { Object.assign(p, patch); paint(patch); return node; };
  paint(p);
  return node;
}

/** Buttons given as props or nodes; `defaults` fill in what the props leave out. */
function buttons(list, defaults) {
  return kids([].concat(list).filter(some).map(function (b) {
    return isNode(b) || typeof b !== 'object' ? b : button(Object.assign({}, defaults, b));
  }));
}

/** { items: [button props | node], size } — a wrapping row of buttons. */
export function actions(p) {
  p = props(p, 'items');
  return base(el('div.row', buttons(p.items || [], { size: p.size })), p);
}

/** Things under each other with a gap: { children } — in a sheet, a section, beside a list. */
export function stack(p) {
  p = props(p, 'children');
  return base(el('div.stack', [p.children]), p);
}

/* ---- texts and states ----------------------------------------------------- */

var TEXT = {
  body: 'p.srow__note', last: 'p.srow__last', muted: 'p.muted', small: 'p.muted-3', strong: 'p.strong', big: 'p.big', clock: 'p.clock', rule: 'p.rule'
};

/** { text, kind: muted | small | strong | big | clock | body | last | rule }. update({ text }). */
export function text(p) {
  p = Object.assign({}, props(p, 'text'));
  var node = base(el(TEXT[p.kind] || TEXT.muted), p);
  node.update = function (patch) { Object.assign(p, props(patch, 'text')); sync(node, kids(p.text)); return node; };
  return node.update({});
}

/**
 * Nothing to show. { text, inline } — one muted line; inline when the card's
 * body is padded already. With a title it is the big empty state of a view:
 * { title, text, actions, error }.
 */
export function empty(p) {
  p = props(p, 'text');
  if (p.title != null) {
    return base(el('div.galempty', [
      el('span.galempty__mark' + (p.error ? '.galempty__mark--err' : ''), { 'aria-hidden': 'true' }),
      el('h3', [p.title]),
      some(p.text) ? el('p', [p.text]) : null,
      p.actions ? el('div.row.center', buttons(p.actions)) : null
    ]), p);
  }
  return base(el(p.inline ? 'p.muted-3' : 'p.empty', p.text == null ? 'Nic tu není.' : p.text), p);
}

/** { text = 'Načítám…', inline } */
export function loading(p) {
  p = Object.assign({ text: 'Načítám…' }, props(p, 'text'));
  var node = empty({ text: p.text, inline: p.inline, class: p.class, id: p.id, data: p.data });
  node.setAttribute('role', 'status');
  return node;
}

/** It did not load: { text, inline, onRetry, retryLabel = 'Zkusit znovu' } */
export function error(p) {
  p = props(p, 'text');
  return base(el('div.row' + (p.inline ? '' : '.empty'), { role: 'alert' }, [
    el('p.muted-3', p.text || 'Nepodařilo se načíst.'),
    p.onRetry ? button({ label: p.retryLabel || 'Zkusit znovu', size: 'sm', onClick: function (ev) { p.onRetry(ev); } }) : null
  ]), p);
}

/* ---- card ------------------------------------------------------------------- */

/**
 * The panel. {
 *   title, titleMeta (a muted part of the title), meta (muted, on the right;
 *   a node is put in as it is), action (button props | node | array; a link
 *   unless `kind` says otherwise), head (instead of all of these),
 *   sub, body | children, pad, scroll, center, bodyClass, bare, foot (array of
 *   button props / nodes, or one node), footClass, fill, host }
 * pad: padding for text and controls (lists bring their own). scroll: the body
 * scrolls. bare: the body's nodes go straight into the card. fill: as high as
 * its cell. host: a block's mount point — the card is put into it, or built
 * from it when the shell's slot is a card itself.
 * update({ any of these }) redraws only the named parts.
 */
export function card(p) {
  p = Object.assign({}, p);
  var slot = p.host && p.host.classList.contains('card');
  var node = slot ? p.host : el('section.card');
  if (p.fill) node.classList.add('card--fill');
  base(node, p);

  var bodyEl = null;
  var parts = { head: null, sub: null, body: [], foot: null };
  var HEAD = ['title', 'titleMeta', 'meta', 'action', 'head'];

  function makeHead() {
    if (some(p.head)) return el('div.card__head', [p.head]);
    if (!HEAD.some(function (k) { return some(p[k]); })) return null;
    var textMeta = some(p.meta) && !isNode(p.meta);
    var acts = some(p.action) ? buttons(p.action, { kind: 'link' }) : [];
    if (acts[0] && !textMeta && acts[0].classList) acts[0].classList.add('push');
    return el('div.card__head', [
      el('h2.card__title', [p.title, some(p.titleMeta) ? el('span.card__meta', [p.titleMeta]) : null]),
      textMeta ? el('span.card__aside', [p.meta]) : p.meta,
      acts
    ]);
  }
  function makeBody() {
    var inner = kids(p.body !== undefined ? p.body : p.children);
    if (p.bare) return inner;
    if (!inner.length && p.body === undefined && p.children === undefined) return [];
    if (!bodyEl) {
      bodyEl = el('div.card__body' + (p.pad ? '.card__body--pad.stack' : '') + (p.scroll ? '.card__body--scroll' : '') + (p.center ? '.card__body--center' : ''));
      base(bodyEl, { class: p.bodyClass });
    }
    var top = bodyEl.scrollTop;
    sync(bodyEl, inner);
    if (top) bodyEl.scrollTop = top;
    return [bodyEl];
  }
  function makeFoot() {
    if (!some(p.foot)) return null;
    if (isNode(p.foot)) return p.foot;
    return base(el('div.card__foot.row', buttons(p.foot, { size: 'sm' })), { class: p.footClass });
  }
  function paint(patch) {
    if (HEAD.some(function (k) { return k in patch; })) parts.head = makeHead();
    if ('sub' in patch) parts.sub = some(p.sub) ? el('div.card__sub', [p.sub]) : null;
    if ('body' in patch || 'children' in patch) parts.body = makeBody();
    if ('foot' in patch) parts.foot = makeFoot();
    sync(node, [parts.head, parts.sub].concat(parts.body, parts.foot).filter(some));
  }
  node.update = function (patch) {
    Object.assign(p, patch);
    keepFocus(node, function () { paint(patch); });
    return node;
  };
  paint(p);
  if (p.host && !slot) sync(p.host, [node]);
  return node;
}

/* ---- sections, lists ---------------------------------------------------------- */

/** A titled group (settings, long cards): { title, meta, action, children }. */
export function section(p) {
  var row = some(p.meta) || some(p.action);
  var acts = some(p.action) ? buttons(p.action, { kind: 'link' }) : [];
  if (acts[0] && acts[0].classList) acts[0].classList.add('push');
  return base(el('div', [
    some(p.title) ? el('h3.subhead' + (row ? '.subhead--row' : ''), [
      p.title, row ? ' ' : null, some(p.meta) ? (isNode(p.meta) ? p.meta : el('span.subhead__meta', [p.meta])) : null, acts
    ]) : null,
    p.children
  ]), p);
}

/**
 * One line of a list: { title, time (small, above), meta (below), leading,
 * trailing (nodes, strings), now (the lit one), past, done, onClick(ev),
 * tip, key }. With leading / trailing the click is on the text only, so they
 * may hold their own buttons. Full width: put it in a body without `pad`.
 */
export function row(p) {
  p = props(p, 'title');
  var slots = some(p.leading) || some(p.trailing);
  var main = el((p.onClick ? 'button' : 'div') + '.rowbtn' + (p.onClick ? '' : '.rowbtn--static') +
    (p.color ? '.rowbtn--slot' : '') +
    (p.now ? '.is-now' : '') + (p.past ? '.is-past' : '') + (p.done ? '.is-done' : ''), {
    type: p.onClick ? 'button' : null, style: p.color ? '--slot:' + p.color : null, onclick: p.onClick ? function (ev) { p.onClick(ev); } : null
  }, [
    some(p.time) ? el('span.rowbtn__time', [p.time]) : null,
    el('span.rowbtn__title', [p.title]),
    some(p.meta) ? el('span.rowbtn__meta', [p.meta]) : null
  ]);
  var node = !slots ? main : el('div.listrow', [
    some(p.leading) ? el('span.listrow__lead', [p.leading]) : null,
    main,
    some(p.trailing) ? el('span.listrow__end', [p.trailing]) : null
  ]);
  if (p.key != null) node.setAttribute('data-key', String(p.key));
  return base(node, p);
}

/**
 * { items: [row props | node], row(item, i) -> node | row props, empty (text or
 *   node) }. Rows with a key (or an item id) keep the focus over
 * update({ items }).
 */
export function list(p) {
  p = Object.assign({}, props(p, 'items'));
  var node = base(el('div'), p);
  function draw() {
    var items = p.items || [];
    if (!items.length) return kids(isNode(p.empty) ? p.empty : empty(p.empty));
    return items.map(function (item, i) {
      var r = p.row ? p.row(item, i) : item;
      if (!isNode(r)) r = row(r);
      var key = item && item.key != null ? item.key : item && item.id;
      if (key != null && !r.hasAttribute('data-key')) r.setAttribute('data-key', String(key));
      return r;
    });
  }
  node.update = function (patch) {
    Object.assign(p, props(patch, 'items'));
    keepFocus(node, function () { sync(node, draw()); });
    return node;
  };
  sync(node, draw());
  return node;
}

/* ---- settings --------------------------------------------------------------- */

/**
 * One setting: { title, meta, state, tone: on | acc | planned, control (a
 * switch / select / seg / slider / stepper / input), wide }. The control gets
 * the title as its label when it has none. wide (by itself for a seg and a
 * slider): on a phone the control goes under the text.
 * update({ title, meta, state, tone }).
 */
export function setting(p) {
  p = Object.assign({}, p);
  var c = isNode(p.control) ? p.control : null;
  var target = c && (c.classList.contains('slider') ? c.firstChild : c);
  if (target && !target.hasAttribute('aria-label') && typeof p.title === 'string') target.setAttribute('aria-label', p.title);
  var name = el('b'), meta = el('em'), state = el('span.srow__state');
  var words = el('span.srow__text');
  var wide = p.wide != null ? p.wide : c && (c.classList.contains('seg') || c.classList.contains('slider'));
  var node = base(el('div.srow' + (wide ? '.srow--wide' : '')), p);
  node.update = function (patch) {
    Object.assign(p, patch);
    sync(name, kids(p.title));
    sync(meta, kids(p.meta));
    sync(words, some(p.meta) ? [name, meta] : [name]);
    sync(state, kids(p.state));
    ['on', 'acc', 'planned'].forEach(function (t) { state.classList.toggle('is-' + t, p.tone === t); });
    sync(node, [words].concat(some(p.state) ? [state] : [], kids(p.control)));
    return node;
  };
  if (p.live) state.setAttribute('aria-live', 'polite');
  return node.update({});
}

/**
 * { on, label, disabled, busy, onChange(on) }. While a promise from onChange
 * is pending it is busy. update({ on, disabled, busy }).
 */
function switchEl(p) {
  p = Object.assign({}, p);
  var node = base(el('button.switch', { type: 'button', role: 'switch', 'aria-label': p.label }, el('span.switch__knob')), p);
  function paint() {
    var had = document.activeElement === node;
    node.setAttribute('aria-checked', pressed(p.on));
    node.disabled = !!(p.disabled || p.busy);
    node.classList.toggle('is-busy', !!p.busy);
    return had;
  }
  node.update = function (patch) { Object.assign(p, patch); paint(); return node; };
  node.addEventListener('click', function () {
    if (p.disabled || p.busy) return;
    var had = document.activeElement === node;
    var done = commit(node, !!p.on, !p.on, function (v) { p.on = v; paint(); }, p.onChange);
    if (!done) return;
    node.update({ busy: true });
    done.then(function () {
      node.update({ busy: false });
      // A disabled button loses the focus; hand it back unless it went elsewhere.
      if (had && (!document.activeElement || document.activeElement === document.body)) node.focus({ preventScroll: true });
    });
  });
  paint();
  return node;
}
export { switchEl as switch };

/** A task's square: { on, label, onChange(on), disabled }. update({ on, disabled }). */
export function check(p) {
  p = Object.assign({}, p);
  var node = base(el('button.check', { type: 'button', 'aria-label': p.label }, '✓'), p);
  function paint() { node.setAttribute('aria-pressed', pressed(p.on)); node.disabled = !!p.disabled; }
  node.update = function (patch) { Object.assign(p, patch); paint(); return node; };
  node.addEventListener('click', function () {
    commit(node, !!p.on, !p.on, function (v) { p.on = v; paint(); }, p.onChange);
  });
  paint();
  return node;
}

/** Shared by seg and chips: buttons that keep their node while the option stays. */
function choice(node, p, spec, isOn, pick) {
  var made = [];
  function paint() {
    var old = made;
    made = (p.options || []).map(opt).map(function (o) {
      var b = old.filter(function (x) { return same(x.o.value, o.value); })[0];
      if (!b) {
        b = { btn: el(spec, { type: 'button', 'data-value': String(o.value) }) };
        b.btn.addEventListener('click', function () { pick(b.o.value); });
      }
      b.o = o;
      sync(b.btn, kids([o.color ? el('i.swatch', { style: 'background:' + o.color, 'aria-hidden': 'true' }) : null, o.label != null ? o.label : String(o.value), some(o.count) ? el('span.chip__count', ' ' + o.count) : null]));
      if (o.tip != null) b.btn.setAttribute('title', o.tip);
      b.btn.disabled = !!(p.disabled || o.disabled);
      b.btn.setAttribute('aria-pressed', pressed(isOn(o.value)));
      return b;
    });
    sync(node, made.map(function (b) { return b.btn; }));
  }
  node.update = function (patch) { Object.assign(p, patch); keepFocus(node, paint); return node; };
  paint();
  return node;
}

/**
 * One of a few: { options: [value | { value, label, tip, disabled }], value,
 * label, disabled, onChange(value) }. update({ value, options, disabled }).
 */
export function seg(p) {
  p = Object.assign({}, p);
  var node = base(el('span.seg.touch', { role: 'group', 'aria-label': p.label }), p);
  return choice(node, p, 'button.seg__opt', function (v) { return same(v, p.value); }, function (v) {
    if (same(v, p.value)) return;
    commit(node, p.value, v, function (x, only) {
      if (only === undefined || same(p.value, only)) node.update({ value: x });
    }, p.onChange);
  });
}

/**
 * Pills: { options (as seg, + count, color: a small square before the word), value (one, or an array with multi),
 * multi, kind: filter | tool, label, onChange(value) }. One of them: tapping
 * the lit one again clears it (null). update({ value, options, disabled }).
 */
export function chips(p) {
  p = Object.assign({}, p);
  var node = base(el('div.chips.touch', { role: 'group', 'aria-label': p.label }), p);
  function has(v) {
    return p.multi ? (p.value || []).some(function (x) { return same(x, v); }) : some(p.value) && same(p.value, v);
  }
  var spec = 'button.chip' + (p.kind === 'filter' ? '.chip--filter' : p.kind === 'tool' ? '.chip--tool' : '');
  return choice(node, p, spec, has, function (v) {
    var next = !p.multi ? (has(v) ? null : v)
      : has(v) ? p.value.filter(function (x) { return !same(x, v); }) : (p.value || []).concat([v]);
    commit(node, p.value, next, function (x, only) {
      if (only === undefined || p.value === only) node.update({ value: x });
    }, p.onChange);
  });
}

/**
 * − value +: { value, min, max, step = 1, label, disabled, format(v) -> text,
 * onChange(v) }. With onStep(-1 | 1) the caller does the arithmetic (times,
 * uneven steps) and says what to show as `text`. update({ value, text, disabled }).
 */
export function stepper(p) {
  p = Object.assign({ step: 1 }, p);
  var num = el('span.srow__value.num');
  function clamp(v) {
    if (p.min != null) v = Math.max(p.min, v);
    if (p.max != null) v = Math.min(p.max, v);
    return Number(v.toFixed(6));
  }
  function move(d) {
    // onStep(dir) leaves the arithmetic to the caller (times, own steps).
    if (p.onStep) { p.onStep(d); return; }
    var prev = Number(p.value) || 0, next = clamp(prev + d * p.step);
    if (next !== prev) commit(node, prev, next, function (v, only) { if (only === undefined || p.value === only) { p.value = v; paint(); } }, p.onChange);
  }
  var less = button({ label: '−', size: 'sm', ariaLabel: 'Méně', onClick: function () { move(-1); } });
  var more = button({ label: '+', size: 'sm', ariaLabel: 'Více', onClick: function () { move(1); } });
  var node = base(el('span.srow__step', { role: 'group', 'aria-label': p.label }, [less, num, more]), p);
  function paint() {
    num.textContent = p.text != null ? p.text : p.format ? p.format(p.value) : String(p.value);
    less.disabled = !!p.disabled || (p.min != null && Number(p.value) <= p.min);
    more.disabled = !!p.disabled || (p.max != null && Number(p.value) >= p.max);
  }
  node.update = function (patch) { Object.assign(p, patch); paint(); return node; };
  paint();
  return node;
}

/**
 * { value, min = 0, max = 100, step = 1, unit, format(v), label, disabled,
 *   onInput(v) while it moves, onChange(v) when let go }. update({ value, disabled }).
 */
export function slider(p) {
  p = Object.assign({ min: 0, max: 100, step: 1, value: 0 }, p);
  var input = el('input.vol.touch', { type: 'range', min: p.min, max: p.max, step: p.step, 'aria-label': p.label });
  var num = el('span.srow__value.num');
  var node = base(el('span.slider', [input, num]), p);
  function paint(v) {
    var words = p.format ? p.format(v) : v + (p.unit ? ' ' + p.unit : '');
    input.value = String(v);
    input.style.setProperty('--v', (p.max > p.min ? (v - p.min) / (p.max - p.min) * 100 : 0) + '%');
    input.setAttribute('aria-valuetext', words);
    input.disabled = !!p.disabled;
    num.textContent = words;
  }
  input.addEventListener('input', function () { paint(Number(input.value)); if (p.onInput) p.onInput(Number(input.value)); });
  input.addEventListener('change', function () {
    commit(node, p.value, Number(input.value), function (v, only) { if (only === undefined || p.value === only) { p.value = v; paint(v); } }, p.onChange);
  });
  node.update = function (patch) { Object.assign(p, patch); paint(Number(p.value)); return node; };
  paint(Number(p.value));
  return node;
}

/* ---- forms --------------------------------------------------------------------- */

/**
 * { value, options: [value | { value, label, disabled }], label, disabled,
 *   onChange(value) } — the value as given in options. update({ value, options, disabled }).
 */
export function select(p) {
  p = Object.assign({}, p);
  var node = base(el('select.select', { 'aria-label': p.label }), p);
  function paint(patch) {
    if ('options' in patch) {
      sync(node, (p.options || []).map(opt).map(function (o) {
        return el('option', { value: String(o.value), disabled: !!o.disabled }, o.label != null ? o.label : String(o.value));
      }));
    }
    node.value = String(p.value == null ? '' : p.value);
    node.disabled = !!p.disabled;
  }
  node.addEventListener('change', function () {
    var hit = (p.options || []).map(opt).filter(function (o) { return same(o.value, node.value); })[0];
    commit(node, p.value, hit ? hit.value : node.value, function (v, only) {
      if (only === undefined || p.value === only) { p.value = v; paint({}); }
    }, p.onChange);
  });
  node.update = function (patch) { Object.assign(p, patch); paint(patch); return node; };
  paint({ options: 1 });
  return node;
}

var INPUTS = ['text', 'number', 'date', 'time', 'search', 'email', 'url', 'tel', 'password'];

/**
 * { kind: text | number | date | time | search | … | area, value, placeholder,
 *   label, min, max, step, maxlength, rows (area), required, disabled,
 *   onInput(value), onChange(value), onEnter(value) }. A number arrives as a
 * number (null when empty). update({ value, disabled }) leaves what is being
 * typed alone when the value is the same.
 */
export function input(p) {
  p = Object.assign({}, p);
  var area = p.kind === 'area', number = p.kind === 'number';
  var attrs = {
    placeholder: p.placeholder, 'aria-label': p.label, maxlength: p.maxlength, required: !!p.required,
    min: p.min, max: p.max, step: p.step, rows: area ? p.rows || 4 : null, autocomplete: 'off',
    type: area ? null : INPUTS.indexOf(p.kind) === -1 ? 'text' : p.kind
  };
  var node = base(el(area ? 'textarea.input' : 'input.input' + (number ? '.input--num' : p.kind === 'date' || p.kind === 'time' ? '.input--when' : ''), attrs), p);
  function read() { return !number ? node.value : node.value === '' ? null : Number(node.value); }
  node.addEventListener('input', function () { if (p.onInput) p.onInput(read()); });
  node.addEventListener('change', function () { if (p.onChange) p.onChange(read()); });
  node.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !area && p.onEnter) { ev.preventDefault(); p.onEnter(read()); }
  });
  node.update = function (patch) {
    Object.assign(p, patch);
    var v = String(p.value == null ? '' : p.value);
    if ('value' in patch && node.value !== v) node.value = v;
    node.disabled = !!p.disabled;
    return node;
  };
  return node.update({ value: p.value });
}

var fieldSeq = 0;

/**
 * A captioned control: { label, hint, error, control (any of the above) } or,
 * without control, the props of `input`. update({ hint, error, + the input's }).
 */
export function field(p) {
  p = Object.assign({}, p);
  var control = isNode(p.control) ? p.control : input(Object.assign({}, p, { label: null, class: null, id: null, data: null, tip: null }));
  var target = control.classList.contains('slider') ? control.firstChild : control;
  var n = ++fieldSeq;
  var native = /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
  if (!target.id) target.id = 'uif-' + n;
  var cap = el((native ? 'label' : 'span') + '.field__cap', { id: 'uif-' + n + '-cap', for: native ? target.id : null }, p.label);
  if (!native) target.setAttribute('aria-labelledby', cap.id);
  var hint = el('span.muted-3', { id: 'uif-' + n + '-hint' });
  var err = el('span.field__err', { id: 'uif-' + n + '-err', role: 'alert' });
  var node = base(el('div.field'), p);
  node.control = control;
  function paint() {
    sync(hint, kids(p.hint));
    sync(err, kids(p.error));
    sync(node, [cap, control].concat(some(p.hint) ? [hint] : [], some(p.error) ? [err] : []));
    var by = [some(p.error) ? err.id : null, some(p.hint) ? hint.id : null].filter(Boolean).join(' ');
    if (by) target.setAttribute('aria-describedby', by); else target.removeAttribute('aria-describedby');
    if (some(p.error)) target.setAttribute('aria-invalid', 'true'); else target.removeAttribute('aria-invalid');
  }
  node.update = function (patch) {
    Object.assign(p, patch);
    paint();
    if (!isNode(p.control) && ('value' in patch || 'disabled' in patch)) control.update(patch);
    return node;
  };
  paint();
  return node;
}

/**
 * One line and its button: { placeholder, label, button = 'Přidat', kind,
 * maxlength, onAdd(text) }. Enter adds; the text stays when onAdd returns
 * false (or a promise of it).
 */
export function quickAdd(p) {
  p = p || {};
  var box = input({ placeholder: p.placeholder, label: p.label || p.placeholder, maxlength: p.maxlength, class: p.inputClass });
  var form = base(el('form.row', { onsubmit: function (ev) {
    ev.preventDefault();
    var v = box.value.trim();
    if (!v) { box.focus(); return; }
    Promise.resolve(p.onAdd ? p.onAdd(v) : null).then(function (ok) {
      if (ok !== false && box.value.trim() === v) box.value = '';
    }, function (e) { console.error('[ui] onAdd failed', e); });
  } }, [box, button({ label: p.button || 'Přidat', kind: p.kind, submit: true })]), p);
  form.input = box;
  return form;
}

/* ---- data ------------------------------------------------------------------------- */

/**
 * Label — value lines: { rows: [{ label, value, tone: ok | warn | bad } |
 * [label, value, tone]] }. update({ rows }).
 */
export function readout(p) {
  p = Object.assign({}, props(p, 'rows'));
  var node = base(el('dl.readout'), p);
  function draw() {
    return (p.rows || []).filter(Boolean).map(function (r) {
      if (Array.isArray(r)) r = { label: r[0], value: r[1], tone: r[2] };
      var dd = el('dd', [r.value]);
      if (r.tone === 'ok' || r.tone === 'warn' || r.tone === 'bad') dd.setAttribute('data-' + r.tone, '');
      return el('div.readout__row', [el('dt', [r.label]), dd]);
    });
  }
  node.update = function (patch) {
    Object.assign(p, props(patch, 'rows'));
    keepFocus(node, function () { sync(node, draw()); });
    return node;
  };
  sync(node, draw());
  return node;
}

/** Big numbers side by side: { items: [{ label, value, meta, tone: ok | bad }] }. update({ items }). */
export function stats(p) {
  p = Object.assign({}, props(p, 'items'));
  var node = base(el('div.tiles'), p);
  node.update = function (patch) {
    Object.assign(p, props(patch, 'items'));
    sync(node, (p.items || []).map(function (s) {
      return el('div.tile', [el('b', [s.label]), el('strong.num', [s.value]),
        some(s.meta) ? el('em' + (s.tone === 'ok' ? '.is-ok' : s.tone === 'bad' ? '.is-err' : ''), [s.meta]) : null]);
    }));
    return node;
  };
  return node.update({});
}

/** Progress: { value, max = 100, label, grow (inside a row), boxes (a square for each of `max`, at most 24) }. update({ value, max }). */
export function bar(p) {
  p = Object.assign({ max: 100, value: 0 }, props(p, 'value'));
  var fill = el('span.bar__fill');
  var node = base(el('span.bar' + (p.grow ? '.bar--grow' : '') + (p.boxes ? '.bar--boxes' : ''), { role: 'progressbar', 'aria-label': p.label, 'aria-valuemin': 0 }, fill), p);
  node.update = function (patch) {
    Object.assign(p, props(patch, 'value'));
    var part = p.max > 0 ? Math.max(0, Math.min(1, Number(p.value) / p.max || 0)) : 0;
    if (p.boxes) {
      var n = Math.min(24, Math.max(0, Math.round(p.max))), on = Math.round(part * n), squares = [];
      for (var i = 0; i < n; i++) squares.push(el(i < on ? 'i.is-on' : 'i'));
      sync(node, squares);
    } else fill.style.width = Math.round(part * 1000) / 10 + '%';
    node.setAttribute('aria-valuemax', String(p.max));
    node.setAttribute('aria-valuenow', String(part * p.max));
    return node;
  };
  return node.update({});
}

/**
 * The panel in the main colour: one big number and what it counts. { number,
 * title, text, value, max (squares, `value` of them full), sky (px of the sun or
 * the moon in the corner), children, actions, label }. update(patch).
 */
export function panel(p) {
  p = Object.assign({}, p);
  var node = base(el('section.panel', { 'aria-label': p.label || (typeof p.title === 'string' ? p.title : null) }), p);
  var art = p.sky ? sky({ size: p.sky }) : null;
  node.update = function (patch) {
    Object.assign(p, patch || {});
    sync(node, [
      art,
      some(p.number) ? el('span.panel__n', [p.number]) : null,
      el('div.panel__text', [
        some(p.title) ? el('b', [p.title]) : null,
        some(p.text) ? el('span', [p.text]) : null,
        p.max ? bar({ value: p.value, max: p.max, boxes: true, label: typeof p.title === 'string' ? p.title : null }) : null
      ])
    ].concat(kids(p.children), p.actions ? [el('div.row', buttons(p.actions))] : []).filter(Boolean));
    return node;
  };
  return node.update();
}

/* ---- the chat ----------------------------------------------------------------------- */

/**
 * What a k.chatCard renderer returns: { kicker (say it in capitals), title,
 * text, image: { src, alt } | thumb (node), thumbLabel, thumbClass, onOpen(ev)
 * (the picture is a button), chips: [text], children, actions }.
 */
export function chatCard(p) {
  var pic = p.thumb || (p.image && p.image.src ? el('img', { src: p.image.src, alt: p.image.alt || '' }) : null);
  var thumb = pic ? base(el((p.onOpen ? 'button' : 'div') + '.gchat__thumb', {
    type: p.onOpen ? 'button' : null, 'aria-label': p.onOpen ? p.thumbLabel || 'Otevřít' : null,
    onclick: p.onOpen ? function (ev) { p.onOpen(ev); } : null
  }, pic), { class: p.thumbClass }) : null;
  return base(el('div.gchat', [
    some(p.kicker) ? el('p.gchat__kicker', [p.kicker]) : null,
    el('div.gchat__main', [thumb, el('div.gchat__body', [
      some(p.title) ? el('p.gchat__title', [p.title]) : null,
      some(p.text) ? el('p.gchat__caption', [p.text]) : null,
      p.chips ? el('div.chips', p.chips.map(function (c) { return el('span.chip', [c]); })) : null,
      p.children,
      p.actions ? el('div.row', buttons(p.actions, { size: 'sm' })) : null
    ])])
  ]), p);
}

/* ---- pictures ---------------------------------------------------------------------------- */

var SVG = 'http://www.w3.org/2000/svg';
function skyPart(id) {
  var svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('viewBox', '0 0 56 56');
  svg.setAttribute('class', 'sky__' + id);
  use.setAttribute('href', '/icons/sky.svg#' + id);
  svg.appendChild(use);
  return svg;
}

/**
 * The pixel sky: the sun by day, the moon in the evening (the look decides, styles.css).
 * { size } px, 196 when left out; it only decorates, so it is hidden from readers.
 */
export function sky(p) {
  p = p || {};
  return base(el('span.sky', { 'aria-hidden': 'true', style: p.size ? '--sky:' + p.size + 'px' : null }, [skyPart('sun'), skyPart('moon')]), p);
}

/** The listening wave: white pixels that move while the microphone is on. */
export function wave(p) {
  var bars = [4, 8, 16, 24, 12, 20, 8, 4, 12, 16, 24, 16, 8, 4, 12, 8, 4];
  return base(el('span.wave', { 'aria-hidden': 'true' }, bars.map(function (h, i) {
    return el('i', { style: 'height:' + h + 'px;animation-delay:' + (i % 5) * 120 + 'ms' });
  })), p || {});
}

/* ---- a block as data -------------------------------------------------------------------- */

var TYPES = {
  button: button, actions: actions, stack: stack, text: text, empty: empty, loading: loading, error: error, card: card,
  section: section, row: row, list: list, setting: setting, switch: switchEl, check: check, seg: seg,
  chips: chips, stepper: stepper, slider: slider, select: select, input: input, field: field,
  quickAdd: quickAdd, readout: readout, stats: stats, bar: bar, panel: panel, chatCard: chatCard, sky: sky, wave: wave
};

/**
 * render({ type, ...props, children }, { on: { name: fn } }) — the same builders
 * from data (JSON). A prop that is an object with a `type` is a building block
 * too. A callback is the name of a function in `on`; it gets what the builder
 * passes, or the object's own `arg` when it has one. An unknown type or handler
 * shows (or logs) itself and leaves the rest alone.
 */
export function render(spec, opts) {
  var on = (opts && opts.on) || {};
  function handler(name, owner) {
    return function (value, node) {
      var fn = Object.prototype.hasOwnProperty.call(on, name) ? on[name] : null;
      if (typeof fn !== 'function') { console.warn('[ui] render: no handler "' + name + '"'); return undefined; }
      return fn('arg' in owner ? owner.arg : value, node);
    };
  }
  function walk(x) {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object' || isNode(x)) return x;
    var out = {};
    Object.keys(x).forEach(function (key) {
      if (key === 'type' && typeof x.type === 'string') return;
      if (key === 'arg' || key === 'data') out[key] = x[key];
      else out[key] = /^on[A-Z]/.test(key) && typeof x[key] === 'string' ? handler(x[key], x) : walk(x[key]);
    });
    if (typeof x.type !== 'string') return out;
    if (!Object.prototype.hasOwnProperty.call(TYPES, x.type)) return el('p.muted-3', 'Neznámý prvek „' + x.type + '“');
    return TYPES[x.type](out);
  }
  var made = walk(spec);
  return Array.isArray(made) ? append(el('div'), made) : isNode(made) ? made : append(el('div'), made && typeof made === 'object' ? null : made);
}
