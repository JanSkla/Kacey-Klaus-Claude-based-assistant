/* bedside-kiosk — pure painters for the lock button and the second monitor
   group (Kacey 1: public/js/ui/screenlock.js render(), controller.js
   renderMonitor()/whenWord()). */

/** The screen with a padlock: shut while the screen may not go dark. */
export function lockSvg() {
  return '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">' +
    '<path d="M2.5 4h19v12.5h-19z M8.5 20.5h7 M12 16.5v4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<rect x="8.5" y="10" width="7" height="5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<g id="screenLockShut" style="display:none"><path d="M10 10V8.4a2 2 0 0 1 4 0V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></g>' +
    '<g id="screenLockOpen"><path d="M10 10V8.4a2 2 0 0 1 4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></g>' +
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

/** The group's content: the switch row, the last change, the note. */
export function monitorView(el, monitor, busy, onToggle) {
  var m = monitor || {};
  var on = m.state === 'on';
  var usable = on || !!m.available;
  var meta = !monitor ? 'zjišťuji…'
    : !usable ? (m.why || 'tady nejde')
    : busy ? (busy === 'on' ? 'spojuji s počítačem — asi 10 s' : 'vypínám — vrací se Kacey')
    : on ? 'plocha počítače je na obrazovce u postele' : 'obrazovka u postele jako druhý monitor PC';
  var last = !m.since ? '' : 'Naposledy: ' + (m.error ? m.error + ' · ' + whenWord(m.since).replace(/^v /, 'dnes ') : (on ? 'zapnuto ' : 'vypnuto ') + whenWord(m.since));
  return [
    el('div.srow', [
      el('span.srow__text', [el('b', 'Obrazovka u postele'), el('em', meta)]),
      el('span.srow__state' + (on && !busy ? '.is-acc' : !usable && monitor ? '.is-planned' : ''), { 'aria-live': 'polite' },
        busy ? '…' : on ? 'zapnuto' : usable ? 'vypnuto' : 'nenastaveno'),
      el('button.switch' + (busy ? '.is-busy' : ''), {
        type: 'button', 'aria-pressed': String(on), 'aria-label': 'Druhý monitor',
        disabled: !usable || !!busy,
        onclick: function () { onToggle(!on); }
      }, el('span.switch__knob'))
    ]),
    last ? el('p.srow__last', last) : null,
    el('p.srow__note', 'Obrazovka u postele rozšíří plochu počítače — obraz naběhne asi za 10 s. Ukončíš to tady, nebo na notebooku Ctrl+Alt+Shift+Q — pak se vrátí Kacey.')
  ];
}
