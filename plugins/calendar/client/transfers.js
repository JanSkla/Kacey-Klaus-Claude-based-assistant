/* =========================================================================
   A transfer (Byt → Škola) as a block of the lane: what its state is, which
   times it covers on one day, and where its parts lie in pixels.

   Pure: no DOM, no clock, no service; calendar.js draws what comes out. A row
   is the location plugin's (GET /p/location/transfers): planned_start / _end,
   departed_at, arrived_at (ISO), state, level, from / to / reached.

   Minutes count from the midnight of the date, so 1:30 of the next morning is
   1530: a day is 04:00 to 04:00 (240 to 1680) and what goes over is cut there.
   ========================================================================= */

export var DAY_FROM = 240, DAY_TO = 1680;
export var LATE_MIN = 60;        // the location plugin's: this long after its plan nobody left, or got lost
export var LOST_MIN = 120;       // a trip that never arrived is drawn this long at most

export var LINE = 16;            // px: one line of text, the lowest block
var MARK = 20;                   // px: a mark, its line and its words
var LEAD = 4;                    // px: the strong line at the real departure (view.css .lway__part.is-live)
var SLACK = 2;                   // minutes: a plan kept this closely has nothing more to say

/** Minutes of `v` (ISO or ms) from the local midnight of 'YYYY-MM-DD'; null when it is no time. */
export function minuteOf(v, date) {
  if (v === null || v === undefined || v === '') return null;
  var d = new Date(v);
  if (isNaN(d)) return null;
  var p = date.split('-').map(Number);
  var days = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(p[0], p[1] - 1, p[2])) / 86400000);
  return days * 1440 + d.getHours() * 60 + d.getMinutes();
}

/** 04:00 of the date as ISO, for asking the service about whole days. */
export function dayStart(date) {
  var p = date.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2], DAY_FROM / 60).toISOString();
}

/** "7:05", also for a minute of the next or the previous day. */
export function hm(m) {
  m = ((m % 1440) + 1440) % 1440;
  return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2);
}

/** "40 min", "2 h 10 min". */
export function lasting(mins) {
  return mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h' + (mins % 60 ? ' ' + (mins % 60) + ' min' : '');
}

function way(from, to) { return (from ? from + ' ' : '') + '→ ' + to; }
function range(a, b) { return hm(a) + ' až ' + hm(b); }
function list(parts) { return parts.filter(Boolean).join(', '); }

/**
 * One transfer on one day, or null when it is not on it.
 * o: { date, now (ms), tracked (false: nobody watches the position, so a plan
 * says nothing about being late), until (minute of the next known thing) }.
 *
 * → { id, kind: plan · due · go · done · lost · missed · mark, s, e, cutTop, cutBottom, past,
 *     tone: way · mimo · ink · off, name, meta, sub, strike, tip,
 *     parts: [{ role: plan · wait · live · real · rest, s, e }], line, note, zones, rail }
 */
