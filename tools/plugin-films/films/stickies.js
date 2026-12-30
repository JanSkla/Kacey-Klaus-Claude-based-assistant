/* Lístečky: notes stuck on the screen. The pages race past under them, the notes do not move by a pixel. */
import { el, put, p, mix, ease, typed, icon, caps, cursor } from '../kit.js';
const HEAD = 76, NOTES = [['Zalít kytky', 32, 104, 330, 262, 84], ['Klíče', 338, 196, 270, 196, 84], ['Chleba', 128, 338, 366, 206, 96]];
const MADE = [.6, 1.6, 2.0];
export default { seconds: 9, poster: 2.72, build() {
  // three pages, each one huge drawing
  const box = (x, y, w, h, c, more = '') => `<i style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${c ? `background:${c};` : ''}${more}"></i>`;
  const cal = [...Array(20)].map((_, i) => box(32 + (i % 5) * 118, 20 + Math.floor(i / 5) * 116, 104, 102, [3, 6, 12, 14].includes(i) ? 'var(--line2)' : 'var(--l3)')).join('');
  const music = `<i style="position:absolute;left:82px;top:0;width:476px;height:476px;border-radius:50%!important;background:var(--l3)"></i>`
    + [390, 300, 210].map((d) => `<i style="position:absolute;left:${320 - d / 2}px;top:${238 - d / 2}px;width:${d}px;height:${d}px;border-radius:50%!important;border:5px solid var(--line2)"></i>`).join('')
    + `<i style="position:absolute;left:255px;top:173px;width:130px;height:130px;border-radius:50%!important;background:var(--line2)"></i>`;
  const tasks = [0, 1, 2, 3].map((i) => box(32, 20 + i * 116, 102, 102, i === 1 ? 'var(--line2)' : '', 'border:8px solid var(--line2)') + box(158, 20 + i * 116, [450, 330, 450, 390][i], 102, 'var(--l3)')).join('');
  const PAGES = [['Kalendář', cal], ['Hudba', music], ['Úkoly', tasks]];
  const pages = PAGES.map(([, h]) => el(`<div style="width:640px;height:480px">${h}</div>`));
  const head = el(`<div style="width:640px;height:${HEAD}px;background:var(--bg);border-bottom:3px solid var(--ink)"></div>`);
  const names = PAGES.map(([n]) => el(`<div class="pix" style="font-size:52px;text-transform:uppercase">${n}</div>`, 32, 14, head));
  const bin = el(`<div style="width:60px;height:60px;display:grid;place-items:center">${icon('bin', 44, 1.8)}</div>`, 474, 7, head);
  const add = el(`<div style="width:60px;height:60px;display:grid;place-items:center">${icon('note', 44, 1.8)}</div>`, 548, 7, head);
  const notes = NOTES.map(([, , , w, h, f]) => el(`<div class="win" style="width:${w}px;height:${h}px;border-width:4px"><div class="bar" style="justify-content:space-between;border-width:4px">Lísteček${icon('x', 30, 2)}</div><div class="tx" style="padding:14px 20px;font-size:${f}px;line-height:.98;font-weight:600;letter-spacing:-.02em"></div></div>`));
  const ask = el(`<div style="width:470px;height:236px;background:var(--bg);border:4px solid var(--err)"><div class="pix" style="height:56px;background:var(--err);color:var(--bg);font-size:38px;padding:9px 18px;text-transform:uppercase">Smazat lístečky</div><div style="padding:22px 20px;font-size:32px;font-weight:600">Všechny zmizí.</div><div style="display:flex;gap:14px;padding:0 20px"><span class="btn" style="background:var(--err);color:var(--bg);font-size:30px;height:66px">Smazat</span><span class="btn o" style="font-size:30px;height:66px">Nechat</span></div></div>`);
  const cur = cursor(62), cap = caps([[.3, 2.9, 'Nalepíš si lístečky'], [3.0, 5.65, 'Stránky se pod nimi mění'], [5.75, 8.5, 'Zmizí, až je smažeš']]);
  const GO = [2.95, 3.9, 4.85];                                  // calendar → music → timers → calendar
  return (t) => {
    const at = GO.reduce((s, g) => s + p(t, g, g + .34, ease.io), 0);
    pages.forEach((n, i) => { let d = i - at; if (i === 0 && at > 1.5) d = 3 - at; put(n, { x: d * 660, y: HEAD + 12, o: Math.abs(d) < 1 ? 1 : 0 }); });
    const now = Math.round(at) % 3; names.forEach((n, i) => put(n, { o: i === now ? 1 : 0 }));
    notes.forEach((n, i) => {
      const [text, x, y, w, h] = NOTES[i], a = MADE[i], k = p(t, a, a + .26, ease.back), gone = p(t, 7.55 + i * .13, 7.7 + i * .13, ease.snap(4));
      const s = k * (1 - gone);
      put(n, { x: mix(578 - w / 2, x, p(t, a, a + .26)), y: mix(38 - h / 2, y, p(t, a, a + .26)), s: Math.max(.001, s), o: t >= a && gone < 1 ? 1 : 0, zIndex: 10 + i });
      n.lastElementChild.textContent = i ? text : typed(text, t, .92, 1.4);
    });
    const has = t >= .6 && t < 7.95; bin.style.color = has ? 'var(--ink)' : 'var(--line2)';
    const hitAdd = MADE.some((a) => t >= a - .05 && t < a + .16), hitBin = t >= 6.25 && t < 6.45;
    add.style.background = hitAdd ? 'var(--acc)' : 'none'; bin.style.background = hitBin ? 'var(--err)' : 'none';
    put(ask, { x: 85, y: 200, s: Math.max(.001, p(t, 6.35, 6.6, ease.back)), o: t >= 6.35 && t < 7.45 ? 1 : 0, zIndex: 40 });
    if (t > .1 && t < 2.64) cur.at(t, [[.1, 660, 420], [.5, 584, 44], [2.36, 584, 44], [2.62, 700, 160]], [.55, 1.55, 1.95]);
    else if (t > 5.7 && t < 8.3) cur.at(t, [[5.7, 670, 300], [6.15, 510, 44], [6.6, 510, 44], [7.1, 190, 396], [7.6, 190, 396], [8.2, 300, 680]], [6.25, 7.3]);
    else cur.hide();
    cap.at(t);
  };
} };
