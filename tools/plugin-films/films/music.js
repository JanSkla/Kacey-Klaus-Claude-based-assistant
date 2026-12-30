/* Hudba: the bar in the header opens into a record as big as the screen; when Kacey speaks, the music goes down to 20 %. */
import { el, put, p, mix, ease, hold, clamp, star, caps, cursor } from '../kit.js';
const N = 105, C = 5, M = (N - 1) / 2;                       // the record is a grid of N×N cells, C px each
const step = (n) => (x) => Math.round(ease.out(x) * n) / n;
const rnd = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
export default { seconds: 8.5, poster: 3.98, build() {
  const css = getComputedStyle(document.documentElement), tok = (k) => { const h = css.getPropertyValue(k).trim().slice(1), f = h.length === 3 ? [...h].map((c) => c + c).join('') : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
  const K = Object.fromEntries(['bg', 'l2', 'l3', 'line2', 'ink', 'ink2', 'acc', 'px1', 'px2'].map((k) => [k, tok('--' + k)]));
  const disc = el(`<canvas width="${N}" height="${N}" style="width:${N * C}px;height:${N * C}px;image-rendering:pixelated"></canvas>`), g = disc.getContext('2d'), im = g.createImageData(N, N);
  const paint = (turn) => {                                  // turn in rounds
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = x - M, dy = y - M, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx), i = (y * N + x) * 4; let c = null;
      if (r <= 50.7) {
        const ring = Math.floor(r), b = a - turn * 2 * Math.PI, u = ((b / (2 * Math.PI)) % 1 + 1) % 1;
        if (r > 49.3) c = K.ink;
        else if (r > 20) {
          const lit = Math.abs(Math.cos(a - .75)) > .955;    // the light stands still, the groove runs under it
          const loud = ring % 3 === 0 && rnd(ring, Math.floor(u * 9)) > .52;
          c = ring === 35 ? K.bg : lit ? (ring % 3 === 0 ? K.ink2 : K.line2) : loud ? K.line2 : ring % 3 === 0 ? K.l3 : K.l2;
        } else if (r > 18.6) c = K.bg;
        else {                                               // the sleeve picture on the label: a sun over water
          const lx = dx * Math.cos(-turn * 2 * Math.PI) - dy * Math.sin(-turn * 2 * Math.PI), ly = dx * Math.sin(-turn * 2 * Math.PI) + dy * Math.cos(-turn * 2 * Math.PI);
          c = K.acc; if (ly < 1 && Math.hypot(lx, ly - 1) < 12) c = K.ink; if (ly > 3 && Math.floor(ly) % 4 < 2 && Math.abs(lx) < 13 - (ly - 3) * .55) c = K.ink;
          if (r < 2.2) c = K.bg;
        }
      }
      im.data[i] = c ? c[0] : 0; im.data[i + 1] = c ? c[1] : 0; im.data[i + 2] = c ? c[2] : 0; im.data[i + 3] = c ? 255 : 0;
    }
    g.putImageData(im, 0, 0);
  };
  const edge = (col) => el(`<svg viewBox="0 0 ${N} ${N}" width="${N * C}" height="${N * C}" shape-rendering="crispEdges"><circle cx="${N / 2}" cy="${N / 2}" r="50.6" fill="var(${col})"/></svg>`);
  const e1 = edge('--px1'), e2 = edge('--px2'); disc.parentNode.append(disc);
  const arm = el(`<svg viewBox="0 0 40 84" width="200" height="420" shape-rendering="crispEdges"><path fill="var(--bg)" d="M23 6h11v45h-3v6h-3v6h-3v5h-2v12h-12v-17h6v-6h3v-6h3z"/><path fill="var(--ink)" d="M26 8h5v41h-3v6h-3v6h-3v5h-3v-7h3v-6h3v-6h1z"/><path fill="var(--ink)" d="M13 65h8v13h-8z"/><path fill="var(--bg)" d="M20 0h17v17h-17z"/><path fill="var(--ink)" d="M22 2h13v13h-13z"/><path fill="var(--acc)" d="M26 6h5v5h-5z"/></svg>`);
  const lev = [...Array(10)].map(() => el('<div style="width:30px;height:38px"></div>'));
  const num = el('<div class="pix" style="font-size:46px;white-space:nowrap"></div>');
  const st = el(star(120));
  const say = ['Za hodinu', 'máš', 'trénink'].map((w) => el(`<div class="pix" style="font-size:86px;white-space:nowrap">${w}</div>`));
  const frame = el('<div style="border:3px solid var(--ink)"></div>');
  const bar = el(`<div style="width:576px;height:112px;display:flex;align-items:center;border:3px solid var(--ink)"><div style="flex:1;padding-left:26px"><div class="pix" style="font-size:52px">Modrá hodina</div><div class="grey" style="font-size:26px;line-height:1.1">Ola Nova</div></div><div style="width:112px;height:106px;background:var(--acc);display:flex;align-items:center;justify-content:center;gap:14px"><i style="width:14px;height:48px;background:var(--ink)"></i><i style="width:14px;height:48px;background:var(--ink)"></i></div></div>`);
  const cur = cursor(64), cap = caps([[.15, 1.85, 'Poklepeš na přehrávač'], [2.1, 3.9, 'Vinyl přes celou obrazovku'], [4.3, 6.6, 'Když Kacey mluví, ztichne']]);
  return (t) => {
    const open = p(t, 1.5, 1.95, step(7)) * (1 - p(t, 7.55, 7.95, (x) => Math.round(ease.in(x) * 7) / 7)), up = p(t, 1.65, 2.15, step(8)) * (1 - p(t, 7.55, 7.95, (x) => Math.round(ease.in(x) * 7) / 7));
    const duck = p(t, 4.1, 4.5, step(8)) * (1 - p(t, 6.65, 7.05, step(8)));
    put(bar, { x: 32, y: 224, o: open > 0 ? 0 : 1 });
    put(frame, { x: mix(32, -3, open), y: mix(224, -3, open), width: mix(576, 646, open) + 'px', height: mix(112, 646, open) + 'px', o: open > 0 && open < 1 ? 1 : 0 });
    paint((t - 1.6) * .42);
    const beat = duck > 0 ? 0 : Math.max(0, 1 - ((t * 2) % 1) * 4) > .5 ? 1 : 0, cx = mix(345, 668, duck), cy = 284, half = N * C / 2, s = up * (1 + .012 * beat);
    put(disc, { x: cx - half, y: cy - half, s, o: up > 0 ? 1 : 0, filter: `brightness(${1 - .45 * duck})` });
    put(e1, { x: cx - half - 6, y: cy - half, s, o: up > 0 ? 1 - duck : 0 }); put(e2, { x: cx - half + 6, y: cy - half, s, o: up > 0 ? 1 - duck : 0 });
    const on = p(t, 2.15, 2.5, step(6)) * (1 - p(t, 7.35, 7.55, step(4)));
    put(arm, { x: mix(436, 759, duck), y: 14, r: mix(-34, 0, on), origin: '142px 42px', o: up >= 1 ? 1 : 0 });
    const vol = Math.round(mix(10, 2, duck)), shown = p(t, 2.2, 2.6, ease.lin) * (1 - p(t, 7.3, 7.55, ease.lin));
    lev.forEach((b, i) => put(b, { x: 32, y: 498 - i * 48, background: i < vol ? 'var(--ink)' : 'var(--l3)', o: i < Math.round(shown * 10) ? 1 : 0 }));
    num.textContent = vol * 10 + ' %';
    put(num, { x: 76, y: 498 - (vol - 1) * 48 - 6, o: shown >= 1 ? 1 : 0 });
    const talk = hold(t, 4.35, 6.7, .12), pulse = Math.round(2 * Math.abs(Math.sin(t * 9))) / 2;
    put(st, { x: 92, y: 36, s: p(t, 4.3, 4.6, ease.back) * (1 + .12 * pulse) * (t > 6.5 ? 1 - p(t, 6.5, 6.7, ease.in) : 1), o: talk });
    say.forEach((w, i) => { const a = 4.5 + [0, .32, .5][i]; put(w, { x: 92 + mix(-24, 0, p(t, a, a + .15)), y: 176 + i * 84, o: t >= a ? talk : 0 }); });
    t < 1.75 && t > .35 ? cur.at(t, [[.35, 660, 600], [1.05, 330, 290], [1.75, 330, 290]], [1.15, 1.4]) : cur.hide();
    cap.at(t);
  };
} };
