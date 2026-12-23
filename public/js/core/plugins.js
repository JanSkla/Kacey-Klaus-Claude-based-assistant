/* =========================================================================
   The client plugin registry and loader (Kacey 2, SKELETON-API.md §5).

   loadPlugins() asks the server which plugins are enabled and running
   (GET /api/plugins/client), imports each one's client/index.js and calls its
   `register(k)` in dependency order. Everything a plugin puts on screen goes
   through `k` and lands in `registry`, which the shell reads:

     views          Map  viewId      -> { plugin, id, def, meta, section, mounted }
     blocks         Map  '<p>.<id>'  -> { plugin, id, blockId, title, meta, mount(el, opts), unmount(el) }
     headerChips    []               { plugin, id, order, el }
     chatCards      Map  frameType   -> { plugin, render(frame) }
     overlays       []               { plugin, id, el }
     takeovers      Map  '<p>.<id>'  -> { plugin, id, priority, roles, el, mounted }
     settingsGroups Map  '<p>.<id>'  -> { plugin, id, title, mount(el), unmount(el) }
     plugins        Map  pluginKey   -> { id, info, manifest, k, alive, status, error }

   A plugin key is its id, or '<id>@candidate' for a self-build candidate
   loaded next to the live plugin (its views are routed as '<view>@candidate').

   Every call into plugin code is wrapped: an exception is logged with the
   plugin's id and the rest of the app carries on. A plugin that goes away
   (disabled on this or another device: the server's plugin.enabled /
   plugin.disabled events) is disposed: its sections, chips, overlays and
   takeovers leave the DOM and its handlers go quiet.

   The shell changes are announced on the client bus as 'plugins:changed'
   (ui/sidenav.js regenerates the nav, core/layout.js re-places blocks).
   ========================================================================= */

import * as bus from './bus.js';
import { el } from './el.js';
import * as router from '../ui/router.js';
import { say } from '../ui/toast.js';
import { openSheet, closeSheet } from '../ui/psheet.js';
import {
  feedTTS, flushTTS, cancelSpeech, primeTTS, playClip, speechVolume, applySpeechVolume,
  useSpeechVolume, hasSynth, mediaVolumeWorks
} from '../voice/tts.js';
import * as blocks from '../sdk/ui.js';
import { makeLinePlayer, clockText, secondsFor } from '../views/lineplayer.js';
import { playWakeChime, playCloseChime, uiAudio, WAKE_CHIME_MS } from '../voice/chime.js';

export var registry = {
  views: new Map(),
  blocks: new Map(),
  headerChips: [],
  chatCards: new Map(),
  overlays: [],
  takeovers: new Map(),
  settingsGroups: new Map(),
  plugins: new Map(),
  loaded: false,            // true once /api/plugins/client answered
  system: null              // the last /api/plugins/client payload's extras, if any
};

var CORE_FRAMES = ['toast', 'event', 'app_changed'];

var frameHandlers = Object.create(null);   // type -> [{ plugin, fn }]
var turnProviders = new Map();             // pluginKey -> fn
var services = new Map();                  // name -> { plugin, api }
var sender = null;                         // set by protocol.js, else its sendFrame
var protoSend = null;
var chatCardSink = null;
var layoutMod = null;
var loadSeq = 0;

/* ---- small helpers ---------------------------------------------------- */

function fail(pluginId, what, e) {
  console.error('[plugin ' + pluginId + '] ' + what + ' failed', e);
}

/** Run plugin code; an exception is logged under the plugin's name. */
function guard(pluginId, what, fn) {
  try {
    var r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(null, function (e) { fail(pluginId, what, e); });
    }
    return r;
  } catch (e) { fail(pluginId, what, e); return undefined; }
}

function surfaceMeta(manifest, kind, id) {
  var list = (((manifest || {}).surfaces || {})[kind]) || [];
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
  return null;
}

function keyOf(info) {
  var id = String(info.id || '');
  if (info.candidate && id.indexOf('@') === -1) return id + '@candidate';
  return id;
}

function changed() {
  syncBlockSlots();
  try { bus.emit('plugins:changed', registry); } catch (e) { console.error('[kacey] plugins:changed listener failed', e); }
  // The same news as a DOM event, for modules that do not import the bus (core/layout.js).
  try { window.dispatchEvent(new CustomEvent('kacey:plugins-changed', { detail: registry })); } catch (e) { /* old browser */ }
}

/* ---- block slots (v2.0 addition) --------------------------------------
   Static shell markup can hold a place for a plugin block:
   `<section class="card" data-block-slot="tasks.today" hidden></section>`.
   When that block is registered it is mounted INTO the slot element (which
   is unhidden); when it goes away (plugin disabled) it is unmounted, emptied
   and hidden again. Lets the Kacey 1 home rail keep a ported panel in its
   place before the owner has a layout of their own. */

export function syncBlockSlots(root) {
  if (typeof document === 'undefined') return;
  var slots = (root || document).querySelectorAll('[data-block-slot]');
  for (var i = 0; i < slots.length; i++) {
    var slot = slots[i];
    var key = slot.getAttribute('data-block-slot');
    var want = registry.blocks.get(key) || null;
    var have = slot.__slotBlock || null;
    if (have === want) continue;
    if (have) {
      try { have.unmount(slot); } catch (e) { console.error('[kacey] block slot ' + key + ' unmount failed', e); }
      slot.__slotBlock = null;
      while (slot.firstChild) slot.removeChild(slot.firstChild);
      slot.hidden = true;
    }
    if (want) {
      slot.__slotBlock = want;
      slot.hidden = false;
      try { want.mount(slot, { size: 'slot' }); } catch (e) { console.error('[kacey] block slot ' + key + ' mount failed', e); }
    }
  }
  /* The same for a plugin's settings group (Nastavení holds a few):
     `<section data-group-slot="bedside-kiosk.monitor" hidden></section>`. */
  var groups = (root || document).querySelectorAll('[data-group-slot]');
  for (var g = 0; g < groups.length; g++) {
    var host = groups[g];
    var id = host.getAttribute('data-group-slot');
    var group = registry.settingsGroups.get(id) || null;
    var was = host.__slotGroup || null;
    if (was === group) continue;
    if (was) {
      try { was.unmount(host.lastChild); } catch (e) { console.error('[kacey] group slot ' + id + ' unmount failed', e); }
      while (host.firstChild) host.removeChild(host.firstChild);
    }
    host.__slotGroup = group;
    host.hidden = !group;
    if (group) {
      host.appendChild(el('h2.sideh', group.title));
      host.appendChild(el('div.lines'));
      try { group.mount(host.lastChild); } catch (e) { console.error('[kacey] group slot ' + id + ' mount failed', e); }
    }
  }
}

