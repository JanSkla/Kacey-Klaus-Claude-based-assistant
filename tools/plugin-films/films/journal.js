/* Deník: your voice runs along the lines of an open book and turns into words; "konec" shuts it and it goes on the shelf. */
import { el, put, p, mix, clamp, ease, hold, icon, star, caps } from '../kit.js';
const W = 268, H = 408, X = 320, Y = 88;                    // one page; the spine stands at X
const WORDS = ['Dnes', 'napadl', 'sníh'], AT = [1.25, 1.95, 2.65], N = 13;
const page = 'position:absolute;left:0;top:0;width:100%;height:100%;';
export default { seconds: 8.6, poster: 2.94, build() {
  const book = el(`<div style="width:0;height:${H}px;perspective:2600px"></div>`);
  const half = (html) => { const n = el(`<div style="width:${W}px;height:${H}px">${html}</div>`, 0, 0, book); return n; };
  const leaves = (side) => [16, 10, 4].map((d, i) => `<i style="${page}top:${d}px;${side}:${-d}px;width:${W + d}px;background:${i % 2 ? 'var(--ink)' : 'var(--ink2)'}"></i>`).join('');
  const cover = (side) => `<i style="${page}left:-40px;top:-24px;width:${W + 80}px;height:${H + 64}px;background:rgb(0 0 0 / .004)"></i><i style="${page}top:-12px;height:${H + 40}px;${side}:-26px;width:${W + 26}px;background:var(--acc)"></i>`;
  const right = half(cover('right') + leaves('right') + `<div class="pg" style="${page}background:var(--ink);color:var(--bg)"></div>`);
  const left = half(`<div style="${page}">${cover('left')}${leaves('left')}<div style="${page}background:var(--ink);color:var(--acc);border-right:3px solid var(--ink2)">
    <div class="pix" style="position:absolute;left:26px;top:22px;font-size:190px;line-height:.8">30</div>
    <div class="mic" style="position:absolute;left:26px;bottom:26px;width:112px;height:112px;background:var(--acc);color:var(--ink);display:grid;place-items:center">${icon('mic', 78, 1.5)}</div></div></div>
    <div style="${page}top:-12px;height:${H + 40}px;left:-26px;width:${W + 26}px;background:var(--acc);border:4px solid var(--ink)"></div>`);
  const [inside, back] = left.children, mic = left.querySelector('.mic'), pg = right.querySelector('.pg');
  // the front cover, read from outside: mirrored, because the leaf has turned over
  back.innerHTML = `<div style="${page}transform:scaleX(-1)"><div style="position:absolute;left:0;top:0;bottom:0;width:30px;border-right:4px solid var(--ink)"></div>
    <div class="pix" style="position:absolute;left:54px;top:26px;font-size:92px">Deník</div><div class="bk" style="position:absolute;right:26px;bottom:28px">${star(96, 'var(--ink)')}</div></div>`;
  const word = WORDS.map((w, i) => el(`<div class="pix" style="font-size:98px;white-space:nowrap">${w}</div>`, 24, 12 + i * 93, pg));
  const wave = [0, 1, 2, 3].map((l) => [...Array(N)].map(() => el('<div style="width:9px;background:var(--acc)"></div>', 0, 0, pg)));
  const end = el(`<div class="pix" style="font-size:104px;background:var(--acc);color:var(--ink);padding:0 14px 8px;height:92px;display:flex;align-items:center">konec</div>`, 0, 0, pg);
  // the shelf
  const spine = (n, w, h, on) => el(`<div class="pix" style="width:${w}px;height:${h}px;border:4px solid var(--ink);background:${on ? 'var(--acc)' : 'var(--bg)'};display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:18px 0 20px;font-size:60px">${n}${on ? star(44, 'var(--ink)') : '<i style="width:34px;height:8px;background:var(--line2)"></i>'}</div>`);
  const SH = 492, shelf = el('<div style="width:576px;height:8px;background:var(--ink)"></div>');
  const sp = [['26', 88, 330], ['27', 88, 372], ['28', 88, 300], ['29', 88, 350]].map(([n, w, h]) => ({ n: spine(n, w, h), h }));
  const mine = spine('30', 104, 400, true);
  const cap = caps([[.6, 3.5, 'Mluvíš a deník se píše'], [3.65, 5.35, 'Řekneš „konec“'], [5.75, 8.1, 'Zápis najdeš v knihovně']]);
  return (t) => {
    const open = p(t, .5, 1.1, ease.io) - p(t, 4.75, 5.3, ease.io), A = 180 * (1 - open);
    const turn = p(t, 5.45, 5.8, ease.in), drop = p(t, 0, .35, ease.out);
    // shut, only the right half is there: it stands in the middle; opening moves the spine there
    put(book, { x: mix(X - W / 2 - 6, X, open) + 120 * turn, y: mix(-560, Y, drop), s: mix(1, .92, turn), origin: '0 0', o: t < 5.8 && drop > 0 ? 1 : 0 });
    book.style.transform += ` scaleX(${1 - .8 * turn})`;
    const sk = 4.5 * open;
    right.style.transform = `skewY(${-sk}deg)`; right.style.transformOrigin = '0 0';
    left.style.transform = `translateX(${-W}px) rotateY(${A}deg) skewY(${sk}deg)`; left.style.transformOrigin = '100% 0';
    left._x = -W; inside.style.visibility = A < 90 ? 'visible' : 'hidden'; back.style.visibility = A < 90 ? 'hidden' : 'visible';
    const talk = Math.max(...AT.map((a) => hold(t, a - .12, a + .62, .1)), hold(t, 3.6, 4.1, .1));
    mic.style.transform = `scale(${1 + .1 * talk * (Math.round(t * 9) % 2)})`;
    // a line: the wave swells, then the word eats it from the left
    [...AT, 3.6].forEach((a, l) => {
      const grow = p(t, a - .1, a + .15), eat = p(t, a + .32, a + .62, ease.lin), y = 62 + l * 93, last = l === 3;
      if (!last) word[l].style.clipPath = `inset(-10px ${100 - 100 * eat}% -10px 0)`;
      wave[l].forEach((b, i) => {
        const live = eat * N <= i ? 1 : 0, h = Math.max(9, 82 * Math.abs(Math.sin(t * 11 + i * 1.7 + l) * Math.cos(i * .9 + t * 5)));
        put(b, { x: 24 + i * 17.5, y: y - h / 2, height: h + 'px', o: (last ? t < 4 : live) && grow * N > i ? 1 : 0 });
      });
    });
    const st = p(t, 4, 4.18, ease.out);
    put(end, { x: 16, y: 301, s: mix(1.7, 1, st), origin: '40% 50%', o: t >= 4 ? 1 : 0 });
    const up = p(t, 5.5, 5.95, ease.out) * (1 - p(t, 8.3, 8.56, ease.in));
    put(shelf, { x: 32 - 640 * (1 - up), y: SH });
    sp.forEach((s, i) => put(s.n, { x: 38 + i * 96, y: SH - s.h * p(t, 5.55 + i * .06, 5.85 + i * .06, ease.back) * (1 - p(t, 8.05 + i * .05, 8.35 + i * .05, ease.in)), o: t > 5.55 && t < 8.55 ? 1 : 0, clipPath: 'none' }));
    sp.forEach((s) => { s.n.style.clipPath = `inset(0 0 ${clamp(s.n._y + s.h - SH, 0, s.h)}px 0)`; });
    const land = p(t, 5.8, 6.15, ease.in), bump = t > 6.15 ? 14 * Math.max(0, Math.sin((t - 6.15) * 14)) * (1 - p(t, 6.15, 6.45)) : 0;
    const my = mix(60, SH - 400, land) - bump + 408 * p(t, 8.2, 8.5, ease.in);
    put(mine, { x: mix(400, 428, land), y: my, s: 1, o: t >= 5.8 && t < 8.5 ? 1 : 0, clipPath: `inset(0 0 ${clamp(my + 400 - SH, 0, 400)}px 0)` });
    cap.at(t);
  };
} };
