/* Noc a ráno: you fall asleep, your z's turn into the day Kacey plans, the moon turns into the sun and she reads it to you. */
import { el, put, p, mix, ease, clamp, caps, skyHtml, stage } from '../kit.js';
const C = 8;                                                   // one pixel of the drawings
const hm = (m) => { m = Math.round(m) % 1440; return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
const rects = (list, fill) => `<path fill="${fill}" d="${list.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('')}"/>`;
const PLAN = [['9:00', 'Zubař'], ['15:00', 'Na kolo'], ['18:00', 'Oslava']];
const SAY = ['Dobré ráno. V devět zubař.', 'Odpoledne jedeš na kolo.', 'A večer je oslava.'];
export default { seconds: 9, poster: 5.62, async build() {
  const layer = () => el('<div style="width:640px;height:640px;overflow:hidden;background:var(--bg)"></div>');
  const N = layer(), M = layer();
  const disc = async (which, host) => { const d = el(`<div style="--on-acc:var(--ink)">${await skyHtml(which, 100)}</div>`, 0, 0, host), s = d.firstElementChild; d.at = (cx, cy, size) => { put(d, { x: Math.round(cx - size / 2), y: Math.round(cy - size / 2) }); s.style.width = s.style.height = size + 'px'; }; return d; };
  // the night
  const moon = await disc('moon', N);
  const clock = el('<div class="pix" style="font-size:176px;line-height:160px;white-space:nowrap"></div>', 0, 0, N);
  const bed = el(`<svg width="576" height="216" viewBox="0 0 72 27" shape-rendering="crispEdges"></svg>`, 0, 0, N);
  const cards = PLAN.map(([h, w]) => el(`<div style="width:184px;height:120px;background:var(--acc);border:3px solid var(--ink);padding:12px 14px;overflow:hidden;white-space:nowrap"><div class="pix" style="font-size:58px;line-height:50px">${h}</div><div style="font-size:30px;font-weight:600;margin-top:2px">${w}</div></div>`, 0, 0, N));
  const zs = PLAN.map(() => el('<svg width="56" height="56" viewBox="0 0 7 7" shape-rendering="crispEdges"><path fill="var(--ink)" d="M0 0h7v2h-1v1h-1v1h-1v1h3v2h-7v-2h1v-1h1v-1h1v-1h-3z"/></svg>', 0, 0, N));
  // the morning
  const panel = el('<div style="width:640px;height:640px;background:var(--acc);overflow:hidden"></div>', 0, 0, M);
  const sun = await disc('sun', panel);
  const seven = el('<div class="pix" style="font-size:216px;line-height:180px">7:00</div>', 0, 0, panel);
  const mark = el('<div style="width:640px;height:72px;background:var(--acc)"></div>', 0, 0, M);
  const lines = SAY.map((s) => el(`<div style="width:576px;height:72px;display:flex;align-items:center;font-size:36px;font-weight:600;white-space:nowrap">${s}</div>`, 0, 0, M));
  const bars = [...Array(4)].map(() => el('<div style="width:8px;background:var(--ink)"></div>', 0, 0, M));
  const cap = caps([[.2, 2.35, 'Večer jdeš spát'], [2.5, 5, 'Kacey naplánuje zítřek'], [6.3, 8.5, 'A ráno ti ho řekne']]);
  stage.lastElementChild.style.zIndex = 50;

  const drawBed = (t) => {
    const k = Math.round(6 * p(t, .45, .8, ease.back)) / 6, breath = k === 1 && Math.sin(t * 3.2) > 0 ? 1 : 0;
    const top = (x) => { const u = (x - 19) / 50; return 14 - Math.round(k * (6 * Math.sin(Math.min(1, u * 2.3) * Math.PI / 2) * (1 - .55 * clamp((u - .3) / .5)) + (u > .84 && u < .95 ? 3 : 0)) + (u > .1 && u < .6 ? breath : 0)); };
    const cover = [], edge = []; for (let x = 19; x < 69; x++) { const y = top(x); cover.push([x, y, 1, 22 - y]); edge.push([x, y, 1, 1]); }
    const hy = Math.round(mix(-14, 0, p(t, .35, .65, ease.in)));       // the sleeper drops in
    bed.innerHTML = rects([[0, 3, 3, 24], [69, 11, 3, 16], [3, 20, 66, 3]], 'var(--line2)') + rects([[3, 15, 66, 5]], 'var(--ink2)')
      + rects([[4, 11, 15, 4], [5, 10, 13, 1]], 'var(--ink)')
      + (t > .33 ? `<g transform="translate(0 ${hy})">` + rects([[10, 5, 8, 7], [11, 4, 6, 9], [18, 7, 1, 2]], '#E9B892') + rects([[14, 8, 3, 1]], '#8A5A3C') + rects([[8, 4, 3, 7], [9, 2, 6, 3], [7, 6, 1, 6]], 'var(--acc-press)') + rects([[11, 3, 1, 9]], 'var(--ink)') + rects([[5, 11, 3, 3]], 'var(--ink)') + '</g>' : '')
      + rects(cover, 'var(--acc)') + rects(edge, 'var(--ink)') + rects([[19, 14 - Math.round(k), 3, 8]], 'var(--ink)');
  };

  return (t) => {
    const back = p(t, 8.5, 8.96, ease.io), night = back > 0 ? 0 : t;      // the closing wipe shows the first picture again
    const grow = p(t, 4.95, 5.35, ease.io), shrink = p(t, 5.95, 6.35, ease.io);
    // moon → sun, one body in one place
    const work = p(night, 2.35, 2.75, ease.io);
    const A = [486, 156, 280], B = [548, 116, 150], O = [320, 320, 616];
    const mv = (a, b, k) => a.map((v, i) => Math.round(mix(v, b[i], k)));
    moon.at(...mv(mv(A, B, work), O, back > 0 ? 0 : grow)); sun.at(...mv(O, A, shrink));
    // the curtain of light comes from the left and stops half way for a breath
    const wipe = t < 5.62 ? .5 * p(t, 5.36, 5.56) : .5 + .5 * p(t, 5.7, 5.95, ease.in);
    put(M, { x: 0, y: 0, clipPath: `inset(0 ${Math.round(80 * (1 - wipe)) * C}px 0 0)`, o: t >= 5.36 ? 1 : 0 });
    put(N, { x: 0, y: 0, zIndex: back > 0 ? 2 : 0, clipPath: back > 0 ? `inset(0 ${Math.round(80 * (1 - back)) * C}px 0 0)` : 'none', o: t < 5.96 || back > 0 ? 1 : 0 });
    // clock: stands, then the night runs
    clock.textContent = hm(mix(22 * 60 + 58, 30 * 60 + 59, p(night, 2.5, 4.9, ease.io)));
    const fall = back > 0 ? 0 : p(t, 4.9, 5.25, ease.in);
    put(clock, { x: 32, y: 40 - 240 * fall });
    drawBed(night); put(bed, { x: 32, y: 336 + 330 * fall });
    zs.forEach((z, i) => {
      const a = 1 + i * .45, land = 2.75 + i * .5, tx = 32 + i * 196 + 64, ty = 208 + 32;
      const up = p(night, a, a + .7), go = p(night, land - .3, land, ease.in);
      const x = mix(mix(150, 190 + i * 84, up), tx, go), y = mix(mix(350, 300 - i * 52, up) + 5 * Math.round(Math.sin(night * 5 + i)), ty, go);
      put(z, { x, y, s: Math.round(mix(.3, .75 + .2 * i, up) * 8) / 8, o: night > a && night < land ? 1 : 0 });
      const st = p(night, land, land + .22, ease.back);
      put(cards[i], { x: 32 + i * 196, y: 208 + 460 * (back > 0 ? 0 : p(t, 4.86 + i * .05, 5.2 + i * .05, ease.in)), s: mix(.35, 1, st), o: night >= land ? 1 : 0 });
    });
    // the morning
    put(panel, { x: 0, y: 0, height: Math.round(mix(80, 39, shrink)) * C + 'px' });
    put(seven, { x: 32, y: mix(-220, 58, p(t, 6.05, 6.4, ease.back)) });
    const at = t < 7.15 ? 0 : t < 7.8 ? 1 : 2, step = p(t, 7.1, 7.22) + p(t, 7.75, 7.87);
    put(mark, { x: Math.round(mix(-80, 0, p(t, 6.3, 6.55))) * C, y: 330 + 74 * step, o: 1 });
    lines.forEach((l, i) => put(l, { x: mix(700, 32, p(t, 6.12 + i * .08, 6.45 + i * .08)), y: 330 + 74 * i, color: i === at ? 'var(--ink)' : 'var(--ink2)' }));
    bars.forEach((b, i) => { const h = 8 * (1 + Math.round(4 * Math.abs(Math.sin(t * 9 + i * 1.9)))); put(b, { x: 556 + i * 14, y: 366 + 74 * step - h / 2, height: h + 'px', o: t > 6.6 && t < 8.5 ? 1 : 0 }); });
    cap.at(t);
  };
} };
