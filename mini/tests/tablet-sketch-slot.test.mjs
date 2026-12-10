import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeTabletSketchSlot} from '../src/tablet-sketch-slot.js';
import {recognizeTabletSketchCircle} from '../src/tablet-sketch-circle.js';

function stadium(cx, cy, half, r, angle, jitter = 0) {
  const pts = [], s = half - r, c = Math.cos(angle), n = Math.sin(angle);
  const put = (u, v) => pts.push([cx + u * c - v * n + (Math.sin(pts.length * 7) * jitter), cy + u * n + v * c + (Math.cos(pts.length * 5) * jitter)]);
  for (let i = 0; i <= 20; i++) put(-s + 2 * s * i / 20, -r);
  for (let i = 1; i <= 20; i++) { const t = -Math.PI / 2 + Math.PI * i / 20; put(s + r * Math.cos(t), r * Math.sin(t)); }
  for (let i = 1; i <= 20; i++) put(s - 2 * s * i / 20, r);
  for (let i = 1; i <= 20; i++) { const t = Math.PI / 2 + Math.PI * i / 20; put(-s + r * Math.cos(t), r * Math.sin(t)); }
  return pts;
}

test('recognizes a rotated, slightly wobbly slot', () => {
  const slot = recognizeTabletSketchSlot(stadium(300, 200, 120, 30, 0.4, 2));
  assert.ok(slot);
  assert.ok(Math.abs(slot.radius - 30) < 5);
  assert.ok(Math.abs(Math.hypot(slot.end[0] - slot.start[0], slot.end[1] - slot.start[1]) - 180) < 12);
});

test('rejects near-circular, open and tiny strokes', () => {
  assert.equal(recognizeTabletSketchSlot(stadium(0, 0, 40, 30, 0)), null);
  assert.equal(recognizeTabletSketchSlot(stadium(0, 0, 120, 30, 0).slice(0, 50)), null);
  assert.equal(recognizeTabletSketchSlot([[0, 0], [1, 1]]), null);
});
