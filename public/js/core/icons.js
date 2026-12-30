/* =========================================================================
   ICONS — one set, drawn for the "Signál" look: paths around 0,0 in ±8,
   stroke 1.6, no rounding. k.ui.icon(name) for plugins; a manifest names one
   in nav.icon. An unknown name is a square, so a plugin's menu entry always
   has something in front of it.
   ========================================================================= */

export var ICONS = {
  cursor: 'M-5,-7 L6,0 L0,1.5 L-3,7 Z',
  text: 'M-6,-6 L6,-6 M0,-6 L0,7 M-3,7 L3,7',
  rect: 'M-7,-5 L7,-5 L7,5 L-7,5 Z',
  undo: 'M-3,-6 L-7,-2 L-3,2 M-7,-2 L6,-2 L6,6 L-2,6',
  redo: 'M3,-6 L7,-2 L3,2 M7,-2 L-6,-2 L-6,6 L2,6',
  lock: 'M-6,-1 L6,-1 L6,7 L-6,7 Z M-4,-1 L-4,-7 L4,-7 L4,-1',
  unlock: 'M-6,-1 L6,-1 L6,7 L-6,7 Z M-4,-1 L-4,-7 L4,-7 L4,-4',
  play: 'M-4,-6 L6,0 L-4,6 Z',
  pause: 'M-4,-6 L-4,6 M4,-6 L4,6',
  tick2: 'M-6,0 L-2,5 L7,-5',
  moon: 'M2,-7 L-3,-5 L-6,0 L-3,5 L2,7 L6,5 L2,3 L0,0 L2,-3 L6,-5 Z',
  monitor: 'M-8,-6 L8,-6 L8,4 L-8,4 Z M-4,7 L4,7',
  note: 'M-6,-7 L6,-7 L6,3 L2,7 L-6,7 Z M0,-3 L0,3 M-3,0 L3,0',
  bin: 'M-6,-5 L6,-5 M-4,-5 L-4,7 L4,7 L4,-5 M-2,-8 L2,-8',
  grip: 'M-2,-5 L-2,-3 M2,-5 L2,-3 M-2,-1 L-2,1 M2,-1 L2,1 M-2,3 L-2,5 M2,3 L2,5',
  chat: 'M-7,-6 L7,-6 L7,4 L-2,4 L-6,7 L-6,4 L-7,4 Z',
  cal: 'M-7,-5 L7,-5 L7,7 L-7,7 Z M-7,-1 L7,-1 M-3,-8 L-3,-4 M3,-8 L3,-4',
  list: 'M-7,-5 L-4,-5 M-1,-5 L7,-5 M-7,0 L-4,0 M-1,0 L7,0 M-7,5 L-4,5 M-1,5 L7,5',
  book: 'M-6,-7 L6,-7 L6,7 L-6,7 Z M-2.5,-7 L-2.5,7',
  more: 'M-7,-1 L-5,-1 L-5,1 L-7,1 Z M-1,-1 L1,-1 L1,1 L-1,1 Z M5,-1 L7,-1 L7,1 L5,1 Z',
  bulb: 'M-5,-2 L-5,-5 L-3,-7 L3,-7 L5,-5 L5,-2 L2.5,1 L2.5,4 L-2.5,4 L-2.5,1 Z M-2,7 L2,7',
  mic: 'M-2.5,-7 L2.5,-7 L2.5,1 L-2.5,1 Z M-5.5,-1 L-5.5,4 L5.5,4 L5.5,-1 M0,4 L0,7.5',
  clip: 'M4,-3 L-2,3 L-4,1 L3,-6 L6,-3 L-2,6 L-6,3',
  tick: 'M-3.6,0 L-1,2.8 L3.8,-3',
  back: 'M2.5,-5 L-2.5,0 L2.5,5',
  fwd: 'M-2.5,-5 L2.5,0 L-2.5,5',
  up: 'M0,7 L0,-6 M-5,-1 L0,-6 L5,-1',
  plus: 'M-6,0 L6,0 M0,-6 L0,6',
  x: 'M-4.5,-4.5 L4.5,4.5 M4.5,-4.5 L-4.5,4.5',
  arrow: 'M-6,0 L6,0 M1,-5 L6,0 L1,5',
  find: 'M-6,-6 L3,-6 L3,3 L-6,3 Z M3,3 L7,7',
  clock: 'M-7,-7 L7,-7 L7,7 L-7,7 Z M0,-4 L0,1 L4,1',
  sun: 'M-3,-3 L3,-3 L3,3 L-3,3 Z M0,-8 L0,-6 M0,6 L0,8 M-8,0 L-6,0 M6,0 L8,0 M-6,-6 L-5,-5 M5,5 L6,6 M-6,6 L-5,5 M5,-5 L6,-6',
  doc: 'M-5,-7 L5,-7 L5,7 L-5,7 Z M-2,-3 L2,-3 M-2,0 L2,0 M-2,3 L1,3',
  rule: 'M-7,-4 L7,-4 M-7,4 L7,4 M-3,-7 L-3,-1 M3,1 L3,7',
  pic: 'M-7,-6 L7,-6 L7,6 L-7,6 Z M-7,3 L-3,-1 L1,3 L3,1 L7,4',
  board: 'M-7,-6 L-1,-6 L-1,0 L-7,0 Z M2,1 L7,1 L7,6 L2,6 Z M-4,0 L-4,4 L2,4',
  box: 'M-7,-2 L7,-2 L7,6 L-7,6 Z M-5,-2 L-5,-6 L5,-6 L5,-2 M-2,2 L2,2',
  eye: 'M-8,0 L-4,-4 L4,-4 L8,0 L4,4 L-4,4 Z M-1,-1 L1,-1 L1,1 L-1,1 Z',
  set: 'M-7,-4 L7,-4 M-7,4 L7,4 M-4,-6 L0,-6 L0,-2 L-4,-2 Z M1,2 L5,2 L5,6 L1,6 Z',
  plug: 'M-5,-3 L5,-3 L5,2 L2,5 L-2,5 L-5,2 Z M-2,-7 L-2,-3 M2,-7 L2,-3 M0,5 L0,8',
  pin: 'M-5,-7 L5,-7 L5,1 L0,7 L-5,1 Z M-1,-3 L1,-3 L1,-1 L-1,-1 Z',
  way: 'M-7,-7 L-3,-7 L-3,-3 L-7,-3 Z M3,3 L7,3 L7,7 L3,7 Z M0,-5 L5,-5 L5,0',
  here: 'M-3,-3 L3,-3 L3,3 L-3,3 Z M0,-8 L0,-5 M0,5 L0,8 M-8,0 L-5,0 M5,0 L8,0',
  minus: 'M-6,0 L6,0'
};

/* Names plugins used before the set existed. */
var ALIAS = { puzzle: 'plug', calendar: 'cal', check: 'list', image: 'pic', bell: 'eye', tray: 'box', moon2: 'moon', search: 'find', settings: 'set' };

var NS = 'http://www.w3.org/2000/svg';

/** An <svg> node of the icon, `size` px (18). Decorative: name the button itself. */
export function icon(name, size) {
  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-9 -9 18 18');
  svg.setAttribute('width', size || 18);
  svg.setAttribute('height', size || 18);
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  var path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name] || ICONS[ALIAS[name]] || ICONS.rect);
  svg.appendChild(path);
  return svg;
}

/** The same as markup, for a module that builds its shell from a string. */
export function iconHtml(name, size) {
  return '<svg class="ic" viewBox="-9 -9 18 18" width="' + (size || 18) + '" height="' + (size || 18) +
    '" aria-hidden="true"><path d="' + (ICONS[name] || ICONS[ALIAS[name]] || ICONS.rect) + '"/></svg>';
}
