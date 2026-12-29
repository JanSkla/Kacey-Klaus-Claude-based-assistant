/* =========================================================================
   MAP MATHS — pure, no page and no server: distances, the Web Mercator
   projection, and what a drawn border goes through (simplify, erase, tidy).
   A position is [lat, lon] everywhere. A place's `points`: a point has
   [[lat, lon]], a brush has strokes [[[lat, lon], …], …], one per finger lift.
   ========================================================================= */

export const TILE = 256;
export const MIN_ZOOM = 3;
export const MAX_ZOOM = 19;
export const MAX_LAT = 85.05112878;   // where Web Mercator ends
export const MAX_POINTS = 2000;       // of one place, all strokes together
export const MAX_STROKES = 200;
export const SIMPLIFY_M = 3;

const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Metres between two [lat, lon]. */
export function distance(a, b) {
  const h = Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2
    + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Pixels of the whole world at `zoom` (may be a fraction). */
export const worldSize = (zoom) => TILE * 2 ** zoom;

export function project([lat, lon], zoom) {
  const s = Math.sin(clamp(lat, -MAX_LAT, MAX_LAT) * RAD), w = worldSize(zoom);
  return { x: (lon / 360 + 0.5) * w, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * w };
}

export function unproject({ x, y }, zoom) {
  const w = worldSize(zoom);
  return [Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / w))) / RAD, (x / w - 0.5) * 360];
}

/** Metres one pixel covers, on the same sphere `distance` measures. */
export const metresPerPixel = (lat, zoom) => (2 * Math.PI * 6371000 * Math.cos(clamp(lat, -MAX_LAT, MAX_LAT) * RAD)) / worldSize(zoom);

/** A flat plane in metres around `o`; exact enough for a town. */
export function plane(o) {
  const ky = 6371000 * RAD, kx = Math.cos(o[0] * RAD) * ky;
  return { to: (p) => [(p[1] - o[1]) * kx, (p[0] - o[0]) * ky], from: ([x, y]) => [o[0] + y / ky, o[1] + x / kx] };
}

/** From (0, 0) to the segment a–b. */
function toSegment(a, b, p = [0, 0]) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len, 0, 1) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** A place's or draft's strokes, whatever its shape; a point is one stroke of one position. */
export const strokesOf = (s) => (!s || !s.shape || !s.points ? [] : s.shape === 'brush' ? s.points.filter((x) => x.length) : s.points.length ? [s.points] : []);

/** Metres from `p` to the nearest part of any stroke. */
export function toStrokes(p, strokes) {
  const { to } = plane(p);
  let best = Infinity;
  for (const st of strokes) {
    if (st.length === 1) { best = Math.min(best, distance(p, st[0])); continue; }
    const xy = st.map(to);
    for (let i = 1; i < xy.length; i++) best = Math.min(best, toSegment(xy[i - 1], xy[i]));
  }
  return best;
}

