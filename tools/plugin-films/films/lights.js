/* Světla: a room in big pixels. You tap a colour, you tap Spát and it goes dark, in the morning the lamp rises like the sun. */
import { el, put, p, mix, ease, clamp, caps, cursor, stage } from '../kit.js';
const W = 80, H = 58, C = 8;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + .5) / 16 - .5);
const rgb = (c) => { const n = document.createElement('canvas').getContext('2d'); n.fillStyle = c; const h = n.fillStyle; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const WHITE = [255, 246, 230], AMBER = [255, 168, 60], ROSE = [255, 84, 150], EMBER = [255, 80, 20];
const mixc = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
export default { seconds: 8.5, poster: 2.4, build() {
  const css = getComputedStyle(document.documentElement), tok = (n) => rgb(css.getPropertyValue(n).trim());
  const ACC = tok('--acc'), BG = tok('--bg'), INK = tok('--ink');
  const cv = el(`<canvas width="${W}" height="${H}" style="width:${W * C}px;height:${H * C}px;image-rendering:pixelated"></canvas>`), g = cv.getContext('2d'), img = g.createImageData(W, H);
  // what each pixel is made of: [colour, how it takes the light: 1 thing in the room, 0 shines by itself]
  const map = new Array(W * H), box = (m, x, y, w, h, c) => { for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) m[j * W + i] = c; };
  const WALL = [186, 184, 196], FLOOR = [150, 120, 104], DARK = [70, 60, 60], SOFA = ACC.map((v) => mix(v, 255, .12)), SOFA2 = ACC.map((v) => mix(v, 0, .25)), CAT = [250, 246, 240], CATD = [196, 186, 180];
  box(map, 0, 0, W, 44, WALL); box(map, 0, 44, W, 14, FLOOR); box(map, 0, 43, W, 1, [220, 216, 210]);
  for (let y = 47; y < H; y += 4) box(map, 0, y, W, 1, FLOOR.map((v) => v * .8));
  // the picture and the plant
  box(map, 63, 12, 13, 11, DARK); box(map, 64, 13, 11, 9, [230, 226, 216]); box(map, 66, 18, 7, 4, [110, 150, 120]); box(map, 70, 15, 2, 2, [230, 150, 70]);
  box(map, 69, 42, 7, 8, [214, 120, 80]); box(map, 68, 41, 9, 2, [230, 140, 96]);
  [[72, 27, 1, 14], [69, 30, 3, 4], [68, 28, 2, 3], [73, 28, 3, 4], [75, 26, 2, 3], [69, 36, 3, 3], [67, 35, 2, 2], [73, 34, 4, 3], [71, 24, 3, 4]].forEach((r) => box(map, ...r, [90, 170, 110]));
  // the sofa
  box(map, 21, 32, 40, 13, SOFA); box(map, 21, 32, 40, 1, SOFA.map((v) => mix(v, 255, .3))); box(map, 40, 33, 1, 9, SOFA2);
  box(map, 17, 37, 6, 14, SOFA); box(map, 59, 37, 6, 14, SOFA); box(map, 23, 42, 36, 5, SOFA.map((v) => mix(v, 255, .16))); box(map, 23, 47, 36, 4, SOFA2); box(map, 19, 51, 3, 3, DARK); box(map, 60, 51, 3, 3, DARK);
  const cat = (m, pose) => {                                    // 0 sits, 1 stretches, 2 sleeps. The cat's ground is y 42
    const x = 44, B = (a, b, w, h, c = CAT) => box(m, x + a, b, w, h, c);
    if (pose === 0) { B(1, 33, 7, 9); B(0, 36, 9, 6); B(0, 26, 8, 7); B(0, 24, 2, 2); B(6, 24, 2, 2); B(2, 29, 1, 2, [30, 30, 40]); B(5, 29, 1, 2, [30, 30, 40]); B(3, 31, 2, 1, [240, 150, 150]); B(9, 40, 4, 2); B(12, 35, 2, 6); B(4, 38, 1, 4, CATD); }
    if (pose === 1) { B(-6, 34, 7, 6); B(-6, 32, 2, 2); B(-1, 32, 2, 2); B(-4, 37, 1, 1, [30, 30, 40]); B(-1, 37, 1, 1, [30, 30, 40]); B(-7, 40, 6, 2); B(0, 36, 6, 5); B(4, 32, 7, 6); B(8, 37, 3, 5); B(11, 26, 2, 8); }
    if (pose === 2) { B(-3, 37, 14, 5); B(-1, 35, 10, 2); B(-5, 37, 6, 5); B(-5, 35, 2, 2); B(-1, 35, 2, 2); B(-4, 40, 1, 1, CATD); B(-2, 40, 1, 1, CATD); B(3, 40, 9, 2, CATD); }
  };
  const maps = [0, 1, 2].map((k) => { const m = map.slice(); cat(m, k); return m; });
  const STARS = [[8, 11], [13, 9], [18, 14], [10, 19], [16, 23], [7, 26], [20, 27], [12, 14]];

  // the controls
  const dots = [[WHITE], [ROSE], [AMBER]].map(([c], i) => el(`<div style="width:64px;height:64px;background:rgb(${c});border:4px solid var(--bg);outline:4px solid var(--ink)"></div>`));
  const spat = el('<div style="width:128px;height:64px;background:var(--ink);color:var(--acc);display:grid;place-items:center;font-size:34px;font-weight:600">Spát</div>');
  const read = el('<div class="pix" style="width:240px;text-align:right;font-size:60px;line-height:64px;white-space:nowrap"></div>');
  const cur = cursor(64), cap = caps([[.25, 2.02, 'Klepneš a světlo se změní'], [2.95, 5.05, 'Na noc celý pokoj zhasne'], [5.35, 8.1, 'Ráno tě vzbudí svítání']]);
  stage.lastElementChild.style.zIndex = 50;
  const T1 = 1.0, T2 = 1.8, T3 = 3.0;

  return (t) => {
    // how much day is outside, how bright the lamp is and what colour
    const day = t < 4 ? 1 - p(t, .15, .8, ease.lin) : p(t, 5.9, 7.2, ease.lin);
    const rise = p(t, 5.2, 7.2, ease.lin);
    const level = t < T3 ? (t < T1 ? .96 : t < T2 ? .7 : .8) : t < 5.2 ? .8 * (1 - p(t, T3, T3 + .3, ease.snap(4))) : .96 * rise;
    const col = t < T1 ? WHITE : t < T2 ? mixc(WHITE, ROSE, p(t, T1, T1 + .12)) : t < 5 ? mixc(ROSE, AMBER, p(t, T2, T2 + .12)) : rise < .5 ? mixc(EMBER, AMBER, rise * 2) : mixc(AMBER, WHITE, rise * 2 - 1);
    const m = maps[t < 3.45 ? 0 : t < 3.6 ? 1 : t < 7.0 ? 2 : t < 7.45 ? 1 : 0];
    const amb = mix(.13, .4, day), ambC = mixc([120, 140, 255], [255, 255, 255], day), d = img.data;
    const orb = (k) => [Math.round(mix(3, 22, k)), Math.round(26 - 15 * Math.sin(Math.PI * clamp(k)))];
    const moonAt = orb(p(t, .7, 6.3, ease.lin)), sunAt = t < 4 ? [15, Math.round(mix(13, 34, p(t, .1, .7, ease.in)))] : [15, Math.round(mix(34, 13, p(t, 6.0, 7.4)))];
    const gain = mix(1.25, .74, clamp((col[2] - 110) / 120) * (t > T1 && t < 5 ? 0 : 1));   // white would burn the room out
    const sky = mixc(BG, ACC, Math.round(day * 5) / 5);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let c; const b = BAYER[(y % 4) * 4 + x % 4], i = y * W + x;
      const fx = x > 4 && x < 24 && y > 6 && y < 32, inWin = x > 5 && x < 23 && y > 7 && y < 31;
      if (inWin && x !== 14 && y !== 19) {
        c = sky;
        if (Math.hypot(x - sunAt[0], y - sunAt[1]) < 4.2) c = INK;
        else if (day < .5) { const dm = Math.hypot(x - moonAt[0], y - moonAt[1]); if (dm < 3.3 && Math.hypot(x - moonAt[0] + 1.8, y - moonAt[1] + .8) > 2.8) c = INK; else if (day < .3 && STARS.some((s) => s[0] === x && s[1] === y)) c = INK; }
      } else {
        // the lamp: cord, shade, bulb, and its light in a few flat steps with a pixel grain between
        const dx = Math.abs(x + .5 - 40), half = 6 + (y - 7) * .95;
        const shade = y >= 7 && y < 17 && dx < half, bulb = y >= 17 && y < 20 && dx < 5 - (y - 17);
        let l = 0;
        if (y >= 17) { const edge = 16 + (y - 17) * .62; l = dx < edge ? 1.42 - (y - 17) / 80 - .22 * (dx / edge) ** 2 : .24 - (dx - edge) / 130; } else l = .2 - dx / 260;
        l = Math.max(0, Math.round((l + b * .1) * 9) / 9);
        let base = fx ? [236, 232, 224] : m[i];
        if (y < 7 && dx < 1) base = [40, 40, 46];
        const sun = day * (y >= 44 && x > 8 + (y - 44) * .9 && x < 27 + (y - 44) * .9 ? .35 : 0);
        if (bulb) c = mixc([62, 62, 74], mixc(col, [255, 255, 255], .6), Math.sqrt(level));
        else if (shade) c = mixc(mixc([30, 31, 40], [120, 120, 130], day), col, level * (y > 14 ? .95 : .72 + (Math.round(b * 2) * .06)));
        else c = base.map((v, k) => v * ((amb + sun) * ambC[k] / 255 + level * l * gain * col[k] / 255));
      }
      d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    // the cat's z's
    if (t > 3.9 && t < 6.9) [0, 1].forEach((k) => { const a = (t * .8 + k * .5) % 1, zx = 40 - Math.round(a * 5), zy = 33 - Math.round(a * 11); ['1111', '0010', '0100', '1111'].forEach((row, j) => [...row].forEach((v, q) => { if (v === '1' && a < .9) { const i = ((zy + j) * W + zx + q) * 4; d[i] = INK[0]; d[i + 1] = INK[1]; d[i + 2] = INK[2]; } })); });
    g.putImageData(img, 0, 0); 
    // the light fills the stage for a moment, in whole pixels
    const cell = Math.round(mix(8, 12, Math.min(p(t, 2.02, 2.16, ease.lin), 1 - p(t, 2.62, 2.76, ease.lin)))), z = (cell - 8) / 4;
    put(cv, { x: -136 * z, y: -20 * z, s: cell / 8, origin: '0 0', zIndex: z > 0 ? 95 : 0 });
    // the controls: what is on wears the frame
    const on = t < T1 ? 0 : t < T2 ? 1 : t < T3 ? 2 : t > 7.2 ? 0 : -1;
    const press = (a) => (t >= a && t < a + .16 ? .86 : 1);
    dots.forEach((n, i) => put(n, { x: 36 + i * 80, y: 482, s: press([99, T1, T2][i]), outlineColor: i === on ? 'var(--ink)' : 'var(--bg)' }));
    put(spat, { x: 280, y: 482, s: press(T3) });
    const pct = Math.round(level * 100); read.textContent = pct < 1 ? 'vypnuto' : `${pct} %`;
    put(read, { x: 368, y: 482, color: pct < 1 ? 'var(--ink2)' : 'var(--ink)' });
    t > .3 && t < 3.75 ? cur.at(t, [[.35, 670, 600], [.9, 146, 512], [1.25, 146, 512], [1.7, 226, 512], [2.1, 226, 512], [2.9, 344, 514], [3.2, 344, 514], [3.7, 670, 610]], [T1, T2, T3]) : cur.hide();
    cap.at(t);
  };
} };
