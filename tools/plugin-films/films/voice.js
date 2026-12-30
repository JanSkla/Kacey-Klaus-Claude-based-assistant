/* Hlas: you say KC and she wakes, she answers aloud, you cut her short with "počkej". */
import { el, put, p, mix, ease, hold, star, caps } from '../kit.js';
const step = (n) => (x) => Math.round(ease.out(x) * n) / n;
const LINES = ['V deset zubař,', 've dvě porada', 'a večer ješ–'], CUT = 5.1;
export default { seconds: 8.5, poster: .92, build() {
  const st = el(star(120));
  // your words: a blue balloon with a stepped tail; Kacey's words have no balloon, as in the chat
  const balloon = (text, w, h, size, z) => el(`<div style="width:${w}px;height:${h + 72}px;z-index:${z}"><div style="width:${w}px;height:${h}px;background:var(--acc);display:grid;place-items:center"><div class="pix" style="font-size:${size}px;line-height:.8;white-space:nowrap">${text}</div></div>${[96, 64, 32].map((q, i) => `<i style="display:block;margin-left:48px;width:${q}px;height:24px;background:var(--acc)"></i>`).join('')}</div>`);
  const kc = balloon('KC', 500, 380, 430, 3), ask = balloon('Co mám dnes?', 576, 150, 104, 4), wait = balloon('<span style="position:relative;top:-14px">Počkej</span>', 576, 220, 210, 9);
  const talk = el('<div class="pix" style="width:640px;font-size:104px;line-height:110px;white-space:pre"></div>');
  const rows = LINES.map(() => { const d = document.createElement('div'); d.style.height = '110px'; talk.appendChild(d); return d; });
  const waves = [44, 84, 124].map((h) => el(`<div style="width:16px;height:${h}px;background:var(--ink)"></div>`));
  const words = LINES.flatMap((l, i) => l.split(' ').map((w, j) => [i, w, j]));
  const cap = caps([[.95, 2.62, 'Řekneš KC a ptáš se'], [2.85, 4.95, 'Kacey odpoví nahlas'], [5.25, 7.4, 'Skočíš jí do řeči']]);
  return (t) => {
    const wake = p(t, .42, .66, step(5)), aside = p(t, 2.62, 2.85, step(6)), back = p(t, 7.45, 7.9, step(8)), talking = t > 2.9 && t < CUT;
    const pulse = talking ? Math.round(2 * Math.abs(Math.sin(t * 8))) / 2 : 0;
    const x0 = mix(260, 488, wake), y0 = mix(220, 16, wake), x1 = mix(x0, 28, aside), y1 = mix(y0, 24, aside);
    put(st, { x: mix(x1, 260, back), y: mix(y1, 220, back), s: mix(.8, 1.15, wake * (1 - back)) + .16 * pulse, r: 0, o: 1, zIndex: 6 });
    const in1 = p(t, .45, .72, step(5)), out1 = p(t, 1.6, 1.78, step(4));
    put(kc, { x: 32, y: 84, s: in1 * (1 - out1), origin: '64px 452px', o: in1 > 0 && out1 < 1 ? 1 : 0 });
    const in2 = p(t, 1.72, 1.92, step(4)), out2 = p(t, 2.62, 2.8, step(4));
    put(ask, { x: 32, y: 250, s: in2 * (1 - out2), origin: '64px 222px', o: in2 > 0 && out2 < 1 ? 1 : 0 });
    const said = words.filter((w, k) => t >= 2.9 + k * .27), hit = p(t, CUT, CUT + .12, step(3)), gone = p(t, 7.05, 7.3, step(5));
    rows.forEach((r, i) => { r.textContent = said.filter((w) => w[0] === i).map((w) => w[1]).join(' '); });
    put(talk, { x: t >= CUT ? 176 : 32, y: mix(176, 20, hit) - 260 * gone, s: t >= CUT ? .6 : 1, origin: '0 0', o: t >= 2.9 && gone < 1 ? 1 : 0, color: t >= CUT ? 'var(--ink2)' : 'var(--ink)' });
    const n = 1 + Math.floor((t * 7) % 3);
    waves.forEach((w, i) => put(w, { x: 190 + i * 40, y: 84 - [22, 42, 62][i], o: talking && i < n ? 1 : 0 }));
    const in3 = p(t, CUT - .05, CUT + .15, step(4)), out3 = p(t, 7.05, 7.25, step(4));
    put(wait, { x: 32, y: 252, s: in3 * (1 - out3), r: 0, origin: '64px 292px', o: in3 > 0 && out3 < 1 ? 1 : 0 });
    cap.at(t);
  };
} };