/* ---- client services the shell itself provides or uses (v2.0 addition) --
   Shell code reaches a plugin's client service with useService(name) (the
   home rail: tasks.v1, calendar.v1 — null while that plugin is off). The
   shell may hand plugins a service of its own with provideService(name, api);
   a plugin's own k.provide wins. Since the core cleanup nothing in the shell
   provides one. */

export function useService(name) {
  var s = services.get(name);
  return s ? s.api : null;
}

export function provideService(name, api) {
  var prev = services.get(name);
  if (prev && prev.plugin !== 'shell') return false;      // a plugin's own service wins
  services.set(name, { plugin: 'shell', api: api });
  return true;
}

/* ---- nav badges (v2.0 addition): k.nav.badge(viewId, text) ------------ */

export var navBadges = new Map();     // viewId -> text
function setNavBadge(viewId, text) {
  var t = text == null ? '' : String(text);
  if (navBadges.get(viewId) === t) return;
  if (t) navBadges.set(viewId, t); else navBadges.delete(viewId);
  try { bus.emit('nav:badge', { view: viewId, text: t }); } catch (e) { console.error('[kacey] nav:badge listener failed', e); }
}

/* ---- device role (core/layout.js decides; this is the fallback) ------- */

function fallbackRole() {
  var q = location.search;
  var m = /(?:^|[?&])role=(phone|desktop|kiosk|bubble)(?:&|$)/.exec(q);
  if (m) return m[1];
  if (/(?:^|[?&])kiosk=1(?:&|$)/.test(q)) return 'kiosk';
  if (/(?:^|[?&])bubble=1(?:&|$)/.test(q)) return 'bubble';
  try { if (window.KaceyNative && window.KaceyNative.isBubble && window.KaceyNative.isBubble()) return 'bubble'; } catch (e) { /* no bridge */ }
  return window.matchMedia && window.matchMedia('(max-width: 760px)').matches ? 'phone' : 'desktop';
}

function role() {
  if (layoutMod && typeof layoutMod.deviceRole === 'function') {
    try { return layoutMod.deviceRole(); } catch (e) { /* fall back */ }
  }
  return fallbackRole();
}

/* ---- the shell's layers ----------------------------------------------- */

/* css/plugins.css styles the layers below; link it once if the shell has not. */
function ensureShellCss() {
  if (document.querySelector('link[data-core-css="plugins"]')) return;
  var links = document.querySelectorAll('link[rel="stylesheet"]');
  for (var i = 0; i < links.length; i++) if (/\/css\/plugins\.css(\?|$)/.test(links[i].href)) return;
  document.head.appendChild(el('link', { rel: 'stylesheet', href: 'css/plugins.css', 'data-core-css': 'plugins' }));
}

function headerChipHost() {
  var host = document.getElementById('headerChips');
  if (host) return host;
  host = el('span.hchips#headerChips');
  var end = document.querySelector('.top__end');
  var label = document.getElementById('viewLabel');
  if (end && label && label.parentNode === end) end.insertBefore(host, label.nextSibling);
  else if (end) end.insertBefore(host, end.firstChild);
  else document.body.appendChild(host);
  return host;
}

function overlayLayer() {
  var layer = document.getElementById('overlayLayer');
  if (layer) return layer;
  layer = el('div.overlaylayer#overlayLayer');
  document.body.appendChild(layer);
  return layer;
}

function takeoverLayer() {
  var layer = document.getElementById('takeoverLayer');
  if (layer) return layer;
  layer = el('div.takeoverlayer#takeoverLayer', { hidden: true });
  document.body.appendChild(layer);
  return layer;
}

function viewsHost() {
  return document.getElementById('views') || document.body;
}

function injectCss(rec, href) {
  var abs = new URL(href, location.origin + rec.info.base).href;
  var links = document.querySelectorAll('link[data-plugin]');
  for (var i = 0; i < links.length; i++) if (links[i].href === abs) return links[i];
  var link = el('link', { rel: 'stylesheet', href: abs, 'data-plugin': rec.id });
  document.head.appendChild(link);
  rec.disposers.push(function () { if (link.parentNode) link.parentNode.removeChild(link); });
  return link;
}

/* ---- takeovers: one at a time, the highest priority wins --------------- */

var wanted = [];          // keys asked to show, latest last
var activeTakeover = null;

function arbitrate() {
  var best = null;
  for (var i = 0; i < wanted.length; i++) {
    var t = registry.takeovers.get(wanted[i]);
    if (!t) continue;
    if (!best || t.priority >= best.priority) best = t;
  }
  if (best === activeTakeover) return;
  var layer = takeoverLayer();
  if (activeTakeover) {
    var old = activeTakeover;
    old.el.hidden = true;
    if (old.def.leave) guard(old.plugin, 'takeover ' + old.id + ' leave', function () { return old.def.leave(); });
  }
  activeTakeover = best;
  if (!best) {
    layer.hidden = true;
    document.body.removeAttribute('data-takeover');
    return;
  }
  layer.hidden = false;
  document.body.setAttribute('data-takeover', best.key);
  if (!best.mounted) {
    best.mounted = true;
    if (best.def.mount) guard(best.plugin, 'takeover ' + best.id + ' mount', function () { return best.def.mount(best.el); });
  }
  best.el.hidden = false;
  if (best.def.enter) guard(best.plugin, 'takeover ' + best.id + ' enter', function () { return best.def.enter(); });
}

