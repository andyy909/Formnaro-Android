import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeTabletSketchArc} from '../src/tablet-sketch-arc.js';

const TURN = 2 * Math.PI;
const DEG_PER_RAD = 180 / Math.PI;

// Gleichmäßig verteilte Punkte auf einem Kreisbogen, optional mit Jitter.
function arcPoints(cx, cy, radius, startDeg, endDeg, count = 16, jitter = 0) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const deg = startDeg + (endDeg - startDeg) * i / (count - 1);
    const rad = deg * Math.PI / 180;
    points.push([
      cx + radius * Math.cos(rad) + Math.sin(i * 13) * jitter,
      cy + radius * Math.sin(rad) + Math.cos(i * 17) * jitter,
    ]);
  }
  return points;
}

function assertArc(result, expectedRadius, expectedSweepDeg) {
  assert.ok(result, 'expected an arc to be recognized');
  assert.ok(Math.abs(result.radius - expectedRadius) < 3, `radius ${result.radius} != ${expectedRadius}`);
  assert.ok(Math.abs(result.sweep - expectedSweepDeg) < 8, `sweep ${result.sweep} != ${expectedSweepDeg}`);
  assert.ok(Number.isFinite(result.sweep) && result.sweep > 0);
  // start/end liegen nah an den ursprünglichen ersten/letzten Punkten
  assert.ok(Math.hypot(result.start[0] - arcStart[0], result.start[1] - arcStart[1]) < 6);
  assert.ok(Math.hypot(result.end[0] - arcEnd[0], result.end[1] - arcEnd[1]) < 6);
}

let arcStart;
let arcEnd;

test('recognizes a 90° arc', () => {
  const points = arcPoints(500, 400, 60, 10, 100, 17, 1.5);
  arcStart = points[0];
  arcEnd = points.at(-1);
  const result = recognizeTabletSketchArc(points);
  assertArc(result, 60, 90);
});

test('recognizes a 180° semicircle across the angle seam', () => {
  const points = arcPoints(200, 150, 50, -80, 100, 21, 1);
  arcStart = points[0];
  arcEnd = points.at(-1);
  const result = recognizeTabletSketchArc(points);
  assertArc(result, 50, 180);
});

test('recognizes clockwise and counterclockwise arcs', () => {
  const ccw = recognizeTabletSketchArc(arcPoints(100, 100, 40, 0, 110, 13, 1));
  const cw = recognizeTabletSketchArc(arcPoints(100, 100, 40, 0, -110, 13, 1));
  assert.ok(ccw && cw);
  assert.ok(Math.abs(ccw.sweep - cw.sweep) < 2);
});

test('mid lies exactly on the circle at the angular midpoint', () => {
  const points = arcPoints(300, 300, 70, 20, 100, 15, 1);
  const result = recognizeTabletSketchArc(points);
  assert.ok(result);
  assert.ok(Math.abs(Math.hypot(result.mid[0] - result.center[0], result.mid[1] - result.center[1]) - result.radius) < 1e-6);
  const center = result.center;
  const a0 = Math.atan2(result.start[1] - center[1], result.start[0] - center[0]);
  const a1 = Math.atan2(result.end[1] - center[1], result.end[0] - center[0]);
  const am = Math.atan2(result.mid[1] - center[1], result.mid[0] - center[0]);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= TURN;
  while (sweep < -Math.PI) sweep += TURN;
  let halfway = am - a0;
  while (halfway > Math.PI) halfway -= TURN;
  while (halfway < -Math.PI) halfway += TURN;
  assert.ok(Math.abs(halfway - sweep / 2) < 0.02, `mid angle ${halfway} != half of sweep ${sweep}`);
});

test('rejects a straight line', () => {
  const points = [];
  for (let i = 0; i < 14; i += 1) points.push([100 + 20 * i, 250]);
  assert.equal(recognizeTabletSketchArc(points), null);
});

test('rejects a closed full circle', () => {
  const points = [];
  for (let i = 0; i < 36; i += 1) {
    const rad = (i / 36) * TURN;
    points.push([400 + 45 * Math.cos(rad), 300 + 45 * Math.sin(rad)]);
  }
  assert.equal(recognizeTabletSketchArc(points), null);
});

test('rejects a slot (two straights with small end arcs)', () => {
  const slot = [];
  for (let i = 0; i <= 16; i += 1) slot.push([-80 + 160 * i / 16, -20]);
  for (let i = 1; i <= 16; i += 1) {
    const t = -Math.PI / 2 + Math.PI * i / 16;
    slot.push([80 + 20 * Math.cos(t), 20 * Math.sin(t)]);
  }
  for (let i = 1; i <= 16; i += 1) slot.push([80 - 160 * i / 16, 20]);
  assert.equal(recognizeTabletSketchArc(slot), null);
});

test('rejects traces below minimum length or radius', () => {
  assert.equal(recognizeTabletSketchArc(arcPoints(0, 0, 6, 0, 50, 10, 0)), null); // Länge < 24 und Radius < 10
  assert.equal(recognizeTabletSketchArc(arcPoints(0, 0, 40, 0, 5, 10, 0)), null); // Bogenwinkel < 35°
});

test('rejects NaN points', () => {
  const points = arcPoints(100, 100, 50, 0, 90, 10, 0);
  points[5] = [NaN, 100];
  assert.equal(recognizeTabletSketchArc(points), null);
  assert.equal(recognizeTabletSketchArc([[0, 0], [1, 1]]), null); // zu wenige Punkte
});

test('rejects a strongly jagged trace', () => {
  const jagged = [];
  for (let i = 0; i < 24; i += 1) {
    const deg = (i / 23) * 100;
    const rad = deg * Math.PI / 180;
    const r = i % 2 === 0 ? 30 : 70;
    jagged.push([200 + r * Math.cos(rad), 150 + r * Math.sin(rad)]);
  }
  assert.equal(recognizeTabletSketchArc(jagged), null);
});
