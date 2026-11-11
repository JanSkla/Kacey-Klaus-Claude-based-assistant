/* =========================================================================
   lights — the room light in words. Isomorphic: the header chip and the
   Světlo block (client) and describe() (server) say the same thing.

   `st` is the shape of GET /api/lights/state:
     { ok, known, on, name, brightness, mode: 'white'|'color'|null, css }
   ========================================================================= */

/** 'bílá' | 'barva' | '' (Kacey 1 sidenav.js paintLights). */
export function modeWord(st) {
  return st && st.mode === 'white' ? 'bílá' : st && st.mode ? 'barva' : '';
}

/** Is there anything to show? (the chip hides otherwise) */
export function known(st) {
  return !!(st && st.ok && st.known);
}

/** The desktop chip: "96 % · bílá" / "vypnuto". */
export function chipLabel(st) {
  var mode = modeWord(st);
  return st.on ? st.brightness + ' %' + (mode ? ' · ' + mode : '') : 'vypnuto';
}

/** The phone chip says only the brightness (Kacey Phone): "96 %" / "vyp.". */
export function chipShort(st) {
  return st.on ? st.brightness + ' %' : 'vyp.';
}

/** aria-label: "Světla · 96 %, bílá" / "Světla · vypnuto". */
export function chipAria(st) {
  var mode = modeWord(st);
  return 'Světla · ' + (st.on ? st.brightness + ' %' + (mode ? ', ' + mode : '') : 'vypnuto');
}

/** title: "Světla — Lampa · 96 % · otevřít ovládání". */
export function chipTitle(st) {
  return 'Světla — ' + (st.name || 'lampa') + ' · ' + (st.on ? st.brightness + ' %' : 'vypnuto') + ' · otevřít ovládání';
}

/** One line for app_read / the block: "Lampa 96 % · bílá" / "Lampa vypnutá" / "lightsd nedostupné". */
export function sentence(st) {
  if (!known(st)) return 'lightsd nedostupné';
  var mode = modeWord(st);
  return (st.name || 'lampa') + (st.on ? ' ' + st.brightness + ' %' + (mode ? ' · ' + mode : '') : ' vypnutá');
}