function showTakeover(key) {
  var t = registry.takeovers.get(key);
  if (!t) return false;
  if (t.roles && t.roles.length && t.roles.indexOf(role()) === -1) return false;
  var i = wanted.indexOf(key);
  if (i !== -1) wanted.splice(i, 1);
  wanted.push(key);
  arbitrate();
  return activeTakeover === t;
}

function hideTakeover(key) {
  var i = wanted.indexOf(key);
  if (i !== -1) wanted.splice(i, 1);
  arbitrate();
}

/* ---- the chat log ------------------------------------------------------ */

/** Where chat cards go (ui/log.js may take this over). fn(element, frame). */
export function setChatCardSink(fn) { chatCardSink = typeof fn === 'function' ? fn : null; }

function defaultSink(node, frame) {
  var log = document.getElementById('log');
  if (!log) return;
  /* data-card = the frame type, so a plugin's CSS can size its own card
     (v2.0 addition, web-search). */
  var li = el('li.msg.msg--assistant.msg--card', { 'data-card': frame && frame.type ? String(frame.type) : '' }, node);
  log.appendChild(li);
  var wrap = document.getElementById('logwrap');
  if (wrap && wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 240) wrap.scrollTop = wrap.scrollHeight;
}

/** The plugin card for a frame (live or replayed from history), or null. */
export function renderChatCard(frame) {
  if (!frame || typeof frame.type !== 'string') return null;
  var card = registry.chatCards.get(frame.type);
  if (!card) return null;
  var node = guard(card.plugin, 'chat card ' + frame.type, function () { return card.render(frame); });
  return node && node.nodeType ? node : null;
}

/**
 * History replay: render a stored plugin frame as its chat card and append
 * it to the log like a live one. Returns true when a card was shown.
 */
export function replayChatCard(frame) {
  var node = renderChatCard(frame);
  if (!node) return false;
  try { (chatCardSink || defaultSink)(node, frame); } catch (e) { console.error('[kacey] chat card sink failed', e); return false; }
  return true;
}

/* ---- frames ------------------------------------------------------------ */

/** protocol.js hands its transport's send here; until then sendFrame is used. */
export function setSender(fn) { sender = typeof fn === 'function' ? fn : null; }

function sendRaw(frame) {
  var fn = sender || protoSend;
  if (!fn) return false;
  try { return !!fn(frame); } catch (e) { console.error('[kacey] plugin frame send failed', e); return false; }
}

var reloadTimer = 0;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(function () { loadPlugins(); }, 250);
}

/**
 * A server frame protocol.js does not know (or any frame, if it asks first).
 * Returns true when the plugin layer handled it: `event` frames go to the
 * client bus, declared frame types to k.on handlers, chat-card frame types
 * into the chat log, `toast` frames to the toast.
 */
export function dispatchFrame(frame) {
  if (!frame || typeof frame.type !== 'string') return false;
  var handled = false;

  if (frame.type === 'event' && typeof frame.name === 'string') {
    try { bus.emit(frame.name, frame.payload); } catch (e) { console.error('[kacey] event ' + frame.name + ' listener failed', e); }
    if (frame.name === 'plugin.enabled' || frame.name === 'plugin.disabled' || frame.name === 'plugin.reloaded') scheduleReload();
    handled = true;
  }

  var list = frameHandlers[frame.type];
  if (list && list.length) {
    list.slice().forEach(function (h) {
      guard(h.plugin, 'frame ' + frame.type + ' handler', function () { return h.fn(frame); });
    });
    handled = true;
  }

  if (registry.chatCards.has(frame.type)) {
    var node = renderChatCard(frame);
    if (node) {
      try { (chatCardSink || defaultSink)(node, frame); } catch (e) { console.error('[kacey] chat card sink failed', e); }
    }
    handled = true;
  }

  if (!handled && frame.type === 'toast' && typeof frame.text === 'string') {
    say(frame.text);
    handled = true;
  }
  return handled;
}

/* ---- turn context ------------------------------------------------------ */

/** { <pluginId>: data } from every k.turnContext provider, for user_message.context. */
export function collectTurnContext() {
  var out = {};
  turnProviders.forEach(function (fn, key) {
    var data = guard(key, 'turn context', fn);
    if (data === undefined || data === null || (data && typeof data.then === 'function')) return;
    try { JSON.stringify(data); } catch (e) { fail(key, 'turn context (not JSON)', e); return; }
    out[key] = data;
  });
  return out;
}

/* ---- a view's own icons in the phone's header ----------------------------
   k.view({ actions: [{ icon, label, onClick }] }): "+" and "⋯" of the page you
   are on. On the web the same things have their place in the page. */

function paintViewActions(list, pid) {
  var host = document.getElementById('viewActs');
  if (!host) return;
  host.textContent = '';
  (list || []).forEach(function (a) {
    host.appendChild(el('button.iconbtn', { type: 'button', 'aria-label': a.label, title: a.label,
      onclick: function () { guard(pid, 'view action ' + a.label, a.onClick); } }, blocks.icon(a.icon, 18)));
  });
}
/* A few words beside the title on the web: how many there are, which day it is. */
var viewNotes = {};
function paintViewNote() {
  var node = document.getElementById('viewNote');
  if (node) node.textContent = viewNotes[String(router.currentView()).split('/')[0]] || '';
}
/** The same words for a view of the shell's own (Nastavení, Pluginy). */
export function setViewNote(view, text) { viewNotes[view] = text == null ? '' : String(text); paintViewNote(); }
router.onRoute(function (view) { if (!registry.views.has(view)) paintViewActions(null); paintViewNote(); });

