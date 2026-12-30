/* The film kit: everything a film draws is a pure function of the time t (seconds). */
import { ICONS } from './icons.js';
const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get('theme') || 'day';
const S = document.getElementById('s');
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a, b, p) => a + (b - a) * p;
export const ease = {
  lin: (x) => x, out: (x) => 1 - (1 - x) ** 3, in: (x) => x ** 3, io: (x) => (x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  back: (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2, snap: (n) => (x) => Math.round(x * n) / n,   // snap(4): in 4 pixel-like steps
};
/** progress 0..1 of t between a and b */
export const p = (t, a, b, e = ease.out) => e(clamp((t - a) / (b - a)));
/** 1 inside a..b, with fades of f seconds: for things that come and go */
export const hold = (t, a, b, f = .25) => Math.min(p(t, a, a + f), 1 - p(t, b - f, b, ease.in));
export const el = (html, x = 0, y = 0, parent = S) => { const d = document.createElement('div'); d.innerHTML = html.trim(); const n = d.firstElementChild; n.classList.add('a'); parent.appendChild(n); put(n, { x, y }); return n; };
/** x, y in px, s scale, r degrees, o opacity; anything else is a style. s and r turn about origin (default the middle). */
export const put = (n, { x, y, s = 1, r = 0, o, origin, ...css }) => {
  n._x = x ?? n._x ?? 0; n._y = y ?? n._y ?? 0;
  n.style.transform = `translate(${n._x}px,${n._y}px) rotate(${r}deg) scale(${s})`;
  n.style.transformOrigin = origin || '50% 50%';
  if (o !== undefined) { n.style.opacity = o; n.style.visibility = o <= 0.001 ? 'hidden' : 'visible'; }
  for (const k in css) k.startsWith('--') ? n.style.setProperty(k, css[k]) : (n.style[k] = css[k]);
  return n;
};
export const icon = (name, size = 40, sw = 1.6) => `<svg class="i" viewBox="-9 -9 18 18" width="${size}" height="${size}" style="stroke-width:${sw}"><path d="${ICONS[name] || (() => { throw new Error('no icon ' + name); })()}"/></svg>`;
/** Kacey's four-pointed star */
export const star = (size = 40, color = 'var(--spark)') => `<svg width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges" style="display:block"><path fill="${color}" d="M5 1h2v3h1v1h3v2h-3v1h-1v3h-2v-3h-1v-1h-3v-2h3v-1h1z"/></svg>`;
let sky = null;
/** the pixel sun or moon of the app: await sky('sun', 200) */
export const skyHtml = async (which, size) => { sky ||= new DOMParser().parseFromString(await (await fetch('sky.svg')).text(), 'image/svg+xml'); return `<svg viewBox="0 0 56 56" width="${size}" height="${size}" shape-rendering="crispEdges" style="display:block">${sky.getElementById(which).innerHTML}</svg>`; };
/** a window: the accent bar with a title in capitals, a 3px frame. body is html */
export const win = (title, x, y, w, h, body = '') => el(`<div class="win" style="width:${w}px;height:${h}px"><div class="bar">${title}</div>${body}</div>`, x, y);
/** the first n letters of a text, as if typed between a and b */
export const typed = (text, t, a, b) => text.slice(0, Math.round(text.length * p(t, a, b, ease.lin)));
/** a pointer. cursor.at(t, [[time, x, y], …], [click times]) */
export const cursor = (size = 46) => {
  const n = el(`<svg width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges"><path d="M1 0h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1H6v1h1v2H5v-2H4v1H3v1H2v1H1Z" fill="var(--ink)" stroke="var(--bg)" stroke-width=".7"/></svg>`);
  const ring = el(`<div style="width:64px;height:64px;border:4px solid var(--ink)"></div>`);
  n.at = (t, path, clicks = []) => {
    let i = path.findIndex((k) => k[0] > t); let x, y;
    if (i === 0) [, x, y] = path[0]; else if (i < 0) [, x, y] = path.at(-1);
    else { const A = path[i - 1], B = path[i], e = p(t, A[0], B[0], ease.io); x = mix(A[1], B[1], e); y = mix(A[2], B[2], e); }
    const c = clicks.find((k) => t >= k && t < k + .4);
    put(n, { x, y, s: c !== undefined && t < c + .15 ? .82 : 1, origin: '0 0', o: 1, zIndex: 90 });
    put(ring, { x: x - 32, y: y - 32, s: c === undefined ? 0 : mix(.3, 1.3, p(t, c, c + .4)), o: c === undefined ? 0 : 1 - p(t, c, c + .4, ease.in), zIndex: 89 });
  };
  n.hide = () => { put(n, { o: 0 }); put(ring, { o: 0 }); };
  return n;
};
/** a finger instead of the pointer, for the phone */
export const finger = () => { const c = cursor(1); c.innerHTML = ''; c.style.cssText += 'width:44px;height:44px;margin:-22px 0 0 -22px;background:var(--ink);opacity:.85;border-radius:50%!important'; return c; };
/** the line at the foot that says what is going on: caps([[from, to, 'Řekneš úkol'], …]).at(t). At most 26 letters. */
export const caps = (list) => { const n = el('<div class="cap"><span></span><b style="font-weight:600"></b></div>'); n.firstElementChild.innerHTML = star(26); return { at: (t) => { const c = list.find((k) => t >= k[0] && t < k[1]); put(n, { o: c ? hold(t, c[0], c[1], .18) : 0 }); if (c) n.lastElementChild.textContent = c[2]; } }; };
export { S as stage, ICONS };