export function shapeOf(t, o) {
  var at = function (v) { return minuteOf(v, o.date); };
  var ps = at(t.planned_start), pe = at(t.planned_end), dep = at(t.departed_at), arr = at(t.arrived_at), now = at(o.now);
  if (ps !== null && (pe === null || pe <= ps)) pe = ps + 1;
  if (ps === null) pe = null;
  var world = t.level === 'world';
  var sh = { id: t.transfer_id, tone: 'way', name: way(t.from_name, t.to_name || (t.to_id || ps !== null ? '?' : '…')), meta: '', note: null, line: null,
    sub: world ? 'Mění světovou lokaci' : t.note || '', key: world, strike: false, past: false };
  var plan = ps === null ? '' : 'plán ' + range(ps, pe);

  if (t.state === 'done' && dep === null) {
    // No trip, only the moment: the evening's answer, or the first known place after „mimo“.
    if (arr === null || arr < DAY_FROM || arr >= DAY_TO) return null;
    sh.kind = 'mark';
    sh.s = arr; sh.e = arr + 1;
    sh.name = world ? 'Světová lokace: ' + (t.reached_name || 'neznámá') : way('mimo', t.reached_name || '?');
    if (world && !t.reached_name) sh.tone = 'mimo';
    sh.tip = list([sh.name, hm(arr)]);
    return sh;
  }

  if ((t.state === 'missed' || t.state === 'planned') && ps === null) return null;
  if (t.state === 'missed' || (t.state === 'planned' && o.tracked !== false && now > pe + LATE_MIN)) {
    sh.kind = 'missed';
    sh.tone = 'off'; sh.strike = true; sh.meta = 'neproběhl';
    // The plan moved the owner's world location even though nobody saw the trip.
    sh.sub = t.world_at ? 'Světová lokace se změnila' : ''; sh.key = false;
    sh.parts = [{ role: 'rest', s: ps, e: pe }];
    sh.zones = [{ s: ps, e: pe }];
    sh.rail = { s: ps, e: pe };
    sh.tip = list([sh.name, 'neproběhl', plan, sh.sub]);
  } else if (t.state === 'planned') {
    var late = o.tracked !== false && now >= ps;
    var end = late ? Math.max(pe, now) : pe;
    sh.kind = late ? 'due' : 'plan';
    sh.parts = [{ role: 'plan', s: ps, e: pe }];
    sh.zones = [{ s: ps, e: end }];
    sh.rail = { s: ps, e: pe };
    sh.meta = range(ps, pe);
    if (late) {
      sh.parts.push({ role: 'wait', s: ps, e: Math.max(now, ps + 1) });
      sh.zones = [{ s: ps, e: now }, { s: now, e: end }];
      sh.meta = 'zpoždění ' + lasting(now - ps);
      sh.sub = 'Měl bys vyrazit';
    }
    sh.tip = list([sh.name, late ? 'měl bys vyrazit, ' + sh.meta : '', plan, world ? 'mění světovou lokaci' : '', t.note]);
  } else if (t.state === 'under_way' && dep !== null && now <= Math.max(dep + LOST_MIN, pe || 0) + LATE_MIN) {
    now = Math.max(now, dep + 1);
    sh.kind = 'go';
    sh.tone = 'ink';
    sh.meta = 'vyrazil ' + hm(dep);
    sh.parts = [{ role: 'live', s: dep, e: now }];
    sh.zones = [{ s: dep, e: now, live: true }];
    sh.rail = { s: dep, e: now, open: true, live: true };
    if (ps !== null && dep > ps + SLACK) sh.parts.push({ role: 'rest', s: ps, e: dep });
    if (pe !== null && pe > now) {
      sh.parts.push({ role: 'rest', s: now, e: pe, tail: true });
      sh.zones.push({ s: now, e: pe });
      sh.note = { text: 'plán do ' + hm(pe), s: now, e: pe, at: 'bottom' };
    } else if (pe !== null && pe < now - SLACK) over(dep, now);
    sh.tip = list([sh.name, sh.meta, plan, world ? 'mění světovou lokaci' : '', t.note]);
  } else if (dep !== null && arr !== null) {
    arr = Math.max(arr, dep + 1);
    var elsewhere = !!(t.to_id && t.reached_id && t.to_id !== t.reached_id);
    sh.kind = 'done';
    sh.name = way(t.from_name, t.reached_name || (elsewhere ? '?' : t.to_name) || '?');
    sh.meta = range(dep, arr);
    if (elsewhere) { sh.sub = 'Plán byl ' + (t.to_name || 'jiný'); sh.key = true; }
    sh.parts = [{ role: 'real', s: dep, e: arr }];
    sh.zones = [{ s: dep, e: arr }];
    sh.rail = { s: dep, e: arr };
    if (pe !== null && pe > arr + SLACK) {
      sh.parts.push({ role: 'rest', s: arr, e: pe });
      sh.zones.push({ s: arr, e: pe });
      sh.note = { text: 'plán do ' + hm(pe), s: arr, e: pe, at: 'middle' };
    } else if (pe !== null && pe < arr - SLACK && pe > dep) over(dep, arr);
    sh.tip = list([sh.name, sh.meta, plan, elsewhere ? 'plán byl ' + (t.to_name || 'jiný') : world ? 'mění světovou lokaci' : '', t.note]);
  } else if (dep !== null) {
    // Left a known place and was never seen in another: the end is open.
    var tail = Math.max(dep + 1, Math.min(dep + LOST_MIN, now, o.until === undefined || o.until === null ? Infinity : o.until));
    sh.kind = 'lost';
    sh.tone = 'mimo';
    sh.name = way(t.from_name, 'mimo');
    sh.meta = hm(dep);
    sh.parts = [{ role: 'real', s: dep, e: tail, open: true }];
    sh.zones = [{ s: dep, e: tail }];
    sh.rail = { s: dep, e: tail, open: true };
    sh.tip = list([sh.name, 'odchod ' + hm(dep), 'příchod neznámý', plan, t.note]);
  } else return null;

  /* Later than planned: the plan's end is a dashed line inside the trip. */
  function over(a, b) {
    sh.line = pe;
    sh.zones = [{ s: a, e: pe, live: sh.kind === 'go' }, { s: pe, e: b }];
    sh.note = { text: 'plán do ' + hm(pe), s: pe, e: b, at: 'line' };
  }

  var s = Math.min.apply(null, sh.parts.map(function (p) { return p.s; }));
  var e = Math.max.apply(null, sh.parts.map(function (p) { return p.e; }));
  if (e <= DAY_FROM || s >= DAY_TO) return null;
  sh.s = Math.max(s, DAY_FROM); sh.e = Math.min(e, DAY_TO);
  sh.cutTop = sh.rail.s < DAY_FROM; sh.cutBottom = sh.rail.e > DAY_TO;
  var cut = function (p) { return Object.assign(p, { s: Math.max(p.s, DAY_FROM), e: Math.min(p.e, DAY_TO) }); };
  var has = function (p) { return p.e > p.s; };
  sh.parts = sh.parts.map(cut).filter(has);
  sh.zones = sh.zones.map(cut).filter(has);
  cut(sh.rail);
  if (sh.note && !has(cut(sh.note))) sh.note = null;
  if (sh.line !== null && (sh.line <= DAY_FROM || sh.line >= DAY_TO)) sh.line = null;
  sh.past = sh.kind !== 'due' && sh.kind !== 'go' && sh.e <= at(o.now);
  return sh;
}

