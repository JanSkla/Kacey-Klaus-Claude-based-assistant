/* =========================================================================
   SUN — sunrise and sunset from coordinates and a date. Pure: no DOM, no
   storage, no network (core/test/sun-theme.mjs; the Android app has the same
   sum in Sun.kt).

   The usual sunrise equation, right to a minute or two at our latitudes. All
   times are instants (epoch ms), so a change of the clocks cannot move them.
   ========================================================================= */

export var PLACE = { name: 'Praha', lat: 50.08, lon: 14.42 };   // the weather plugin's default
export var MODES = ['auto', 'day', 'evening'];

var DAY = 86400000, RAD = Math.PI / 180;
function sin(d) { return Math.sin(d * RAD); }
function cos(d) { return Math.cos(d * RAD); }

export function validPlace(p) {
  return !!p && typeof p.lat === 'number' && typeof p.lon === 'number' &&
    isFinite(p.lat) && isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

/* { rise, set } of the calendar day y-m-d (m from 1), or null: no such place,
   or a day the sun does not rise or set there. */
export function sunTimes(y, m, d, lat, lon) {
  if (!validPlace({ lat: lat, lon: lon })) return null;
  var n = Date.UTC(y, m - 1, d, 12) / DAY + 2440587.5 - 2451545 + 0.0008;
  var js = n - lon / 360;
  var M = 357.5291 + 0.98560028 * js;
  var L = M + 1.9148 * sin(M) + 0.02 * sin(2 * M) + 0.0003 * sin(3 * M) + 282.9372;
  var transit = 2451545 + js + 0.0053 * sin(M) - 0.0069 * sin(2 * L);
  var sd = sin(L) * sin(23.4397);
  var cw = (sin(-0.833) - sin(lat) * sd) / (cos(lat) * Math.sqrt(1 - sd * sd));
  if (!(cw >= -1 && cw <= 1)) return null;
  var w = Math.acos(cw) / RAD / 360;
  var ms = function (jd) { return Math.round((jd - 2440587.5) * DAY); };
  return { rise: ms(transit - w), set: ms(transit + w) };
}

/* Is it light at `now`, and when does that change? The neighbouring days are
   asked too: after midnight the last sunset was yesterday's, and a device may
   sit in another time zone than the place. When the sum cannot be done it is
   day (ok: false, next: null). */
export function daylight(now, place) {
  var t = Number(now), at = new Date(t), days = [];
  if (!validPlace(place) || isNaN(t)) return { day: true, next: null, ok: false };
  for (var i = -1; i <= 1; i++) {
    var x = new Date(at.getFullYear(), at.getMonth(), at.getDate() + i, 12);
    var s = sunTimes(x.getFullYear(), x.getMonth() + 1, x.getDate(), place.lat, place.lon);
    if (!s) return { day: true, next: null, ok: false };
    days.push(s);
  }
  var day = days.some(function (s) { return t >= s.rise && t < s.set; });
  var next = days.reduce(function (all, s) { return all.concat(s.rise, s.set); }, [])
    .filter(function (e) { return e > t; }).sort(function (a, b) { return a - b; })[0];
  return { day: day, next: next === undefined ? null : next, ok: true };
}

/* The look for this moment: a manual choice wins, 'auto' follows the sun. */
export function themeAt(now, mode, place) {
  if (mode === 'day' || mode === 'evening') return { theme: mode, next: null, ok: true };
  var d = daylight(now, place);
  return { theme: d.day ? 'day' : 'evening', next: d.next, ok: d.ok };
}
