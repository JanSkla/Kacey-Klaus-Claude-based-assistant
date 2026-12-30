/* Oznámení z telefonu: you pick a person, the phone floods, and only hers breaks out and washes the whole window. */
import { el, put, p, mix, clamp, ease, star, caps, cursor } from '../kit.js';
const PX = 185, PY = 40, PW = 270, PH = 496, LINE = 288, STEP = 98, SH = 84;
const JUNK = ['Sleva 20 %', 'Aktualizace', 'Nová hra', 'Soutěž', 'Tip dne', 'Baterie 15 %', 'Kupón', 'Novinky', 'Odznak', 'Sleva 30 %', 'Anketa', 'Nový díl', 'Výprodej', 'Tip dne'];
const HER = JUNK.length, HIT = 4.75;
export default { seconds: 8.4, poster: 5.8, build() {
  const wash = el('<div style="width:640px;height:640px;background:var(--acc);border:14px solid var(--ink)"></div>');
  const side = [...Array(18)].map(() => el(`<div style="width:176px;height:${SH}px;background:var(--l2);border:3px solid var(--line)"></div>`));
  const line = el('<div style="height:8px;background:var(--ink)"></div>');
  const foot = el('<div style="width:640px;height:92px;background:var(--bg)"></div>', 0, 548);
  const phone = el('<div style="background:var(--bg);border:8px solid var(--ink);overflow:hidden"></div>');
  const slabs = [...JUNK, 'Bára', 'Kvíz', 'Sleva 5 %'].map((x, i) => el(`<div style="width:${PW - 32}px;height:${SH}px;display:flex;align-items:center;gap:12px;padding:0 14px;font-weight:600;font-size:28px;white-space:nowrap"><i style="flex:none;width:30px;height:30px;background:currentColor"></i>${x}</div>`, 0, 0, phone));
  const notch = el('<div style="width:96px;height:20px;background:var(--ink)"></div>', 0, 0, phone);
  const knob = el('<div style="background:var(--ink)"></div>');
  const st = el(star(84));
  const who = el('<div class="pix" style="font-size:230px;line-height:.8;white-space:nowrap">Bára</div>');
  const card = el('<div style="overflow:hidden;border:8px solid var(--ink)"><div class="pix" style="position:absolute;left:26px;top:17px;font-size:134px;line-height:.9;white-space:nowrap">Bára ti píše</div><div style="position:absolute;left:32px;top:150px;font-size:44px;font-weight:600;white-space:nowrap">„Jsem u dveří.“</div></div>');
  const cur = cursor(62), cap = caps([[.3, 2.25, 'Vybereš, na koho čekáš'], [2.6, 4.75, 'Telefon pípá, Kacey hlídá'], [5.1, 8, 'Bára píše a ty to víš']]);
  return (t) => {
    const lit = (t >= 5.12 && t < 5.32) || (t >= 5.44 && t < 6.3), out = p(t, 7.95, 8.35, ease.in), m = p(t, 2.1, 2.55, ease.io), on = p(t, 1.3, 1.45, ease.snap(3));
    const run = clamp((t - 2.45) / (HIT - 2.45)), s = (.5 - .5 * Math.cos(Math.PI * run)) * .75 + .25 * run;
    const roll = LINE - PY - 8 - SH / 2 + HER * STEP * s;       // how far the pile has fallen
    const buzz = t > 2.6 && t < HIT ? [0, 5, 0, -5][Math.floor(t * 25) % 4] * (Math.floor(t * 4) % 2) : 0;
    const fall = 700 * p(t, 4.86, 5.12, ease.in), sink = -620 * p(t, 6.32, 6.7, ease.in);
    // the switch grows into the phone
    put(phone, { x: mix(200, PX, m) + buzz, y: mix(330, PY, m) + sink, width: mix(240, PW, m) + 'px', height: mix(130, PH, m) + 'px', s: Math.max(.001, p(t, .3, .6, ease.back)), o: t > .3 && t < 6.7 ? 1 : 0, background: on > .5 && m < .5 ? 'var(--acc)' : 'var(--bg)' });
    put(knob, { x: mix(222, 312, on), y: 352, width: '106px', height: '86px', s: Math.max(.001, p(t, .3, .6, ease.back) * (1 - p(t, 2.1, 2.3))), o: t > .3 && t < 2.3 ? 1 : 0 });
    slabs.forEach((n, i) => {
      const y = roll - i * STEP, past = y + SH / 2 > LINE - PY + 20, her = i === HER;
      put(n, { x: 8, y: y + (her ? 0 : fall), o: m > .9 && !(her && t > HIT + .15) && y > -SH && y < PH ? 1 : 0, background: her ? 'var(--acc)' : past ? 'none' : 'var(--l3)', color: her ? 'var(--ink)' : past ? 'var(--line2)' : 'var(--ink)', border: her ? '4px solid var(--ink)' : `3px solid ${past ? 'var(--line)' : 'var(--l3)'}` });
    });
    put(notch, { x: (PW - 16 - 96) / 2, y: 0, o: m }); put(foot, { o: 1 - (lit ? 1 : 0) });
    side.forEach((n, i) => { const col = i % 2, row = i >> 1, L = 9 * STEP, y = ((row * STEP + col * 47 + s * STEP * (col ? 18 : 27)) % L) - STEP; put(n, { x: col ? 480 : -16, y: y + fall, o: clamp(run * 8) * (t < 5.11 ? 1 : 0) }); });
    const ln = p(t, 2.5, 2.75) * (1 - p(t, HIT, HIT + .1));
    put(line, { x: 0, y: LINE - 4, width: 640 * ln + 'px', o: ln > 0 ? 1 : 0 });
    put(st, { x: 24, y: LINE - 42, s: Math.max(.001, ln) * (1 + .12 * (Math.floor(t * 8) % 2)), o: ln > 0 ? 1 : 0 });
    const w = p(t, .15, .45, ease.back), fly = p(t, 1.9, 2.2, ease.in);
    put(who, { x: mix(110, -520, fly), y: 96, s: Math.max(.001, w), o: t > .15 && t < 2.5 ? 1 : 0 });
    // hers
    const pop = p(t, HIT + .15, HIT + .42, ease.back), more = p(t, 6.6, 6.85, ease.back);
    const cw = mix(PW - 32, 576, pop), ch = mix(SH, 160, pop) + 70 * more;
    put(card, { x: 320 - cw / 2, y: LINE - ch / 2 - 660 * out, width: cw + 'px', height: ch + 'px', o: t >= HIT + .15 && t < 8.36 ? 1 : 0, background: lit ? 'var(--ink)' : 'var(--acc)', color: lit ? 'var(--acc)' : 'var(--ink)' });
    card.firstElementChild.style.transform = `scale(${mix(.36, 1, pop)})`; card.firstElementChild.style.transformOrigin = '0 0'; card.lastElementChild.style.opacity = more > .5 ? 1 : 0;
    put(wash, { o: lit ? 1 : 0 });
    t > .7 && t < 2.1 ? cur.at(t, [[.7, 670, 600], [1.2, 330, 400], [1.6, 330, 400], [2.1, 680, 620]], [1.28]) : cur.hide();
    cap.at(t);
  };
} };