/* ---- modal sheets, for k.ui ------------------------------------------- */

/**
 * A modal `.sheet` (DESIGN.md §3 Layout). opts: { title, wide, mount(body),
 * actions: [{ label, kind: 'accent'|'danger'|'dangerghost'|'', run(close) }], onClose,
 * danger: true for what cannot be undone — the window is red; loud: true for good
 * news — the whole window in the main colour }.
 * Returns { el, body, close }.
 */
export function openModal(opts) {
  opts = opts || {};
  var body = el('div.sheet__body');
  var closed = false;
  var from = document.activeElement;      // the focus goes back there
  var root;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    if (root.parentNode) root.parentNode.removeChild(root);
    if (from && from.isConnected && from.focus) from.focus({ preventScroll: true });
    if (opts.onClose) try { opts.onClose(); } catch (e) { console.error('[kacey] sheet onClose failed', e); }
  }
  function onKey(ev) {
    var tops = document.querySelectorAll('.sheet:not([hidden])');
    if (tops[tops.length - 1] !== root) return;          // a window opened over this one goes first
    if (ev.key === 'Escape') { ev.stopPropagation(); close(); return; }
    if (ev.key !== 'Tab') return;
    var stops = [].filter.call(root.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]'), function (n) { return !n.disabled && n.offsetParent; });
    if (!stops.length) return;
    var at = document.activeElement, last = stops[stops.length - 1];
    if (ev.shiftKey ? at === stops[0] || at === root.firstChild : at === last) { ev.preventDefault(); (ev.shiftKey ? last : stops[0]).focus(); }
  }
  var foot = null;
  if (opts.actions && opts.actions.length) {
    // The main answer stands first, whatever order the caller listed them in.
    var main = function (a) { return a.kind === 'accent' || a.kind === 'danger' ? 0 : 1; };
    foot = el('div.sheet__foot', opts.actions.slice().sort(function (a, b) { return main(a) - main(b); }).map(function (a) {
      var cls = 'button.btn' + (a.kind === 'accent' ? '.btn--accent' : a.kind === 'danger' ? '.btn--dangerfill' : a.kind === 'dangerghost' ? '.btn--dangerghost' : '');
      return el(cls, { type: 'button', onclick: function () { if (a.run) a.run(close); else close(); } }, a.label);
    }));
  }
  root = el('div.sheet' + (opts.danger ? '.sheet--danger' : opts.loud ? '.sheet--loud' : ''), { role: 'presentation' },
    el('div.sheet__box' + (opts.wide ? '.sheet__box--wide' : '.sheet__box--narrow'), { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Kacey' }, [
      el('div.sheet__head', [
        el('h2.sheet__title', opts.title || ''),
        el('button.sheet__close.push', { type: 'button', 'aria-label': 'Zavřít', onclick: close }, '×')
      ]),
      body,
      foot
    ]));
  root.addEventListener('click', function (ev) { if (ev.target === root) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(root);
  root.firstChild.tabIndex = -1;
  root.firstChild.focus({ preventScroll: true });
  if (opts.mount) opts.mount(body, close);
  return { el: root, body: body, close: close };
}

/** Ask a yes/no question in a sheet. Resolves true on the confirming button. */
export function confirmSheet(text, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    var answered = false;
    openModal({
      title: opts.title || 'Potvrdit',
      danger: !!opts.danger,
      mount: function (body) { body.appendChild(el('p.muted', String(text == null ? '' : text))); },
      actions: [
        { label: opts.cancel || 'Zrušit', run: function (close) { answered = true; close(); resolve(false); } },
        { label: opts.ok || 'Potvrdit', kind: opts.danger ? 'danger' : 'accent', run: function (close) { answered = true; close(); resolve(true); } }
      ],
      onClose: function () { if (!answered) resolve(false); }
    });
  });
}

/* k.ui, and the kit's `ui`: the building blocks (sdk/ui.js, SKELETON-API §5.5) and the shell's own pieces. */
export var ui = Object.freeze(Object.assign({}, blocks, {
  toast: function (text, opts) {
    opts = opts || {};
    say(text, opts.action || null, opts.open || null);
  },
  psheet: { open: openSheet, close: closeSheet },
  sheet: openModal,
  confirm: confirmSheet,
  linePlayer: { make: makeLinePlayer, clockText: clockText, secondsFor: secondsFor }
}));

/* ---- voice: what the core client voice offers ------------------------- */

var leases = [];        // [{ priority, onRevoke, released }], the last is the holder

function voiceLease(priority, opts) {
  opts = opts || {};
  var lease = { priority: Number(priority) || 0, onRevoke: opts.onRevoke || null, released: false };
  var top = leases[leases.length - 1];
  if (top && top.priority > lease.priority) return { granted: false, release: function () {} };
  if (top && top.onRevoke) try { top.onRevoke(); } catch (e) { console.error('[kacey] voice lease revoke failed', e); }
  leases.push(lease);
  return {
    granted: true,
    active: function () { return !lease.released && leases[leases.length - 1] === lease; },
    release: function () {
      if (lease.released) return;
      lease.released = true;
      var i = leases.indexOf(lease);
      if (i !== -1) leases.splice(i, 1);
    }
  };
}

export var voice = {
  speak: function (text) { primeTTS(); feedTTS(String(text == null ? '' : text) + ' '); flushTTS(); },
  stop: cancelSpeech,
  prime: primeTTS,
  playClip: playClip,
  /* v2.0 addition (plugin timers): the short two-note chime (silent while muted). */
  chime: playWakeChime,
  volume: speechVolume,
  setVolume: applySpeechVolume,
  lease: voiceLease,
  /* v2.0 additions (plugin voice): what the voice UX needs of core TTS and audio. */
  feed: feedTTS,                 // a chunk of text to speak (sentences go out as they complete)
  flush: flushTTS,               // speak what is left in the buffer
  hasSynth: hasSynth,            // the browser has speechSynthesis
  mediaVolumeWorks: mediaVolumeWorks,   // false on iOS (hardware buttons own the volume)
  useVolume: useSpeechVolume,    // the stored volume (0–100, null = 100) both engines use from now on
  closeChime: playCloseChime,    // the falling two-note "done" chime (silent while muted)
  uiAudio: uiAudio,              // the shared AudioContext (created/resumed on a gesture)
  WAKE_CHIME_MS: WAKE_CHIME_MS   // how long the wake chime lasts
};

