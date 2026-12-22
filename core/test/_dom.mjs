// A page, enough of one, for browser modules that build DOM with core/el.js
// (public/js/sdk/ui.js and the plugins' blocks). No parser: innerHTML throws, so
// a test fails when a building block reaches for it.

class Node {
  constructor() { this.childNodes = []; this.parentNode = null; this.isConnected = false; }
  get firstChild() { return this.childNodes[0] || null; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) {
    for (const n of [...this.childNodes]) this.removeChild(n);
    if (v !== '' && v != null) this.appendChild(new Text(v));
  }
  appendChild(n) { return this.insertBefore(n, null); }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    if (i < 0) throw new Error('insertBefore: the reference is not a child');
    this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i < 0) throw new Error('removeChild: not a child');
    this.childNodes.splice(i, 1);
    n.parentNode = null;
    // As in a browser: a removed (or moved) node loses the focus.
    if (n.contains && n.contains(document.activeElement)) document.activeElement = document.body;
    return n;
  }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
}

class Text extends Node {
  constructor(s) { super(); this.nodeType = 3; this.data = String(s); }
}

const FORM = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'OPTION'];

class Element extends Node {
  constructor(tag) {
    super();
    this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = new Map(); this.on = {}; this.scrollTop = 0;
    const vars = {};
    this.style = { setProperty: (k, v) => { vars[k] = v; }, vars };
    const self = this;
    const get = () => (self.attrs.get('class') || '').split(' ').filter(Boolean);
    const set = (l) => self.attrs.set('class', l.join(' '));
    this.classList = {
      add: (...c) => set([...new Set([...get(), ...c])]),
      remove: (...c) => set(get().filter((x) => !c.includes(x))),
      contains: (c) => get().includes(c),
      toggle: (c, on) => { const want = on === undefined ? !get().includes(c) : on; want ? this.classList.add(c) : this.classList.remove(c); return want; },
    };
    if (FORM.includes(this.tagName)) { this.value = ''; }
  }
  get className() { return this.attrs.get('class') || ''; }
  get id() { return this.attrs.get('id') || ''; }
  set id(v) { this.attrs.set('id', String(v)); }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(v) { if (v) { this.attrs.set('disabled', ''); if (document.activeElement === this) document.activeElement = document.body; } else this.attrs.delete('disabled'); }
  set innerHTML(_v) { throw new Error('innerHTML is not for building blocks'); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  addEventListener(t, fn) { (this.on[t] ||= []).push(fn); }
  dispatch(t, ev = {}) {
    if (t === 'click' && this.disabled) return;
    const e = { type: t, target: this, preventDefault() { e.prevented = true; }, ...ev };
    for (const fn of this.on[t] || []) fn(e);
    return e;
  }
  click() { this.dispatch('click'); }
  focus() { if (!this.disabled) document.activeElement = this; }
  matches(sel) { return sel.split(',').some((s) => one(this, s.trim())); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    (function walk(n) { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } })(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  /** Markup, for comparing; attributes sorted. */
  get outerHTML() {
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const a = [...this.attrs].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    return `<${this.tagName.toLowerCase()}${a}>${this.childNodes.map((n) => (n.nodeType === 3 ? esc(n.data) : n.outerHTML)).join('')}</${this.tagName.toLowerCase()}>`;
  }
}

/* tag, .class, [attr], [attr="v"] — a compound, no combinators. */
function one(node, sel) {
  const parts = sel.match(/^[a-z0-9]+|\.[\w-]+|#[\w-]+|\[[^\]]+\]/gi) || [];
  return parts.every((p) => {
    if (p[0] === '.') return node.classList.contains(p.slice(1));
    if (p[0] === '#') return node.id === p.slice(1);
    if (p[0] === '[') { const [, k, , v] = p.match(/^\[([\w-]+)(="?([^"\]]*)"?)?\]$/); return v === undefined ? node.hasAttribute(k) : node.getAttribute(k) === v; }
    return node.tagName === p.toUpperCase();
  });
}

export const document = {
  createElement: (t) => new Element(t),
  createTextNode: (s) => new Text(s),
  activeElement: null,
  body: null,
};
document.body = new Element('body');
document.activeElement = document.body;

export function install() { globalThis.document = document; return document; }
