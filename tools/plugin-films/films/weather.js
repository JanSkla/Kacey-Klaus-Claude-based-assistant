/* Počasí: sixteen hours of numbers melt into one cloud, one number and two words, and you open the umbrella. */
import { el, put, p, mix, ease, clamp, caps, stage } from '../kit.js';
const C = 8;
const R = (list) => list.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');
const svg = (w, h, body, k = C) => `<svg width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" style="display:block;overflow:visible">${body}</svg>`;
/** the union of discs as pixel runs */
const blob = (w, h, inside) => { const out = []; for (let y = 0; y < h; y++) { let a = -1; for (let x = 0; x <= w; x++) { const on = x < w && inside(x + .5, y + .5); if (on && a < 0) a = x; if (!on && a >= 0) { out.push([a, y, x - a, 1]); a = -1; } } } return out; };
const CW = 52, CH = 26;
const cloudIn = (x, y) => y < 25 && (Math.hypot(x - 11, y - 17) < 8.2 || Math.hypot(x - 23, y - 11) < 10.6 || Math.hypot(x - 37, y - 15) < 9.2 || (x > 10 && x < 44 && y > 14) || Math.hypot(x - 43, y - 19) < 6.1);
const cloudRuns = blob(CW, CH, cloudIn);
const cloudBody = `<g transform="translate(-1 0)"><path fill="var(--px1)" d="${R(cloudRuns)}"/></g><g transform="translate(1 0)"><path fill="var(--px2)" d="${R(cloudRuns)}"/></g><path fill="var(--ink)" d="${R(cloudRuns)}"/>`;
const TEMP = [9, 10, 11, 12, 13, 15, 16, 17, 16, 15, 14, 13, 13, 12, 12, 11];      // 6:00 … 21:00
const wet = (i) => i >= 6 && i <= 11;                                              // 12:00 … 17:00, "odpoledne"
const UW = 64, UH = 34;
export default { seconds: 8, poster: 4.85, build() {
  // the hours
  const hours = TEMP.map((T, i) => el(`<div style="width:32px;background:${wet(i) ? 'var(--acc)' : 'var(--ink)'}"></div>`));
  const caps8 = TEMP.map((T, i) => el(`<div class="pix" style="width:36px;text-align:center;font-size:34px">${T}</div>`));
  const labels = [0, 3, 6, 9, 12, 15].map((i) => el(`<div class="pix grey" style="width:60px;text-align:center;font-size:34px">${6 + i}</div>`));
  const eye = el('<div style="width:44px;border:4px solid var(--ink)"></div>');
  // the rain, then the cloud with the number in it, the words
  const drops = [...Array(22)].map((_, i) => el(`<div style="width:22px;background:var(--acc)"></div>`));
  const cloud = el(`<div style="width:572px;height:286px">${svg(CW, CH, cloudBody, 11)}</div>`);
  const big = el('<div class="pix" style="font-size:200px;line-height:140px;white-space:nowrap;color:var(--acc);width:572px;text-align:center">11 °C</div>', 0, 126, cloud);
  const jump = el('<div class="pix" style="font-size:200px;line-height:140px">11</div>');
  const words = el('<div class="pix" style="font-size:84px;line-height:80px;white-space:nowrap;width:640px;text-align:center">odpoledne přeháňky</div>');
  const umb = el(`<svg width="${UW * C}" height="${UH * C}" viewBox="0 0 ${UW} ${UH}" shape-rendering="crispEdges" style="overflow:visible"></svg>`);
  const cap = caps([[.3, 2.3, 'Předpověď po hodinách'], [2.6, 4.65, 'Kacey to shrne pár slovy'], [5.4, 7.45, 'A ty si vezmeš deštník']]);
  stage.lastElementChild.style.zIndex = 50;

  const drawUmb = (k) => {                                     // k 0 closed … 1 open
    const hw = mix(4, 31, k), h = mix(26, 17, k), top = 2, runs = [], light = [];
    for (let x = 0; x < UW; x++) { const u = (x + .5 - UW / 2) / hw; if (Math.abs(u) >= 1) continue;
      const y = top + Math.round(h * (1 - Math.sqrt(1 - u * u))), seg = Math.abs(((u + 1) * 2.5) % 1 - .5) * 2, foot = top + h - Math.round(k * 3 * (1 - seg * seg));
      if (foot > y) (Math.floor((u + 1) * 2.5) % 2 ? runs : light).push([x, y, 1, foot - y]); }
    umb.innerHTML = `<path fill="var(--ink)" d="${R([[31, 0, 2, 33], [25, 31, 2, 2], [26, 33, 6, 2]])}"/><path fill="var(--acc)" d="${R(runs)}"/><path fill="var(--ink)" d="${R(light)}"/>`;
  };

  return (t) => {
    const out = p(t, 7.5, 7.95, ease.in), lift = p(t, 5, 5.4, ease.io);
    TEMP.forEach((T, i) => {
      const a = .15 + i * .04, up = p(t, a, a + .35, ease.back), H = Math.round(up * (T - 5) * 2.8) * C, X = 32 + i * 36.3;
      // dry hours fly up into the cloud, wet hours fall out of it as rain
      const d = Math.abs(i - 8.5) * .02, g = p(t, 2.3 + d, 2.62 + d, ease.in);
      put(hours[i], { x: wet(i) ? X : mix(X, 230 + (i % 5) * 34, g), y: wet(i) ? 470 - H + 640 * g : mix(470 - H, 170, g), height: Math.max(0, wet(i) ? H : mix(H, 60, g)) + 'px', o: t > a && g < 1 ? 1 : 0, zIndex: 1 });
      put(caps8[i], { x: X - 2, y: 434 - H, o: up > .5 && t < (i === 2 ? 2.2 : 2.3) ? 1 : 0 });
    });
    labels.forEach((l, j) => put(l, { x: 32 + j * 3 * 36.3 - 14, y: 486, o: t > .2 + j * .12 && t < 2.35 ? 1 : 0 }));
    // the eye reads the day through and comes back to eight in the morning
    const walk = Math.round(t < 1.8 ? mix(0, 15, p(t, .6, 1.65, ease.lin)) : mix(15, 2, p(t, 1.8, 2.05, ease.io)));
    put(eye, { x: 26 + walk * 36.3, y: 152, height: '326px', o: t > .6 && t < 2.3 ? 1 : 0, zIndex: 2 });
    // the cloud: small over the wet hours, then the whole picture
    const first = Math.round(p(t, 1.05, 1.25, ease.back) * 6) / 6, grow = p(t, 2.45, 2.85, ease.back), s = mix(.34 * first, 1, grow) * mix(1, .74, lift);
    put(cloud, { x: mix(73, 34, grow) , y: mix(-52, 30, grow) - 28 * lift - 330 * out, s, o: t > 1.05 ? 1 : 0, zIndex: 3 });
    // the eleven of eight o'clock jumps into it
    const n = p(t, 2.2, 2.8, ease.io);
    put(jump, { x: mix(105, 160, n), y: mix(290, 156, n), s: mix(.17, 1, n), origin: '0 0', color: n > .75 ? 'var(--acc)' : 'var(--ink)', o: t > 2.2 && t < 2.8 ? 1 : 0, zIndex: 5 });
    put(big, { x: 0, y: 126, o: t >= 2.8 ? 1 : 0 });
    // rain, down to the words or to the umbrella
    const top = mix(270, 200, lift), floor = mix(440, 560, lift);
    drops.forEach((d, i) => {
      const lane = (i * 5) % 11, x = Math.round(309 + (lane - 5) * mix(42, 36, lift)), L = 480, sp = 600, len = i % 3 ? 48 : 72;
      const age = t - 2.75 - ((i * 13) % 22) / 22 * (L / sp), y = Math.round((top + (((age * sp) % L) + L) % L) / C) * C;
      const u = (x + 11 - 320) / 248, roof = mix(700, 300 + 136 * (1 - Math.sqrt(Math.max(0, 1 - u * u))), p(t, 5.45, 5.75)), end = Math.min(floor, roof, y + len);
      put(d, { x, y, height: Math.max(0, end - y) + 'px', o: age > 0 && end > y && t < 7.6 ? 1 : 0, zIndex: 1 });
    });
    put(words, { x: Math.round(mix(-640, 0, p(t, 3.15, 3.5)) / C) * C, y: 456 + 200 * p(t, 4.95, 5.2, ease.in), o: 1, zIndex: 2 });
    drawUmb(clamp(p(t, 5.5, 5.8, ease.back) * (1 - p(t, 7.35, 7.55, ease.in)), 0, 1.03));
    put(umb, { x: 64, y: mix(700, 284, p(t, 5.15, 5.5)) + 440 * out, o: 1, zIndex: 4 });
    cap.at(t);
  };
} };
