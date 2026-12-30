/* Lokace a přesuny: leaving school a reminder rings, on the way the pin swells, at home it stands small again. */
import { el, put, p, mix, ease, clamp, caps, star, stage } from '../kit.js';
/* the pin on a pixel grid of 14 × 19: half widths of its rows */
const HALF = [3, 5, 6, 6, 7, 7, 7, 7, 7, 6, 6, 5, 5, 4, 3, 3, 2, 1, 1];
const pin = () => {
  const row = (n, y, w, c) => `<rect x="${7 - w}" y="${y}" width="${2 * w}" height="1.02" fill="${c}"/>`;
  const edge = HALF.map((w, y) => row(0, y, w, 'var(--ink)')).join('');
  const fill = HALF.map((w, y) => { const m = Math.min(w, HALF[y - 1] ?? 0, HALF[y + 1] ?? 0) - (w === (HALF[y - 1] ?? 0) || w === (HALF[y + 1] ?? 0) ? 1 : 0); return m > 0 ? row(0, y, Math.min(m, w - 1), 'var(--acc)') : ''; }).join('');
  return `<svg viewBox="-1 0 16 19" width="320" height="380" shape-rendering="crispEdges" style="display:block;overflow:visible">${edge}${fill}<path fill="var(--ink)" d="M5 4h4v1h1v4h-1v1h-4v-1h-1v-4h1z"/></svg>`;
};
const A = [0, 0], B = [560, -104];                                        // Škola, Byt in the map's own px
const V = [[-620, 26], [-430, 14], [-290, 14], [-110, 26], [70, 14], [210, 14], [330, 34], [470, 14], [640, 14], [760, 26], [900, 14], [1080, 14]];
const HZ = [[-560, 14], [-430, 26], [-330, 14], [-215, 14], [-95, 34], [60, 14], [175, 26], [300, 14], [420, 14], [560, 26]];
const map = () => `<svg width="640" height="556" style="display:block"><rect x="-700" y="-640" width="1900" height="1280" fill="var(--l2)"/>
<path d="M343 -416H460V-226H343Z M-277 74H-124V160H-277Z M653 74H745V285H653Z" fill="var(--bg)"/>
<path d="M-700 330L-300 250L100 340L500 230L1200 380" fill="none" stroke="var(--bg)" stroke-width="54"/>
${V.map(([x, w]) => `<path d="M${x} -640V640" stroke="var(--l3)" stroke-width="${w}"/>`).join('')}${HZ.map(([y, w]) => `<path d="M-700 ${y}H1200" stroke="var(--l3)" stroke-width="${w}"/>`).join('')}
<path d="M-700 -500L1200 520" stroke="var(--l3)" stroke-width="30"/></svg>`;
const st = (n) => (x) => Math.round(x * n) / n;
export default { seconds: 8.6, poster: 5.32, build() {
  const view = el('<div style="width:640px;height:556px;overflow:hidden"></div>');
  const m = el(map(), 0, 0, view);
  const areas = [0, 1].map(() => el('<div style="width:200px;height:200px;background:color-mix(in srgb,var(--ink) 20%,transparent);border:3px solid var(--ink)"></div>', 0, 0, view));
  const line = el('<div style="height:10px;background:repeating-linear-gradient(90deg,#78a9ff 0 20px,transparent 20px 34px)"></div>', 0, 0, view);
  const stops = [0, 1].map(() => el('<div style="width:28px;height:28px;background:var(--bg);border:7px solid #78a9ff"></div>', 0, 0, view));
  const labels = ['Škola', 'Byt'].map((n) => el(`<div style="height:46px;padding:0 14px;background:var(--bg);border:3px solid var(--ink);font-size:28px;font-weight:600;line-height:40px;white-space:nowrap">${n}</div>`, 0, 0, view));
  const mark = el(`<div style="width:320px;height:380px">${pin()}</div>`, 0, 0, view);
  const plate = el('<div style="width:576px;height:98px;padding:0 24px;display:flex;align-items:center;gap:22px;border:4px solid var(--ink)"><i style="flex:none;width:36px;height:36px;border:4px solid var(--ink)"></i><b class="pix" style="font-size:76px;text-transform:uppercase;flex:1;white-space:nowrap"></b><span class="pix" style="font-size:44px"></span></div>', 0, 0, view);
  const rings = [0, 1].map(() => el('<div style="width:576px;height:164px;border:5px solid var(--ink)"></div>'));
  const bell = el(`<div style="width:576px;height:164px;padding:0 26px;display:flex;align-items:center;gap:26px;background:var(--ink);color:var(--bg)"><div>${star(92, 'var(--acc)')}</div><div><div style="font-size:30px;font-weight:600">Odcházíš: Škola</div><div class="pix" style="font-size:72px;white-space:nowrap">Koupit chleba</div></div></div>`);
  const cap = caps([[0.4, 2.2, 'Vyrazíš ze školy'], [2.4, 4.4, 'Kacey ti připomene nákup'], [6.2, 8, 'A ví, že už jsi doma']]);
  stage.querySelectorAll('.a').forEach((n) => (n.style.willChange = 'auto'));   // a layer kept at an old scale leaves see-through edges, and ffmpeg then drops frames
  return (t) => {
    const open = p(t, 0, .45, st(8)), out = p(t, 8, 8.5, st(8)), v = Math.min(open, 1 - out);
    put(view, { x: 0, y: 0, clipPath: `inset(${278 * (1 - v)}px ${320 * (1 - v)}px)`, o: v > 0 ? 1 : 0 });
    /* where the owner is on the line, 0 Škola … 1 Byt */
    const f = .21 * p(t, 1.15, 2.05, ease.io) + .79 * p(t, 4.45, 6.3, (x) => mix(x, ease.io(x), .5)), hop = Math.sin(Math.PI * p(t, 4.45, 6.3, ease.lin));
    const sw = hop ** .7, z = mix(1.25, .76, sw);
    const wx = mix(A[0], B[0], mix(f, .5, sw)), wy = mix(A[1], B[1], mix(f, .5, sw)), fy = mix(330, 440, sw);
    const at = ([x, y]) => [320 + (x - wx) * z, fy + (y - wy) * z];
    m.setAttribute('viewBox', `${wx - 320 / z} ${wy - fy / z} ${640 / z} ${556 / z}`);
    const a = at(A), b = at(B), me = at([mix(A[0], B[0], f), mix(A[1], B[1], f)]), way = t >= 2.05 && t < 6.3;
    [a, b].forEach(([x, y], i) => {
      const inside = i ? t >= 6.3 : t < 2.05, pop = i ? p(t, 6.3, 6.6) : 0;
      put(areas[i], { x: x - 100, y: y - 100, s: z * (inside ? 1 : .9) * (1 + .18 * Math.sin(Math.PI * pop)), o: inside ? 1 : .45 });
      put(stops[i], { x: x - 14, y: y - 14, o: way ? 1 : 0 });
      put(labels[i], { x: x - (i ? 38 : 52), y: y + 22, o: 1 });
    });
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dr = p(t, 2.05, 2.5, st(10));
    put(line, { x: a[0], y: a[1] - 5, width: len * dr + 'px', r: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, origin: '0 50%', o: way ? 1 : 0 });
    const drop = p(t, .4, .75, ease.in), land = p(t, 6.3, 6.5, ease.lin), sz = Math.min(mix(.34, .8, sw), t < 1 ? 1 : (me[1] - 134) / 380);
    put(mark, { x: me[0] - 160, y: me[1] - 380 - 400 * (1 - drop), s: sz, origin: '50% 100%', o: t > .4 ? 1 : 0 });
    const loud = way, name = t < 2.05 ? 'Škola' : way ? 'Na cestě' : 'Byt';
    const bump = Math.max(Math.sin(Math.PI * p(t, 2.05, 2.25, ease.lin)), Math.sin(Math.PI * land));
    put(plate, { x: 32, y: 28 - 150 * (1 - p(t, .5, .8)), background: loud ? 'var(--acc)' : 'var(--bg)', s: bump > .01 ? 1 + .05 * bump : 1 });
    plate.children[0].style.background = loud ? '#78a9ff' : 'var(--ink)'; plate.children[1].textContent = name;
    plate.children[2].textContent = t < 2.05 ? 'od 8:00' : way ? 'od 15:30' : 'od 15:55';
    /* the reminder rings */
    const up = p(t, 2.25, 2.5, ease.back), off = p(t, 4.2, 4.45, ease.in), k = t - 2.5, ring = (k > 0 && k < .5) || (k > .8 && k < 1.3), sh = ring ? (Math.floor(k * 25) % 2 ? 7 : -7) : 0;
    put(bell, { x: 32 + sh + 640 * off, y: 372, s: up, o: t > 2.25 && off < 1 ? 1 : 0, zIndex: 5 });
    rings.forEach((r, i) => { const q = p(t, 2.5 + i * .8, 2.95 + i * .8); put(r, { x: 32, y: 372, s: mix(1, 1.12, q), o: q > 0 && q < 1 ? 1 - q : 0 }); });
    cap.at(t);
  };
} };
