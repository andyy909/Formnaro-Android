import test from 'node:test';
import assert from 'node:assert/strict';
import {alignPhoto, modelOutline, nearestBoundary, photoContains, photoOutline, repositionPhoto} from '../src/tablet-photo-geometry.js';
import {appendProfileLoop, profileLines, profilePrimitive} from '../../src/sketch-profile.js';
import {emptyTabletSketch} from '../src/tablet-sketch-drafts.js';

const state = {
  bounds: {x: 0, y: 0, width: 40, height: 20}, angle: 0,
  reference: {points: [[10, 5], [30, 5]], mm: 20},
  measurement: {points: [[20, 5], [20, 15]], measuredMm: 10, expectedMm: 10.1},
};
function near(a, b) { assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b); }
function point(p, expected) { near(p[0], expected[0]); near(p[1], expected[1]); }

test('rotation carries both measurements and hit testing, preserving size', () => {
  const moved = repositionPhoto(state, [20, 10], [10, 15], 90);
  assert.ok(photoContains(moved, [10, -3]));
  assert.ok(!photoContains(moved, [-9, 15]));
  point(moved.reference.points[0], [15, 5]);
  point(moved.reference.points[1], [15, 25]);
  point(moved.measurement.points[0], [15, 15]);
  point(moved.measurement.points[1], [5, 15]);
  assert.equal(moved.measurement.expectedMm, 10.1);
  assert.equal(moved.bounds.width, 40);
  assert.deepEqual(state.reference.points[0], [10, 5]);
});

test('pick uses concave outer segments in SVG coordinates, excluding holes and construction', () => {
  const corners = [[0,0], [40,0], [40,10], [15,10], [15,40], [0,40]];
  let sketch = appendProfileLoop(emptyTabletSketch(), profileLines(corners), 'outer');
  sketch = appendProfileLoop(sketch, profilePrimitive('circle', [6, 6], [8, 6]), 'hole');
  const outline = modelOutline(sketch);
  assert.equal(outline.length, 6);
  assert.equal(nearestBoundary(outline, [40,-30], 2), undefined);
  assert.equal(nearestBoundary(outline, [8,-6], 1), undefined);
  point(nearestBoundary(outline, [15.3,-25], 1).point, [15,-25]);
  assert.deepEqual(modelOutline(emptyTabletSketch()), []);
});

test('aligning uses the cut edge instead of the image rectangle and can keep the angle', () => {
  const cut = [[0.25,0.2], [0.75,0.2], [0.75,0.8], [0.25,0.8]];
  const from = nearestBoundary(photoOutline(state, cut), [20, 4], 1);
  const target = {point: [100, 50], angle: -90};
  for (const parallel of [true, false]) {
    const next = alignPhoto(state, from, target, parallel);
    near(next.angle, parallel ? -90 : 0);
    point(photoOutline(next, [[0.5, 0.2]])[0], target.point);
  }
});

test('circular model outline snaps around its own center and never at bounding-box corners', () => {
  const sketch = appendProfileLoop(emptyTabletSketch(), profilePrimitive('circle', [12, 4], [22, 4]), 'outer');
  const outline = modelOutline(sketch);
  assert.equal(nearestBoundary(outline, [22, -14], 1), undefined);
  point(nearestBoundary(outline, [22, -4], 0.01).point, [22, -4]);
});
