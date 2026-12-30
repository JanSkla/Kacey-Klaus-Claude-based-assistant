/* Internet: a question turns into a globe, pages fly out of it, one line of one page becomes the answer. */
import { el, put, p, mix, ease, clamp, typed, caps, win } from '../kit.js';
const DIRS = [-2.5, -.6, 3.0, -1.9, .2, -2.8, -1.1, 2.9, -.3];
const Q = 'Do kdy má dnes knihovna?', N = 48;
const lines = (a) => a.map((w) => `<i style="display:block;width:${w}%;height:10px;background:var(--line2);margin-top:12px"></i>`).join('');
export default { seconds: 8.6, poster: 3.1, build() {
  const css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim();
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.length === 4 ? h[(i + 1) / 2].repeat(2) : h.slice(i, i + 2), 16));
  const ACC = rgb(col('--acc')), INK = rgb(col('--ink'));
  const globe = el(`<canvas width="${N}" height="${N}" style="width:480px;height:480px;image-rendering:pixelated"></canvas>`), g = globe.getContext('2d');
  /* the globe, pixel by pixel: meridians turn, parallels stand */
  const draw = (turn) => {
    const im = g.createImageData(N, N), c = N / 2, R = c - .5, step = Math.PI / 5;
    const lon = (x, y) => { const k = Math.sqrt(Math.max(0, R * R - y * y)); return Math.abs(x) >= k ? null : Math.floor((Math.asin(x / k) + turn) / step); };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = i + .5 - c, y = j + .5 - c, d = Math.hypot(x, y); if (d > R) continue;
      const a = lon(x, y), b = lon(x + 1, y), z = lon(x - 1, y), edge = d > R - 1.7, par = [-12, 0, 12].some((v) => Math.abs(y - v) < 1);
      const w = edge || par || (a !== null && ((b !== null && a !== b) || (z !== null && Math.abs(x) < R * .62 && a !== z))), C = w ? INK : ACC, o = (j * N + i) * 4;
      im.data[o] = C[0]; im.data[o + 1] = C[1]; im.data[o + 2] = C[2]; im.data[o + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  };
  const ask = el('<div style="background:var(--acc);overflow:hidden"><div class="pix a" style="left:28px;top:32px;width:540px;font-size:98px;line-height:88px"></div><div class="pix a" style="width:100%;text-align:center;font-size:150px;line-height:140px">?</div></div>');
  const pages = [...Array(9)].map((_, i) => el(`<div style="width:170px;height:214px;padding:16px;background:var(--ink);border:3px solid var(--bg)"><b style="display:block;height:${i % 2 ? 22 : 62}px;width:${i % 2 ? 80 : 100}%;background:var(--bg)"></b>${lines(i % 2 ? [100, 92, 100, 70, 96, 50] : [100, 84, 96, 60])}</div>`));
  const page = el(`<div style="width:460px;height:470px;background:var(--ink);color:var(--bg)"><div class="pix a" style="left:28px;top:30px;font-size:60px;white-space:nowrap">Městská knihovna</div><i class="a" style="left:28px;top:100px;width:404px;height:6px;background:var(--bg)"></i></div>`);
  const rows = [['pondělí', '9–17'], ['dnes', '9–19'], ['středa', '9–17'], ['čtvrtek', '9–17']].map(([a, b], i) => el(`<div class="pix" style="width:404px;height:76px;padding:0 16px;display:flex;justify-content:space-between;align-items:center;font-size:62px"><span>${a}</span><span>${b}</span></div>`, 28, 126 + i * 80, page));
  const scan = el(`<div style="width:460px;height:8px;background:var(--acc)"></div>`);
  const ans = el(`<div style="background:var(--acc)"><div class="pix a" style="left:28px;top:0;height:100%;display:flex;align-items:center;font-size:108px;line-height:92px;width:540px"><span>Dnes do sedmi večer</span></div></div>`);
  const card = win('Z internetu', 32, 316, 576, 212);
  const src = [['Městská knihovna', 'přečteno'], ['Otevírací doby', '']].map(([a, b], i) => el(`<div style="width:570px;height:80px;padding:0 24px;display:flex;align-items:center;justify-content:space-between;${i ? '' : 'border-bottom:2px solid var(--line)'}"><span style="font-size:34px;font-weight:600;text-decoration:underline;text-underline-offset:7px;text-decoration-thickness:2px">${a}</span><span class="grey" style="font-size:28px">${b}</span></div>`, 0, 0, card));
  const cap = caps([[.3, 2.1, 'Na něco se zeptáš'], [2.3, 5.3, 'Kacey prohledá internet'], [5.6, 8.2, 'Krátká odpověď i zdroje']]);
  return (t) => {
    const fold = p(t, 1.85, 2.2, ease.io), out = p(t, 8.2, 8.55, ease.in);
    const sq = (a, b) => mix(a, b, fold);
    put(ask, { x: sq(32, 240), y: sq(180, 220), width: sq(576, 160) + 'px', height: sq(230, 160) + 'px', o: t > .12 && t < 2.32 ? 1 : 0, s: p(t, .12, .35, ease.snap(4)), origin: '0 100%' });
    ask.children[0].textContent = typed(Q, t, .4, 1.45); ask.children[0].style.opacity = fold > .25 ? 0 : 1; ask.children[1].style.opacity = fold > .5 ? 1 : 0;
    const grow = p(t, 2.2, 2.6, ease.back), gone = p(t, 4.2, 4.5, ease.in);
    draw(t * 1.5); put(globe, { x: 80, y: 50, s: mix(.3, 1, grow) * (1 - gone), o: t >= 2.2 && gone < 1 ? 1 : 0 });
    pages.forEach((n, i) => {
      const a = 2.6 + i * .17, q = clamp((t - a) / .85), e = q ** 1.7, dir = DIRS[i], far = 640 * e;
      put(n, { x: 235 + Math.cos(dir) * far, y: 183 + Math.sin(dir) * far, s: mix(.08, 1.9, e), r: ((i * 37) % 24 - 12) * q, o: q > 0 && q < 1 ? 1 : 0, zIndex: 20 - i });
    });
    /* the page that knows */
    const come = p(t, 4.15, 4.5, ease.out), leave = p(t, 5.35, 5.75, ease.io);
    put(page, { x: mix(90, 60, leave), y: mix(48, 400, leave), s: mix(mix(.08, 1, come), .17, leave), origin: leave > 0 ? '0 0' : '50% 50%', o: t >= 4.15 && leave < 1 ? 1 : 0, zIndex: 30 });
    const found = t >= 4.98;
    rows.forEach((r, i) => put(r, { background: i === 1 && found ? 'var(--acc)' : 'transparent', color: i === 1 && found ? 'var(--ink)' : 'var(--bg)' }));
    const y = mix(150, 292, p(t, 4.5, 4.95, ease.io));
    put(scan, { x: 90, y: y, o: t >= 4.5 && !found ? 1 : 0, zIndex: 31 });
    /* its line grows into the answer */
    const up = p(t, 5.35, 5.8, ease.io), box = [[118, 254, 404, 76], [32, 48, 576, 240]], b = box[0].map((v, i) => mix(v, box[1][i], up));
    put(ans, { x: b[0], y: b[1] + 0, width: b[2] + 'px', height: b[3] + 'px', o: t >= 5.35 ? 1 - out : 0, zIndex: 40 });
    ans.firstElementChild.style.opacity = t >= 5.7 ? 1 : 0;
    put(card, { x: 32, y: mix(420, 316, p(t, 5.45, 5.85)), o: p(t, 5.45, 5.55) * (1 - out), zIndex: 35 });
    src.forEach((r, i) => put(r, { x: mix(60, 0, p(t, 5.85 + i * .15, 6.15 + i * .15)), y: 46 + i * 80, o: p(t, 5.85 + i * .15, 5.95 + i * .15) }));
    cap.at(t);
  };
} };
