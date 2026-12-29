// The map's maths (shared/geo.js): projection, metres, simplify, erase, bounds; and that map.js loads.
import assert from 'node:assert/strict';
import { anchor, boundsOf, distance, erase, metresPerPixel, plane, project, simplify, tidy, toStrokes, unproject } from '../shared/geo.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack}`); }
}
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a} vs ${b}`);
// Metres north and east of a made-up spot.
const { from: M, to: XY } = plane([50, 14]);
const at = (x, y) => M([x, y]);
const length = (s) => s.reduce((n, p, i) => n + (i ? distance(s[i - 1], p) : 0), 0);

test('Web Mercator: known tiles, and there and back', () => {
  const p = project([50, 14], 12);
  assert.deepEqual([Math.floor(p.x / 256), Math.floor(p.y / 256)], [2207, 1389]);
  assert.deepEqual(project([0, 0], 0), { x: 128, y: 128 });
  near(project([85.05112878, -180], 3).y, 0, 1e-3);
  for (const q of [[50, 14], [-33.5, 151.2], [71, -8]]) {
    const back = unproject(project(q, 15.4), 15.4);
    near(back[0], q[0], 1e-9); near(back[1], q[1], 1e-9);
  }
});

test('a pixel in metres agrees with the distance', () => {
  const a = project([50, 14], 16);
  near(distance([50, 14], unproject({ x: a.x + 100, y: a.y }, 16)), 100 * metresPerPixel(50, 16), 0.1);
  near(distance([50, 14], unproject({ x: a.x, y: a.y + 100 }, 16)), 100 * metresPerPixel(50, 16), 0.1);
});

test('simplify drops what the line does not need and keeps the corners within the tolerance', () => {
  const wavy = Array.from({ length: 201 }, (_, i) => at(i * 5, Math.sin(i) * 1.5));
  assert.ok(simplify(wavy).length < 10);
  const corner = [at(0, 0), at(50, 1), at(100, 0), at(100, 50), at(100, 100)];
  assert.deepEqual(simplify(corner), [corner[0], corner[2], corner[4]]);
  const round = Array.from({ length: 721 }, (_, i) => at(300 * Math.cos(i * Math.PI / 360), 300 * Math.sin(i * Math.PI / 360)));
  const less = simplify(round);
  assert.ok(less.length > 10 && less.length < 60, String(less.length));
  for (const p of round) assert.ok(toStrokes(p, [less]) <= 3.01);
  assert.equal(simplify([at(0, 0), at(1, 0), at(0, 1)]).length, 1);   // a trembling finger is a dot
});

test('tidy fits any scribble under the limit', () => {
  const mad = Array.from({ length: 9000 }, (_, i) => at((i * 37) % 900, (i * 91) % 700));
  const out = tidy([mad, [at(0, 0)], []], { max: 2000 });
  assert.equal(out.length, 2);
  assert.ok(out.reduce((n, s) => n + s.length, 0) <= 2000);
  assert.ok(String(out[0][0][0]).length <= 9);
});

test('erase cuts the touched part out and leaves the rest', () => {
  const s = [at(0, 0), at(1000, 0)];
  const two = erase([s], at(500, 0), at(500, 0), 60);
  assert.equal(two.length, 2);
  near(length(two[0]), 440, 0.5); near(length(two[1]), 440, 0.5);
  assert.deepEqual(erase([s], at(500, 61), at(500, 61), 60), [s]);          // beside it
  near(length(erase([s], at(0, 0), at(0, 0), 60)[0]), 940, 0.5);            // an end only gets shorter
  assert.deepEqual(erase([s], at(-100, 0), at(1100, 0), 60), []);           // along all of it
  const cross = erase([s, [at(500, -500), at(500, 500)], [at(900, 300)]], at(500, 0), at(900, 300), 60);
  assert.equal(cross.length, 4);                                            // the dot is gone too
  for (const p of cross.flat()) assert.ok(toStrokes(p, [[at(500, 0), at(900, 300)]]) > 58);
  // corners inside the circle, a doubled position
  const bent = erase([[at(0, 0), at(490, 0), at(490, 0), at(500, 10), at(500, 500)]], at(495, 5), at(495, 5), 50);
  assert.deepEqual(bent.map((b) => b.length), [2, 2]);
});

test('where a name goes, and what a map has to show', () => {
  assert.deepEqual(anchor({ shape: 'point', points: [[50, 14]] }), [50, 14]);
  const mid = XY(anchor({ shape: 'brush', points: [[at(0, 0), at(10, 0)], [at(0, 0), at(100, 0), at(400, 0)]] }));
  near(mid[0], 200, 0.5);
  assert.equal(anchor({ shape: null }), null);
  const b = boundsOf([{ shape: 'point', points: [[50, 14]], radius_m: 100 }, [50.01, 14], { lat: 49.9, lon: 14 }, { shape: null }, null]);
  assert.deepEqual([b.south, b.north], [49.9, 50.01]);
  near(distance([50, b.west], [50, b.east]), 200, 0.5);
  assert.equal(boundsOf([{ shape: null }]), null);
});

const map = await import('../client/map.js');
test('map.js loads without a page and names its source', () => {
  assert.equal(typeof map.createMap, 'function');
  assert.deepEqual([map.ATTRIBUTION, map.ATTRIBUTION_URL], ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright']);
});

console.log(`location geo: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
