/* =========================================================================
   voice — the plugin's markup and classic scripts, set up once per page.

   The moved Kacey 1 modules keep element references and listeners; this
   module (cached by the browser like them) keeps the nodes, so a disable /
   enable of the plugin on the Pluginy page hands the SAME nodes back instead
   of a second copy with dead listeners.

     controls()   #voiceControls — Nastavení's rows under Hlas (block voice.controls)
     place()      puts the windows #vwPanel and #wmPanel on <body>
     ready(base)  loads wake-voice.js + closing.js (window.KaceyWakeVoice,
                  window.KaceyClosing) and view.html; resolves when both are in
   ========================================================================= */

var nodes = null;
var loading = null;

function script(src, global) {
  if (window[global]) return Promise.resolve(true);
  return new Promise(function (resolve) {
    var s = document.createElement('script');
    s.src = src;
    s.setAttribute('data-plugin', 'voice');
    s.onload = function () { resolve(true); };
    s.onerror = function () { console.warn('[voice] could not load ' + src); resolve(false); };
    document.head.appendChild(s);
  });
}

function html(base) {
  return fetch(base + 'view.html', { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then(function (text) {
      var tpl = document.createElement('template');
      tpl.innerHTML = text;
      var controls = tpl.content.querySelector('#voiceControls');
      var sheet = tpl.content.querySelector('#vwPanel');
      var test = tpl.content.querySelector('#wmPanel');
      if (!controls || !sheet || !test) throw new Error('view.html: #voiceControls / #vwPanel / #wmPanel missing');
      nodes = { controls: controls, sheet: sheet, test: test };
    });
}

/** Scripts and markup, once per page. Resolves to { controls, sheet, test }. */
export function ready(base) {
  if (nodes) return Promise.resolve(nodes);
  if (!loading) {
    /* wake-voice.js first: the voiceprint engine reads nothing of closing.js,
       but both must be there before the modules that use them initialise. */
    loading = script(base + 'wake-voice.js', 'KaceyWakeVoice')
      .then(function () { return script(base + 'closing.js', 'KaceyClosing'); })
      .then(function () { return html(base); })
      .then(function () { return nodes; })
      .catch(function (e) { loading = null; throw e; });
  }
  return loading;
}

export function controls() { return nodes && nodes.controls; }
export function sheet() { return nodes && nodes.sheet; }

/* ---- lending the controls ------------------------------------------------
   One node, many possible hosts: the Controller's slot, a layout page's cell,
   the Pluginy page's settings group. The last host to mount gets it; when a
   host lets go, it returns to the slot (if there is one in the page), else to
   a hidden holder on <body> — the moved modules look their elements up by id
   (#wake, #wakeState, #sttPick …), so the rows must always be in the page. */

var slotHost = null;
var holder = null;

function hold() {
  if (!holder || !holder.isConnected) {
    holder = document.createElement('div');
    holder.id = 'voiceHold';
    holder.hidden = true;
    document.body.appendChild(holder);
  }
  return holder;
}

/** Put the sheet on <body> and the rows somewhere in the page (before the inits). */
export function place() {
  if (!nodes) return;
  if (!nodes.sheet.isConnected) document.body.appendChild(nodes.sheet);
  if (!nodes.test.isConnected) document.body.appendChild(nodes.test);
  if (!nodes.controls.isConnected) {
    var slot = document.querySelector('[data-block-slot="voice.controls"]');
    hold().appendChild(nodes.controls);
    if (slot && slotHost && slotHost === slot) slot.appendChild(nodes.controls);
  }
}

export function lend(host, isSlot) {
  var c = controls();
  if (!c || !host) return;
  if (isSlot) slotHost = host;
  if (c.parentNode !== host) host.appendChild(c);
}

export function giveBack(host) {
  var c = controls();
  if (!c) return;
  if (host && host === slotHost) slotHost = null;
  if (c.parentNode !== host) return;
  if (slotHost && slotHost.isConnected && slotHost !== host) slotHost.appendChild(c);
  else hold().appendChild(c);
}

/** Back to the Controller's slot (the view is entered: show the rows there). */
export function home() {
  var c = controls();
  if (c && slotHost && slotHost.isConnected && c.parentNode !== slotHost) slotHost.appendChild(c);
}

var once = Object.create(null);
/** Run fn the first time `key` is asked for on this page. */
export function oncePerPage(key, fn) {
  if (once[key]) return false;
  once[key] = true;
  fn();
  return true;
}

/* Whether the plugin is registered on this page right now — for listeners
   attached once per page (they outlive one registration). */
var liveFn = null;
export function setAlive(fn) { liveFn = typeof fn === 'function' ? fn : null; }
export function isAlive() { return !!(liveFn && liveFn()); }