/** Every transfer of one day, in order. `o` as in shapeOf, without `until`. */
export function dayShapes(rows, o) {
  var known = [];
  (rows || []).forEach(function (t) {
    if (t.level === 'world' && !t.departed_at) return;       // an answer in the evening says nothing about a trip
    [t.departed_at, t.arrived_at].forEach(function (v) { var m = minuteOf(v, o.date); if (m !== null) known.push(m); });
  });
  return (rows || []).map(function (t) {
    var dep = minuteOf(t.departed_at, o.date);
    var later = dep === null ? [] : known.filter(function (m) { return m > dep; });
    return shapeOf(t, Object.assign({}, o, { until: later.length ? Math.min.apply(null, later) : null }));
  }).filter(Boolean).sort(function (a, b) { return a.s - b.s || a.e - b.e; });
}

/** The routine's own „Cesta“ gives way when transfers take at least half of its time. */
export function covers(shapes, r) {
  var took = 0, reach = r.s;
  shapes.forEach(function (x) {
    if (x.kind === 'mark') return;
    var a = Math.max(x.s, reach), b = Math.min(x.e, r.e);
    if (b > a) { took += b - a; reach = b; }
  });
  return took * 2 >= r.e - r.s;
}

/**
 * The shape in the lane's pixels. b: { top(minute), height(a, b), px }. The
 * text takes the first stretch with room for a line, so neither the now line
 * nor the plan's end crosses it; with no such stretch it lies over them.
 *
 * → { top, h, parts: [{ role, top, h, open, tail }], line, rail: { top, h, start, end },
 *     text: { top, h, one, middle }, over (the now line would cross the words), tight, meta, sub, note: { text, top }, ask (top of „Měl bys vyrazit“) }
 */
