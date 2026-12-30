/* Galerie: a photo is taken, Kacey's star walks over it and names what it sees, later one word brings it back. */
import { el, put, p, mix, ease, hold, typed, icon, star, caps, finger } from '../kit.js';
const N = 64, K = 10;
/** a pixel photograph on a 64×64 grid */
const paint = async (f) => {
  const c = document.createElement('canvas'); c.width = c.height = N * K; const g = c.getContext('2d');
  f((x, y, w, h, col) => { g.fillStyle = col; g.fillRect(Math.round(x) * K, Math.round(y) * K, Math.round(w) * K, Math.round(h) * K); });
  const i = new Image(); i.src = c.toDataURL(); await i.decode(); return i.src;
};
const disc = (R, cx, cy, r, col) => { for (let y = -r; y < r; y++) { const w = Math.round(Math.sqrt(r * r - (y + .5) ** 2)); R(cx - w, cy + y, 2 * w, 1, col); } };
const JAG = [0, 1, 0, 2, 1, 0, 1, 2, 0, 1, 1, 0, 2, 0, 1, 0];
const mountains = (R) => {
  ['#26346B', '#3F4480', '#6B5590', '#A8698F', '#DE8A7F', '#F5B173', '#FBD08A'].forEach((c, i) => R(0, i * 6, 64, 8, c));
  disc(R, 49, 24, 7, '#FFF0B8');
  for (let x = 0; x < 64; x++) { const y = 33 - 5 * Math.sin(x / 7) - JAG[(x * 3) % 16]; R(x, y, 1, 46 - y, '#8A6C9A'); }
  const peak = (cx, top, k, lit, dark, snow) => { for (let x = 0; x < 64; x++) { const y = top + Math.abs(x - cx) * k + JAG[x % 16] * .6; if (y > 46) continue; R(x, y, 1, 46 - y, x < cx ? dark : lit); if (y < top + snow) R(x, y, 1, Math.max(1, snow - (y - top) * .75 + JAG[(x * 5) % 16] * 1.6), x < cx ? '#C9CDE8' : '#FFFFFF'); } };
  peak(47, 27, 1, '#5D5C96', '#474680', 6); peak(23, 9, 1.05, '#4B5296', '#343A74', 15);
  R(0, 45, 64, 19, '#3A4A86'); R(0, 45, 64, 1, '#F5B173');
  for (let i = 0; i < 8; i++) R(43 - (i % 3) * 2, 47 + i * 2, 12 + (i % 2) * 4 - i, 1, '#FBD08A');
  for (let i = 0; i < 6; i++) R(12 + i * 2, 47 + i * 2, 20 - i * 3, 1, '#6E78B8');
  [[2, 34], [8, 40], [57, 37], [14, 47], [62, 43]].forEach(([x, top]) => { for (let y = top; y < 60; y++) { const w = 1 + Math.floor((y - top) / 3) + ((y - top) % 3); R(x - w / 2, y, w, 1, '#10182F'); } });
  for (let x = 0; x < 64; x++) R(x, 58 + JAG[x % 16] * .8 - (x < 20 ? 2 : 0), 1, 8, '#10182F');
};
const hills = (R) => {
  R(0, 0, 64, 64, '#7CC4EE'); [[10, 12, 16], [14, 9, 8], [40, 19, 18], [46, 16, 9]].forEach(([x, y, w]) => R(x, y, w, 4, '#FFFFFF'));
  for (let x = 0; x < 64; x++) { let y = 32 - 8 * Math.sin((x + 6) / 12); R(x, y, 1, 64, '#5FAE62'); y = 44 + 7 * Math.sin((x - 4) / 11); R(x, y, 1, 64, '#3C8B4B'); y = 56 - 4 * Math.sin(x / 14); R(x, y, 1, 64, '#256A3A'); }
  disc(R, 46, 38, 5, '#1D5530'); R(45, 42, 2, 6, '#5B3A24');
};
const tent = (R) => {
  R(0, 0, 64, 64, '#121A3C'); [[6, 8], [18, 5], [30, 12], [41, 6], [12, 19], [57, 22], [25, 21]].forEach(([x, y]) => R(x, y, 1, 1, '#FFFFFF')); disc(R, 51, 12, 5, '#F2EBC8'); disc(R, 53, 10, 4, '#121A3C');
  for (let x = 0; x < 64; x++) { const y = 20 + Math.abs(x - 18) * .8 + JAG[x % 16] * .6; if (y < 50) R(x, y, 1, 50 - y, '#25305F'); } R(0, 48, 64, 16, '#16321F');
  for (let y = 0; y < 24; y++) { R(33 - y * .8, 31 + y, y * 1.6 + 1, 1, '#F08A24'); R(33 - y * .3, 31 + y, y * .6, 1, '#FFD978'); }
};
const cat = (R) => {
  R(0, 0, 64, 64, '#2F7F78'); R(0, 50, 64, 14, '#1F5C57'); const o = '#F0A04B', d = '#C9742A';
  R(17, 24, 30, 24, o); R(14, 44, 36, 20, o); for (let i = 0; i < 9; i++) { R(17, 15 + i, i + 2, 1, o); R(45 - i, 15 + i, i + 2, 1, o); }
  R(30, 24, 4, 7, d); R(24, 24, 3, 4, d); R(37, 24, 3, 4, d); R(17, 36, 4, 2, d); R(43, 36, 4, 2, d);
  R(22, 32, 5, 5, '#17301A'); R(37, 32, 5, 5, '#17301A'); R(23, 32, 2, 2, '#FFFFFF'); R(38, 32, 2, 2, '#FFFFFF'); R(26, 39, 12, 7, '#FBE3C4'); R(30, 39, 4, 2, '#D9576B'); R(24, 52, 16, 12, '#FBE3C4');
};
const cake = (R) => {
  R(0, 0, 64, 64, '#F3B9C4'); R(0, 48, 64, 16, '#D98FA0'); R(8, 50, 48, 4, '#FFFFFF'); R(14, 32, 36, 18, '#7A4326'); R(14, 40, 36, 3, '#FBE3C4'); R(14, 27, 36, 7, '#FFF6E8');
  for (let x = 14; x < 50; x += 6) R(x, 34, 3, 3 + (x % 4), '#FFF6E8'); [21, 31, 41].forEach((x) => { R(x, 17, 2, 10, '#3D6BD6'); R(x, 12, 2, 4, '#FFC93C'); });
};
const receipt = (R) => {
  R(0, 0, 64, 64, '#6E4A30'); [12, 28, 44, 58].forEach((y) => R(0, y, 64, 1, '#57381F')); R(18, 6, 28, 50, '#F6F3EA'); for (let x = 18; x < 46; x += 4) R(x, 56, 2, 2, '#F6F3EA');
  R(24, 11, 16, 3, '#333333'); [20, 25, 30, 35].forEach((y, i) => { R(22, y, 9 + (i * 3) % 6, 2, '#8A8A8A'); R(37, y, 5, 2, '#8A8A8A'); }); R(22, 43, 8, 4, '#222222'); R(33, 43, 9, 4, '#222222');
};
const A = [60, 20, 520], B = [116, 34, 408], BIG = [32, 116, 380];
const slot = (i) => [32 + (i % 3) * 196, 116 + Math.floor(i / 3) * 196, 184];
const at = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
export default { seconds: 8.8, poster: 3.75, async build() {
  const src = await paint(mountains), pic = (s) => `<div style="overflow:hidden"><img src="${s}" style="display:block;width:100%;height:100%"></div>`;
  const others = [];
  for (const [f, from, to, m] of [[receipt, 0], [cat, 1], [hills, 2, [424, 116, 184], 4], [tent, 3, [424, 312, 184], 3], [cake, 5]]) others.push({ n: el(pic(await paint(f))), from: slot(from), to, m });
  const e1 = el('<div style="border:4px solid var(--px1)"></div>'), e2 = el('<div style="border:4px solid var(--px2)"></div>');
  const photo = el(`<div style="overflow:hidden;background:var(--bg)"><img src="${src}" style="position:absolute;inset:0;width:100%;height:100%"><img src="${src}" style="position:absolute;inset:0;width:100%;height:100%"></div>`);
  const [dim, lit] = photo.children;
  const shut = [0, 1].map(() => el('<div style="background:var(--bg)"></div>'));
  const br = [0, 1, 2, 3].map((i) => el(`<div style="width:76px;height:76px;border:0 solid var(--ink);border-${i < 2 ? 'top' : 'bottom'}-width:10px;border-${i % 2 ? 'right' : 'left'}-width:10px"></div>`));
  const btn = el('<div style="width:84px;height:84px;border:7px solid var(--ink);display:grid;place-items:center"><i style="width:52px;height:52px;background:var(--ink)"></i></div>');
  const tag = (w) => el(`<div class="pix" style="background:var(--acc);color:var(--ink);font-size:92px;padding:4px 22px 14px;white-space:nowrap">${w}</div>`);
  const tags = [tag('hory'), tag('jezero')], st = el(star(112, 'var(--ink)'));
  const title = el('<div class="pix" style="font-size:66px;width:576px;text-align:center;white-space:nowrap"></div>');
  const bar = el(`<div style="width:576px;height:72px;border:3px solid var(--ink);display:flex;align-items:center;gap:16px;padding:0 18px">${icon('find', 40, 1.8)}<span class="pix" style="font-size:52px"></span><i style="width:5px;height:42px;background:var(--ink);margin-left:-10px"></i></div>`);
  const boxes = [5, 4, 3].map((m) => el(`<div style="background:var(--bg);padding:7px;display:flex;gap:4px">${[0, 1, 2, 3, 4].map((i) => `<i style="width:16px;height:16px;${i < m ? 'background:var(--ink)' : 'border:2px solid var(--line2)'}"></i>`).join('')}</div>`));
  const foot = el('<div style="width:640px;height:92px;background:var(--bg)"></div>', 0, 548); foot.style.zIndex = 40;
  const f = finger(), cap = caps([[.1, 1.95, 'Něco vyfotíš'], [2.1, 4.75, 'Kacey fotku sama popíše'], [5, 8.1, 'Najdeš ji podle významu']]);
  return (t) => {
    const print = p(t, 1.6, 2.05, ease.back), toTile = p(t, 4.8, 5.25, ease.io), win = p(t, 6.5, 6.9, ease.back), home = p(t, 8.1, 8.6, ease.io);
    let g = at(A, B, print); g = at(g, slot(4), toTile); g = at(g, BIG, win); g = at(g, A, home);
    const framed = p(t, 1.6, 1.75) * (1 - p(t, 4.8, 5));
    const [x, y, s] = g;
    put(photo, { x, y, width: s + 'px', height: s + 'px', zIndex: t > 4.8 ? 5 : 2, outline: `${10 * framed}px solid var(--ink)`, r: 0 });
    // in the viewfinder the hand sways a little, in pixel steps, and is still when the shutter falls
    const sway = hold(t, .1, .95, .3), dx = Math.round(Math.sin(t * 6) * 3 * sway) * 6, dy = Math.round(Math.cos(t * 5) * 2 * sway) * 6, z = 1 + .09 * Math.max(sway, 0);
    const scan = p(t, 2.3, 3.3, ease.snap(12)), describing = t >= 2.05 && t < 3.4;
    for (const i of [dim, lit]) i.style.transform = `translate(${dx}px,${dy}px) scale(${z})`;
    dim.style.opacity = .38; lit.style.clipPath = describing ? `inset(0 0 ${100 - 100 * scan}% 0)` : 'none';
    [e1, e2].forEach((e, i) => { const k = p(t, 3.3, 3.5, ease.snap(3)) * (1 - p(t, 4.65, 4.8)), d = i ? 14 : -14; put(e, { x: x - 10 + d * k, y: y - 10 + d * k, width: s + 20 + 'px', height: s + 20 + 'px', o: k > 0 ? 1 : 0, zIndex: 1 }); });
    const c = t < 1.36 ? p(t, 1.16, 1.28, ease.in) : 1 - p(t, 1.42, 1.56);
    put(shut[0], { x: A[0] - 10, y: A[1] - 10, width: '540px', height: 270 * c + 'px', o: c > 0 ? 1 : 0, zIndex: 6 });
    put(shut[1], { x: A[0] - 10, y: A[1] - 10 + 540 - 270 * c, width: '540px', height: 270 * c + 'px', o: c > 0 ? 1 : 0, zIndex: 6 });
    const vf = Math.max(1 - p(t, 1.2, 1.3), p(t, 8.45, 8.7)), foc = p(t, .7, .95, ease.snap(3)) * (t < 2 ? 1 : 0);
    br.forEach((b, i) => { const q = mix(26, 80, foc); put(b, { x: i % 2 ? 580 - q - 76 : 60 + q, y: i < 2 ? 20 + q : 540 - q - 76, o: vf, zIndex: 7 }); });
    put(btn, { x: 278, y: 436, s: t > 1.05 && t < 1.3 ? .84 : 1, o: vf, zIndex: 7 });
    t > .35 && t < 1.8 ? f.at(t, [[.35, 660, 620], [.95, 326, 486], [1.5, 326, 486], [1.8, 660, 700]], [1.08]) : f.hide();
    // the star walks: sun, peak, lake, then sits on the corner
    const hops = [[2.05, 560, -130], [2.35, 372, 130], [2.68, 372, 130], [2.88, 214, 96], [3.0, 214, 96], [3.2, 330, 310], [3.3, 330, 310], [3.52, 462, 4], [4.7, 462, 4], [4.95, 456, -160]];
    let k = hops.findIndex((h) => h[0] > t); let sx = hops[0][1], sy = hops[0][2];
    if (k < 0) [, sx, sy] = hops.at(-1); else if (k > 0) { const a = hops[k - 1], b = hops[k], e = p(t, a[0], b[0], ease.io); sx = mix(a[1], b[1], e); sy = mix(a[2], b[2], e) - 46 * Math.sin(Math.PI * e) * (a[1] === b[1] ? 0 : 1); }
    put(st, { x: sx, y: sy, o: t > 2.05 && t < 4.95 ? 1 : 0, zIndex: 9 });
    [[2.9, 34, 172, 0], [3.22, 346, 330, 1]].forEach(([a, tx, ty, i]) => { const q = p(t, a, a + .28, ease.back), out = p(t, 4.7, 4.95, ease.in); put(tags[i], { x: tx, y: ty, s: q * (1 - out), origin: i ? '40% 50%' : '60% 50%', o: q > 0 && out < 1 ? 1 : 0, zIndex: 8 }); });
    title.textContent = typed('Ráno u jezera', t, 3.95, 4.25); put(title, { x: 32, y: 478, o: t > 3.95 ? 1 - p(t, 4.7, 4.85) : 0 });
    // the search
    const sb = p(t, 4.95, 5.3) * (1 - p(t, 8.05, 8.3, ease.in));
    put(bar, { x: 32, y: mix(-90, 24, sb), o: sb > 0 ? 1 : 0, zIndex: 4 });
    bar.children[1].textContent = typed('kopce', t, 5.75, 6.3); bar.children[2].style.opacity = t % .6 < .35 || (t > 5.7 && t < 6.35) ? 1 : 0;
    others.forEach((v, i) => {
      const inn = p(t, 4.9 + i * .06, 5.3 + i * .06, ease.out), gone = p(t, 6.42 + i * .03, 6.75 + i * .03, ease.in); let q = v.from;
      if (v.to) q = at(at(v.from, v.to, win), [v.to[0] + 260, v.to[1], 184], p(t, 8.05, 8.4, ease.in));
      put(v.n, { x: q[0], y: q[1] + (1 - inn) * 460 + (v.to ? 0 : gone * 560), width: q[2] + 'px', height: q[2] + 'px', o: inn > 0 && (v.to || gone < 1) && t < 8.5 ? 1 : 0, zIndex: v.to ? 3 : 2 });
    });
    [[42, 454], [434, 258], [434, 454]].forEach(([bx, by], i) => put(boxes[i], { x: bx, y: by, o: t > 6.95 + i * .1 && t < 8.05 ? 1 : 0, zIndex: 6 }));
    cap.at(t); document.querySelector('.cap').style.zIndex = 41;
  };
} };
