/* Úložiště: a file dropped on the computer comes apart, Kacey puts it together at her place, and it opens on the phone. */
import { el, put, p, mix, ease, hold, icon, star, caps, cursor, finger } from '../kit.js';
const R4 = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
const W0 = [32, 36, 576, 464], M = [32, 168, 296, 208], P0 = [474, 136, 134, 272], P1 = [184, 24, 272, 512], LAND = [32, 127, 576, 306];
const DOC = [206, 92, 228, 304], C = 38;                                   // the file: 6 × 8 blocks of 38 px, a corner turned down
const FOLD = 'polygon(0 0,66.6% 0,66.6% 25%,100% 25%,100% 100%,0 100%)';
const file = (w, h, inner) => el(`<div style="width:${w}px;height:${h}px"><div style="position:absolute;inset:0;background:var(--acc);clip-path:${FOLD}"></div><div style="position:absolute;right:0;top:0;width:33.4%;height:25%;background:var(--ink);clip-path:polygon(0 0,100% 100%,0 100%)"></div><div style="position:absolute;inset:25% 0 0 0;display:grid;place-items:center">${inner}</div></div>`);
const tri = (s) => `<svg width="${s}" height="${s}" viewBox="0 0 12 12" shape-rendering="crispEdges"><path fill="var(--ink)" d="M3 1h2v1h2v1h1v1h1v1h1v2h-1v1h-1v1h-1v1h-2v1h-2z"/></svg>`;
/** the film in the file: a dog after a ball in front of a cottage, a function of time */
const VW = 92, VH = 47;
const video = (g, t) => {
  const R = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  R(0, 0, VW, VH, '#8FD0EE'); const cl = Math.floor(t * 3); [[8, 5, 13], [60, 9, 16]].forEach(([x, y, w]) => { R((x + cl) % 100 - 6, y, w, 3, '#FFFFFF'); R((x + cl) % 100 - 3, y - 2, w - 7, 2, '#FFFFFF'); });
  for (let x = 0; x < VW; x++) { R(x, 22 - 5 * Math.sin((x + 10) / 15), 1, VH, '#5FAE8A'); R(x, 29 - 2 * Math.sin(x / 19), 1, VH, '#58A84C'); } R(0, 38, VW, 9, '#3F8F3D');
  for (let i = 0; i < 4; i++) { const a = (t * 1.2 + i / 4) % 1; R(70 + Math.round(a * 6), 9 - a * 12, 2 + a * 3, 2 + a * 2, '#F4F4F4'); }
  R(69, 8, 4, 8, '#7A3B2A'); for (let i = 0; i < 9; i++) R(66 - i * 1.4 - 2, 11 + i, 16 + i * 2.8 - 4, 1, '#B4472F'); R(56, 20, 26, 14, '#F4E3BE'); R(66, 24, 6, 10, '#7A4B2A'); R(59, 23, 4, 4, '#3D6BD6'); R(75, 23, 4, 4, '#3D6BD6');
  [[4, 41], [20, 44], [37, 40], [52, 45], [71, 41], [86, 44]].forEach(([x, y], i) => { R(x, y, 1, 1, i % 2 ? '#FFD23F' : '#FFFFFF'); });
  const q = Math.floor(t * 12.5) / 12.5, bx = 30 + q * 24, by = 36 - 9 * Math.abs(Math.sin(q * 5)); R(bx, by, 4, 4, '#E23B3B'); R(bx, by, 2, 2, '#FF8A7A');
  const x = 2 + q * 23, jump = Math.round(2 * Math.abs(Math.sin(q * 9))), y = 32 - jump, s = Math.floor(q * 9) % 2, o = '#8A4B22', w = '#FFF3E0';
  R(x, y, 13, 5, o); R(x + 11, y - 5, 6, 6, o); R(x + 16, y - 3, 3, 3, w); R(x + 18, y - 3, 1, 1, '#111'); R(x + 14, y - 4, 1, 1, '#111'); R(x + 10, y - 5, 2, 5, '#5F3014'); R(x + 9, y + 2, 4, 3, w); R(x - 3, y - 2 - s, 3, 2, o);
  s ? [0, 3, 9, 12].forEach((d) => R(x + d, y + 5, 2, 3, o)) : [-2, 2, 11, 14].forEach((d) => R(x + d, y + 4, 2, 2, o));
};
export default { seconds: 8.8, poster: 4.4, build() {
  const stand = [el('<div style="background:var(--ink)"></div>'), el('<div style="background:var(--ink)"></div>')];
  const pc = el('<div style="border:0 solid var(--ink);background:var(--bg);overflow:hidden"><div style="background:var(--acc);border-bottom:4px solid var(--ink);overflow:hidden"><b class="pix" style="position:absolute;left:18px;top:9px;font-size:44px;font-weight:600">ÚLOŽIŠTĚ</b></div></div>'), bar = pc.firstElementChild;
  const zone = el('<div style="border:4px dashed var(--line2);display:grid;place-items:center"></div>');
  const hint = el('<div class="pix" style="font-size:50px;width:576px;text-align:center">Pusť soubory sem</div>');
  const ph = el('<div style="background:var(--bg);border:0 solid var(--ink)"><i style="position:absolute;background:var(--bg)"></i></div>'), ear = ph.firstElementChild;
  const small = file(132, 176, tri(84)), ghost = el(`<div style="width:228px;height:304px"><div style="position:absolute;inset:0;background:var(--l3);clip-path:${FOLD}"></div></div>`);
  const cells = []; for (let r = 0; r < 8; r++) for (let c = 0; c < 6; c++) if (!(r < 2 && c > 3)) cells.push({ r, c, n: el(`<div style="width:${C + .5}px;height:${C + .5}px;background:var(--acc)"></div>`), d: ((7 - r) * 6 + (c * 5 + r * 3) % 6) / 48, j: (c * 7 + r * 11) % 13 });
  const doc = file(228, 304, '<b></b><b></b><b></b>'), [dStar, dPlay, dGo] = doc.lastElementChild.children; dStar.innerHTML = star(150, 'var(--ink)'); dPlay.innerHTML = tri(140); dGo.innerHTML = '<svg width="168" height="168" viewBox="0 0 12 12" shape-rendering="crispEdges"><path fill="var(--ink)" d="M1 5h6V2h1v1h1v1h1v1h1v2h-1v1h-1v1h-1v1h-1V7H1z"/></svg>'; for (const n of [dStar, dPlay, dGo]) n.style.cssText = 'position:absolute;display:block';
  const pct = el('<div class="pix" style="font-size:92px;width:228px;text-align:center"></div>');
  const name = el('<div style="width:252px;text-align:center"><b style="display:block;font-size:32px;font-weight:600">Léto.mp4</b><span class="pix grey" style="font-size:40px">2,8 GB</span></div>');
  const show = el('<div class="btn" style="width:212px;justify-content:center;font-size:30px;height:66px">Zobrazit</div>');
  const vid = el('<div style="overflow:hidden"></div>'), cv = document.createElement('canvas'); cv.width = VW; cv.height = VH; cv.style.cssText = 'position:absolute;image-rendering:pixelated'; vid.appendChild(cv); const g = cv.getContext('2d');
  const line = el('<div style="height:12px;background:var(--ink)"></div>');
  const cur = cursor(66), f = finger(); f.style.boxSizing = 'content-box'; f.style.border = '5px solid var(--bg)'; f.style.margin = '-27px 0 0 -27px'; f.style.opacity = 1; const cap = caps([[.15, 2.0, 'Pustíš soubor na počítači'], [2.2, 4.55, 'Kacey ho uloží u sebe'], [4.75, 8.05, 'A máš ho i v telefonu']]);
  const box = (n, [x, y, w, h], more) => put(n, { x, y, width: w + 'px', height: h + 'px', ...more });
  return (t) => {
    const back = p(t, 1.75, 2.3, ease.io), away = p(t, 4.6, 5, ease.in), end = p(t, 8.1, 8.55, ease.back), again = t >= 8.1;
    // the computer: first its window fills the stage, then we step back and see the whole machine
    let q = again ? R4(LAND, W0, end) : R4(W0, M, back); const off = again ? 0 : -400 * away, flash = t > 1.42 && t < 1.62;
    const barH = again ? 64 * p(t, 8.2, 8.5, ease.snap(4)) : mix(64, 24, back), words = again ? p(t, 8.45, 8.6) : 1 - p(t, 1.75, 1.95);
    box(pc, [q[0] + off, q[1], q[2], q[3]], { borderWidth: (again ? mix(11, 6, end) : mix(6, 13, back)) + 'px', o: again || t < 5 ? 1 : 0, zIndex: 1 });
    bar.style.height = barH + 'px'; bar.style.borderBottomWidth = barH > 3 ? '5px' : '0'; bar.firstElementChild.style.opacity = words;
    const sb = again ? 0 : p(t, 2.0, 2.35, ease.back);
    box(stand[0], [M[0] + 126 + off, M[1] + M[3] - 4, 44, 44 * sb], { o: sb > 0 && t < 5 ? 1 : 0 }); box(stand[1], [M[0] + 148 - 74 * sb + off, M[1] + M[3] + 36 * sb, 148 * sb, 16], { o: sb > 0 && t < 5 ? 1 : 0 });
    const zo = again ? p(t, 8.5, 8.7) : 1 - p(t, 1.7, 1.85);
    box(zone, [62, 132, 516, 338], { o: zo, zIndex: 2, borderColor: t > .95 && t < 1.7 ? 'var(--ink)' : 'var(--line2)', background: flash ? 'var(--l3)' : 'transparent' });
    put(hint, { x: 32, y: 274, o: Math.min(zo, 1 - p(t, .45, .6) * (again ? 0 : 1)), zIndex: 2 });
    // the file in hand
    const path = [[.15, 700, 560], [1.2, 332, 300], [1.62, 332, 300], [2.0, 700, 470]];
    const e = p(t, .15, 1.2, ease.io), held = t < 1.42;
    put(small, { x: held ? mix(620, 252, e) : 254, y: held ? mix(470, 206, e) : 212, s: flash ? 1.12 : 1, r: held ? -7 : 0, o: t > .15 && t < 1.8 ? 1 : 0, zIndex: 3 });
    t > .15 && t < 2 ? cur.at(t, path, [1.42]) : cur.hide();
    // it comes apart into blocks, and they build it again at Kacey's
    const T0 = 2.15, T1 = 3.35, n = cells.filter((b) => t >= T0 + b.d * (T1 - T0) + .32).length, built = t >= 3.65;
    const gh = p(t, 1.95, 2.2, ease.snap(3)); put(ghost, { x: DOC[0], y: DOC[1], s: gh, o: gh > 0 && !built ? 1 : 0, zIndex: 3 });
    cells.forEach((b) => { const a = T0 + b.d * (T1 - T0), k = p(t, a, a + .32, ease.io), sx = 70 + b.j * 15, sy = 220 + (b.j * 5) % 9 * 13; put(b.n, { x: mix(sx, DOC[0] + b.c * C, k), y: mix(sy, DOC[1] + b.r * C, k) - 90 * Math.sin(Math.PI * k), s: mix(.45, 1, k), o: t >= a - .12 * b.j / 13 && t > 1.95 && !built ? 1 : 0, zIndex: 4 }); });
    pct.textContent = Math.round(n / cells.length * 100) + ' %'; put(pct, { x: DOC[0], y: 236, o: t > 2.2 && t < 3.65 ? 1 : 0, zIndex: 6 });
    // whole: her star stands on it; then it jumps into the phone, which comes near
    const near = p(t, 4.55, 5.0, ease.io), pop = p(t, 3.65, 3.9, ease.back), jump = p(t, 4.55, 5.0, ease.io), turn = p(t, 6.15, 6.55, ease.io);
    put(doc, { x: mix(DOC[0], 206, jump), y: mix(DOC[1], 54, jump) - 60 * Math.sin(Math.PI * jump), s: (built && t < 4.2 ? mix(1.1, 1, pop) : 1) * mix(1, .8, jump) * (1 - p(t, 6.05, 6.2, ease.in)), o: built && t < 6.2 ? 1 : 0, zIndex: 7 });
    const flip = p(t, 4.75, 4.95, ease.snap(4)); const go = p(t, 4.12, 4.28, ease.snap(4)); dStar.style.transform = `scale(${1 - go})`; dGo.style.transform = `scale(${go * (1 - flip)})`; dPlay.style.transform = `scale(${flip})`;
    q = R4(P0, P1, near); const inP = p(t, 1.85, 2.35, ease.back), k = turn, sc = mix(1, 576 / 512, k);
    box(ph, [q[0] + 200 * (1 - inP), q[1], q[2], q[3]], { borderWidth: mix(13, 11, near) + 'px', borderTopWidth: mix(28, 11 + 15 * (1 - turn), near) + 'px', r: -90 * k, s: sc, o: t > 1.85 && t < 8.1 ? 1 : 0, zIndex: 5 });
    box(ear, [q[2] / 2 - 9 - 30, -(mix(16, 17, near)), 60, 8], { o: 1 - p(t, 6.1, 6.2) });
    const pv = Math.min(p(t, 5, 5.2), 1 - p(t, 6.0, 6.1)); put(name, { x: 194, y: 338, o: pv, zIndex: 6 }); put(show, { x: 214, y: 440, o: pv, s: t > 5.78 && t < 5.95 ? .92 : 1, zIndex: 6 });
    t > 5.2 && t < 6.5 ? (f.at(t, [[5.2, 680, 600], [5.7, 404, 498], [5.98, 404, 498], [6.5, 690, 640]], [5.8])) : f.hide();
    // the film plays, and its frame turns into the computer's window
    const open = p(t, 6.5, 6.8, ease.snap(8)) * (1 - p(t, 7.95, 8.15, ease.snap(6))), vh = 282 * open, u = Math.max(0, t - 6.55);
    video(g, u * 1.5); box(vid, [44, 280 - vh / 2, 552, vh], { o: vh > 0 ? 1 : 0, zIndex: 8 }); cv.style.width = '552px'; cv.style.height = '282px'; cv.style.top = (vh - 282) / 2 + 'px';
    box(line, [44, 409, 552 * Math.min(1, u / 1.55), 12], { o: open === 1 ? 1 : 0, zIndex: 9 });
    cap.at(t);
  };
} };
