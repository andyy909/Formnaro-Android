import assert from 'node:assert/strict';
import test from 'node:test';
import {calibrateSketchPhoto, measureSketchPhoto, placeSketchPhoto} from '../src/tablet-sketch-photo-calibration.js';

test('centres MarkerCam millimetres without shrinking larger images to fit', () => {
  const view = {x: 10, y: -20, width: 100, height: 80};
  const resized = {width: 1600, height: 479, metricWidthMm: 200, metricHeightMm: 60};
  assert.deepEqual(placeSketchPhoto(view, resized), {
    markerCamScale: true, bounds: {x: -40, y: -10, width: 200, height: 60},
  });
});

test('fits ordinary photos and rejects incomplete or invalid metric dimensions', () => {
  const view = {x: 10, y: -20, width: 100, height: 80};
  for (const metadata of [{}, {metricWidthMm: 200}, {metricWidthMm: 200, metricHeightMm: -60}]) {
    assert.deepEqual(placeSketchPhoto(view, {width: 800, height: 400, ...metadata}), {
      markerCamScale: false, bounds: {x: 20, y: 0, width: 80, height: 40},
    });
  }
});

const bounds = Object.freeze({x: -10, y: 20, width: 120, height: 80});
const first = Object.freeze([10, 30]);
const second = Object.freeze([40, 70]);

test('scales a diagonal reference and the image about the first point', () => {
  const result = calibrateSketchPhoto(bounds, first, second, 100);
  assert.deepEqual(result, {
    x: -30, y: 10, width: 240, height: 160, points: [[10, 30], [70, 110]],
  });
  assert.notStrictEqual(result.points[0], first);
  assert.deepEqual(bounds, {x: -10, y: 20, width: 120, height: 80});
  assert.deepEqual(first, [10, 30]);
  assert.deepEqual(second, [40, 70]);
});

test('recalibrates previously transformed bounds using current sketch points', () => {
  const previous = calibrateSketchPhoto(bounds, first, second, 100);
  const result = calibrateSketchPhoto(previous, ...previous.points, 25);
  assert.deepEqual(result, {
    x: 0, y: 25, width: 60, height: 40, points: [[10, 30], [25, 50]],
  });
});

test('rejects non-positive or non-finite lengths', () => {
  for (const length of [0, -1, Infinity, NaN, '50']) {
    assert.throws(() => calibrateSketchPhoto(bounds, first, second, length), /positive Länge/);
  }
});

test('rejects invalid or identical points', () => {
  assert.throws(() => calibrateSketchPhoto(bounds, [NaN, 30], second, 10), /gültige Referenzpunkte/);
  assert.throws(() => calibrateSketchPhoto(bounds, first, [...first], 10), /unterschiedliche Referenzpunkte/);
});

test('rejects invalid bounds and unrepresentable results', () => {
  assert.throws(() => calibrateSketchPhoto({...bounds, width: 0}, first, second, 10), /ungültige Abmessungen/);
  assert.throws(() => calibrateSketchPhoto({...bounds, x: Infinity}, first, second, 10), /ungültige Abmessungen/);
  assert.throws(() => calibrateSketchPhoto(bounds, first, second, Number.MAX_VALUE), /maßstäblich darstellen/);
  assert.throws(() => calibrateSketchPhoto(bounds, first, second, Number.MIN_VALUE), /maßstäblich darstellen/);
});

test('measures exact and signed deviations from the expected length', () => {
  assert.deepEqual(measureSketchPhoto(first, second, 50), {
    measuredMm: 50, expectedMm: 50, deviationMm: 0,
  });
  assert.deepEqual(measureSketchPhoto(first, second, 45), {
    measuredMm: 50, expectedMm: 45, deviationMm: 5,
  });
  assert.deepEqual(measureSketchPhoto(first, second, 55), {
    measuredMm: 50, expectedMm: 55, deviationMm: -5,
  });
});

test('measures a calibrated reference in the current sketch coordinates', () => {
  const calibrated = calibrateSketchPhoto(bounds, first, second, 100);
  assert.deepEqual(measureSketchPhoto(...calibrated.points, 100), {
    measuredMm: 100, expectedMm: 100, deviationMm: 0,
  });
});

test('rejects invalid expected lengths and reference segments', () => {
  for (const length of [undefined, 0, -1, Infinity, NaN, '50']) {
    assert.throws(() => measureSketchPhoto(first, second, length), /positive Länge/);
  }
  assert.throws(() => measureSketchPhoto(first, [40, Infinity], 10), /gültige Referenzpunkte/);
  assert.throws(() => measureSketchPhoto(first, [...first], 10), /unterschiedliche Referenzpunkte/);
  assert.throws(
    () => measureSketchPhoto([-Number.MAX_VALUE, 0], [Number.MAX_VALUE, 0], 10),
    /unterschiedliche Referenzpunkte/,
  );
});