/** Douglas–Peucker: the stroke with no position further than `tolerance` metres from the original line. */
export function simplify(stroke, tolerance = SIMPLIFY_M) {
  if (stroke.length < 3) return stroke.slice();
  const { to } = plane(stroke[0]), xy = stroke.map(to);
  const keep = new Uint8Array(stroke.length);
  keep[0] = keep[stroke.length - 1] = 1;
  const todo = [[0, stroke.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) { const d = toSegment(xy[a], xy[b], xy[i]); if (d > far) { far = d; at = i; } }
    if (far > tolerance) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  const out = stroke.filter((_, i) => keep[i]);
  // A finger that only trembled drew a dot.
  return out.length === 2 && Math.hypot(xy.at(-1)[0], xy.at(-1)[1]) < tolerance ? [stroke[0]] : out;
}

const round = (p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];   // a decimetre

/** Strokes ready to be stored: simplified, and more coarsely until they fit the limit. */
export function tidy(strokes, { tolerance = SIMPLIFY_M, max = MAX_POINTS } = {}) {
  const some = strokes.filter((s) => s.length);
  let out = some;
  for (let t = tolerance; t < 1000; t *= 2) {
    out = some.map((s) => simplify(s, t));
    if (out.reduce((n, s) => n + s.length, 0) <= max) break;
  }
  return out.map((s) => s.map(round));
}

/** What is left of the strokes when everything within `reach` metres of the way a → b is rubbed out. */
export function erase(strokes, a, b, reach) {
  const { to, from } = plane(a), end = to(b), len = Math.hypot(end[0], end[1]);
  const steps = Math.max(1, Math.ceil(len / (reach / 2)));
  let out = strokes;
  for (let i = 0; i <= steps; i++) out = eraseAt(out, [(end[0] * i) / steps, (end[1] * i) / steps], reach, to, from);
  return out;
}

function eraseAt(strokes, c, reach, to, from) {
  const out = [];
  for (const stroke of strokes) {
    const xy = stroke.map(to);
    if (xy.length === 1) { if (Math.hypot(xy[0][0] - c[0], xy[0][1] - c[1]) > reach) out.push(stroke); continue; }
    let hit = false, piece = [];
    const pieces = [];
    const cut = () => { if (piece.length > 1) pieces.push(piece); piece = []; };
    for (let i = 1; i < xy.length; i++) {
      const [ax, ay] = xy[i - 1], dx = xy[i][0] - ax, dy = xy[i][1] - ay, fx = ax - c[0], fy = ay - c[1];
      const A = dx * dx + dy * dy, B = fx * dx + fy * dy, D = B * B - A * (fx * fx + fy * fy - reach * reach);
      // Inside the circle for t0 < t < t1 (0 = this position, 1 = the next); 2 = never.
      const within = !A && fx * fx + fy * fy <= reach * reach;
      const t0 = within ? -1 : A && D > 0 ? (-B - Math.sqrt(D)) / A : 2, t1 = within || !A || D <= 0 ? 2 : (-B + Math.sqrt(D)) / A;
      if (!piece.length && !(t0 <= 0 && t1 > 0)) piece.push(stroke[i - 1]);
      if (t0 >= 1 || t1 <= 0) { piece.push(stroke[i]); continue; }
      hit = true;
      if (t0 > 0) piece.push(from([ax + t0 * dx, ay + t0 * dy]));
      cut();
      if (t1 < 1) piece.push(from([ax + t1 * dx, ay + t1 * dy]), stroke[i]);
    }
    cut();
    // Crumbs shorter than a metre are not worth keeping.
    if (!hit) out.push(stroke);
    else out.push(...pieces.filter((p) => p.reduce((n, q, i) => n + (i ? distance(p[i - 1], q) : 0), 0) > 1));
  }
  return out;
}

/** Where a place's name and pin go: the point, or the middle of the longest stroke. */
export function anchor(s) {
  let best = null, long = -1;
  for (const st of strokesOf(s)) {
    let n = 0;
    for (let i = 1; i < st.length; i++) n += distance(st[i - 1], st[i]);
    if (n > long) { best = st; long = n; }
  }
  if (!best || best.length === 1) return best && best[0];
  let left = long / 2;
  for (let i = 1; i < best.length; i++) {
    const d = distance(best[i - 1], best[i]);
    if (d >= left) { const k = d ? left / d : 0; return [0, 1].map((j) => best[i - 1][j] + (best[i][j] - best[i - 1][j]) * k); }
    left -= d;
  }
  return best.at(-1);
}

/** { south, west, north, east } around positions and places (with their radius), or null. */
export function boundsOf(items) {
  const b = { south: 90, west: 180, north: -90, east: -180 };
  const add = (p, r = 0) => {
    const { from } = plane(p), [n, e] = from([r, r]), [s, w] = from([-r, -r]);
    b.south = Math.min(b.south, s); b.north = Math.max(b.north, n); b.west = Math.min(b.west, w); b.east = Math.max(b.east, e);
  };
  for (const i of items) {
    if (!i) continue;
    if (Array.isArray(i)) add(i);
    else if (i.shape) for (const st of strokesOf(i)) for (const p of st) add(p, i.radius_m || 0);
    else if (Number.isFinite(i.lat)) add([i.lat, i.lon]);
  }
  return b.south > b.north ? null : b;
}
