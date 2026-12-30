/* Obrazovka u postele: the padlock keeps it lit through the night; then the computer's window moves over to it. */
import { el, put, p, mix, ease, clamp, icon, caps, cursor, finger, win, skyHtml } from '../kit.js';
const W = 452, H = 292;                                  // a screen in its own pixels, frame included
const HOME = [44, 60, 1], SIDE = [328, 176, .62], LAP = [32, 176, .62];
const PIC = `<svg viewBox="0 0 44 28" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" shape-rendering="crispEdges" style="display:block">
<path fill="#8EC9C6" d="M0 0h44v28H0z"/><path fill="#FFE9A8" d="M29 4h6v1h1v1h1v6h-1v1h-1v1h-6v-1h-1v-1h-1V6h1V5h1z"/><path fill="#4E9A84" d="M0 17h3v-2h3v-2h3v-2h4v2h3v2h3v2h4v2h6v-2h5v-2h4v-2h6v16H0z"/><path fill="#1D4D42" d="M0 22h8v-1h8v1h8v2h8v-1h6v-1h6v6H0z"/><path fill="#F4ECDD" d="M12 23h7v-1h1v-4h1v4h5v1h-1v1h-1v1H14v-1h-1v-1h-1z"/></svg>`;
export default { seconds: 8.8, poster: 2.62, async build() {
  const air = el('<div style="width:640px;height:490px;overflow:hidden"></div>'), moon = el(`<div>${await skyHtml('moon', 124)}</div>`, 0, 0, air);
  const floor = el('<div style="width:640px;height:546px;overflow:hidden"></div>'), bed = el(`<div style="width:640px;height:200px">
    <i class="a" style="left:32px;top:0;width:20px;height:176px;background:var(--ink)"></i><i class="a" style="left:588px;top:62px;width:20px;height:114px;background:var(--ink)"></i>
    <i class="a" style="left:66px;top:28px;width:124px;height:48px;background:var(--ink)"></i><i class="a" style="left:58px;top:36px;width:140px;height:32px;background:var(--ink)"></i>
    <i class="a" style="left:52px;top:76px;width:536px;height:36px;background:var(--line2)"></i>
    <i class="a" style="left:184px;top:44px;width:404px;height:68px;background:var(--acc)"></i><i class="a" style="left:200px;top:36px;width:372px;height:8px;background:var(--acc)"></i>
    <i class="a" style="left:184px;top:44px;width:32px;height:68px;background:var(--ink)"></i>
    <i class="a" style="left:52px;top:112px;width:536px;height:18px;background:var(--ink)"></i></div>`, 0, 0, floor);
  const frame = () => el(`<div style="width:${W}px;height:${H}px;border:6px solid var(--ink);background:var(--bg);overflow:hidden"></div>`);
  const base = el('<div style="width:280px;height:14px;background:var(--ink)"></div>');
  const lap = frame(), scr = frame();
  const clock = el(`<div class="pix" style="width:440px;text-align:center;font-size:206px;line-height:180px"></div>`, 0, 0, scr);
  const locks = ['unlock', 'lock'].map((n) => el(`<div>${icon(n, 100, 1.8)}</div>`, 0, 0, scr));
  const sw = el(`<div style="width:440px;height:280px"><div class="pix a" style="left:0;top:48px;width:440px;text-align:center;font-size:74px;white-space:nowrap">Druhý monitor</div><i class="a" style="left:120px;top:146px;width:200px;height:92px;border:6px solid var(--ink)"></i><i class="a" style="left:0;top:0;width:68px;height:68px;background:var(--ink)"></i></div>`, 0, 0, scr);
  const films = [lap, scr].map((s) => { const n = win('Film', 0, 0, 360, 220, `<div style="height:calc(100% - 46px)">${PIC}</div>`); s.appendChild(n); return n; });
  const fin = finger(); fin.style.border = '5px solid var(--bg)'; const cur = cursor(56);
  const cap = caps([[.3, 2.2, 'Klepneš na zámek'], [2.3, 4.4, 'A obrazovka nezhasne'], [4.6, 8.3, 'Umí být i druhý monitor']]);
  return (t) => {
    const side = p(t, 5.3, 5.8, ease.io) - p(t, 7.0, 7.5, ease.io), on = t >= .15 && t < 8.45;
    const at = HOME.map((v, i) => mix(v, SIDE[i], side));
    put(scr, { x: at[0], y: at[1], s: at[2], origin: '0 0', borderColor: on ? 'var(--ink)' : 'var(--line2)' });
    put(lap, { x: mix(-330, LAP[0], side), y: LAP[1], s: LAP[2], origin: '0 0', o: side > 0 ? 1 : 0 });
    put(base, { x: mix(-340, 22, side), y: LAP[1] + H * .62, width: '300px', o: side > 0 ? 1 : 0 });
    put(bed, { x: 0, y: 366 + 300 * side });
    /* the moon rises, then the night runs while the screen stays lit */
    const night = p(t, 2.4, 4.3, ease.io), rise = p(t, .05, .6, ease.snap(6)), step = (v) => Math.round(v / 8) * 8;
    put(moon, { x: 498, y: step(mix(mix(496, 48, rise), 496, p(t, 2.4, 4.4, ease.io))), o: t > .05 && t < 4.45 ? 1 : 0 });
    const m = 22 * 60 + 47 + Math.round(night * 173), hh = String(Math.floor(m / 60) % 24).padStart(2, '0'), mm = String(m % 60).padStart(2, '0');
    clock.textContent = `${hh}:${mm}`;
    const locked = t >= 1.55, dim = locked ? 1 : 1 - .82 * p(t, .75, 1.45, ease.snap(5)), kacey = on && t < 4.55 ? 1 : 0;
    put(clock, { x: 0, y: 96, o: dim * kacey });
    const hit = clamp((t - 1.55) / .3);
    put(locks[0], { x: 330, y: 2, o: locked ? 0 : kacey * Math.max(dim, .45), color: 'var(--ink2)' });
    put(locks[1], { x: 330, y: 2, s: mix(1.7, 1, ease.out(hit)), o: locked ? kacey : 0 });
    const flip = p(t, 4.95, 5.1, ease.snap(3));
    put(sw, { x: 0, y: 0, o: t >= 4.55 && t < 5.4 ? 1 : 0 });
    sw.children[1].style.background = flip > .5 ? 'var(--acc)' : 'transparent'; sw.children[2].style.transform = `translate(${mix(132, 240, flip)}px,158px)`;
    /* one window on one long desktop: both screens show their part of it */
    const go = p(t, 6.0, 6.7, ease.io), big = p(t, 6.75, 6.95, ease.snap(3)), far = (SIDE[0] - LAP[0]) / LAP[2];
    const wx = mix(mix(36, far + 40, go), far, big), wy = mix(30, 0, big);
    films.forEach((f, i) => put(f, { x: wx - i * far, y: wy, width: mix(360, 440, big) + 'px', height: mix(220, 280, big) + 'px', o: t >= 5.4 && on ? 1 : 0 }));
    if (t > .7 && t < 2.2) { cur.hide(); fin.at(t, [[.8, 690, 420], [1.45, 440, 124], [1.75, 440, 124], [2.2, 690, 330]], [1.52]); }
    else if (t > 4.5 && t < 5.5) { cur.hide(); fin.at(t, [[4.5, 690, 460], [4.88, 270, 258], [5.05, 270, 258], [5.45, 690, 470]], [4.9]); }
    else { fin.hide(); const cx = (LAP[0] + (wx + 200) * LAP[2]); t > 5.75 && t < 7.0 ? cur.at(t, [[5.75, 200, 420], [5.98, mix(LAP[0] + 236 * LAP[2], cx, go), 176 + 56 * LAP[2]], [5.99, cx, 176 + 56 * LAP[2]]]) : cur.hide(); }
    cap.at(t);
  };
} };
