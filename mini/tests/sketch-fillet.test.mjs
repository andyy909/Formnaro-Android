import test from 'node:test';
import assert from 'node:assert/strict';
import { previewSketchFillet, applySketchFillet } from '../../src/sketch-fillet.js';

const TOLERANCE = 1e-7;
const near = (a, b, tolerance = TOLERANCE) => Math.abs(a - b) <= tolerance;
const nearPoint = (a, b, tolerance = TOLERANCE) =>
  near(a[0], b[0], tolerance) && near(a[1], b[1], tolerance);

const line = (id, start, end) => ({
  id,
  type: 'line',
  start: [...start],
  end: [...end],
  construction: false,
});

const outerLoop = (id, elementIds) => ({ id, role: 'outer', elements: [...elementIds] });

const baseSketch = (elements, loops) => ({
  version: 2,
  kind: 'profile',
  variables: [],
  dimensions: { height: '4' },
  elements,
  loops: loops ?? [],
});

test('previewSketchFillet liefert Ecke, Tangentenpunkte, Mittelpunkt und Bogenmitte fuer eine 90-Grad-Ecke', () => {
  const sketch = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [10, 0], [10, 10]),
  ]);

  const result = previewSketchFillet(sketch, 'l1', 'l2', 2);
  assert.equal(result.ok, true);
  assert.equal(result.radius, 2);
  assert.deepEqual(result.corner, [10, 0]);
  assert.deepEqual(result.trimA, [8, 0]);
  assert.deepEqual(result.trimB, [10, 2]);
  assert.deepEqual(result.center, [8, 2]);
  // Der Scheitelpunkt des Innenbogens liegt auf der Winkelhalbierenden, radiusweit vom Mittelpunkt entfernt.
  assert.ok(nearPoint(result.arcMid, [8 + Math.SQRT2, 2 - Math.SQRT2]));
  assert.ok(near(Math.hypot(result.center[0] - result.trimA[0], result.center[1] - result.trimA[1]), 2));
  assert.ok(near(Math.hypot(result.center[0] - result.trimB[0], result.center[1] - result.trimB[1]), 2));
  assert.ok(near(Math.hypot(result.center[0] - result.arcMid[0], result.center[1] - result.arcMid[1]), 2));

  // Die Skizze wird nicht veraendert.
  assert.deepEqual(sketch, {
    version: 2,
    kind: 'profile',
    variables: [],
    dimensions: { height: '4' },
    elements: [line('l1', [0, 0], [10, 0]), line('l2', [10, 0], [10, 10])],
    loops: [],
  });
});

test('applySketchFillet verrundet eine 90-Grad-Rechteckecke und aktualisiert die Kontur', () => {
  const sketch = baseSketch(
    [line('l1', [0, 0], [10, 0]), line('l2', [10, 0], [10, 10])],
    [outerLoop('loop', ['l1', 'l2'])],
  );
  const before = structuredClone(sketch);

  const result = applySketchFillet(sketch, 'l1', 'l2', 2);
  assert.notEqual(result, sketch);
  assert.deepEqual(sketch, before); // Original bleibt unveraendert

  const l1 = result.elements.find((e) => e.id === 'l1');
  const l2 = result.elements.find((e) => e.id === 'l2');
  const arc = result.elements.find((e) => e.id !== 'l1' && e.id !== 'l2');
  assert.deepEqual(l1, { id: 'l1', type: 'line', start: [0, 0], end: [8, 0], construction: false });
  assert.deepEqual(l2, { id: 'l2', type: 'line', start: [10, 2], end: [10, 10], construction: false });
  assert.equal(arc.type, 'arc');
  assert.ok(nearPoint(arc.start, [8, 0]));
  assert.ok(nearPoint(arc.end, [10, 2]));
  assert.ok(nearPoint(arc.through, [8 + Math.SQRT2, 2 - Math.SQRT2]));
  assert.equal(arc.construction, false);

  const center = [8, 2];
  assert.ok(near(Math.hypot(center[0] - arc.start[0], center[1] - arc.start[1]), 2));
  assert.ok(near(Math.hypot(center[0] - arc.end[0], center[1] - arc.end[1]), 2));
  assert.ok(near(Math.hypot(center[0] - arc.through[0], center[1] - arc.through[1]), 2));
  // Tangente an beide Kanten: Radius zum Tangentenpunkt steht senkrecht auf der Kante.
  assert.ok(near((arc.start[0] - center[0]) * -1 + (arc.start[1] - center[1]) * 0, 0));
  assert.ok(near((arc.end[0] - center[0]) * 0 + (arc.end[1] - center[1]) * 1, 0));

  assert.deepEqual(result.loops[0].elements, ['l1', arc.id, 'l2']);
});