/* ---- k ----------------------------------------------------------------- */

function recordFor(info) {
  var key = keyOf(info);
  var rec = registry.plugins.get(key);
  if (rec && rec.alive) return rec;
  rec = {
    id: key,
    info: info,
    manifest: info.manifest || {},
    k: null,
    alive: true,
    status: 'loading',
    error: null,
    disposers: []
  };
  registry.plugins.set(key, rec);
  return rec;
}

/**
 * The client ctx for one plugin (SKELETON-API.md §5.2). pluginInfo is a row of
 * GET /api/plugins/client: { id, base, entry, manifest, candidate, candidateOf }.
 */
export function makeK(pluginInfo) {
  var info = pluginInfo || {};
  if (!info.base) info.base = '/plugins/' + (info.candidate && String(info.id).indexOf('@') === -1 ? info.id + '@candidate' : info.id) + '/client/';
  var rec = recordFor(info);
  var pid = rec.id;
  var manifest = rec.manifest;
  var routeBase = '/p/' + pid + '/';

  function own(fn) { rec.disposers.push(fn); }
  function live() { return rec.alive; }
  function viewIdOf(id) { return info.candidate ? id + '@candidate' : id; }

  var k = {
    id: pid,
    manifest: manifest,
    base: info.base,
    candidate: !!info.candidate,
    candidateOf: info.candidateOf || null,
    role: role,
    log: function () {
      var a = Array.prototype.slice.call(arguments);
      a.unshift('[plugin ' + pid + ']');
      console.log.apply(console, a);
    },

    /* -- surfaces -- */

    view: function (def) {
      if (!def || !def.id) { fail(pid, 'k.view (no id)', new Error('view needs an id')); return; }
      var vid = viewIdOf(def.id);
      var meta = surfaceMeta(manifest, 'views', def.id) || {};
      var title = def.title || meta.title || manifest.name || def.id;
      var label = def.label || meta.label || String(title).toLowerCase();

      var existing = document.querySelector('.view[data-view="' + vid + '"]');
      if (existing) {
        if (!existing.hasAttribute('data-plugin')) console.warn('[plugin ' + pid + '] view ' + vid + ' replaces the static Kacey 1 section');
        existing.parentNode.removeChild(existing);
      }
      var section = el('section.view', { 'data-view': vid, 'data-plugin': pid, hidden: true });
      String(def.className || 'view--wide').split(/\s+/).forEach(function (c) { if (c) section.classList.add(c); });
      viewsHost().appendChild(section);
      if (def.css) injectCss(rec, def.css);

      var entry = { plugin: pid, id: vid, viewId: def.id, def: def, meta: meta, title: title, label: label, section: section, mounted: null };
      entry.mounted = (async function () {
        if (def.template) {
          try {
            var res = await fetch(new URL(def.template, location.origin + info.base).href, { cache: 'no-cache' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            section.innerHTML = await res.text();      // the plugin's own template, not user text
          } catch (e) { fail(pid, 'view ' + vid + ' template', e); }
        }
        if (def.mount && live()) await guard(pid, 'view ' + vid + ' mount', function () { return def.mount(section); });
      })();
      registry.views.set(vid, entry);

      router.onEnter(vid, function (params) {
        if (!live() || registry.views.get(vid) !== entry) return;
        paintViewActions(def.actions, pid);
        entry.mounted.then(function () {
          if (def.enter && live()) guard(pid, 'view ' + vid + ' enter', function () { return def.enter(params || {}); });
        });
      });
      router.onLeave(vid, function () {
        if (!live() || registry.views.get(vid) !== entry) return;
        if (def.leave) guard(pid, 'view ' + vid + ' leave', function () { return def.leave(); });
      });
      own(function () {
        if (registry.views.get(vid) !== entry) return;
        if (router.currentView() === vid && def.leave) guard(pid, 'view ' + vid + ' leave', function () { return def.leave(); });
        if (def.unmount) guard(pid, 'view ' + vid + ' unmount', function () { return def.unmount(section); });
        registry.views.delete(vid);
        delete viewNotes[vid];
        if (section.parentNode) section.parentNode.removeChild(section);
        router.unregisterView(vid);
      });
      router.registerView(vid, { label: label, title: title });
      return entry;
    },

    viewNote: function (viewId, text) {
      viewNotes[viewIdOf(viewId)] = text == null ? '' : String(text);
      paintViewNote();
    },

    block: function (def) {
      if (!def || !def.id) { fail(pid, 'k.block (no id)', new Error('block needs an id')); return; }
      var key = pid + '.' + def.id;
      var meta = surfaceMeta(manifest, 'blocks', def.id) || {};
      var entry = {
        plugin: pid, id: key, blockId: def.id,
        title: def.title || meta.title || def.id,
        meta: meta,
        minSpan: def.minSpan || meta.minSpan || 3,
        prefSpan: def.prefSpan || meta.prefSpan || 4,
        rows: def.rows || meta.rows || 2,
        at: new Map(),                                    // host -> opts of every mounted copy
        live: live,
        mount: function (host, opts) {
          if (!live() || !def.mount) return;
          entry.at.set(host, opts || {});
          if (def.css) injectCss(rec, def.css);
          return guard(pid, 'block ' + def.id + ' mount', function () { return def.mount(host, opts || {}); });
        },
        unmount: function (host) {
          var had = entry.at.delete(host);
          // Lent to the comparison (surfaces.show): what is mounted now is not this copy.
          if (!had && entry.at.size) return;
          if (!def.unmount) return;
          return guard(pid, 'block ' + def.id + ' unmount', function () { return def.unmount(host); });
        }
      };
      registry.blocks.set(key, entry);
      own(function () { if (registry.blocks.get(key) === entry) registry.blocks.delete(key); });
      return entry;
    },

    headerChip: function (def) {
      if (!def || !def.id) return;
      var host = headerChipHost();
      var node = el('span.hchips__chip', { 'data-plugin': pid, 'data-chip': def.id });
      node.style.order = Number(def.order) || 0;
      var entry = { plugin: pid, id: pid + '.' + def.id, order: Number(def.order) || 0, el: node, def: def };
      registry.headerChips.push(entry);
      registry.headerChips.sort(function (a, b) { return a.order - b.order; });
      // Keep the DOM in `order`.
      var after = null;
      for (var i = 0; i < registry.headerChips.length; i++) {
        if (registry.headerChips[i] === entry) { after = registry.headerChips[i + 1]; break; }
      }
      if (after && after.el.parentNode === host) host.insertBefore(node, after.el); else host.appendChild(node);
      if (def.mount) guard(pid, 'header chip ' + def.id + ' mount', function () { return def.mount(node); });
      own(function () {
        if (def.unmount) guard(pid, 'header chip ' + def.id + ' unmount', function () { return def.unmount(node); });
        var j = registry.headerChips.indexOf(entry);
        if (j !== -1) registry.headerChips.splice(j, 1);
        if (node.parentNode) node.parentNode.removeChild(node);
      });
      return entry;
    },

    chatCard: function (frameType, render) {
      if (typeof frameType !== 'string' || typeof render !== 'function') return;
      var prev = registry.chatCards.get(frameType);
      // A candidate does not take a card type away from its live plugin.
      if (prev && info.candidate && prev.plugin !== pid) return;
      var entry = { plugin: pid, type: frameType, render: render };
      registry.chatCards.set(frameType, entry);
      own(function () { if (registry.chatCards.get(frameType) === entry) registry.chatCards.delete(frameType); });
    },

    /* v2.0 addition (web-search): put one of this plugin's own chat cards into
       the log now (e.g. after collecting a turn's frames, on chat.turnEnd).
       The frame goes through the k.chatCard renderer like a replayed one.
       Returns true when a card was shown. */
    showChatCard: function (frame) {
      if (!live() || !frame || typeof frame.type !== 'string') return false;
      var card = registry.chatCards.get(frame.type);
      if (!card || card.plugin !== pid) return false;
      return replayChatCard(frame);
    },

    overlay: function (def) {
      if (!def || !def.id) return;
      var node = el('div.overlaylayer__item', { 'data-plugin': pid, 'data-overlay': def.id });
      overlayLayer().appendChild(node);
      var entry = { plugin: pid, id: pid + '.' + def.id, el: node, def: def };
      registry.overlays.push(entry);
      if (def.mount) guard(pid, 'overlay ' + def.id + ' mount', function () { return def.mount(node); });
      own(function () {
        if (def.unmount) guard(pid, 'overlay ' + def.id + ' unmount', function () { return def.unmount(node); });
        var j = registry.overlays.indexOf(entry);
        if (j !== -1) registry.overlays.splice(j, 1);
        if (node.parentNode) node.parentNode.removeChild(node);
      });
      return entry;
    },

    takeover: function (def) {
      if (!def || !def.id) return;
      var key = pid + '.' + def.id;
      var meta = surfaceMeta(manifest, 'takeovers', def.id) || {};
      var node = el('div.takeoverlayer__item', { 'data-plugin': pid, 'data-takeover': def.id, hidden: true });
      takeoverLayer().appendChild(node);
      var entry = {
        plugin: pid, id: def.id, key: key,
        priority: Number(def.priority != null ? def.priority : meta.priority) || 0,
        roles: def.roles || meta.roles || null,
        el: node, def: def, mounted: false
      };
      registry.takeovers.set(key, entry);
      own(function () {
        hideTakeover(key);
        if (entry.mounted && def.unmount) guard(pid, 'takeover ' + def.id + ' unmount', function () { return def.unmount(node); });
        if (registry.takeovers.get(key) === entry) registry.takeovers.delete(key);
        if (node.parentNode) node.parentNode.removeChild(node);
      });
      return entry;
    },

    takeovers: {
      show: function (id) { return live() ? showTakeover(pid + '.' + id) : false; },
      hide: function (id) { hideTakeover(pid + '.' + id); },
      active: function () { return activeTakeover ? activeTakeover.key : null; }
    },

    settingsGroup: function (def) {
      if (!def || !def.id) return;
      var key = pid + '.' + def.id;
      var meta = surfaceMeta(manifest, 'settingsGroups', def.id) || {};
      var entry = {
        plugin: pid, id: key, groupId: def.id,
        title: def.title || meta.title || manifest.name || def.id,
        mount: function (host) {
          if (!live() || !def.mount) return;
          return guard(pid, 'settings group ' + def.id + ' mount', function () { return def.mount(host); });
        },
        unmount: function (host) {
          if (!def.unmount) return;
          return guard(pid, 'settings group ' + def.id + ' unmount', function () { return def.unmount(host); });
        }
      };
      registry.settingsGroups.set(key, entry);
      own(function () { if (registry.settingsGroups.get(key) === entry) registry.settingsGroups.delete(key); });
      return entry;
    },

    /* -- frames and events -- */

    on: function (frameType, fn) {
      if (typeof frameType !== 'string' || typeof fn !== 'function') return function () {};
      var h = { plugin: pid, fn: fn };
      (frameHandlers[frameType] || (frameHandlers[frameType] = [])).push(h);
      function off() {
        var list = frameHandlers[frameType] || [];
        var i = list.indexOf(h);
        if (i !== -1) list.splice(i, 1);
      }
      own(off);
      return off;
    },

    send: function (frame) {
      if (!frame || typeof frame.type !== 'string') return false;
      var declared = (manifest.clientFrames || []).indexOf(frame.type) !== -1 || CORE_FRAMES.indexOf(frame.type) !== -1;
      if (!declared) {
        console.warn('[plugin ' + pid + '] frame ' + frame.type + ' is not in manifest.clientFrames — not sent');
        return false;
      }
      return sendRaw(frame);
    },

    events: {
      on: function (name, fn) {
        var dead = false;
        bus.on(name, function (payload) {
          if (dead || !live()) return;
          guard(pid, 'event ' + name + ' handler', function () { return fn(payload); });
        });
        function off() { dead = true; }
        own(off);
        return off;
      },
      emit: function (name, payload) {
        try { bus.emit(name, payload); } catch (e) { fail(pid, 'event ' + name + ' emit', e); }
      }
    },

    /* -- server -- */

    api: null,       // set below (it carries .json)

    turnContext: function (fn) {
      if (typeof fn !== 'function') return;
      turnProviders.set(pid, fn);
      own(function () { if (turnProviders.get(pid) === fn) turnProviders.delete(pid); });
    },

    /* -- client services between plugin UIs -- */

    provide: function (name, api) {
      if ((manifest.provides || []).indexOf(name) === -1) {
        console.warn('[plugin ' + pid + '] provides ' + name + ' without declaring it in manifest.provides');
      }
      // A candidate does not take a service from the live plugin.
      var prev = services.get(name);
      if (prev && info.candidate && prev.plugin !== pid) return;
      var entry = { plugin: pid, api: api };
      services.set(name, entry);
      own(function () { if (services.get(name) === entry) services.delete(name); });
    },
    use: function (name) {
      var s = services.get(name);
      return s ? s.api : null;
    },
    has: function (name) { return services.has(name); },

    /* -- device-scoped settings (localStorage kacey.p.<id>.<key>) -- */

    settings: {
      get: function (key, fallback) {
        var def = ((manifest.settings || {})[key] || {}).default;
        try {
          var raw = localStorage.getItem('kacey.p.' + pid + '.' + key);
          if (raw != null) return JSON.parse(raw);
        } catch (e) { /* private mode or junk */ }
        return fallback !== undefined ? fallback : def;
      },
      set: function (key, value) {
        try {
          if (value === undefined) localStorage.removeItem('kacey.p.' + pid + '.' + key);
          else localStorage.setItem('kacey.p.' + pid + '.' + key, JSON.stringify(value));
          return true;
        } catch (e) { return false; }
      }
    },

    /* -- navigation -- */

    nav: {
      go: function (viewId, params) {
        var mine = info.candidate && registry.views.has(viewId + '@candidate') && registry.views.get(viewId + '@candidate').plugin === pid;
        router.go(mine ? viewId + '@candidate' : viewId, params);
      },
      current: router.currentView,
      onEnter: function (view, fn) {
        router.onEnter(view, function (p) { if (live()) guard(pid, 'nav.onEnter ' + view, function () { return fn(p); }); });
      },
      onLeave: function (view, fn) {
        router.onLeave(view, function () { if (live()) guard(pid, 'nav.onLeave ' + view, function () { return fn(); }); });
      }
    },

    /* -- UI primitives -- */

    ui: ui,

    voice: voice,

    /* v2.0 additions */
    alive: live,                       // false once the plugin is disposed on this page
    onDispose: function (fn) { if (typeof fn === 'function') own(fn); }
  };
  /* k.nav.badge(viewId, text): the small number beside a view's nav entry ('' clears). */
  k.nav.badge = function (viewId, text) {
    var vid = viewIdOf(viewId);
    setNavBadge(vid, live() ? text : '');
  };
  own(function () {
    navBadges.forEach(function (_t, vid) {
      var v = registry.views.get(vid);
      if (!v || v.plugin === pid) setNavBadge(vid, '');
    });
  });

  function apiUrl(path) {
    var p = String(path || '');
    if (p.charAt(0) === '/') return p;
    return routeBase + p.replace(/^\.?\//, '');
  }
  function apiInit(init) {
    init = Object.assign({}, init || {});
    var b = init.body;
    if (b && typeof b === 'object' && !(b instanceof FormData) && !(b instanceof Blob) &&
        !(b instanceof ArrayBuffer) && !ArrayBuffer.isView(b) && !(b instanceof URLSearchParams)) {
      init.body = JSON.stringify(b);
      init.headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers || {});
    }
    return init;
  }
  /* k.api(path, init) -> Response. 'x' -> /p/<id>/x ; '/api/..' as is. A plain
     object body is sent as JSON. k.api.json(...) -> the parsed body. */
  k.api = function (path, init) { return fetch(apiUrl(path), apiInit(init)); };
  k.api.json = function (path, init) {
    return fetch(apiUrl(path), apiInit(init)).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; });
    });
  };

  rec.k = k;
  return k;
}

