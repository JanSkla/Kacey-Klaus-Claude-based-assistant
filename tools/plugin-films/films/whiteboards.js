/* Whiteboardy: ideas land anyhow, Kacey draws areas round them, arrows join them; then the whole board shrinks into one dot of the next one. */
import { el, put, p, mix, ease, typed, star, caps, cursor } from '../kit.js';
const PIC = {   // pictures dropped on the board, 16×16
  tent: ['#1D4A2C', [[0, 0, 16, 11, '#2B3F8C'], [12, 1, 2, 2, '#F2EBC8'], [2, 2, 1, 1, '#FFFFFF'], [5, 1, 1, 1, '#FFFFFF'], [7, 2, 2, 1, '#F6F3EA'], ...[...Array(10)].map((_, i) => [7 - Math.round(i * .7), 3 + i, 2 + Math.round(i * .7) * 2, 1, i % 3 === 2 ? '#D8622A' : '#F0843C']), ...[...Array(6)].map((_, i) => [7 - Math.round(i * .4), 7 + i, 2 + Math.round(i * .4) * 2, 1, '#2A1420'])]],
  boot: ['#2F7F78', [[4, 2, 5, 8, '#B4632A'], [4, 8, 9, 4, '#B4632A'], [3, 12, 11, 2, '#2A1B12'], [4, 2, 5, 1, '#F0C48A'], [7, 4, 2, 1, '#FFFFFF'], [7, 6, 2, 1, '#FFFFFF'], [8, 8, 2, 1, '#FFFFFF']]],
  ticket: ['#6E4A30', [[2, 4, 12, 8, '#F6F3EA'], [1, 5, 1, 2, '#F6F3EA'], [1, 9, 1, 2, '#F6F3EA'], [14, 5, 1, 2, '#F6F3EA'], [14, 9, 1, 2, '#F6F3EA'], [10, 4, 1, 1, '#6E4A30'], [10, 6, 1, 1, '#6E4A30'], [10, 8, 1, 1, '#6E4A30'], [10, 10, 1, 1, '#6E4A30'], [4, 6, 5, 1, '#333333'], [4, 8, 4, 1, '#8A8A8A'], [12, 6, 1, 4, '#C8443C']]],
  map: ['#7FB77A', [[0, 0, 5, 16, '#93C98C'], [10, 0, 6, 16, '#6BA567'], [0, 11, 16, 2, '#6FB4E0'], [2, 3, 3, 1, '#F6F3EA'], [5, 3, 1, 4, '#F6F3EA'], [6, 6, 4, 1, '#F6F3EA'], [9, 4, 1, 2, '#F6F3EA'], [10, 2, 4, 4, '#C8443C'], [11, 6, 2, 2, '#C8443C'], [11, 3, 2, 2, '#FFFFFF']]],
};
const svg = (k) => `<svg viewBox="0 0 16 16" width="100%" height="100%" shape-rendering="crispEdges" style="display:block;background:${PIC[k][0]}">${PIC[k][1].map(([x, y, w, h, c]) => `<rect x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" fill="${c}"/>`).join('')}</svg>`;
const YEL = '#d2a106', PNK = '#ee5396', GRN = '#24a148';
const AREA = [{ c: PNK, w: 'Zařídit', r: [32, 28, 272, 208] }, { c: YEL, w: 'Sbalit', r: [336, 28, 272, 208] }];
const S = 112;
//        picture, thrown from, lands at, goes to
const CARDS = [['ticket', [-160, 40], [70, 262], [50, 104]], ['tent', [700, -60], [214, 60], [354, 104]], ['map', [300, -160], [452, 226], [174, 104]], ['boot', [720, 500], [330, 334], [478, 104]]];
const TXT = { a: [60, 68], b: [176, 388], w: 288, h: 128 };
export default { seconds: 8.4, poster: 6.2, build() {
  const dots = [0, 1].map(() => el('<div style="width:640px;height:640px;background-image:radial-gradient(circle,var(--line2) 2.4px,transparent 2.8px);background-size:40px 40px;background-position:12px 12px"></div>'));
  const world = el('<div style="width:640px;height:560px"></div>');
  const areas = AREA.map((a) => el(`<div style="border:5px solid ${a.c};background:color-mix(in srgb,${a.c} 24%,var(--bg));overflow:hidden"><b class="pix" style="position:absolute;left:16px;top:10px;font-size:54px;font-weight:600;white-space:nowrap">${a.w}</b></div>`, 0, 0, world));
  const links = el(`<svg width="640" height="560" viewBox="0 0 640 560" style="overflow:visible;fill:none;stroke:var(--ink);stroke-width:10"><path d="M168 240L250 362"/><path d="M472 240L390 362"/><g style="fill:var(--ink);stroke:none"><path d="M262 382L267 345L228 371z"/><path d="M378 382L373 345L412 371z"/></g></svg>`, 0, 0, world);
  const [l1, l2, heads] = links.children, L = 148; for (const l of [l1, l2]) l.style.strokeDasharray = `${L} ${L}`;
  const txt = el(`<div style="background:var(--l2);border:4px solid var(--line2);border-left:14px solid ${GRN};display:flex;align-items:center;justify-content:center"><span class="pix" style="font-size:92px;padding-bottom:10px"></span><i style="width:6px;height:70px;background:var(--ink);margin-left:6px"></i></div>`, 0, 0, world);
  const cards = CARDS.map(([k]) => el(`<div style="width:${S}px;height:${S}px;border:4px solid var(--ink);background:var(--bg)">${svg(k)}</div>`, 0, 0, world));
  const ask = el(`<div style="width:576px;height:84px;background:var(--bg);border:4px solid var(--ink);display:flex;align-items:center;gap:16px;padding-left:18px">${star(44)}<span class="pix" style="font-size:54px;flex:1;white-space:nowrap"></span><i style="align-self:stretch;width:80px;background:var(--acc);display:grid;place-items:center"><svg width="48" height="48" viewBox="0 0 12 12" shape-rendering="crispEdges"><path fill="var(--ink)" d="M1 5h6V2h1v1h1v1h1v1h1v2h-1v1h-1v1h-1v1h-1V7H1z"/></svg></i></div>`);
  const pen = el(star(76, 'var(--ink)'));
  const cur = cursor(58), foot = el('<div style="width:640px;height:86px;background:var(--bg)"></div>', 0, 556), cap = caps([[.15, 2.05, 'Naházíš sem nápady'], [2.2, 4.75, 'Kacey je roztřídí'], [4.95, 7.5, 'A vidíš, jak to souvisí']]); foot.style.zIndex = 40;
  return (t) => {
    // the end: the board falls away until it is one dot of the empty board, the one the film starts with
    const far = p(t, 7.45, 8.2, ease.io), sc = Math.max(.008, Math.pow(.008, far));
    put(world, { x: 0, y: 0, s: sc, origin: '312px 272px', o: t < 8.2 ? 1 : 0, zIndex: 2 });
    put(dots[0], { x: 0, y: 0, s: 1, o: 1 - p(t, 7.45, 7.6) + p(t, 7.95, 8.3), zIndex: 0 });
    put(dots[1], { x: 0, y: 0, s: mix(4, 1, p(t, 7.6, 8.3, ease.io)), origin: '312px 272px', o: t > 7.6 && t < 8.3 ? p(t, 7.6, 7.9) * (1 - p(t, 7.95, 8.3)) : 0, zIndex: 0 });
    // a word is typed, pictures are thrown
    const go = p(t, 3.0, 3.28, ease.io), tx = p(t, .35, .55, ease.snap(4));
    put(txt, { x: mix(TXT.a[0] - 28, TXT.b[0], go), y: mix(TXT.a[1] + 80, TXT.b[1], go) - 0, width: mix(250, TXT.w, go) * tx + 'px', height: mix(112, TXT.h, go) * tx + 'px', o: tx > 0 ? 1 : 0, zIndex: 3 });
    txt.firstElementChild.textContent = typed('Výlet', t, .55, .95); txt.lastElementChild.style.display = t > .5 && t < 1.15 ? 'block' : 'none';
    cards.forEach((n, i) => {
      const [, from, land, to] = CARDS[i], a = 1.0 + i * .17, k = p(t, a, a + .3, ease.out), b = 3.2 + [0, 2, 1, 3][i] * .12, g = p(t, b, b + .26, ease.back), hit = t > a + .3 ? 1 - p(t, a + .3, a + .45) : 0;
      put(n, { x: mix(mix(from[0], land[0], k), to[0], g), y: mix(mix(from[1], land[1], k), to[1], g), r: mix([-40, 50, -30, 44][i], 0, k), s: mix(1.7, 1, k) * (1 - .1 * hit) * (1 + .18 * Math.sin(Math.PI * Math.min(1, Math.max(0, g)))), o: k > 0 ? 1 : 0, zIndex: 5 + i });
    });
    t > .1 && t < 1.2 ? cur.at(t, [[.1, 420, 660], [.33, 36, 152], [.7, 36, 152], [1.2, -90, 420]], [.33]) : cur.hide();
    // Kacey is asked, her star draws the areas
    const q = p(t, 1.95, 2.15, ease.out) * (1 - p(t, 2.75, 2.9, ease.in)); put(ask, { x: 32, y: mix(660, 456, q), s: 1, o: q > 0 ? 1 : 0, zIndex: 20 }); ask.children[1].textContent = typed('Roztřiď to', t, 2.15, 2.55); ask.lastElementChild.style.background = t > 2.65 && t < 2.8 ? 'var(--acc-press)' : 'var(--acc)';
    AREA.forEach((a, i) => { const s0 = 2.85 + i * .22, k = p(t, s0, s0 + .24, ease.snap(6)), [x, y, w, h] = a.r; put(areas[i], { x, y, width: w * k + 'px', height: h * k + 'px', o: k > 0 ? 1 : 0, zIndex: 1 }); });
    const P = [[2.75, 40, 460], [2.85, -6, -10], [3.09, 266, 198], [3.1, 298, -10], [3.33, 570, 198], [3.75, 420, 440], [4.6, 420, 440], [4.75, 130, 200], [5.1, 224, 330], [5.15, 434, 200], [5.5, 340, 330], [5.75, 426, 350], [7.4, 426, 350]];
    let j = P.findIndex((v) => v[0] > t), sx, sy; if (j <= 0) [, sx, sy] = j ? P.at(-1) : P[0]; else { const e = p(t, P[j - 1][0], P[j][0], ease.io); sx = mix(P[j - 1][1], P[j][1], e); sy = mix(P[j - 1][2], P[j][2], e); }
    put(pen, { x: sx, y: sy, s: t < 7.35 ? 1 : 1 - p(t, 7.35, 7.5), o: t > 2.75 && t < 7.5 ? 1 : 0, zIndex: 30 });
    // arrows
    const d1 = p(t, 4.75, 5.08, ease.lin), d2 = p(t, 5.17, 5.5, ease.lin); l1.style.strokeDashoffset = L * (1 - d1); l2.style.strokeDashoffset = L * (1 - d2); l1.style.opacity = d1 > 0 ? 1 : 0; l2.style.opacity = d2 > 0 ? 1 : 0;
    heads.children[0].style.opacity = d1 >= 1 ? 1 : 0; heads.children[1].style.opacity = d2 >= 1 ? 1 : 0; put(links, { zIndex: 2 });
    txt.style.borderColor = d2 >= 1 ? `var(--ink) var(--ink) var(--ink) ${GRN}` : `var(--line2) var(--line2) var(--line2) ${GRN}`;
    cap.at(t); document.querySelector('.cap').style.zIndex = 41;
  };
} };
