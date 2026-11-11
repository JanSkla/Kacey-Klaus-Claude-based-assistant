/* =========================================================================
   lights — client. (Kacey 1: public/js/views/lights.js, the header chip in
   public/js/ui/sidenav.js paintLights/loadLights, the Controller's
   "Světla v místnosti" source switch.)

     view   lights        lightsd's own page framed from /lights/ (lights.js)
     chip   lights.room   what the room lamp shows; opens the view
     block  lights.room   the same, glanceable in a layout cell (new)
     group  lights        the "Světla v místnosti" switch (setting `show`)

   Data: GET /api/lights/state (frozen URL, the plugin's route). Repaints on
   the server event `lights.changed` (throttled to 2 s server side), on
   entering the view or Hlavní, and every 30 s as a fallback (as Kacey 1).
   ========================================================================= */

import { el, fill } from '/js/sdk/kit.js';
import { mountLights, enterLights, unmountLights } from './lights.js';
import { enabled, initShow, onShowChange, setShow } from './show.js';
import { known, chipLabel, chipShort, chipAria, chipTitle, sentence } from '../shared/format.js';

var POLL_MS = 30000;
var BULB = '<svg class="lightchip__bulb" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';

export default function register(k) {
  var st = null;            // the last GET /api/lights/state body
  var chip = null;
  var blocks = new Set();

  initShow(k);

  /* ---- the view ------------------------------------------------------- */
  k.view({
    id: 'lights', template: './view.html', css: './view.css', className: 'view--full',
    mount: function () { mountLights(k, 'lights'); },
    enter: function () { enterLights(); load(); },
    unmount: function () { unmountLights(); }
  });

  /* ---- the header chip ------------------------------------------------ */
  k.headerChip({
    id: 'room', order: 30,
    mount: function (node) {
      var b = el('button.lightchip#lightChip', { type: 'button', 'data-go': 'lights', title: 'Světla — otevřít ovládání', hidden: true,
        onclick: function () { k.nav.go('lights'); } });
      b.innerHTML = BULB + '<span class="lightchip__sw" id="lightChipSw" aria-hidden="true"></span>' +
        '<span id="lightChipLabel" class="desk-only">—</span><span id="lightChipShort" class="phone-only num">—</span>';
      node.appendChild(b);
      chip = b;
      paintChip();
    },
    unmount: function () { chip = null; }
  });

  function paintChip() {
    if (!chip) return;
    if (!known(st) || !enabled()) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.classList.toggle('is-on', !!st.on);
    chip.querySelector('#lightChipLabel').textContent = chipLabel(st);
    chip.querySelector('#lightChipShort').textContent = chipShort(st);
    chip.setAttribute('aria-label', chipAria(st));
    chip.querySelector('#lightChipSw').style.background = st.on && st.css ? st.css : '';
    chip.title = chipTitle(st);
  }

  /* ---- the Světlo block ----------------------------------------------- */
  function paintBlock(host) {
    var ok = known(st) && enabled();
    var sw = el('span.lightchip__sw', { 'aria-hidden': 'true' });
    if (ok && st.on && st.css) sw.style.background = st.css;
    var bulb = el('span');
    bulb.innerHTML = BULB;
    var btn = el('button.p-lights-room' + (ok && st.on ? '.is-on' : '') + (ok ? '' : '.is-down'), {
      type: 'button', 'data-plugin': 'lights', title: 'Světla — otevřít ovládání',
      onclick: function () { k.nav.go('lights'); }
    }, [
      bulb.firstChild, sw,
      el('span.p-lights-room__text', [
        el('span.strong', !enabled() ? 'Světla jsou vypnutá' : st ? sentence(st) : 'Načítám…'),
        el('span.muted-3', 'lightsd · otevřít ovládání')
      ])
    ]);
    fill(host, btn);
  }

  k.block({
    id: 'room', css: './view.css',
    mount: function (host) { blocks.add(host); paintBlock(host); load(); },
    unmount: function (host) { blocks.delete(host); }
  });

  /* ---- the settings group ---------------------------------------------- */
  k.settingsGroup({
    id: 'lights',
    mount: function (host) {
      function draw() {
        var box = el('input', { type: 'checkbox' });
        box.checked = enabled();
        box.addEventListener('change', function () { setShow(k, box.checked).then(draw); });
        fill(host, el('label.row', [box, el('span', [el('span.strong', 'Světla v místnosti'),
          el('span.muted-3', ' · lightsd :8080 · hlavní + u postele')])]));
      }
      draw();
    }
  });

  /* ---- data ------------------------------------------------------------ */
  function paintAll() { paintChip(); blocks.forEach(paintBlock); }

  function load() {
    if (!enabled()) { paintAll(); return; }
    fetch('/api/lights/state', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (b) { st = b; })
      .catch(function () { st = null; })
      .then(function () { if (k.alive()) paintAll(); });
  }

  onShowChange(function () { if (k.alive()) load(); });
  k.events.on('lights.changed', function (p) {
    if (p && p.state && p.mode !== 'down') { st = p.state; paintAll(); } else load();
  });
  k.nav.onEnter('main', load);           // back from lightsd's page, the light has probably changed
  var timer = setInterval(function () { if (!document.hidden && k.alive()) load(); }, POLL_MS);
  if (k.onDispose) k.onDispose(function () { clearInterval(timer); });
  load();
}