/* ---- loading ----------------------------------------------------------- */

function dispose(rec) {
  if (!rec.alive) return;
  rec.alive = false;
  rec.status = 'disposed';
  for (var i = rec.disposers.length - 1; i >= 0; i--) {
    try { rec.disposers[i](); } catch (e) { fail(rec.id, 'dispose', e); }
  }
  rec.disposers = [];
  if (registry.plugins.get(rec.id) === rec) registry.plugins.delete(rec.id);
}

/* Dependency order: a plugin registers after the plugins that provide what it requires. */
function ordered(list) {
  var providers = {};
  list.forEach(function (p) {
    ((p.manifest || {}).provides || []).forEach(function (s) { if (!providers[s]) providers[s] = p; });
  });
  var out = [], state = new Map();
  function visit(p) {
    var s = state.get(p);
    if (s === 2) return;
    if (s === 1) return;                 // a cycle: the server refuses those; just stop
    state.set(p, 1);
    ((p.manifest || {}).requires || []).forEach(function (name) {
      var dep = providers[name];
      if (dep && dep !== p) visit(dep);
    });
    state.set(p, 2);
    out.push(p);
  }
  list.forEach(visit);
  return out;
}

/** Fetch a plugin's client. Never rejects: { url, mod } or { url, error }. */
function fetchClient(info, bust) {
  /* A candidate or a reloaded plugin is imported below its revision, so its
     nested modules are fetched anew too (core/routes/assets.js). */
  var from = info.rev && (bust || info.candidate) ? info.base.replace(/\/client\/$/, '/~' + info.rev + '/client/') : info.base;
  var url = from + info.entry + '?v=' + encodeURIComponent(((info.manifest || {}).version || '0') + (bust ? '.' + bust : ''));
  return import(url).then(function (mod) { return { url: url, mod: mod }; }, function (e) { return { url: url, error: e || new Error('import failed') }; });
}

