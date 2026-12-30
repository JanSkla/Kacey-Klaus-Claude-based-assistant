/* Úkoly: you say it, it becomes a line, you tick it off. */
import { el, put, p, mix, ease, hold, typed, icon, star, caps, cursor, win } from '../kit.js';
const SAID = 'Zítra koupit mléko';
export default { seconds: 8, poster: 6.8, build() {
  const mic = el(`<div style="width:150px;height:150px;background:var(--acc);display:grid;place-items:center">${icon('mic', 92, 1.3)}</div>`);
  const bars = [...Array(9)].map((_, i) => el('<div style="width:12px;height:12px;background:var(--ink)"></div>'));
  const said = el('<div class="pix" style="font-size:62px;width:576px;white-space:nowrap"></div>');
  const w = win('Úkoly', 40, 60, 560, 440);
  const rows = [['Zavolat babičce', 'dnes'], ['Koupit mléko', 'zítra'], ['Vrátit knihu', 'pátek']].map(([a, b], i) => el(`<div style="width:554px;height:112px;padding:0 24px;display:flex;align-items:center;gap:22px;border-bottom:2px solid var(--line)"><i style="flex:none;width:46px;height:46px;border:3px solid var(--line2);display:grid;place-items:center"></i><span style="flex:1;font-size:36px;font-weight:600">${a}</span><span class="pix grey" style="font-size:38px">${b}</span></div>`, 0, 0, w));
  rows.forEach((r) => (r.firstElementChild.innerHTML = icon('tick', 40, 2.4)));
  const big = el(`<div style="width:372px;height:372px;background:var(--acc);border:6px solid var(--ink);display:grid;place-items:center">${icon('tick', 330, 2.6)}</div>`);
  const what = el('<div class="pix" style="width:640px;text-align:center;font-size:74px;line-height:74px">Koupit mléko</div>');
  const cur = cursor(60), cap = caps([[0.3, 2.5, 'Řekneš to nahlas'], [2.7, 5, 'Kacey z toho udělá úkol'], [5.1, 7.6, 'A ty ho jen odškrtneš']]);
  return (t) => {
    const go = p(t, 2.3, 2.9, ease.io), out = p(t, 7.5, 8, ease.in);
    put(mic, { x: 245, y: 120 - 40 * go, s: 1 - go, o: Math.min(p(t, 0, .35), 1 - go) });
    bars.forEach((b, i) => { const h = 12 + 70 * Math.abs(Math.sin(t * 7 + i * 1.3)) * hold(t, .4, 2.3, .3); put(b, { x: 214 + i * 25, y: 340 - h / 2, height: h + 'px', o: hold(t, .2, 2.4, .2) }); });
    said.textContent = typed(SAID, t, .5, 1.8);
    put(said, { x: mix(100, 136, go), y: mix(420, 318, go), s: mix(1, .55, go), origin: '0 0', o: Math.min(p(t, .4, .5), 1 - p(t, 2.8, 2.95)) });
    put(w, { x: 40, y: mix(110, 60, p(t, 2.2, 2.8)), o: p(t, 2.2, 2.6) * (1 - p(t, 5.95, 6.1)) });
    const open = p(t, 2.7, 3.2, ease.back), done = t >= 5.75;
    put(rows[0], { y: 0 + 46 }); put(rows[1], { y: 158, o: p(t, 2.8, 3), background: `color-mix(in srgb, var(--acc) ${Math.round(100 * hold(t, 2.8, 4.9, .5))}%, var(--bg))` }); put(rows[2], { y: mix(158, 270, open) });
    const jump = p(t, 5.95, 6.35, ease.back);
    put(big, { x: mix(-90, 134, jump), y: mix(88, 46, jump), s: mix(.12, 1, jump), o: t >= 5.95 ? 1 - out : 0 });
    put(what, { x: 0, y: mix(470, 444, p(t, 6.15, 6.45)), o: p(t, 6.15, 6.35) * (1 - out) });
    rows[1].children[2].style.color = t > 2.95 && t < 4.8 ? 'var(--ink)' : 'var(--ink2)';
    const box = rows[1].children[0]; rows.forEach((r) => (r.firstElementChild.firstElementChild.style.opacity = 0));
    box.firstElementChild.style.opacity = done ? 1 : 0; box.style.background = done ? 'var(--line2)' : 'none';
    rows[1].children[1].style.cssText += `;opacity:${done ? .45 : 1};text-decoration:${done ? 'line-through' : 'none'}`;
    t > 4.6 && t < 5.95 ? cur.at(t, [[4.6, 660, 560], [5.5, 96, 270], [5.95, 96, 270]], [5.7]) : cur.hide();
    cap.at(t);
  };
} };