test('spitze und stumpfe Winkel werden exakt verrundet', () => {
  const cases = [
    {
      name: 'spitzer Winkel (60 Grad)',
      a: line('a', [10, 0], [0, 0]),
      b: line('b', [0, 0], [2.5, 4.330127018922193]),
      radius: 2,
      expectedCenter: [3.4641016151377544, 2],
    },
    {
      name: 'stumpfer Winkel (120 Grad)',
      a: line('a', [10, 0], [0, 0]),
      b: line('b', [0, 0], [-2.5, 4.330127018922193]),
      radius: 2,
      expectedCenter: [1.1547005383792515, 2],
    },
  ];

  for (const c of cases) {
    const sketch = baseSketch([c.a, c.b], [outerLoop('loop', [c.a.id, c.b.id])]);
    const preview = previewSketchFillet(sketch, c.a.id, c.b.id, c.radius);
    assert.equal(preview.ok, true, c.name);
    assert.ok(nearPoint(preview.center, c.expectedCenter), c.name);
    assert.ok(
      near(Math.hypot(preview.center[0] - preview.trimA[0], preview.center[1] - preview.trimA[1]), c.radius),
      c.name,
    );
    assert.ok(
      near(Math.hypot(preview.center[0] - preview.trimB[0], preview.center[1] - preview.trimB[1]), c.radius),
      c.name,
    );
    assert.ok(
      near(Math.hypot(preview.center[0] - preview.arcMid[0], preview.center[1] - preview.arcMid[1]), c.radius),
      c.name,
    );
    // Der Bogen beruehrt beide Schenkel im Tangentenpunkt.
    const farA = nearPoint(c.a.end, preview.corner) ? c.a.start : c.a.end;
    const uA = [(farA[0] - preview.corner[0]), (farA[1] - preview.corner[1])];
    const uALen = Math.hypot(uA[0], uA[1]);
    assert.ok(
      near(
        ((preview.trimA[0] - preview.center[0]) * uA[0] + (preview.trimA[1] - preview.center[1]) * uA[1]) / uALen,
        0,
      ),
      c.name,
    );

    const result = applySketchFillet(sketch, c.a.id, c.b.id, c.radius);
    assert.equal(result.elements.length, 3);
    assert.equal(result.loops[0].elements.length, 3);
    assert.ok(result.loops[0].elements.includes(c.a.id));
    assert.ok(result.loops[0].elements.includes(c.b.id));
    assert.ok(result.loops[0].elements.includes(result.elements[2].id));
  }
});

test('weitere Kontur-Elemente erhalten bleiben', () => {
  const sketch = baseSketch(
    [
      line('l1', [0, 0], [10, 0]),
      line('l2', [10, 0], [10, 10]),
      line('l3', [10, 10], [0, 10]),
      line('l4', [0, 10], [0, 0]),
    ],
    [outerLoop('loop', ['l1', 'l2', 'l3', 'l4'])],
  );

  const result = applySketchFillet(sketch, 'l1', 'l2', 2);
  const l3 = result.elements.find((e) => e.id === 'l3');
  const l4 = result.elements.find((e) => e.id === 'l4');
  assert.deepEqual(l3, { id: 'l3', type: 'line', start: [10, 10], end: [0, 10], construction: false });
  assert.deepEqual(l4, { id: 'l4', type: 'line', start: [0, 10], end: [0, 0], construction: false });
  assert.deepEqual(result.loops[0].elements, ['l1', result.elements.find((e) => e.type === 'arc').id, 'l2', 'l3', 'l4']);
});

