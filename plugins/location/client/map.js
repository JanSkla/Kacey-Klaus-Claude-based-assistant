/* =========================================================================
   location — a map without a library: tiles as <img>, everything else in one
   SVG over them. It draws no buttons and no colours (map.css, custom
   properties); the page does. Positions are [lat, lon], places and drafts have
   the server's shape { shape: 'point' | 'brush', points, radius_m }.

   One finger moves the map in mode 'pan' and draws in the others; two fingers
   always move and zoom it. A second finger takes back what the first only
   began. README.md has the API.
   ========================================================================= */

import {
  MAX_LAT, MAX_ZOOM, MIN_ZOOM, TILE, anchor, boundsOf, erase, metresPerPixel, project, strokesOf, tidy, toStrokes, unproject,
} from '../shared/geo.js';

export const ATTRIBUTION = '© OpenStreetMap';
export const ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
export const POINT_M = 100;
export const BRUSH_M = 50;

const TAP_PX = 6;           // a finger that moved less than this tapped
const HIT_PX = 22;          // how near a pin or the point counts as on it
const ERASER_PX = 14;
const HALO_PX = 24;         // the ring round the owner, however exact the position is
const DOUBLE_MS = 300;
const SETTLE_MS = 150;      // zoom levels passed on the way are not fetched
const RETRY_MS = 15000;
const MODES = ['pan', 'point', 'brush', 'erase'];
const NS = 'http://www.w3.org/2000/svg';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ll = (p) => (Array.isArray(p) ? p : p && Number.isFinite(p.lat) ? [p.lat, p.lon] : p && p.shape ? anchor(p) : null);
const svg = (tag, attrs = {}, cls = '') => {
  const e = document.createElementNS(NS, tag);
  if (cls) e.setAttribute('class', cls);
  for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
  return e;
};
const copy = (d) => d && { ...d, points: JSON.parse(JSON.stringify(d.points || [])) };

