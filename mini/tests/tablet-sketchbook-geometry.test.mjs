import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  createPaperStroke, paperLimit, snapPaperPoint, translatePaperStroke,
} from '../src/tablet-sketchbook-geometry.js';

test('grid and point snapping are independent and reuse exact existing points', () => {
  const point = [12.3, -7.1];
  const lines = [[[12.7, -8.2], [15, -6]], [[17, -8], [35, 0]]];
  const settings = {spacing: 5, gridSnap: false, pointSnap: false};
  assert.deepEqual(snapPaperPoint(point, settings, lines, 3), {point, kind: null});
  assert.deepEqual(snapPaperPoint(point, {...settings, gridSnap: true}, lines, 3), {
    point: [10, -5], kind: 'grid',
  });
  assert.deepEqual(snapPaperPoint(point, {...settings, pointSnap: true}, lines, 3), {
    point: [12.7, -8.2], kind: 'point',
  });
  assert.deepEqual(snapPaperPoint(point, {...settings, gridSnap: true, pointSnap: true}, lines, 3, 0), {
    point: [10, -5], kind: 'grid',
  });
  assert.deepEqual(snapPaperPoint(point, {...settings, gridSnap: true, pointSnap: true}, lines, 3), {
    point: [12.7, -8.2], kind: 'point',
  });
  assert.deepEqual(snapPaperPoint([paperLimit, 0], {...settings, spacing: 1000, gridSnap: true}, [], 0), {
    point: [paperLimit, 0], kind: null,
  });
});

test('line, rectangle, circle and points produce v1 stroke arrays', () => {
  assert.deepEqual(createPaperStroke('line', [[-10, 4], [11, 6]]), [[-10, 4], [11, 6]]);
  assert.deepEqual(createPaperStroke('rectangle', [[-10, 4], [11, 6]]), [
    [-10, 4], [11, 4], [11, 6], [-10, 6], [-10, 4],
  ]);
  assert.deepEqual(createPaperStroke('point', [[1, 2]]), [[1, 2]]);
  const circle = createPaperStroke('circle', [[-6, 1], [0, 1]]);
  assert.deepEqual(circle[0], [0, 1]);
  assert.deepEqual(circle.at(-1), [0, 1]);
  assert.ok(circle.every(([x, y]) => Math.abs(Math.hypot(x + 6, y - 1) - 6) < 0.08));
  assert.equal(createPaperStroke('rectangle', [[0, 0], [0, 7]]), null);
  assert.equal(createPaperStroke('circle', [[paperLimit, 0], [paperLimit, 10]]), null);
});

test('three-point arcs follow their middle point in either direction, including major arcs', () => {
  const anchors = [[10, 0], [0, -10], [-10, 0]];
  const arc = createPaperStroke('arc', anchors);
  assert.deepEqual(arc[0], anchors[0]);
  assert.ok(arc.some(([x, y]) => x === 0 && y === -10));
  assert.deepEqual(arc.at(-1), anchors[2]);
  assert.ok(arc.every(([, y]) => y <= 0));
  assert.deepEqual(createPaperStroke('arc', [...anchors].reverse()), [...arc].reverse());
  const major = createPaperStroke('arc', [[10, 0], [-10, 0], [0, 10]]);
  assert.ok(major.some(([x, y]) => x === -10 && y === 0));
  assert.ok(major.some(([, y]) => y === -10));
  assert.equal(createPaperStroke('arc', [[-5, 0], [0, 0], [10, 0]]), null);
});

test('moving a selected stroke does not mutate its coordinates or stretch it at a paper boundary', () => {
  const oldStroke = [[paperLimit - 4, -5], [paperLimit - 1, 0]];
  assert.deepEqual(translatePaperStroke(oldStroke, [500, -3]), [[paperLimit - 3, -8], [paperLimit, -3]]);
  assert.deepEqual(oldStroke, [[paperLimit - 4, -5], [paperLimit - 1, 0]]);
});
