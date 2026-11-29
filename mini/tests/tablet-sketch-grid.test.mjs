import assert from 'node:assert/strict';
import test from 'node:test';
import {sketchSnap} from '../../src/sketch-interaction.js';

test('a configurable grid snaps to crossings by default', () => {
  assert.deepEqual(sketchSnap([9.7, -5.3], {grid: 5}), {point: [10, -5], kind: 'grid'});
  assert.deepEqual(sketchSnap([4.7, 5.4], {grid: 0}), {point: [4.7, 5.4], kind: null});
});

test('cell centers are shifted half a cell in positive and negative coordinates', () => {
  const options = {grid: 5, gridMode: 'centers'};
  assert.deepEqual(sketchSnap([7.7, -2.3], options), {point: [7.5, -2.5], kind: 'grid-center'});
  assert.deepEqual(sketchSnap([5.2, 5.2], options), {point: [5.2, 5.2], kind: null});
});

test('combined snapping chooses the closer crossing or cell center', () => {
  const options = {grid: 5, gridMode: 'both', tolerance: 2};
  assert.deepEqual(sketchSnap([3.1, 2.8], options), {point: [2.5, 2.5], kind: 'grid-center'});
  assert.deepEqual(sketchSnap([4.7, 5.4], options), {point: [5, 5], kind: 'grid'});
});

test('existing sketch points take precedence over the grid', () => {
  const result = sketchSnap([5.1, 5.1], {grid: 5, gridMode: 'both', points: [[5.25, 5.25]]});
  assert.equal(result.kind, 'endpoint');
  assert.deepEqual(result.point, [5.25, 5.25]);
});

test('finger grid snapping reaches targets beyond the pen capture distance', () => {
  const options = {grid: 5, gridMode: 'both', tolerance: 9 / 8.035, gridTolerance: Infinity};
  assert.deepEqual(sketchSnap([-81.042, -14.242], options), {point: [-80, -15], kind: 'grid'});
  assert.deepEqual(sketchSnap([-62.126, -4.228], options), {point: [-62.5, -2.5], kind: 'grid-center'});
  assert.deepEqual(sketchSnap([-62.126, -4.228], {...options, gridMode: 'corners'}), {point: [-60, -5], kind: 'grid'});
  assert.deepEqual(sketchSnap([5.2, 5.2], {...options, gridMode: 'centers'}), {point: [7.5, 7.5], kind: 'grid-center'});
  assert.deepEqual(sketchSnap([5.2, 5.2], {...options, grid: 0}), {point: [5.2, 5.2], kind: null});
});

test('strong finger grid snapping still picks a nearby existing point for joining geometry', () => {
  const result = sketchSnap([5.1, 5.1], {grid: 5, points: [[5.25, 5.25]], tolerance: 0.5, gridTolerance: Infinity});
  assert.deepEqual(result.point, [5.25, 5.25]);
  assert.equal(result.kind, 'endpoint');
});
