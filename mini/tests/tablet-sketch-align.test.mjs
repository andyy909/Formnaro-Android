import assert from 'node:assert/strict';
import test from 'node:test';
import { cadSketchExpression, defaultCadSketch } from '../../src/cad-sketch.js';
import { alignSketchPoints, outerSketchContourAnchor, sketchContourHandles } from '../../src/sketch-align.js';
import { appendProfileLoop, profileHandles, profilePrimitive, resolveSketchProfile } from '../../src/sketch-profile.js';
import { drawnMeasurement, resizeDrawnShape } from '../../src/sketch-draw-dimensions.js';

test('alignment changes only the selected axes and preserves the input polygon', () => {
  const sketch = defaultCadSketch('polygon');
  const original = structuredClone(sketch);
  const points = sketch.points.map((point) => point.map(Number));
  const x = alignSketchPoints(sketch, { points, source: 0, target: 2, axes: 'x' });
  const y = alignSketchPoints(sketch, { points, source: 0, target: 2, axes: 'y' });
  const xy = alignSketchPoints(sketch, { points, source: 0, target: [0, 0], axes: 'xy' });
  assert.deepEqual(x.delta, [40, 0]);
  assert.deepEqual(x.sketch.points[0], ['20', '-15']);
  assert.deepEqual(y.delta, [0, 30]);
  assert.deepEqual(y.sketch.points[0], ['-20', '15']);
  assert.deepEqual(xy.sketch.points[0], ['0', '0']);
  assert.deepEqual(xy.sketch.points.slice(1), original.points.slice(1));
  assert.deepEqual(sketch, original);
});

test('aligning several profile points carries shared endpoints while holding the reference still', () => {
  const line = (id, start, end) => ({ id, type: 'line', start, end, construction: true });
  const sketch = {
    version: 2, kind: 'profile', variables: [], dimensions: {height: '6'}, loops: [],
    elements: [
      line('line-a', [2, 1], [4, 1]),
      line('line-b', [4, 1], [4, 3]),
      line('reference', [10, 8], [12, 9]),
    ],
  };
  const points = profileHandles(sketch, cadSketchExpression).map(handle => handle.point);
  const result = alignSketchPoints(sketch, { points, selected: new Set([0, 1]), source: 1, target: 3, axes: 'xy' }, cadSketchExpression);
  assert.deepEqual(result.delta, [6, 7]);
  assert.deepEqual(result.sketch.elements[0].start, ['8', '8']);
  assert.deepEqual(result.sketch.elements[0].end, ['10', '8']);
  assert.deepEqual(result.sketch.elements[1].start, ['10', '8']);
  assert.deepEqual(result.sketch.elements[1].end, [4, 3]);
  assert.deepEqual(result.sketch.elements[2], sketch.elements[2]);
});

test('alignment rejects stale or co-selected references, no movement and formula coordinates', () => {
  const sketch = defaultCadSketch('polygon');
  const points = sketch.points.map((point) => point.map(Number));
  const align = (options) => alignSketchPoints(sketch, { points, source: 0, target: 2, axes: 'x', ...options });
  assert.throws(() => align({ selected: [0, 2] }), /außerhalb der Auswahl/);
  assert.throws(() => align({ target: 9 }), /Bezugspunkt/);
  assert.throws(() => align({ target: 3 }), /bereits/);
  assert.throws(() => align({ selected: [1] }), /Skizzenpunkte/);
  sketch.points[0][0] = '-breite / 2';
  assert.throws(() => align({}), /Formelgesteuerter Punkt/);
});

test('rectangle dimensions follow the drawn corners and contour alignment keeps the size', () => {
  const rectangle = profilePrimitive('rectangle', [-16, -14], [16, 12]);
  const sketch = appendProfileLoop({
    version: 2, kind: 'profile', variables: [], dimensions: {height: '6'}, loops: [], elements: [],
  }, rectangle, 'outer');
  const target = {shape: 'rectangle', ids: rectangle.map(element => element.id), direction: [1, 1]};
  const measure = value => ({geometry: resolveSketchProfile(value, cadSketchExpression)});
  assert.deepEqual(drawnMeasurement(target, measure(sketch)), {
    start: [-16, -14], end: [16, 12], values: {x: 32, y: 26},
  });
  const narrow = resizeDrawnShape(sketch, target, measure(sketch), 'x', 20);
  const resized = resizeDrawnShape(narrow, target, measure(narrow), 'y', 19);
  const handles = profileHandles(resized, cadSketchExpression);
  const selected = sketchContourHandles(resized, handles, 0);
  assert.equal(selected.length, 4);
  const result = alignSketchPoints(resized, {
    points: handles.map(handle => handle.point), source: 0, target: [0, 0], axes: 'xy', selected,
  }, cadSketchExpression);
  assert.deepEqual(drawnMeasurement(target, measure(result.sketch)), {
    start: [0, 0], end: [20, 19], values: {x: 20, y: 19},
  });
});

test('grabbing the filled outer contour selects its own points even with a nearby opening', () => {
  const outline = profilePrimitive('rectangle', [0, 0], [60, 30]);
  const hole = profilePrimitive('circle', [30, 15], [34, 15]);
  const sketch = {
    version: 2, kind: 'profile', variables: [], dimensions: {height: '2'},
    elements: [...hole, ...outline],
    loops: [
      {id: 'opening', role: 'hole', elements: hole.map(element => element.id)},
      {id: 'outline', role: 'outer', elements: outline.map(element => element.id)},
    ],
  };
  const handles = profileHandles(sketch, cadSketchExpression);
  const anchor = outerSketchContourAnchor(sketch, handles);
  const indices = sketchContourHandles(sketch, handles, anchor);
  assert.equal(indices.length, 4);
  assert(indices.every(index => !handles[index].references.some(({id}) => id === hole[0].id)));
});