test('die Rueckwaerts-Kontur (B vor A in der Schleife) bleibt geschlossen', () => {
  const sketch = baseSketch(
    [line('l1', [10, 0], [20, 0]), line('l2', [0, 10], [10, 0])],
    [outerLoop('loop', ['l2', 'l1'])],
  );

  const result = applySketchFillet(sketch, 'l1', 'l2', 2);
  const arc = result.elements.find((e) => e.type === 'arc');
  const l1 = result.elements.find((e) => e.id === 'l1');
  const l2 = result.elements.find((e) => e.id === 'l2');
  assert.deepEqual(result.loops[0].elements, ['l2', arc.id, 'l1']);
  assert.ok(nearPoint(arc.end, l1.start));
  assert.ok(nearPoint(arc.start, l2.end));
});

test('parallele und kollineare Linien werden abgelehnt', () => {
  const parallel = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [0, 5], [10, 5]),
  ]);
  const collinear = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [5, 0], [15, 0]),
  ]);

  for (const sketch of [parallel, collinear]) {
    const preview = previewSketchFillet(sketch, 'l1', 'l2', 2);
    assert.equal(preview.ok, false);
    assert.equal(typeof preview.reason, 'string');
    assert.ok(preview.reason.length > 0);
    assert.throws(() => applySketchFillet(sketch, 'l1', 'l2', 2), Error);
  }
});

test('Radius <= 0 oder nicht endlich wird abgelehnt', () => {
  const sketch = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [10, 0], [10, 10]),
  ]);

  for (const radius of [0, -1, -0.5, NaN, Infinity]) {
    const preview = previewSketchFillet(sketch, 'l1', 'l2', radius);
    assert.equal(preview.ok, false, 'radius=' + radius);
    assert.throws(() => applySketchFillet(sketch, 'l1', 'l2', radius), Error, 'radius=' + radius);
  }
});

test('zu grosser Radius schrumpft einen Schenkel auf 0,0001 mm oder weniger und wird abgelehnt', () => {
  const sketch = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [10, 0], [10, 10]),
  ]);

  // Bei 90 Grad ist der Abschritt t gleich dem Radius. Ein Schenkel ist 10 mm lang.
  const tooLarge = previewSketchFillet(sketch, 'l1', 'l2', 9.9999);
  assert.equal(tooLarge.ok, false, 'Schenkel bleibt bei 0,0001 mm stehen');
  assert.ok(tooLarge.reason.includes('gross'));

  const exactlyZero = previewSketchFillet(sketch, 'l1', 'l2', 10);
  assert.equal(exactlyZero.ok, false, 'Schenkel wuerde negativ');

  const stillOk = previewSketchFillet(sketch, 'l1', 'l2', 9.9998);
  assert.equal(stillOk.ok, true, '0,0002 mm Rest sind erlaubt');
  assert.throws(() => applySketchFillet(sketch, 'l1', 'l2', 10), Error);
});

test('fehlende IDs und Nicht-Linien-Elemente werden abgelehnt', () => {
  const sketch = baseSketch([
    line('l1', [0, 0], [10, 0]),
    { id: 'c1', type: 'circle', center: [5, 5], diameter: '4', construction: false },
  ]);

  const missing = previewSketchFillet(sketch, 'l1', 'keine-id', 2);
  assert.equal(missing.ok, false);
  assert.equal(typeof missing.reason, 'string');

  const notALine = previewSketchFillet(sketch, 'l1', 'c1', 2);
  assert.equal(notALine.ok, false);
  assert.ok(notALine.reason.includes('line'));

  assert.throws(() => applySketchFillet(sketch, 'l1', 'keine-id', 2), Error);
  assert.throws(() => applySketchFillet(sketch, 'l1', 'c1', 2), Error);

  const sameId = previewSketchFillet(sketch, 'l1', 'l1', 2);
  assert.equal(sameId.ok, false);
  assert.throws(() => applySketchFillet(sketch, 'l1', 'l1', 2), Error);
});

test('applySketchFillet wirft einen klaren deutschen Fehler und veraendert nichts bei ungültigen Eingaben', () => {
  const sketch = baseSketch([
    line('l1', [0, 0], [10, 0]),
    line('l2', [10, 0], [10, 10]),
  ]);
  const before = structuredClone(sketch);

  let caught = null;
  try {
    applySketchFillet(sketch, 'l1', 'l2', 0);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error);
  assert.ok(typeof caught.message === 'string' && caught.message.length > 0);
  assert.deepEqual(sketch, before);
});
