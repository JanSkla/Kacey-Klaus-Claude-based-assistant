/* Kalendář: three calendars fall into one month, one day of it opens, and the day runs. December 2026, the 17th is a Thursday. */
import { el, put, p, mix, ease, clamp, caps } from '../kit.js';
const CW = 80, CH = 80, MX = 40, MY = 96;                               // the month: 7 × 5 cells
const SRC = [
  { name: 'Osobní', c: 'var(--ink)', days: [2, 5, 9, 13, 17, 19, 25, 30] },
  { name: 'Práce', c: '#8E6CF0', days: [1, 3, 4, 8, 10, 15, 17, 18, 22] },
  { name: 'Rodina', c: '#1D9E92', days: [6, 12, 17, 20, 24, 25, 26, 31] },
];
const EV = [   // source, name, from, to
  [1, 'Porada', 9, 11], [2, 'Oběd', 12.5, 14.5], [0, 'Kino', 18, 20]];
const hm = (h) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const LY = 146, H = 33, yOf = (h) => LY + (h - 8) * H;                    // the day lane, 8 to 20
const step = (n) => (x) => Math.round(ease.out(x) * n) / n;
export default { seconds: 8.6, poster: 5.02, build() {
  const cell = (d) => { const i = d; return [(i % 7) * CW, Math.floor(i / 7) * CH]; };
  const months = SRC.map((s, k) => {
    const m = el(`<div style="width:560px;height:400px"></div>`);
    const cells = [...Array(35)].map((_, i) => el(`<div style="width:${CW - 6}px;height:${CH - 6}px;background:var(--l2)"></div>`, (i % 7) * CW + 3, Math.floor(i / 7) * CH + 3, m));
    const nums = k === 2 ? [...Array(31)].map((_, i) => { const [x, y] = cell(i + 1); return el(`<div class="pix" style="width:${CW}px;text-align:center;font-size:42px">${i + 1}</div>`, x, y + 10, m); }) : [];
    return { m, cells, nums, marks: s.days.map((d) => ({ n: el(`<div style="background:${s.c}"></div>`, 0, 0, m), d })) };
  });
  const names = SRC.map((s) => el(`<div class="pix" style="width:180px;height:50px;padding:0 12px;display:flex;align-items:center;font-size:40px;background:${s.c};color:var(--bg)">${s.name}</div>`));
  const ticks = [8, 11, 14, 17, 20].map((h) => [h, el(`<div class="pix grey" style="width:60px;text-align:right;font-size:34px">${h}</div>`), el('<div style="width:490px;height:2px;background:var(--line)"></div>')]);
  const page = el('<div style="background:var(--acc);border:5px solid var(--ink)"></div>');
  const rings = [0, 1].map(() => el('<div style="width:22px;height:56px;background:var(--ink);border:5px solid var(--bg);box-sizing:content-box"></div>'));
  const num = el('<div class="pix" style="font-size:380px;line-height:300px;width:320px;height:300px;text-align:center;font-weight:700">17</div>');
  const word = el('<div class="pix" style="font-size:60px;white-space:nowrap">Čtvrtek</div>');
  const slabs = EV.map(([s, name, a, b]) => {
    const n = el('<div style="overflow:hidden;background:var(--l2)"></div>');
    return { n, fill: el(`<div style="height:100%;background:${SRC[s].c}"></div>`, 0, 0, n), name: el(`<div class="pix" style="font-size:66px;line-height:66px;white-space:nowrap">${name}</div>`, 0, 0, n), time: el(`<div class="pix" style="font-size:40px;line-height:44px;white-space:nowrap">${hm(a)}</div>`, 0, 0, n), a, b, c: SRC[s].c };
  });
  const nowL = el('<div style="width:492px;height:4px;background:var(--ink)"></div>'), nowT = el('<div class="pix" style="width:88px;height:42px;background:var(--ink);color:var(--acc);font-size:38px;line-height:42px;text-align:center"></div>');
  const cap = caps([[0.35, 2.35, 'Máš tři kalendáře'], [2.55, 4.85, 'Kacey je spojí do jednoho'], [5.4, 7.9, 'A ty vidíš celý den']]);
  return (t) => {
    const out = p(t, 8, 8.5, ease.io);
    /* three sheets come from three sides, then slide into one month */
    const join = p(t, 2.2, 2.85, ease.io), gone = p(t, 3.55, 3.75);
    months.forEach(({ m, cells, nums, marks }, k) => {
      const a = p(t, .1 + k * .14, .55 + k * .14, step(7)), s = mix(.321, 1, join);
      const fx = [-260, 0, 260][k] * (1 - a), fy = [0, -420, 0][k] * (1 - a);
      put(m, { x: mix(32 + k * 198, MX, join) + fx, y: mix(218, MY, join) + fy, s, origin: '0 0', o: t < 3.75 && a > 0 ? 1 - gone : 0 });
      cells.forEach((n) => put(n, { o: k ? 1 - p(join, .45, .75) : 1 }));
      nums.forEach((n) => put(n, { o: p(join, .7, 1) }));
      marks.forEach(({ n, d }) => { const [x, y] = cell(d); const q = p(join, .55, 1); put(n, { x: mix(x + 3, x + 14 + k * 19, q), y: mix(y + 3, y + 54, q), width: mix(CW - 6, 14, q) + 'px', height: mix(CH - 6, 14, q) + 'px' }); });
      put(names[k], { x: 32 + k * 198 + fx, y: 164 + fy + 0, s: 1, origin: '50% 100%', o: a > 0 && t < 2.3 ? 1 : 0 });
    });
    /* the 17th lights up, and grows into a page of its own; later it is the head of the day */
    const lit = t >= 3.05, grow = p(t, 3.3, 3.75, ease.back), head = p(t, 5.05, 5.5, ease.io);
    const [cx, cy] = cell(17), X = mix(mix(MX + cx + 1, 32, grow), 32, head), Y = mix(mix(MY + cy + 1, 84, grow), 40, head), W = mix(mix(CW - 2, 352, grow), 576, head), HH = mix(mix(CH - 2, 440, grow), 82, head);
    put(page, { x: X, y: Y, width: W * (1 - out) + 'px', height: HH + 'px', o: lit && out < .99 ? 1 : 0 });
    const ns = mix(mix(.11, 1, grow), .21, head);
    put(num, { x: mix(X + W / 2 - 160, 32 - 104, head), y: mix(Y + HH / 2 - 150 + 12 * grow, 81 - 150, head), s: ns, o: lit ? 1 - p(out, .5, .7) : 0 });
    rings.forEach((r, i) => put(r, { x: X + W * (i ? .7 : .3) - 16, y: Y - 34, s: p(t, 3.6, 3.8, ease.back) * (1 - p(t, 5, 5.15)), o: t > 3.6 && t < 5.15 ? 1 : 0 }));
    put(word, { x: 138, y: 53, o: p(t, 5.4, 5.55) * (1 - p(out, .3, .5)) });
    /* the three events shoot out of the page, then take their hours in the lane */
    const now = mix(8, 20.4, p(t, 5.95, 7.75, ease.lin));
    slabs.forEach((s, i) => {
      const a = p(t, 3.85 + i * .16, 4.15 + i * .16, step(5)), q = p(t, 5.05 + i * .06, 5.5 + i * .06, ease.io), end = p(t, 8 + i * .04, 8.3 + i * .04, step(5));
      const on = t > 5.95 && now >= s.a && now < s.b, past = now >= s.b;
      const w = mix(mix(0, 262, a), 488, q) * (1 - end), h = mix(118, (s.b - s.a) * H - 2, q), y = mix(118 + i * 132, yOf(s.a), q);
      put(s.n, { x: mix(346, 120, q), y, width: w + 'px', height: h + 'px', background: on ? 'var(--acc)' : 'var(--l2)', outline: on ? '4px solid var(--ink)' : `${mix(6, 0, q)}px solid var(--bg)`, outlineOffset: on ? '-4px' : '0px', o: a > 0 && end < 1 ? 1 : 0, zIndex: 4 });
      put(s.fill, { width: mix(262, 16, q) + 'px', background: past && t > 5.95 ? 'var(--line2)' : s.c, o: 1 });
      const col = q < .5 ? 'var(--bg)' : past ? 'var(--ink2)' : 'var(--ink)';
      put(s.name, { x: mix(24, 34, q), y: mix(14, -1, q), s: mix(1, .74, q), origin: '0 0', color: col });
      put(s.time, { x: mix(26, 398, q), y: mix(70, 9, q), color: col });
    });
    const lane = p(t, 5.35, 5.6) * (1 - p(t, 8, 8.2));
    ticks.forEach(([h, n, l]) => { put(n, { x: 32, y: yOf(h) - 16, o: Math.abs(now - h) < 1.1 && t > 5.95 ? 0 : lane }); put(l, { x: 118, y: yOf(h) - 1, o: lane }); });
    const run = t >= 5.95 && t < 8 ? 1 : 0, ny = yOf(clamp(now, 8, 20));
    put(nowL, { x: 116, y: ny - 2, o: run, zIndex: 6 }); put(nowT, { x: 32, y: ny - 21, o: run, zIndex: 7 });
    nowT.textContent = hm(Math.floor(clamp(now, 8, 20) * 4) / 4);
    cap.at(t);
  };
} };
