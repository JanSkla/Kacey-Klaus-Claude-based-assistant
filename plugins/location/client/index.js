/* =========================================================================
   location — client entry.

     view     location        Lokace: the map and what is known (view.js)
     chip     location.state  where I am, in one word; opens the page
     service  location.v1     for the calendar (README.md, „The page“)

   Data: data.js. The server says `location.changed` (event) after every change
   and `location_seen` (frame) after every report of the phone. `location_alert`
   is what the phone rings; an open page says it too, and stays silent inside
   the Android app, which rings by itself.
   ========================================================================= */

import { el, EMBED, kit, state as shell, toast } from '/js/sdk/kit.js';
import { createData } from './data.js';
import { createWindows } from './windows.js';
import { createView } from './view.js';
import { mountEventPlace } from './eventplace.js';
import { chip as chipOf } from '../shared/words.js';

export default function register(k) {
  const data = createData(k);
  const windows = createWindows(k, data);
  const shared = k.role() === 'kiosk' || k.role() === 'bubble' || EMBED;     // a screen by the bed or a small window: no chip, no question
  let page = null, chip = null;

  k.view({
    id: 'location', css: './view.css', className: 'view--wide view--fit',
    mount: (section) => { page = createView(k, data, windows, section); },
    enter: () => { page.enter(); paintChip(); },
    leave: () => { setTimeout(paintChip); },
    unmount: () => { page.destroy(); page = null; },
  });

  /* ---- the tag in the header ------------------------------------------------- */

  if (!shared) k.headerChip({
    id: 'state', order: 35,
    mount: (node) => { chip = node; paintChip(); },
    unmount: () => { chip = null; },
  });

  /** Nothing while tracking is off, and nothing on the page itself: the plate says it there. */
  function paintChip() {
    if (!chip) return;
    const c = k.nav.current() === 'location' ? null : chipOf(data.state);
    if (!c) { chip.textContent = ''; return; }
    let b = chip.firstChild;
    if (!b) {
      b = el('button.locchip', { type: 'button', onclick: () => k.nav.go('location') }, [el('i', { 'aria-hidden': 'true' }), el('span.desk-only'), el('span.phone-only')]);
      chip.append(b);
    }
    b.dataset.tone = c.tone;
    b.children[1].textContent = c.text;
    b.children[2].textContent = c.short;
    b.setAttribute('aria-label', c.aria);
    b.title = `${c.aria}. Otevřít Lokace`;
  }

  /* ---- the evening question ---------------------------------------------------- */

  const typing = () => { const a = document.activeElement; return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'range' && a.value); };

  /** Opens itself once per question on each device; later it waits on the plate. True = it is open. */
  function ask(force = false) {
    const p = data.state && data.state.proposal;
    if (windows.isAsking()) return true;
    if (!p || document.visibilityState !== 'visible') return false;
    if (!force && (shared || k.settings.get('asked', null) === p.at || typing() || document.querySelector('.sheet:not([hidden])'))) return false;
    k.settings.set('asked', p.at);
    windows.openWorld({ ask: true });
    return true;
  }

  /* ---- what the server says ----------------------------------------------------- */

  /** Two short notes, lower than the message watcher's: silent while Kacey is muted. */
  function ping() {
    const ctx = !shell.muted && kit.voice.uiAudio();
    if (!ctx) return;
    [[1175, 0], [1568, 0.14]].forEach(([hz, after]) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain(), at = ctx.currentTime + after;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.2, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(at); osc.stop(at + 0.22);
    });
  }

  k.on('location_alert', async (m) => {
    if (EMBED || k.role() === 'bubble') return;
    if (document.visibilityState === 'visible' && !shared && !window.KaceyNative) ping();
    const world = String(m.id).startsWith('world:');
    if (world) { await data.load(); if (ask()) return; }
    toast([m.title, m.text].filter(Boolean).join(': '), { open: () => { if (world) ask(true); else k.nav.go('location'); } });
  });
  k.on('location_seen', () => data.seen());
  k.events.on('location.changed', () => { data.load(); });
  k.events.on('net:ready', () => { data.load(); });

  const look = () => { if (document.visibilityState === 'visible') { paintChip(); ask(); } };
  const timer = setInterval(look, 30000);
  document.addEventListener('visibilitychange', look);
  k.onDispose(() => { clearInterval(timer); document.removeEventListener('visibilitychange', look); });
  data.on(() => { paintChip(); ask(); });

  /* ---- location.v1 --------------------------------------------------------------- */

  k.provide('location.v1', {
    transfers: (from, to) => data.call(`transfers?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).then((r) => r.transfers),
    eventPlaces: (ids) => (ids && ids.length ? data.call(`event-places?ids=${ids.map(encodeURIComponent).join(',')}`).then((r) => r.places) : Promise.resolve({})),
    /** The server's view(), without the position. */
    state: () => { if (!data.state) return null; const { last, ...view } = data.state; return view; },
    onChange: (fn) => data.onChange(fn),
    openTransfer: (opts) => windows.openTransfer(opts || {}),
    mountEventPlace: (host, event) => mountEventPlace(k, data, windows, host, event),
  });

  data.load();
}
