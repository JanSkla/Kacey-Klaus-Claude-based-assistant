/* Časovače: tap the saved ones, they run side by side, the clock rushes, the tea is ready and rings. */
import { el, put, p, mix, ease, clamp, caps, cursor } from '../kit.js';
const step = (n) => (x) => Math.round(ease.out(x) * n) / n;
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const T = [['Čaj', 180, 1.15], ['Vajíčka', 360, 0], ['Těsto', 2700, 1.7], ['Pračka', 3300, .6]];   // name, seconds, the moment it is tapped
const CELL = [[32, 32], [326, 32], [32, 290], [326, 290]], W = 282, H = 246;
const passed = (t) => t < 2.3 ? 0 : t < 4.25 ? 176.9 * ease.io((t - 2.3) / 1.95) : 177 + clamp(Math.floor((t - 4.55) / .42) , 0, 3);   // seconds gone: slow, a rush, then one by one
export default { seconds: 8, poster: 4.7, build() {
  const cells = T.map(([name, secs]) => {
    const n = el(`<div style="overflow:hidden;border:3px solid var(--line2);background:var(--bg)"><i class="a" style="background:var(--acc)"></i><div class="a" style="font-weight:600;white-space:nowrap">${name}</div><div class="a pix" style="white-space:nowrap"></div></div>`);
    return { n, name, secs, fill: n.children[0], label: n.children[1], num: n.children[2] };
  });
  const frame = el('<div style="border:12px solid"></div>');
  const done = el('<div class="pix" style="font-size:92px;white-space:nowrap;width:300px;text-align:right">hotovo</div>');
  const cur = cursor(64), cap = caps([[.15, 2.15, 'Klepneš na časovač'], [2.35, 4.15, 'Běží jich víc najednou'], [5.84, 7.48, 'Cinkne, když je hotovo']]), foot = document.querySelector('.cap');
  return (t) => {
    const big = p(t, 4.25, 4.55, step(6)) * (1 - p(t, 7.5, 7.8, step(6))), ring = t >= 5.81 && t < 7.5, off = t >= 7.5;
    cells.forEach((c, i) => {
      const at = T[i][2], runs = at && t >= at && !(i ? off : off && big === 0), gone = passed(t), left = i ? c.secs - gone : Math.max(0, c.secs - gone), z = i ? 0 : big;
      const [x, y] = CELL[i], X = mix(x, 0, z), Y = mix(y, 0, z), w = mix(W, 640, z), h = mix(H, 640, z), tap = at && t >= at && t < at + .12;
      const flash = !i && ring && Math.floor((t - 5.81) / .18) % 2 === 0 && t < 6.71;
      put(c.n, { x: X, y: Y, width: w + 'px', height: h + 'px', s: tap ? .94 : 1, zIndex: i ? 1 : 5, borderColor: runs ? 'var(--ink)' : 'var(--line2)', borderWidth: mix(3, 0, z) + 'px' });
      const lvl = !runs ? 0 : !i && t >= 5.81 ? 1 : !i ? mix(left / c.secs, .56 - (gone - 177) * .13, z) : left / c.secs, px = Math.ceil(h * lvl / 10) * 10;
      put(c.fill, { x: 0, y: h - px, width: w + 'px', height: px + 'px', background: flash ? 'var(--ink)' : 'var(--acc)' });
      const shake = !i && ring && t < 6.71 ? (Math.floor(t * 25) % 2 ? 8 : -8) : 0;
      put(c.label, { x: mix(18, 40, z), y: mix(16, 40, z), fontSize: mix(34, 64, z) + 'px', color: flash ? 'var(--bg)' : 'var(--ink)' });
      c.num.textContent = runs ? mmss(left) : Math.round(c.secs / 60) + ' min';
      put(c.num, { x: mix(18, 32, z) + shake, y: mix(H - 122, 164, z), fontSize: mix(runs ? 120 : 92, 408, z) + 'px', color: flash ? 'var(--bg)' : 'var(--ink)' });
    });
    const beat = Math.floor((t - 5.81) / .18), lit = ring && t < 6.71 && beat % 2 === 0, inset = lit ? 0 : 16;
    put(done, { x: 300, y: 40, o: ring ? 1 : 0, zIndex: 8, color: lit ? 'var(--bg)' : 'var(--ink)' });
    put(frame, { x: inset, y: inset, width: 640 - 2 * inset + 'px', height: 560 - 2 * inset + 'px', borderColor: lit ? 'var(--acc)' : 'var(--ink)', o: ring && t < 6.71 ? 1 : 0, zIndex: 8 });
    t > .1 && t < 2.5 ? cur.at(t, [[.1, 660, 640], [.55, 520, 440], [.95, 520, 440], [1.12, 210, 180], [1.52, 210, 180], [1.67, 220, 440], [2.05, 220, 440], [2.4, 300, 700]], [.6, 1.15, 1.7]) : cur.hide();
    cap.at(t); foot.style.zIndex = 20; foot.style.color = lit ? 'var(--bg)' : 'var(--ink)'; lit ? foot.style.setProperty('--spark', 'var(--bg)') : foot.style.removeProperty('--spark');
  };
} };
