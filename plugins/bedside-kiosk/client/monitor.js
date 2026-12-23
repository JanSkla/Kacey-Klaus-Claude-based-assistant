/* bedside-kiosk — pure painters for the lock button and the second monitor
   group (Kacey 1: public/js/ui/screenlock.js render(), controller.js
   renderMonitor()/whenWord()). */

/** The screen with a padlock: shut while the screen may not go dark. */
export function lockSvg() {
  return '<svg class="ic" viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true">' +
    '<path d="M-6,-1 L6,-1 L6,7 L-6,7 Z"/>' +
    '<g id="screenLockShut" style="display:none"><path d="M-4,-1 L-4,-7 L4,-7 L4,-1"/></g>' +
    '<g id="screenLockOpen"><path d="M-4,-1 L-4,-7 L4,-7 L4,-4"/></g>' +
    '</svg>';
}

export function lockLabels(locked) {
  return {
    aria: locked ? 'Obrazovka je vždy zapnutá — vypnout zámek' : 'Nechat obrazovku vždy zapnutou',
    title: locked
      ? 'Obrazovka vždy zapnutá — klepnutím ji zase nechat zhasnout'
      : 'Obrazovka zhasne po nečinnosti — klepnutím ji nechat vždy zapnutou'
  };
}

/** 'v 21:04' today, 'včera 23:12', or '6. 10. 23:12'. */
export function whenWord(iso, now) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  var day = new Date(d); day.setHours(0, 0, 0, 0);
  var today = now ? new Date(now) : new Date(); today.setHours(0, 0, 0, 0);
  var ago = Math.round((today - day) / 864e5);
  return ago === 0 ? 'v ' + hm : ago === 1 ? 'včera ' + hm : d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + hm;
}

/** "Obrazovka vždy zapnutá": the header's lock as a row. */
export function lockView(ui, locked, onToggle) {
  return ui.setting({
    title: 'Obrazovka vždy zapnutá', meta: 'stejný zámek je i nahoře v liště',
    control: ui['switch']({ on: locked, label: 'Obrazovka vždy zapnutá', onChange: function (v) { onToggle(v); } })
  });
}

/** The second monitor: its row, the last change, how to end it. */
export function monitorView(ui, monitor, busy, onToggle) {
  var m = monitor || {};
  var on = m.state === 'on';
  var usable = on || !!m.available;
  var meta = !monitor ? 'zjišťuji…'
    : !usable ? (m.why || 'tady nejde')
    : busy ? (busy === 'on' ? 'spojuji s počítačem, asi 10 s' : 'vypínám, vrací se Kacey')
    : on ? 'plocha počítače je na obrazovce u postele' : 'rozšíří plochu počítače, naběhne asi za 10 s';
  var last = !m.since ? '' : 'Naposledy: ' + (m.error ? m.error + ', ' + whenWord(m.since).replace(/^v /, 'dnes ') : (on ? 'zapnuto ' : 'vypnuto ') + whenWord(m.since));
  return [
    ui.setting({
      title: 'Druhý monitor', meta: meta,
      control: ui['switch']({ on: on, label: 'Druhý monitor', disabled: !usable, busy: !!busy, onChange: function (v) { onToggle(v); } })
    }),
    last ? ui.text({ text: last, kind: 'last' }) : null,
    usable ? ui.text({ kind: 'last', text: 'Ukončíš ho tady, nebo na notebooku Ctrl+Alt+Shift+Q.' }) : null
  ];
}