export function createMap(host, { center = [50, 15], zoom = 12, tileUrl = '/p/location/tiles/{z}/{x}/{y}.png', label = 'Mapa', labels = true, onView = null, onTileError = null } = {}) {
  const root = document.createElement('div');
  root.className = 'lmap';
  root.tabIndex = 0;
  root.dataset.mode = 'pan';
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', label);
  root.style.touchAction = 'none';   // also without map.css a drawing finger must not scroll the page
  const tileLayer = document.createElement('div');
  tileLayer.className = 'lmap-tiles';
  const over = svg('svg', { 'aria-hidden': 'true' }, 'lmap-shapes');
  const world = svg('g'), cursor = svg('circle', { r: 0 }, 'lmap-cursor');
  over.append(world, cursor);
  root.append(tileLayer, over);
  host.append(root);

  let c = ll(center) || [50, 15], z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  let w = root.clientWidth, h = root.clientHeight;
  let places = [], selected = null, position = null, line = null, draft = null, mode = 'pan';
  let onPlaceCb = null, onDraftCb = null, pendingFit = null, frame = 0, dead = false;
  let dirty = true, drawn = null;   // the shapes are redrawn only when they or the zoom changed; otherwise moved
  let viewed = true;                // onView is still owed

  /* ---- the view ------------------------------------------------------------ */

  const origin = () => { const p = project(c, z); return { x: p.x - w / 2, y: p.y - h / 2 }; };
  /** [lat, lon] → { x, y } in the map's own pixels, and back. */
  const toPx = (p) => { const o = origin(), q = project(ll(p), z); return { x: q.x - o.x, y: q.y - o.y }; };
  const toGeo = (p) => { const o = origin(); return unproject({ x: p.x + o.x, y: p.y + o.y }, z); };
  const bounds = () => { const a = toGeo({ x: 0, y: 0 }), b = toGeo({ x: w, y: h }); return { south: b[0], west: a[1], north: a[0], east: b[1] }; };
  const view = () => ({ center: [...c], zoom: z, bounds: bounds() });

  function schedule() { if (!frame && !dead) frame = requestAnimationFrame(render); }
  function redraw() { dirty = true; schedule(); }

  function setView(p, zoomTo = z) {
    const q = ll(p) || c;
    z = clamp(zoomTo, MIN_ZOOM, MAX_ZOOM);
    c = [clamp(q[0], -MAX_LAT, MAX_LAT), ((((q[1] + 180) % 360) + 360) % 360) - 180];
    pendingFit = null;
    viewed = true;
    schedule();
  }
  function panBy(dx, dy) { setView(toGeo({ x: w / 2 + dx, y: h / 2 + dy })); }
  /** Zoom so that what is under `at` stays there. */
  function zoomAt(at, zoomTo) {
    const under = toGeo(at), to = clamp(zoomTo, MIN_ZOOM, MAX_ZOOM), q = project(under, to);
    setView(unproject({ x: q.x - at.x + w / 2, y: q.y - at.y + h / 2 }, to), to);
  }
  const zoomBy = (d) => zoomAt({ x: w / 2, y: h / 2 }, Math.round(z + d));

  /** `what`: { south, west, north, east }, or a list of positions and places; `padding` in px. */
  function fit(what, padding = 32) {
    const b = Array.isArray(what) ? boundsOf(what) : what;
    if (!b) return;
    if (!w || !h) { pendingFit = [what, padding]; return; }   // not on the screen yet
    const pad = typeof padding === 'number' ? { top: padding, right: padding, bottom: padding, left: padding } : { top: 0, right: 0, bottom: 0, left: 0, ...padding };
    const a = project([b.north, b.west], 0), d = project([b.south, b.east], 0);
    const room = (px, size) => (size > 0 ? Math.log2(Math.max(px, 32) / size) : MAX_ZOOM);
    // A whole number, so the tiles are sharp; a single spot does not need more than 17.
    const to = Math.max(MIN_ZOOM, Math.floor(Math.min(17, room(w - pad.left - pad.right, d.x - a.x), room(h - pad.top - pad.bottom, d.y - a.y))));
    const m = project(unproject({ x: (a.x + d.x) / 2, y: (a.y + d.y) / 2 }, 0), to);
    setView(unproject({ x: m.x + (pad.right - pad.left) / 2, y: m.y + (pad.bottom - pad.top) / 2 }, to), to);
  }

  /* ---- tiles --------------------------------------------------------------- */

  const tiles = new Map();    // "z/x/y" (x not wrapped) → { img, z, x, y, state: 'wait' | 'in' | 'bad', at }
  let level = null, levelTimer = 0, failing = false;
  const trouble = (on) => { if (on !== failing) { failing = on; onTileError && onTileError(on); } };

  function dropTile(key, t) {
    t.img.onload = t.img.onerror = null;
    t.img.removeAttribute('src');    // a tile still on its way is not worth waiting for
    t.img.remove();
    tiles.delete(key);
  }

  function drawTiles(o) {
    const want = clamp(Math.round(z), MIN_ZOOM, MAX_ZOOM);
    if (level === null) level = want;
    clearTimeout(levelTimer);
    if (want !== level) levelTimer = setTimeout(() => { level = want; schedule(); }, SETTLE_MS);
    const size = TILE * 2 ** (z - level), n = 2 ** level;
    const need = new Set();
    let settled = want === level;
    // While the zoom still runs, nothing is asked for: the level it stops at decides.
    if (Math.abs(z - level) <= 1) {
      for (let y = Math.max(0, Math.floor(o.y / size)); y < n && y * size < o.y + h; y++) {
        for (let x = Math.floor(o.x / size); x * size < o.x + w; x++) {
          const key = `${level}/${x}/${y}`;
          need.add(key);
          let t = tiles.get(key);
          if (t && t.state === 'bad' && Date.now() - t.at > RETRY_MS) { dropTile(key, t); t = null; }
          if (!t && want === level) t = addTile(key, level, x, y, n);
          if (!t || t.state === 'wait') settled = false;
        }
      }
    }
    for (const [key, t] of tiles) {
      const s = 2 ** (z - t.z) * TILE;
      const left = Math.round(t.x * s - o.x), top = Math.round(t.y * s - o.y), right = Math.round((t.x + 1) * s - o.x), bottom = Math.round((t.y + 1) * s - o.y);
      const away = right < -s || bottom < -s || left > w + s || top > h + s;
      // Another level's tiles stay under the new ones until those have come.
      if (!need.has(key) && (away || t.state !== 'in' || (t.z !== level && settled))) { dropTile(key, t); continue; }
      const st = t.img.style;
      st.transform = `translate(${left}px, ${top}px)`;
      st.width = `${right - left}px`;
      st.height = `${bottom - top}px`;
      st.zIndex = t.z === level ? 1 : 0;
    }
  }

  function addTile(key, tz, x, y, n) {
    const img = document.createElement('img');
    const t = { img, z: tz, x, y, state: 'wait', at: 0 };
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.onload = () => { t.state = 'in'; img.classList.add('is-in'); trouble(false); schedule(); };
    img.onerror = () => { t.state = 'bad'; t.at = Date.now(); trouble(true); schedule(); };
    img.src = tileUrl.replace('{z}', tz).replace('{x}', ((x % n) + n) % n).replace('{y}', y);
    tileLayer.append(img);
    tiles.set(key, t);
    return t;
  }
  // The supplier may be back although nobody touched the map.
  const retry = setInterval(() => { if (failing && !document.hidden) schedule(); }, RETRY_MS);

  /* ---- shapes -------------------------------------------------------------- */

  function render() {
    frame = 0;
    if (dead || !w || !h) return;
    const o = origin();
    drawTiles(o);
    // Numbers near the drawing's own origin stay small; far from it the browser rounds them.
    if (dirty || !drawn || drawn.z !== z || Math.abs(o.x - drawn.x) > 20000 || Math.abs(o.y - drawn.y) > 20000) {
      drawn = { x: o.x, y: o.y, z };
      dirty = false;
      drawShapes(o);
    }
    world.setAttribute('transform', `translate(${drawn.x - o.x} ${drawn.y - o.y})`);
    if (viewed) { viewed = false; onView && onView(view()); }
  }

  function drawShapes(o) {
    const at = (p) => { const q = project(p, z); return { x: (q.x - o.x).toFixed(1), y: (q.y - o.y).toFixed(1) }; };
    const radius = (m, lat) => Math.max(1, m / metresPerPixel(lat, z));
    const area = (s) => {
      const strokes = strokesOf(s);
      if (!strokes.length) return null;
      if (s.shape === 'point') {
        const q = at(strokes[0][0]);
        return svg('circle', { cx: q.x, cy: q.y, r: radius(s.radius_m || POINT_M, strokes[0][0][0]) }, 'lmap-area');
      }
      // One path for all strokes: where they cross, the colour does not double.
      const d = strokes.map((st) => (st.length === 1 ? [st[0], st[0]] : st).map((p, i) => { const q = at(p); return `${i ? 'L' : 'M'}${q.x} ${q.y}`; }).join('')).join('');
      return svg('path', { d, 'stroke-width': 2 * radius(s.radius_m || BRUSH_M, strokes[0][0][0]) }, 'lmap-area');
    };
    // The drawn line in the middle of the paint, and the pin of a point: both square-ended.
    const core = (s) => {
      if (s.shape === 'point') return pin(at(anchor(s)), 8);
      const d = strokesOf(s).map((st) => (st.length === 1 ? [st[0], st[0]] : st).map((p, i) => { const q = at(p); return `${i ? 'L' : 'M'}${q.x} ${q.y}`; }).join('')).join('');
      return svg('path', { d }, 'lmap-core');
    };
    const pin = (q, size, cls = 'lmap-pin') => svg('rect', { x: q.x - size / 2, y: q.y - size / 2, width: size, height: size }, cls);
    const out = [];
    if (line) {
      const [a, b] = line.map(at);
      out.push(svg('path', { d: `M${a.x} ${a.y}L${b.x} ${b.y}` }, 'lmap-line'));
    }
    for (const p of [...places.filter((x) => x.place_id !== selected), ...places.filter((x) => x.place_id === selected)]) {
      const shape = area(p);
      if (!shape) continue;
      const g = svg('g', { 'data-id': p.place_id }, `lmap-place${p.is_world ? ' is-world' : ''}${p.place_id === selected ? ' is-selected' : ''}`);
      g.append(shape, core(p));
      if (labels) {
        const q = at(anchor(p)), text = svg('text', { x: q.x, y: Number(q.y) - 12 }, 'lmap-label');
        text.textContent = p.name || '';
        g.append(text);
      }
      out.push(g);
    }
    const shape = draft && area(draft);
    if (shape) {
      const g = svg('g', {}, 'lmap-draft');
      g.append(shape, draft.shape === 'point' ? pin(at(draft.points[0]), 14) : core(draft));
      out.push(g);
    }
    if (position) {
      const q = at([position.lat, position.lon]);
      const g = svg('g', {}, `lmap-position${position.old ? ' is-old' : ''}`);
      g.append(svg('circle', { cx: q.x, cy: q.y, r: Math.max(HALO_PX, radius(position.accuracy || 0, position.lat)) }, 'lmap-accuracy'), pin(q, 18, 'lmap-me'));
      out.push(g);
    }
    world.replaceChildren(...out);
  }

  /** The place under a tap: its pin first, then the border the tap is deepest in. */
  function placeUnder(at) {
    const p = toGeo(at), mpp = metresPerPixel(p[0], z);
    let best = null, score = Infinity;
    for (const pl of places) {
      const strokes = strokesOf(pl);
      if (!strokes.length) continue;
      const q = toPx(anchor(pl)), pin = Math.hypot(q.x - at.x, q.y - at.y);
      const edge = (toStrokes(p, strokes) - pl.radius_m) / mpp;
      const s = pin <= HIT_PX ? pin - 1e9 : edge <= 4 ? edge : Infinity;
      if (s < score) { best = pl; score = s; }
    }
    return best;
  }

  /* ---- drawing ------------------------------------------------------------- */

  const tell = () => onDraftCb && onDraftCb(copy(draft));

  function drawStart(at) {
    const p = toGeo(at), g = { before: copy(draft), last: at, moved: 0, dx: 0, dy: 0 };
    const mine = draft?.shape === mode ? draft : null;    // the other shape is replaced, not mixed
    if (mode === 'point') {
      const on = mine && toPx(mine.points[0]);
      // Taken by its edge the point keeps its distance from the finger; anywhere else it jumps there.
      if (on && Math.hypot(on.x - at.x, on.y - at.y) <= HIT_PX) { g.dx = on.x - at.x; g.dy = on.y - at.y; }
      else draft = { ...draft, shape: 'point', points: [p], radius_m: mine?.radius_m || POINT_M };
    } else if (mode === 'brush') {
      draft = { ...draft, shape: 'brush', points: [...(mine?.points || []), [p]], radius_m: mine?.radius_m || BRUSH_M };
    } else rub(p, p);
    redraw();
    return g;
  }
  /** The eraser takes the paint it touches: its own size on the screen plus the brush's width. */
  function rub(a, b) {
    if (!draft) return;
    const left = erase(strokesOf(draft), a, b, ERASER_PX * metresPerPixel(b[0], z) + (draft.radius_m || BRUSH_M));
    draft = left.length ? { ...draft, points: draft.shape === 'brush' ? left : left[0] } : null;
  }
  function drawMove(g, at) {
    const step = Math.hypot(at.x - g.last.x, at.y - g.last.y);
    if (step < (mode === 'point' ? 1 : 3)) return;
    g.moved += step;
    if (mode === 'point') draft.points = [toGeo({ x: at.x + g.dx, y: at.y + g.dy })];
    else if (mode === 'brush') draft.points.at(-1).push(toGeo(at));
    else rub(toGeo(g.last), toGeo(at));
    g.last = at;
    redraw();
  }
  /** `broken`: a second finger came or the browser took the pointer away. */
  function drawEnd(g, broken = false) {
    if (broken && (mode === 'point' || g.moved < 4 * TAP_PX)) draft = g.before;
    else {
      if (draft) draft.points = draft.shape === 'brush' ? tidy(draft.points) : tidy([draft.points])[0];
      if (JSON.stringify(draft) !== JSON.stringify(g.before)) tell();
    }
    redraw();
  }

  /** The ring that shows how wide the brush or the eraser is. */
  function moveCursor(at) {
    const r = !at || (mode !== 'brush' && mode !== 'erase') ? 0
      : mode === 'erase' ? ERASER_PX : ((draft?.shape === 'brush' && draft.radius_m) || BRUSH_M) / metresPerPixel(toGeo(at)[0], z);
    cursor.setAttribute('r', r);
    if (r) { cursor.setAttribute('cx', at.x); cursor.setAttribute('cy', at.y); }
  }

  /* ---- fingers, mouse, keys ------------------------------------------------ */

  const fingers = new Map();
  let gesture = null;    // { kind: 'pan' | 'draw' | 'pinch' | 'spent', … }
  let tapped = null;     // the last tap, for a double one
  const where = (e) => { const b = root.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const pair = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  function down(e) {
    if (e.pointerType === 'mouse' && e.button > 1) return;
    if (e.button === 1) e.preventDefault();
    root.focus({ preventScroll: true });
    const at = where(e);
    fingers.set(e.pointerId, at);
    try { root.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
    if (fingers.size === 1) {
      // Shift and the middle button move the map in every mode. A page's own label on the map says which place it is.
      gesture = mode === 'pan' || e.button === 1 || e.shiftKey
        ? { kind: 'pan', from: at, last: at, moved: false, tap: mode === 'pan' && e.button === 0, place: e.target.closest?.('[data-place]')?.dataset.place }
        : { kind: 'draw', draw: drawStart(at) };
      moveCursor(gesture.kind === 'draw' ? at : null);
    } else if (fingers.size === 2) {
      if (gesture?.kind === 'draw') drawEnd(gesture.draw, true);
      moveCursor(null);
      gesture = { kind: 'pinch', ...pair(), z };
    }
    root.classList.toggle('is-moving', gesture?.kind === 'pan' || gesture?.kind === 'pinch');
  }

  function move(e) {
    if (!fingers.has(e.pointerId)) { if (e.pointerType === 'mouse') moveCursor(where(e)); return; }
    const at = where(e);
    fingers.set(e.pointerId, at);
    if (gesture?.kind === 'pan') {
      if (!gesture.moved && Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y) < TAP_PX) return;
      gesture.moved = true;
      panBy(gesture.last.x - at.x, gesture.last.y - at.y);
      gesture.last = at;
    } else if (gesture?.kind === 'draw') {
      const steps = mode === 'brush' && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const s of steps.length ? steps : [e]) drawMove(gesture.draw, where(s));
      moveCursor(at);
    } else if (gesture?.kind === 'pinch' && fingers.size >= 2) {
      const p = pair();
      panBy(gesture.x - p.x, gesture.y - p.y);
      zoomAt(p, gesture.z + Math.log2(p.d / gesture.d));
      gesture.x = p.x; gesture.y = p.y;
    }
  }

  function up(e) {
    if (!fingers.delete(e.pointerId)) return;
    const broken = e.type !== 'pointerup', g = gesture;
    if (g?.kind === 'draw') { drawEnd(g.draw, broken); gesture = null; }
    else if (g?.kind === 'pan' && !fingers.size) { gesture = null; if (!broken && !g.moved && g.tap) tap(g.from, e.timeStamp, g.place); }
    // The finger left after a pinch goes on moving the map; it never starts to draw.
    else if (g?.kind === 'pinch' && fingers.size === 1) {
      const last = [...fingers.values()][0];
      gesture = mode === 'pan' ? { kind: 'pan', from: last, last, moved: true, tap: false } : { kind: 'spent' };
    } else if (g?.kind === 'pinch' && fingers.size > 1) gesture = { kind: 'pinch', ...pair(), z };
    if (!fingers.size) { gesture = null; root.classList.remove('is-moving'); if (e.pointerType !== 'mouse') moveCursor(null); }
  }

  function tap(at, when, id) {
    if (tapped && when - tapped.when < DOUBLE_MS && Math.hypot(at.x - tapped.x, at.y - tapped.y) < 30) {
      tapped = null;
      zoomAt(at, Math.floor(z + 1.01));
      return;
    }
    tapped = { ...at, when };
    onPlaceCb && onPlaceCb(id || placeUnder(at)?.place_id || null);
  }

  function wheel(e) {
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? h : 1);
    // A trackpad's pinch comes as a wheel with ctrl and small numbers.
    zoomAt(where(e), z - clamp(px * (e.ctrlKey ? 0.01 : 0.003), -1, 1));
    moveCursor(where(e));
  }

  function key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const by = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
    if (by) panBy(...by);
    else if (e.key === '+' || e.key === '=') zoomBy(1);
    else if (e.key === '-' || e.key === '_') zoomBy(-1);
    else if (e.key === 'Enter' && mode === 'point' && !gesture) drawEnd(drawStart({ x: w / 2, y: h / 2 }));
    else return;
    e.preventDefault();
  }

  const leave = (e) => { if (e.pointerType === 'mouse' && !fingers.size) moveCursor(null); };
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('lostpointercapture', up);
  root.addEventListener('pointerleave', leave);
  root.addEventListener('wheel', wheel, { passive: false });
  root.addEventListener('keydown', key);

  function resize() {
    if (dead) return;
    w = root.clientWidth; h = root.clientHeight;
    if (!w || !h) return;
    viewed = true;
    if (pendingFit) fit(...pendingFit);
    redraw();
  }
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  watch?.observe(root);
  schedule();

  return {
    el: root,
    view, setView, panBy, zoomBy, fit,
    project: toPx,
    unproject: toGeo,
    metresPerPixel: () => metresPerPixel(c[0], z),
    setPlaces(list) { places = list || []; redraw(); },
    setSelected(id) { selected = id || null; redraw(); },
    setPosition(p) { position = p && Number.isFinite(p.lat) ? p : null; redraw(); },
    /** Positions or places; null takes the line away. */
    setLine(from, to) { const a = ll(from), b = ll(to); line = a && b ? [a, b] : null; redraw(); },
    setMode(m) {
      if (!MODES.includes(m)) throw new Error(`map: unknown mode ${m}`);
      if (gesture?.kind === 'draw') { drawEnd(gesture.draw, true); gesture = { kind: 'spent' }; }
      mode = m;
      root.dataset.mode = m;
      moveCursor(null);
    },
    /** Not told to onDraft: the page already knows. */
    setDraft(d) {
      if (gesture?.kind === 'draw') gesture = { kind: 'spent' };
      draft = d && d.shape && d.points?.length ? copy(d) : null;
      redraw();
    },
    draft: () => copy(draft),
    onDraft(cb) { onDraftCb = cb; },
    onPlace(cb) { onPlaceCb = cb; },
    /** Ask at once for the tiles that failed, instead of within RETRY_MS. */
    retry() {
      for (const [k, t] of tiles) if (t.state === 'bad') dropTile(k, t);
      schedule();
    },
    resize,
    destroy() {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(frame);
      clearTimeout(levelTimer);
      clearInterval(retry);
      watch?.disconnect();
      for (const [k, t] of tiles) dropTile(k, t);
      root.remove();
    },
  };
}
