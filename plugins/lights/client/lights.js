/* =========================================================================
   THE LIGHTS. (Kacey 1 public/js/views/lights.js, ported to the lights plugin.)

   Light control is not part of Kacey. lightsd is its own app on the home
   server, on its own port, with its own schedule, effects and bulbs — this
   view only frames it and links to it. Nothing here talks to a bulb.

   Kacey's server passes /lights/ through to lightsd (the plugin's frame
   proxy), so the page is on this origin: over the https address on a phone
   or a remote laptop, lightsd's own port would be refused (no TLS there, or
   not reachable at all). The iframe is only loaded the first time the view
   opens: a hidden frame polling bulbs in the background is not something a
   chat window should be doing.

   The "Světla v místnosti" switch (the plugin's setting `show`) is what
   turns this off.
   ========================================================================= */

import { $ } from '/js/sdk/kit.js';
import { enabled, onShowChange } from './show.js';

export function lightsUrl() {
  return location.origin + '/lights/';
}

var reachable = null;       // null = not asked yet
var viewId = 'lights';
var currentView = function () { return ''; };

/* An iframe cannot say it failed to load. So ask first: Kacey answers 503
   under /lights/ while lightsd does not. */
function probe() {
  reachable = null;
  fetch(lightsUrl(), { cache: 'no-store' })
    .then(function (r) { reachable = r.status !== 503; })
    .catch(function () { reachable = false; })
    .finally(render);
}

function render() {
  var frame = $('lightsFrame');
  if (!frame) return;
  var on = enabled();
  $('lightsOff').hidden = on;
  $('lightsDown').hidden = !on || reachable !== false;
  frame.hidden = !on || reachable !== true;
  if (on && reachable === null) return;               // still asking
  if (on && reachable && !frame.getAttribute('src')) frame.setAttribute('src', lightsUrl());
  // Switched off while loaded: drop the page rather than leave it running.
  if (!on && frame.getAttribute('src')) frame.removeAttribute('src');
}

/** k.view mount: the template is in the section already. */
export function mountLights(k, vid) {
  viewId = vid || 'lights';
  currentView = k.nav.current;
  if (!$('lightsFrame')) return;
  var url = lightsUrl();
  $('lightsOpen').href = url;
  // The Víc sheet's row says where it goes (Kacey 1 static row; harmless when gone).
  if ($('moreLightsMeta')) $('moreLightsMeta').textContent = 'lightsd přes Kacey';
  $('lightsWhere').textContent = 'Samostatná aplikace lightsd';

  $('lightsRetry').addEventListener('click', probe);
  $('lightsReload').addEventListener('click', function () {
    var frame = $('lightsFrame');
    if (frame.getAttribute('src')) frame.setAttribute('src', lightsUrl());     // the same address again: loads it anew
    probe();
  });
  onShowChange(function () { if (currentView() === viewId) render(); });
}

/** k.view enter. */
export function enterLights() {
  if (reachable !== true) probe(); else render();
}

/** k.view unmount (plugin disabled): the frame goes with the section. */
export function unmountLights() {
  var frame = $('lightsFrame');
  if (frame && frame.getAttribute('src')) frame.removeAttribute('src');
  reachable = null;
}
