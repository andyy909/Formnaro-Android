import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cadSketchExpression } from '../../src/cad-sketch.js';
import {
  legacyRectangleProfile,
  sketchContourAt,
  sketchContourDragHandles,
} from '../../src/sketch-contour-drag.js';
import { createSketchViewCache } from '../../src/sketch-view-cache.js';
import { createSketchHistory } from '../../src/sketch-interaction.js';
import { assertSketchConstraints } from '../../src/sketch-constraints-solver.js';
import {
  moveProfilePoints,
  profileFromLegacy,
  profileGeometryHandles,
  profileHandles,
  profilePrimitive,
  resolveSketchProfile,
} from '../../src/sketch-profile.js';

const contourData = (sketch) => {
  const geometry = resolveSketchProfile(sketch, cadSketchExpression, { geometryOnly: true });
  return { geometry, handles: profileGeometryHandles(geometry.elements) };
};

const rectangleSketch = () => {
  const outer = profilePrimitive('rectangle', [0, 0], [20, 10]);
  const hole = profilePrimitive('rectangle', [6, 2], [10, 6]);
  return {
    version: 2,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    elements: [...outer, ...hole],
    loops: [
      { id: 'outer', role: 'outer', elements: outer.map((element) => element.id) },
      { id: 'hole', role: 'hole', elements: hole.map((element) => element.id) },
    ],
  };
};

test('contour hit picks the loop under the point, prefers a hole and ignores open or outside points', () => {
  const sketch = rectangleSketch();
  const data = contourData(sketch);
  assert.equal(sketchContourAt(sketch, data, [2, 2]), 'outer');
  assert.equal(sketchContourAt(sketch, data, [8, 4]), 'hole');
  assert.equal(sketchContourAt(sketch, data, [30, 30]), null);

  const open = rectangleSketch();
  open.loops[0] = { ...open.loops[0], elements: open.loops[0].elements.slice(0, 3) };
  assert.equal(sketchContourAt(open, contourData(open), [2, 2]), null);
});

test('contour hit finds a full circle and rejects points outside it', () => {
  const circle = profilePrimitive('circle', [0, 0], [10, 0]);
  const sketch = {
    version: 2,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    elements: circle,
    loops: [{ id: 'circle', role: 'outer', elements: [circle[0].id] }],
  };
  const data = contourData(sketch);
  assert.equal(sketchContourAt(sketch, data, [2, 2]), 'circle');
  assert.equal(sketchContourAt(sketch, data, [40, 0]), null);
});

test('a closed bezier contour is sampled for hit testing and follows a drag', () => {
  const sketch = {
    version: 4,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    constraints: [],
    elements: [
      {
        id: 'upper',
        type: 'bezier',
        start: [0, 0],
        control1: [0, 10],
        control2: [10, 10],
        end: [10, 0],
        construction: false,
      },
      {
        id: 'lower',
        type: 'bezier',
        start: [10, 0],
        control1: [10, -10],
        control2: [0, -10],
        end: [0, 0],
        construction: false,
      },
    ],
    loops: [{ id: 'outer', role: 'outer', elements: ['upper', 'lower'] }],
  };
  const data = contourData(sketch);
  assert.equal(sketchContourAt(sketch, data, [5, 0]), 'outer');
  assert.equal(sketchContourAt(sketch, data, [30, 0]), null);

  const indices = sketchContourDragHandles(sketch, data, 'outer');
  assert.deepEqual(indices, [0, 1, 2, 3, 4, 5]);
  const moved = profileHandles(moveProfilePoints(sketch, indices, [3, 4], cadSketchExpression),
    cadSketchExpression);
  assert.deepEqual(moved.map((handle) => handle.point), [
    [3, 4], [3, 14], [13, 14], [13, 4], [13, -6], [3, -6],
  ]);
});

test('dragging an outer rectangle contour moves all four corners and keeps 20 by 10', () => {
  const outer = profilePrimitive('rectangle', [0, 0], [20, 10]);
  const sketch = {
    version: 2,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    elements: outer,
    loops: [{ id: 'outer', role: 'outer', elements: outer.map((element) => element.id) }],
  };
  const data = contourData(sketch);
  const indices = sketchContourDragHandles(sketch, data, 'outer');
  assert.equal(indices.length, 4);
  const moved = moveProfilePoints(sketch, indices, [3, 4], cadSketchExpression);
  const before = profileHandles(sketch, cadSketchExpression);
  const after = profileHandles(moved, cadSketchExpression);
  for (const index of indices)
    for (const reference of before[index].references) {
      const match = after.find((handle) =>
        handle.references.some((ref) => ref.id === reference.id && ref.field === reference.field));
      assert.deepEqual(match.point, before[index].point.map((value, axis) => value + [3, 4][axis]));
    }
  const resolved = resolveSketchProfile(moved, cadSketchExpression);
  assert.deepEqual([resolved.size[0], resolved.size[1]], [20, 10]);
  assert.deepEqual(resolved.size, resolveSketchProfile(sketch, cadSketchExpression).size);
});

