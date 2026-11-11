/* =========================================================================
   lights — the "Světla v místnosti" switch on the client.

   Kacey 1 kept it in the shared settings document (settings.sources.lights,
   flipped in the Controller). Kacey 2: it is this plugin's synced setting
   `show` (GET/PUT /api/plugins/lights/settings); every device hears a change
   through the server event `lights.settings`. Until the server answers the
   switch counts as on — the default, as it was.
   ========================================================================= */

var on = true;
var listeners = [];

export function enabled() { return on !== false; }

export function onShowChange(fn) { listeners.push(fn); }

function set(value) {
  var next = value !== false;
  if (next === on) return;
  on = next;
  listeners.slice().forEach(function (fn) { try { fn(on); } catch (e) { console.error('[plugin lights] show listener failed', e); } });
}

export function initShow(k) {
  k.api.json('/api/plugins/' + encodeURIComponent(k.id) + '/settings')
    .then(function (b) { if (b && b.ok && b.values) set(b.values.show); })
    .catch(function () { /* offline: keep the default */ });
  k.events.on('lights.settings', function (p) {
    if (p) set(p.show);
  });
}

/** Flip it for every device. Resolves to the stored value (or the old one on failure). */
export function setShow(k, value) {
  return k.api.json('/api/plugins/' + encodeURIComponent(k.id) + '/settings', { method: 'PUT', body: { values: { show: !!value } } })
    .then(function (b) {
      if (b && b.ok && b.values) set(b.values.show);
      return on;
    })
    .catch(function () { return on; });
}
