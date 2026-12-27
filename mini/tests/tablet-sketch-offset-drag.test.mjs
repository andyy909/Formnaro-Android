import assert from 'node:assert/strict';
import test from 'node:test';
import {
  signedContourOffsetDistance,
  formatOffsetBadge
} from '../src/tablet-sketch-offset-drag.js';

const rect = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10]
];

// Konkaves L-förmiges Polygon:
// (0,0)→(6,0)→(6,4)→(4,4)→(4,6)→(0,6)→zurück nach (0,0)
const lPolygon = [
  [0, 0],
  [6, 0],
  [6, 4],
  [4, 4],
  [4, 6],
  [0, 6]
];

test('rechteck: punkt innen liefert negativen Abstand (innen)', () => {
  const result = signedContourOffsetDistance(rect, [5, 5]);
  assert.equal(result.side, 'inside');
  assert.equal(result.signed, -5);
  assert.equal(result.distance, 5);
  assert.equal(result.valid, true);
});

test('rechteck: punkt außen liefert positiven Abstand (außen)', () => {
  const result = signedContourOffsetDistance(rect, [15, 5]);
  assert.equal(result.side, 'outside');
  assert.equal(result.signed, 5);
  assert.equal(result.distance, 5);
  assert.equal(result.valid, true);
});

test('rechteck: punkt außerhalb der ecke misst abstand zur eckspitze', () => {
  const result = signedContourOffsetDistance(rect, [15, 15]);
  assert.equal(result.side, 'outside');
  assert.equal(result.distance, Math.sqrt(50));
  assert.equal(result.valid, true);
});

test('l-förmiges polygon: punkt innen im untersten streifen', () => {
  const result = signedContourOffsetDistance(lPolygon, [2, 2]);
  assert.equal(result.side, 'inside');
  assert.equal(result.signed, -2);
  assert.equal(result.distance, 2);
  assert.equal(result.valid, true);
});

test('l-förmiges polygon: punkt außen in der aussparung (konkav)', () => {
  const result = signedContourOffsetDistance(lPolygon, [5, 5]);
  assert.equal(result.side, 'outside');
  assert.equal(result.signed, 1);
  assert.equal(result.distance, 1);
  assert.equal(result.valid, true);
});

test('grenzfall: abstand unter minDistance ist ungültig', () => {
  const result = signedContourOffsetDistance(rect, [5, 0.1]);
  assert.equal(result.valid, false);
  assert.equal(result.distance, 0.1);
  assert.equal(result.side, 'inside');
});

test('grenzfall: punkt direkt auf der kante ist ungültig', () => {
  const result = signedContourOffsetDistance(rect, [5, 0]);
  assert.equal(result.valid, false);
  assert.equal(result.distance, 0);
});

test('grenzfall: abstand über maxDistance wird auf maxDistance geklemmt', () => {
  const result = signedContourOffsetDistance(rect, [1000, 5], { maxDistance: 500 });
  assert.equal(result.distance, 500);
  assert.equal(result.side, 'outside');
  assert.equal(result.valid, true);
  // `signed` bleibt der tatsächliche (ungekürzte) signierte Abstand.
  assert.equal(result.signed, 990);
});

test('grenzfall: polygon mit weniger als 3 eckpunkten ist ungültig', () => {
  const result = signedContourOffsetDistance(
    [[0, 0], [1, 0]],
    [0.5, 0.5]
  );
  assert.equal(result.valid, false);
});

test('grenzfall: nicht-endliche polygonwerte sind ungültig', () => {
  const result = signedContourOffsetDistance(
    [[0, 0], [10, NaN], [10, 10]],
    [5, 5]
  );
  assert.equal(result.valid, false);
});

test('grenzfall: nicht-endlicher pointerpunkt ist ungültig', () => {
  const result = signedContourOffsetDistance(rect, [NaN, 5]);
  assert.equal(result.valid, false);
});

test('grenzfall: leeres polygon ist ungültig', () => {
  const result = signedContourOffsetDistance([], [0, 0]);
  assert.equal(result.valid, false);
});

test('formatoffsetbadge: positiver wert wird deutsch mit außen formatiert', () => {
  assert.equal(formatOffsetBadge(3.5), '+3,5 mm (außen)');
});

test('formatoffsetbadge: negativer wert wird deutsch mit innen formatiert', () => {
  assert.equal(formatOffsetBadge(-2), '-2 mm (innen)');
});

test('formatoffsetbadge: null wird als außen formatiert', () => {
  assert.equal(formatOffsetBadge(0), '+0 mm (außen)');
});

test('formatoffsetbadge: rundet auf maximal 2 nachkommastellen', () => {
  assert.equal(formatOffsetBadge(3.556), '+3,56 mm (außen)');
  assert.equal(formatOffsetBadge(-0.5), '-0,5 mm (innen)');
});

test('formatoffsetbadge: nicht-endlicher wert liefert neutrales ergebnis', () => {
  assert.equal(formatOffsetBadge(NaN), '±0 mm');
});
