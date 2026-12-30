/* Rutina: one stroke paints four hours of Thursday, the camera pulls back, the whole week is painted, and today's strip runs. */
import { el, put, p, mix, ease, clamp, caps, cursor } from '../kit.js';
const CAT = { routine: ['Rutina', '#D99A1C'], gym: ['Pohyb', '#E0609C'], work: ['Práce', '#1D9E92'], study: ['Studium', '#8E6CF0'], free: ['Volno', '#3F9E58'], commute: ['Cesta', '#8d8d8d'] };
const KEYS = Object.keys(CAT), DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
const WEEK = [
  [['routine', 7, 8], ['work', 8, 13], ['free', 13, 14], ['work', 14, 17], ['gym', 17.5, 19.5], ['free', 20, 22]],
  [['routine', 7, 8], ['commute', 8, 9], ['study', 9, 14], ['commute', 14, 15], ['work', 15, 18], ['free', 19, 22]],
  [['routine', 7, 8], ['work', 8, 13], ['free', 13, 14], ['work', 14, 17], ['study', 17.5, 20], ['free', 20, 22]],
  [['routine', 7, 8], ['work', 8, 12], ['free', 12, 13], ['study', 13, 17], ['gym', 17, 19], ['free', 19, 22]],
  [['routine', 7, 8], ['commute', 8, 9], ['study', 9, 13], ['commute', 13, 14], ['work', 14, 16], ['free', 16, 22]],
  [['routine', 8, 9.5], ['gym', 9.5, 12], ['free', 12, 17], ['routine', 17, 18.5], ['free', 18.5, 22]],
  [['routine', 8, 9.5], ['free', 9.5, 16], ['study', 16, 19], ['routine', 19, 20], ['free', 20, 22]]];
