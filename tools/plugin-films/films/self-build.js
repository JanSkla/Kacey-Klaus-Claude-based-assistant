/* Vylepšování aplikace: you write what should differ, a new version is built beside the old one, you accept it, it clicks in. */
import { el, put, p, mix, ease, clamp, typed, icon, star, caps, cursor, win } from '../kit.js';
const T = 232, SLOT = [[82, 36], [326, 36], [82, 280], [326, 280]], SAY = 'Místo čísla hrnečky', C = 6;
const mug = (full) => `<svg viewBox="0 0 16 16" width="96" height="96" shape-rendering="crispEdges"><path fill="var(--ink)" d="M0 4h12v2h3v1h1v5h-1v1h-3v3H0zM12 8v3h2V8z" fill-rule="evenodd"/>${full ? '<path fill="var(--ink)" d="M3 0h1v3H3zM8 0h1v3H8z"/>' : '<path fill="var(--acc)" d="M2 4h8v10H2z"/>'}</svg>`;
const hash = (i) => ((i * 73 + 19) % 97) / 97;
export default { seconds: 8.8, poster: 6.62, build() {
  const tile = (html, bg = 'var(--ink)', fg = 'var(--bg)') => el(`<div style="width:${T}px;height:${T}px;background:${bg};color:${fg};display:grid;place-items:center">${html}</div>`);
  const others = ['cal', 'bulb', 'note'].map((n) => tile(icon(n, 150, 1.7)));
  const hole = el(`<div style="width:${T}px;height:${T}px;border:4px solid var(--line2)"></div>`);
  const old = tile('<span class="pix" style="font-size:236px;line-height:200px">3</span>');
  const e1 = el(`<div style="width:${T}px;height:${T}px;background:var(--px1)"></div>`), e2 = el(`<div style="width:${T}px;height:${T}px;background:var(--px2)"></div>`);
  const neu = tile(`<div style="display:grid;grid-template-columns:repeat(2,96px);gap:8px 14px">${[1, 1, 1, 0].map(mug).join('')}</div>`, 'var(--acc)', 'var(--ink)');
  const cells = [...Array(C * C)].map((_, i) => el(`<div style="width:${T / C + 1}px;height:${T / C + 1}px"></div>`, (i % C) * T / C, Math.floor(i / C) * T / C, neu));
  const heads = ['Původní', 'Nová'].map((n, i) => el(`<div class="pix" style="width:270px;height:58px;padding:0 16px;display:flex;align-items:center;font-size:46px;border:3px solid var(--ink);background:${i ? 'var(--acc)' : 'var(--bg)'}">${n}</div>`));
  const ok = el('<div class="btn" style="width:270px;height:80px;justify-content:center;font-size:36px">Přijmout</div>');
  const maker = el(`<div>${star(84)}</div>`);
  const chat = win('Kacey', 32, 190, 576, 190), said = el('<div class="pix" style="font-size:66px;white-space:nowrap"></div>', 24, 88, chat), caret = el('<i style="width:6px;height:60px;background:var(--ink)"></i>', 0, 0, chat);
  const cur = cursor(60), cap = caps([[.35, 2.3, 'Napíšeš, co chceš jinak'], [2.5, 4.95, 'Nová verze vznikne vedle'], [5.1, 8.35, 'Přijmeš ji a je tvoje']]);
  return (t) => {
    const apart = p(t, 2.2, 2.7, ease.io), back = p(t, 5.98, 6.4, ease.io), away = apart * (1 - back), out = p(t, 8.35, 8.75, ease.in);
    const snap = 6.82, kick = t >= snap ? 14 * (1 - p(t, snap, snap + .3)) : 0;
    const pop = (i) => p(t, .02 + i * .07, .28 + i * .07, ease.snap(4)) * (1 - p(t, 8.35 + i * .05, 8.6 + i * .05, ease.snap(4)));
    const dim = t > .45 && t < 2.3 ? 1 - .75 * Math.min(p(t, .45, .65), 1 - p(t, 2.1, 2.3)) : 1;
    const dir = [[-1, -1], [1, -1], [-1, 0]];
    others.forEach((n, i) => put(n, { x: SLOT[i][0] + dir[i][0] * 420 * away + (i !== 1 ? -kick : 0), y: SLOT[i][1] + dir[i][1] * 420 * away + (i < 2 ? -kick : 0), s: pop(i), o: dim }));
    put(hole, { x: SLOT[3][0], y: SLOT[3][1], o: t > 6.1 && t < snap ? 1 : 0 });
    /* the version that runs now steps to the left */
    const drop = p(t, 5.8, 6.05, ease.in), k = 270 / T;
    put(old, { x: mix(SLOT[3][0], 34, apart) - 330 * drop, y: mix(SLOT[3][1], 142, apart), s: t < 1 ? pop(3) : mix(1, k, apart), origin: t < 1 ? '50% 50%' : '0 0', r: 0, o: t < 6.15 ? dim : 0 });
    /* the new one is stamped together beside it, then flies into its place */
    const lift = p(t, 5.85, 6.35, ease.io), press = p(t, 6.68, snap, ease.in), fin = t >= snap;
    const nx = mix(mix(336, SLOT[3][0] + 34, lift), SLOT[3][0], press), ny = mix(mix(142, SLOT[3][1] - 40, lift), SLOT[3][1], press), ns = mix(k, 1, lift), r = mix(0, -7, lift) * (1 - press);
    const seen = t >= 2.7 && t < 8.8 ? 1 : 0, endS = t > 8 ? pop(3) : 1, org = t > 8 ? '50% 50%' : '0 0';
    put(neu, { x: nx, y: ny, s: ns * endS, r, origin: org, o: seen, zIndex: 5 });
    const edge = lift > .5 && !fin ? 1 - press : 0;
    put(e1, { x: nx - 10 * edge, y: ny - 4 * edge, s: ns, r, origin: '0 0', o: edge > 0 ? 1 : 0, zIndex: 4 }); put(e2, { x: nx + 10 * edge, y: ny + 6 * edge, s: ns, r, origin: '0 0', o: edge > 0 ? 1 : 0, zIndex: 4 });
    let last = 0;
    cells.forEach((c, i) => { const row = C - 1 - Math.floor(i / C), at = 2.85 + (row + hash(i) * 1.6) * .2; if (t >= at) last = Math.max(last, at); put(c, { background: t >= at ? 'var(--ink)' : 'var(--bg)', o: t < at + .1 ? 1 : 0 }); });
    const mk = p(t, 2.8, 4.3, ease.lin), tri = Math.abs(((mk * 5) % 2) - 1);
    put(maker, { x: Math.round(mix(330, 530, tri) / 12) * 12, y: Math.round(mix(350, 110, mk) / 12) * 12, o: t > 2.75 && t < 4.35 ? 1 : 0, zIndex: 8 });
    heads.forEach((h, i) => put(h, { x: i ? 336 : 34, y: mix(-70, 78, p(t, 2.45 + i * .1, 2.75 + i * .1)) - 160 * p(t, 5.8, 6, ease.in), o: t > 2.4 && t < 6.05 ? 1 : 0 }));
    const down = t >= 5.65 && t < 5.8;
    put(ok, { x: 336, y: mix(650, 436, p(t, 4.45, 4.8)) + (down ? 6 : 0), s: down ? .95 : 1, o: t > 4.4 && t < 5.85 ? 1 : 0 });
    const c2 = p(t, .45, .7), gone = p(t, 2.1, 2.35, ease.in);
    put(chat, { x: 32, y: mix(420, 190, c2) - 460 * gone, o: t > .45 && gone < 1 ? 1 : 0, zIndex: 20 });
    said.textContent = typed(SAY, t, .75, 1.65); put(caret, { x: 28 + said.offsetWidth, y: 86, o: (t * 2.5) % 1 < .6 || t < 1.65 ? 1 : 0 });
    t > 4.7 && t < 6.2 ? cur.at(t, [[4.7, 660, 560], [5.45, 500, 482], [5.8, 500, 482], [6.2, 680, 560]], [5.6]) : cur.hide();
    cap.at(t);
  };
} };