async function loadOne(info, client) {
  var rec = recordFor(info);
  var k = makeK(info);
  if (!info.entry) { rec.status = 'running'; return rec; }
  var got = await client, mod = got.mod, e = got.error;
  if (e) { rec.status = 'failed'; rec.error = String(e.message || e); fail(rec.id, 'import ' + got.url, e); return rec; }
  var register = mod && (typeof mod.default === 'function' ? mod.default : mod.register);
  if (typeof register !== 'function') {
    rec.status = 'failed'; rec.error = 'client/index.js has no default export register(k)';
    console.error('[plugin ' + rec.id + '] ' + rec.error);
    return rec;
  }
  try { await register(k); rec.status = 'running'; }
  catch (err) { rec.status = 'failed'; rec.error = String(err && err.message || err); fail(rec.id, 'register', err); }
  return rec;
}

var loading = null;
var again = false;

async function doLoad() {
  loadSeq++;
  ensureShellCss();
  if (!layoutMod) {
    try { layoutMod = await import('./layout.js'); } catch (e) { layoutMod = null; }
  }
  if (!protoSend) {
    try { protoSend = (await import('../net/protocol.js')).sendFrame || null; } catch (e) { protoSend = null; }
  }

  var data;
  try {
    var res = await fetch('/api/plugins/client', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
  } catch (e) {
    // No skeleton on this server (or offline): Kacey 1 runs as it is.
    console.warn('[kacey] plugins not loaded:', e && e.message || e);
    return registry;
  }
  registry.loaded = true;
  var list = Array.isArray(data && data.plugins) ? data.plugins.filter(function (p) { return p && p.id; }) : [];

  // Gone, or a new version: dispose first.
  var want = new Map();
  list.forEach(function (p) { want.set(keyOf(p), p); });
  Array.from(registry.plugins.values()).forEach(function (rec) {
    var next = want.get(rec.id);
    var ver = ((rec.manifest || {}).version) || '';
    var nextVer = next && next.manifest ? next.manifest.version || '' : '';
    if (!next || ver !== nextVer || (next.rev || '') !== (rec.info.rev || '') || (next.entry || null) !== (rec.info.entry || null)) dispose(rec);
  });

  var fresh = ordered(list.filter(function (p) { return !registry.plugins.has(keyOf(p)); }));
  /* All at once over the network (one after another is seconds of an empty app
     on a phone away from home), registered in order. */
  var bust = loadSeq > 1 ? loadSeq : 0;
  var clients = fresh.map(function (p) { return p.entry ? fetchClient(p, bust) : null; });
  for (var i = 0; i < fresh.length; i++) await loadOne(fresh[i], clients[i]);
  changed();
  return registry;
}

/**
 * Load (or re-sync) the enabled plugins' clients. Safe to call again at any
 * time: new plugins load, gone ones are disposed, unchanged ones stay.
 */
export async function loadPlugins() {
  if (loading) { again = true; return loading; }
  loading = (async function () {
    try {
      var r = await doLoad();
      while (again) { again = false; r = await doLoad(); }
      return r;
    } finally { loading = null; }
  })();
  return loading;
}

/** After loadPlugins(): the plugins' styles are in and the view on screen has
    built itself, so there is something to look at. */
export function pluginsShown() {
  var waits = Array.prototype.map.call(document.querySelectorAll('link[data-plugin]'), function (link) {
    return link.sheet ? null : new Promise(function (resolve) {
      link.addEventListener('load', resolve);
      link.addEventListener('error', resolve);
    });
  });
  var view = registry.views.get(router.currentView());
  if (view) waits.push(view.mounted);
  return Promise.all(waits);
}

/* v2.0 addition (self-build plugin lane): what a plugin has on this page, for
   showing it beside its candidate. The entries mount/unmount like the mesh's. */
export var surfaces = Object.freeze({
  blocks: function (key) { return Array.from(registry.blocks.values()).filter(function (b) { return b.plugin === key; }); },
  views: function (key) { return Array.from(registry.views.values()).filter(function (v) { return v.plugin === key; }); },
  record: function (key) { return registry.plugins.get(key) || null; },
  /* Show a block in `host` and get back a function that takes it away again.
     Many blocks keep one mounted copy: a copy already on a page is taken off
     first and put back afterwards (the page is not on screen meanwhile). */
  show: function (entry, host) {
    var lent = Array.from(entry.at.entries());
    lent.forEach(function (m) { entry.unmount(m[0]); m[0].replaceChildren(); });
    entry.mount(host, { size: 'compare' });
    var over = false;
    return function () {
      if (over) return;
      over = true;
      entry.unmount(host);
      host.replaceChildren();
      if (!entry.live()) return;
      lent.forEach(function (m) { if (m[0].isConnected && !entry.at.has(m[0])) entry.mount(m[0], m[1]); });
    };
  },
  onChange: function (fn) { bus.on('plugins:changed', fn); }
});

/** The registry record of one plugin (its status and error on this page). */
export function pluginRecord(key) { return registry.plugins.get(key) || null; }