const X0 = 96, Y0 = 44, HW = 32, RH = 62, GAP = 8, FROM = 6, T0 = 3;      // 6 to 22: 512 px wide; T0 = today, Thursday
const hm = (h) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const quart = (h) => Math.round(h * 4) / 4;
/* the rest of the week, a row in .21 s: how far the hand is in row d */
const P0 = 3.05, PD = .21, strokeAt = (t, d) => mix(7, 22, p(t, P0 + d * PD, P0 + d * PD + PD * .85, ease.lin));
export default { seconds: 8.6, poster: 3.98, build() {
  const cam = el('<div style="width:640px;height:560px"></div>');
  const rows = WEEK.map((bl, d) => {
    const y = Y0 + d * (RH + GAP), n = el(`<div style="width:512px;height:${RH}px;background:repeating-linear-gradient(90deg,var(--line2) 0 .6px,transparent .6px 8px),var(--l2)"></div>`, X0, y, cam);
    el(`<div style="width:${(bl[0][1] - FROM) * HW}px;height:100%;background:var(--line)"></div>`, 0, 0, n);
    return { n, y, segs: bl.map(([c, a, b]) => ({ c, a, b, n: el(`<div style="height:100%;background:${CAT[c][1]}"></div>`, (a - FROM) * HW, 0, n) })) };
  });
  const labels = DAYS.map((d) => el(`<div class="pix" style="font-size:44px;line-height:${RH}px">${d}</div>`));
  const chips = KEYS.map((k) => el(`<div style="width:76px;height:76px;background:${CAT[k][1]}"></div>`));
  const hours = [8, 9, 10, 11, 12].map((h) => [h, el(`<div class="pix grey" style="width:80px;text-align:center;font-size:40px">${h}</div>`)]);
  const read = el('<div class="pix" style="font-size:84px;width:576px;white-space:nowrap"></div>');
  const cur = cursor(100);
  const big = el('<div class="pix" style="font-size:210px;line-height:170px;width:576px;white-space:nowrap;font-weight:700"></div>');
  const what = el('<div class="pix" style="font-size:84px;line-height:80px;display:flex;align-items:center;gap:22px;white-space:nowrap"><i style="width:56px;height:56px"></i><span></span></div>');
  const needle = el('<div style="width:10px;background:var(--ink);outline:5px solid var(--bg)"></div>');
  const cap = caps([[0.35, 2.55, 'Natřeš čas jedním tahem'], [4.05, 5.65, 'Kacey si týden pamatuje'], [5.85, 7.9, 'A ví, co je právě na řadě']]);
  return (t) => {
    const S = 4, back = p(t, 2.5, 3.1, ease.io), s = mix(S, 1, back), today = p(t, 5.4, 5.9, ease.io), out = p(t, 7.95, 8.5, ease.io), inn = p(t, .05, .45, ease.snap(6));
    /* close: Thursday from 7:30 to 12:30, 128 px an hour; its middle stands at y 304 */
    const row = rows[T0], cx = mix(X0 + (7.5 - FROM) * HW, 0, back), px = -cx * s, py = mix(290 - (row.y + RH / 2) * S, 0, back);
    put(cam, { x: px, y: py, s, origin: '0 0', o: 1 });
    const drag = quart(mix(8, 12, p(t, 1.15, 2.15, ease.io)));
    const now = mix(7, 22, p(t, 6, 7.9, ease.lin));
    rows.forEach((r, d) => {
      const me = d === T0, far = Math.abs(d - T0);
      const vis = me ? 1 : back > 0 ? 1 : 0;
      put(r.n, { x: me ? mix(X0, 32, today) : X0 + (d % 2 ? -1 : 1) * 700 * p(t, 5.4 + .02 * far, 5.68 + .02 * far, ease.in), y: me ? mix(r.y, 330, today) : r.y,
        width: '512px', zIndex: me ? 3 : 1, o: vis });
      r.n.style.transformOrigin = me && t > 7.9 ? '100% 50%' : '0 0';
      r.n.style.transform = me ? `translate(${r.n._x}px,${r.n._y}px) scale(${mix(1, 1.125, today) * (1 - out) * (t < 1 ? inn : 1)},${mix(1, 2.7, today)})` : `translate(${r.n._x}px,${r.n._y}px)`;
      if (me && t > 7.9) r.n.style.transform = `translate(${608 - 512}px,330px) scale(${1.125 * (1 - out)},2.7)`, r.n.style.transformOrigin = '100% 0';
      else r.n.style.transformOrigin = '0 0';
      r.segs.forEach((g) => {
        const w = me && g.c === 'work' ? (t >= 1.15 ? drag - 8 : 0) : clamp(quart(strokeAt(t, d)) - g.a, 0, g.b - g.a);
        put(g.n, { width: w * HW + 'px', o: w > 0 ? 1 : 0, filter: today > .9 && me && now >= g.b ? 'saturate(.0) brightness(.45)' : 'none' });
      });
      put(labels[d], { x: 32 - (me ? 0 : (d % 2 ? 700 : 100) * today), y: r.y, o: p(back, .8, 1) * (1 - p(today, 0, .3)) });
    });
    const close = 1 - p(t, 2.45, 2.65);
    chips.forEach((c, i) => { const on = i === 2 && t >= .8, a = p(t, .1 + i * .05, .35 + i * .05, ease.back); put(c, { x: 42 + i * 96, y: 26, s: a * (on ? 1 : t >= .8 ? .72 : .86), o: close, outline: on ? '6px solid var(--ink)' : '0px solid var(--ink)', outlineOffset: on ? '5px' : '0' }); });
    hours.forEach(([h, n]) => put(n, { x: 64 + (h - 8) * 128 - 40, y: 124, o: close * p(t, .3, .5) }));
    read.textContent = `${hm(8)}–${hm(drag)}`; put(read, { x: 32, y: 446, o: t >= 1.15 ? close : 0 });
    if (t > .3 && t < 2.6) cur.at(t, [[.3, 420, 660], [.75, 268, 70], [.85, 268, 70], [1.12, 66, 300], [1.15, 66, 300], [2.15, 574, 300], [2.3, 574, 300], [2.6, 700, 420]], [.78]);
    else if (t > 2.95 && t < 5) cur.at(t, [[2.95, 660, 20], ...DAYS.flatMap((_, d) => { const y = Y0 + d * (RH + GAP) + 6; return [[P0 + d * PD, X0 + HW, y], [P0 + d * PD + PD * .85, 604, y]]; }), [5, 700, 600]]);
    else cur.hide();
    /* the day runs under the needle */
    const nq = quart(now), seg = rows[T0].segs.filter((g) => nq >= g.a && nq < g.b)[0], show = p(t, 5.8, 5.95) * (1 - p(t, 7.95, 8.05));
    big.textContent = hm(Math.min(nq, 22)); put(big, { x: 28, y: 48, o: show });
    what.children[0].style.background = seg ? CAT[seg.c][1] : 'transparent'; what.children[0].style.border = seg ? 'none' : '4px solid var(--line2)';
    what.children[1].textContent = seg ? CAT[seg.c][0] : 'Nic'; put(what, { x: 32, y: 226, o: show });
    put(needle, { x: 32 + (now - FROM) * HW * 1.125 - 5, y: 314, height: '200px', o: show });
    cap.at(t);
  };
} };
