import assert from 'node:assert/strict';
import test from 'node:test';
import {recognizeTabletSketchLine, tabletPenLineDirection} from '../src/tablet-sketch-line.js';

test('recognizes a slightly shaky stroke and keeps its endpoints', () => {
  const points = [[12, 15], [24, 23], [36, 26], [48, 34], [60, 39]];
  assert.deepEqual(recognizeTabletSketchLine(points), {start: [12, 15], end: [60, 39]});
});

test('rejects a clear corner', () => {
  const points = [[12, 15], [24, 15], [36, 15], [36, 27], [36, 39]];
  assert.equal(recognizeTabletSketchLine(points), null);
});

test('rejects a single tap', () => {
  assert.equal(recognizeTabletSketchLine([[12, 15]]), null);
});

test('rejects a stroke without samples', () => {
  assert.equal(recognizeTabletSketchLine([]), null);
});

test('rejects a pointer reversal along the same line', () => {
  assert.equal(recognizeTabletSketchLine([[12, 15], [36, 15], [24, 15], [60, 15]]), null);
});

test('recognizes a longer stroke with small sideways corrections and preserves its endpoints', () => {
  const points = [[12, 30], [30, 32], [50, 25], [73, 36], [100, 34], [120, 31], [142, 30]];
  assert.deepEqual(recognizeTabletSketchLine(points), {start: [12, 30], end: [142, 30]});
});

test('rejects a deliberate bend even in a long, nearly horizontal stroke', () => {
  const points = [[10, 30], [40, 30], [70, 30], [100, 30], [108, 38], [116, 46]];
  assert.equal(recognizeTabletSketchLine(points), null);
});

test('suggests exactly one axis for a near-axis line, independent of drawing direction', () => {
  assert.equal(tabletPenLineDirection({start: [0, 0], end: [60, 4]}), 'horizontal');
  assert.equal(tabletPenLineDirection({start: [5, 50], end: [1, -10]}), 'vertical');
  assert.equal(tabletPenLineDirection({start: [0, 0], end: [60, 6]}), null);
  assert.equal(tabletPenLineDirection({start: [0, 0], end: [60, 60]}), null);
  assert.equal(tabletPenLineDirection({start: [0, 0], end: [0, 0]}), null);
});

test('recognizes a long line with natural drift and a small correction near lift', () => {
  const points = [[0, 0], [28, 3], [55, 8], [85, 11], [123, 8], [166, 3], [191, 0], [180, 0]];
  assert.deepEqual(recognizeTabletSketchLine(points), {start: [0, 0], end: [180, 0]});
});