test('legacyRectangleProfile turns a 20 by 10 rectangle into movable numeric coordinates', () => {
  const legacy = {
    version: 1,
    kind: 'rectangle',
    variables: [],
    dimensions: { width: '20', depth: '10', diameter: '10', height: '5' },
    points: [['-10', '-5'], ['10', '-5'], ['10', '5'], ['-10', '5']],
  };
  const profile = legacyRectangleProfile(legacy);
  assert.equal(profile.version, 2);
  assert.equal(profile.kind, 'profile');
  assert.equal(profile.loops.length, 1);
  assert.equal(profile.loops[0].role, 'outer');
  assert.equal(profile.loops[0].elements.length, 4);
  assert.ok(profile.elements.every((element) =>
    [...element.start, ...element.end].every((value) => typeof value === 'number' && Number.isFinite(value))));

  const moved = moveProfilePoints(profile, [0, 1, 2, 3], [3, 4], cadSketchExpression);
  const resolved = resolveSketchProfile(moved, cadSketchExpression);
  assert.deepEqual([resolved.size[0], resolved.size[1]], [20, 10]);
  assert.deepEqual(resolved.elements.map((element) => element.start), [
    [-7, -1], [13, -1], [13, 9], [-7, 9],
  ]);
});

test('legacyRectangleProfile rejects formula dimensions with the contract message', () => {
  const legacy = {
    version: 1,
    kind: 'rectangle',
    variables: [{ name: 'w', value: '10' }],
    dimensions: { width: 'w*2', depth: '10', diameter: '10', height: '5' },
    points: [],
  };
  assert.throws(() => legacyRectangleProfile(legacy), {
    message: 'Formelgesteuertes Rechteck: zuerst das Ausgangsmaß ändern.',
  });
});

test('contour drag handles use the real payload of createSketchViewCache', () => {
  const outer = profilePrimitive('rectangle', [0, 0], [20, 10]);
  const sketch = {
    version: 2,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    elements: outer,
    loops: [{ id: 'outer', role: 'outer', elements: outer.map((element) => element.id) }],
  };
  const cache = createSketchViewCache({
    resolve: (value) => resolveSketchProfile(value, cadSketchExpression),
    expression: cadSketchExpression,
  });
  const data = cache.read(sketch);
  assert.ok(Array.isArray(data.handles) && data.handles.length === 4);
  const indices = sketchContourDragHandles(sketch, data, 'outer');
  assert.deepEqual(indices, [0, 1, 2, 3]);
  const moved = moveProfilePoints(sketch, indices, [3, 4], cadSketchExpression);
  assert.deepEqual(profileHandles(moved, cadSketchExpression).slice(0, 4).map((handle) => handle.point), [
    [3, 4], [23, 4], [23, 14], [3, 14],
  ]);
});

test('cad-sketch-ui passes the contour data object to sketchContourDragHandles', () => {
  const source = readFileSync(new URL('../../src/cad-sketch-ui.js', import.meta.url), 'utf8');
  const calls = [...source.matchAll(/sketchContourDragHandles\(([^)]*)\)/g)].map((match) => match[1]);
  assert.equal(calls.length, 2);
  for (const args of calls) assert.match(args, /^s\.sketch,\s*data,\s*contour$/);
});

function rejectedDrag(sketch, indices, delta, validate = () => {}) {
  const history = createSketchHistory(sketch);
  const messages = [];
  const s = { sketch, message: (text, error = false) => messages.push({ text, error }) };
  const before = structuredClone(sketch);
  try {
    const draft = moveProfilePoints(s.sketch, indices, delta, cadSketchExpression);
    validate(draft);
    s.sketch = draft;
    history.record(draft);
  } catch (error) {
    s.message(error.message, true);
  }
  return { s, messages, before, history };
}

test('a rejected formula drag reports, keeps the sketch byte-identical and records no undo step', () => {
  const sketch = profileFromLegacy({
    version: 1,
    kind: 'rectangle',
    variables: [],
    dimensions: { width: '20', depth: '10', diameter: '10', height: '5' },
    points: [['-10', '-5'], ['10', '-5'], ['10', '5'], ['-10', '5']],
  });
  const result = rejectedDrag(sketch, [0, 1, 2, 3], [3, 4]);
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].text, /Formelgesteuerter Punkt/);
  assert.equal(result.messages[0].error, true);
  assert.deepEqual(result.s.sketch, result.before);
  assert.equal(JSON.stringify(result.s.sketch), JSON.stringify(result.before));
  assert.equal(result.history.state().undo, 0);
});

test('a rejected fixed drag reports, keeps the sketch byte-identical and records no undo step', () => {
  const sketch = {
    version: 3,
    kind: 'profile',
    variables: [],
    dimensions: { height: '5' },
    elements: [{ id: 'circle', type: 'circle', center: ['0', '0'], diameter: '20', construction: false }],
    loops: [{ id: 'outer', role: 'outer', elements: ['circle'] }],
    constraints: [{
      id: 'fixed-1',
      type: 'fixed',
      refs: [{ element: 'circle' }],
      value: { center: [0, 0], diameter: 20 },
    }],
  };
  const result = rejectedDrag(sketch, [0], [3, 4], (draft) => assertSketchConstraints(draft));
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].text, /Skizzenbedingungen/);
  assert.equal(result.messages[0].error, true);
  assert.deepEqual(result.s.sketch, result.before);
  assert.equal(JSON.stringify(result.s.sketch), JSON.stringify(result.before));
  assert.equal(result.history.state().undo, 0);
});
