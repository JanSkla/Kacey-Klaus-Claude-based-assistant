/* =========================================================================
   THEME — day and evening ("Signál").

   Two fixed sets of colours in styles.css, picked by <html data-theme>. From
   sunrise to sunset it is day, otherwise evening; the place is the one in the
   weather plugin's settings (GET /api/place, also while that plugin is off).
   The choice Podle času / Den / Večer is this device's and always wins.

   Only the look follows this. The lights, the alarm, the bedtime reminders and
   the night run have their own clocks.
   ========================================================================= */

import { LS_THEME, LS_THEME_NOW, LS_PLACE } from '../core/state.js';
import { MODES, PLACE, themeAt, validPlace } from '../core/sun.js';

var mode = 'auto', place = PLACE, now = { theme: 'day', next: null, ok: true };
var forced = null, timer = 0, fns = [], placeAt = 0;
var HOUR = 3600000;

function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function write(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private mode */ } }

/* Work it out again and paint. Called at the switch itself and whenever the
   clock may have jumped: waking up, a new day, coming back to the page. */
export function refreshTheme() {
  clearTimeout(timer);
  now = themeAt(Date.now(), forced || mode, place);
  var root = document.documentElement;
  root.setAttribute('data-theme', now.theme);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#08080B');
  if (!forced) { write(LS_THEME_NOW, JSON.stringify({ theme: now.theme, until: now.next })); tellPhone(); }
  // At most an hour ahead: a timer does not know about sleep or a changed clock.
  timer = setTimeout(refreshTheme, now.next ? Math.min(HOUR, Math.max(1000, now.next - Date.now() + 500)) : HOUR);
  fns.forEach(function (fn) { fn(themeInfo()); });
}

/* The Android app draws a few screens of its own (android/…/Look.kt): it does
   the same sum from the same choice and place. An older app has no setTheme. */
function tellPhone() {
  var phone = window.KaceyNative;
  try { if (phone && phone.setTheme) phone.setTheme(mode, place.lat, place.lon); } catch (e) { /* the page's own look stands */ }
}

export function themeInfo() { return { mode: mode, theme: now.theme, next: now.next, ok: now.ok, place: place, forced: !!forced }; }

/* fn(info) now and after every change; returns an unsubscribe. */
export function onTheme(fn) {
  fns.push(fn); fn(themeInfo());
  return function () { fns = fns.filter(function (f) { return f !== fn; }); };
}

export function setThemeMode(m) {
  mode = MODES.indexOf(m) === -1 ? 'auto' : m;
  forced = null;
  write(LS_THEME, mode);
  refreshTheme();
}

/* "Teď je den. Večer začne se západem slunce, dnes v 16:02." */
export function themeSentence(info, at) {
  if (info.mode !== 'auto') return info.theme === 'day' ? 'Pořád den, ať je kolik chce.' : 'Pořád večer, ať je kolik chce.';
  if (info.forced) return 'Vzhled teď určuje odkaz, kterým se Kacey otevřela.';
  if (!info.ok || !info.next) return 'Západ slunce se nepodařilo spočítat, platí den. Místo se nastavuje u počasí.';
  var n = new Date(info.next), t = at || new Date();
  var when = (n.getDate() === t.getDate() ? 'dnes' : 'zítra') + ' v ' + n.getHours() + ':' + String(n.getMinutes()).padStart(2, '0');
  return info.theme === 'day'
    ? 'Teď je den. Večer začne se západem slunce, ' + when + '.'
    : 'Teď je večer. Den začne s východem slunce, ' + when + '.';
}

function loadPlace() {
  if (Date.now() - placeAt < 60000) return;
  placeAt = Date.now();
  fetch('/api/place').then(function (r) { return r.ok ? r.json() : null; }).then(function (p) {
    if (!validPlace(p)) return;
    place = p; write(LS_PLACE, JSON.stringify(p));
    refreshTheme();
  }).catch(function () { /* offline: the last known place */ });
}

function woke() { if (document.visibilityState !== 'hidden') { refreshTheme(); loadPlace(); } }

/* Called once from app.js. */
export function initTheme() {
  try { localStorage.removeItem('kacey.hue'); } catch (e) { /* Kacey 1's accent hue: gone */ }
  var saved = read(LS_THEME);
  if (MODES.indexOf(saved) !== -1) mode = saved;
  try { var p = JSON.parse(read(LS_PLACE) || 'null'); if (validPlace(p)) place = p; } catch (e) { /* a broken value */ }
  // ?theme=day|evening for this load only (screenshots, a framed copy).
  var q = /[?&]theme=(day|evening)\b/.exec(location.search);
  if (q) forced = q[1];
  refreshTheme();
  loadPlace();
  document.addEventListener('visibilitychange', woke);
  window.addEventListener('pageshow', woke);
  window.addEventListener('focus', woke);
  window.addEventListener('storage', function (ev) {
    if (ev.key !== LS_THEME) return;
    mode = MODES.indexOf(ev.newValue) === -1 ? 'auto' : ev.newValue;
    refreshTheme();
  });
}