export function place(sh, b) {
  var real = b.height(sh.s, sh.e) - 2, h = sh.kind === 'mark' ? MARK : Math.max(sh.kind === 'go' || sh.kind === 'due' ? LINE + LEAD / 2 : LINE, real);
  var top = Math.max(0, Math.min(b.top(sh.s), b.px - h)), from = b.top(sh.s);
  var y = function (m) { return Math.max(0, Math.min(h, b.top(m) - from)); };
  var box = function (p) { return { top: y(p.s), h: y(p.e) - y(p.s) }; };
  var out = { top: top, h: h, line: null, note: null, ask: null, over: false, tight: false, meta: sh.meta, sub: '' };
  if (sh.kind === 'mark') return Object.assign(out, { parts: [], rail: null, text: { top: 0, h: h, one: true, middle: true } });

  var room = sh.zones.some(function (z) { return y(z.e) - y(z.s) - (z.live ? LEAD : 0) >= LINE; });
  var tight = real < LINE || (!room && (sh.kind === 'due' || (sh.kind === 'go' && y(sh.zones[0].s) + LEAD + LINE > h)));
  out.tight = tight;
  if (tight) {
    // Ten minutes: one stretch and one line of words, whatever the parts would be.
    var main = sh.kind === 'due' ? 'wait' : sh.kind === 'go' ? 'live' : sh.kind === 'missed' ? 'rest' : sh.kind === 'plan' ? 'plan' : 'real';
    out.parts = [{ role: main, top: 0, h: h, open: sh.kind === 'lost' }];
    out.rail = { top: 0, h: h, start: !sh.cutTop, end: false };
  } else {
    out.parts = sh.parts.map(function (p) {
      var x = box(p);
      return { role: p.role, top: x.top, h: Math.max(x.h, p.role === 'live' ? LEAD : 1), open: !!p.open, tail: !!p.tail };
    });
    var r = box(sh.rail), lead = sh.rail.live ? LEAD : 0;
    out.rail = { top: r.top + lead, h: Math.max(0, r.h - lead), start: !sh.cutTop && r.h - lead >= 10, end: !sh.rail.open && !sh.cutBottom && r.h >= 26 };
  }

  var zones = tight ? [] : sh.zones.map(function (z) {
    var x = box(z), l = z.live ? LEAD : 0;
    return { top: x.top + l, h: x.h - l };
  });
  var pick = zones.findIndex(function (z) { return z.h >= LINE; });
  var zone = pick === -1 ? { top: 0, h: h } : zones[pick];
  out.over = pick === -1 && (sh.kind === 'due' || sh.kind === 'go');
  // No stretch of its own under way: from the strong line down, over the end of the fill.
  if (pick === -1 && sh.kind === 'go') zone = tight ? { top: LEAD / 2, h: h - LEAD / 2 } : { top: zones[0].top, h: LINE };
  out.text = { top: zone.top, h: zone.h, one: zone.h < 38, middle: zone.h < 24 };

  if (sh.line !== null && pick !== -1) out.line = y(sh.line);
  if (sh.note && !tight) {
    var n = box(sh.note), own = pick !== -1 && (sh.note.at === 'line' ? pick === 0 : zones[pick].top !== n.top);
    if (own && n.h > 17) out.note = { text: sh.note.text, top: sh.note.at === 'line' ? n.top + 2 : sh.note.at === 'middle' ? n.top + Math.floor((n.h - 15) / 2) : n.top + n.h - 17 };
  }
  // A late arrival always says what the plan was; the rest of a plan is seen even without words.
  if (sh.line !== null && !out.note) out.meta = list([out.meta, sh.note && sh.note.text]);

  if (sh.kind === 'due') {
    if (pick === 0 && zones[1] && zones[1].h >= 24) out.ask = zones[1].top + 7;
    else if (!out.text.one) out.sub = sh.sub;
  } else if (!out.text.one) out.sub = sh.sub;
  else if (sh.key && sh.sub) out.meta = list([sh.sub.charAt(0).toLowerCase() + sh.sub.slice(1), out.meta]);
  return out;
}

/* ---- the world location that is still to come ---------------------------- */

var FROM_DOW = ['neděle', 'pondělí', 'úterý', 'středy', 'čtvrtka', 'pátku', 'soboty'];

/** Planned changes of the world location after `now` (ms), soonest first: [{ id, name, until: 'Do pátku', from: 'Od pátku 17:00' }]. */
export function worldChanges(rows, now) {
  return (rows || []).filter(function (t) {
    return t.level === 'world' && !t.world_at && t.to_name && (t.state === 'planned' || t.state === 'under_way') && Date.parse(t.planned_end) > now;
  }).sort(function (a, b) { return Date.parse(a.planned_end) - Date.parse(b.planned_end); }).map(function (t) {
    var d = new Date(t.planned_end), time = hm(d.getHours() * 60 + d.getMinutes()), n = new Date(now);
    var days = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
    var day = days < 7 ? FROM_DOW[d.getDay()] : d.getDate() + '. ' + (d.getMonth() + 1) + '.';
    return { id: t.transfer_id, name: t.to_name,
      until: days === 0 ? 'Do ' + time : days === 1 ? 'Do zítřka' : 'Do ' + day,
      from: days === 0 ? 'Dnes od ' + time : days === 1 ? 'Zítra od ' + time : 'Od ' + day + ' ' + time };
  });
}
