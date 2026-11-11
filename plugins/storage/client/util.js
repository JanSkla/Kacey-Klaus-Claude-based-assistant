/* =========================================================================
   storage plugin — small pure helpers of the Úložiště page (Kacey 1
   public/js/views/storage.js: words, sizes, dates, the device, the URLs).
   ========================================================================= */

export function plural(n, one, few, many) { return n === 1 ? one : n >= 2 && n <= 4 ? few : many; }
export function souboru(n) { return n + ' ' + plural(n, 'soubor', 'soubory', 'souborů'); }

export function size(bytes) {
  var b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  var units = ['kB', 'MB', 'GB', 'TB'], u = -1;
  do { b /= 1024; u++; } while (b >= 1024 && u < units.length - 1);
  return (b >= 100 || u === 0 ? Math.round(b) : b.toFixed(1)).toString().replace('.', ',') + ' ' + units[u];
}

export function when(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var now = new Date();
  var clock = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  var y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'dnes ' + clock;
  if (d.toDateString() === y.toDateString()) return 'včera ' + clock;
  return d.getDate() + '. ' + (d.getMonth() + 1) + '.' + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + clock;
}

export var FROM = { desktop: 'z počítače', phone: 'z telefonu', kacey: 'od Kacey' };

export function ext(name) {
  var m = /\.([a-z0-9]{1,5})$/i.exec(String(name || ''));
  return m ? m[1].toUpperCase() : '';
}

export function fold(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

/** Which kind of device this page runs on — the row says where a file came from. */
export function device() {
  return (window.matchMedia && matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 760 ? 'phone' : 'desktop';
}

/** A fetch path: the live plugin answers at the frozen root /api/storage…; a
    candidate only under its own /p/storage@candidate/api/storage…. */
export function apiPath(k, rel) {
  return k && k.candidate ? '/p/' + k.id + '/' + rel : '/' + rel;
}

/* A link (download, náhled): relative on purpose for the live plugin — a plain
   link is not rewritten by the comparison's shim, but its <base href="/preview/">
   does move a relative one onto the preview's server (Kacey 1 behaviour). */
export function linkPath(k, rel) {
  return k && k.candidate ? '/p/' + k.id + '/' + rel : rel;
}
