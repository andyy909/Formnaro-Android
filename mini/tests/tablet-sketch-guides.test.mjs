import assert from 'node:assert/strict';
import test from 'node:test';
import { tabletPenAngleGuide } from '../src/tablet-sketch-guides.js';

function near(actual, expected, epsilon = 1e-6) {
  assert.ok(
    Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) <= epsilon,
    `erwartet ~[${expected[0]}, ${expected[1]}], erhalten ~[${actual[0]}, ${actual[1]}]`,
  );
}

test('Lotfang: senkrechter Zug auf horizontale Linie snappt exakt', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [50, 60],
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
  assert.equal(result.label, 'Senkrecht');
  near(result.point, [50, 60]);
  near(result.reference, [50, 0]);
});

test('Lotfang: Endpunkt wird auf die Senkrechte durch den Startpunkt projiziert', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [51, 59], // ca. 89°, innerhalb der 5° Toleranz zur Senkrechten
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
  near(result.point, [50, 59]);
  near(result.reference, [50, 0]);
  const neu = Math.hypot(result.point[0] - 50, result.point[1] - 0);
  const alt = Math.hypot(51 - 50, 59 - 0);
  assert.ok(Math.abs(neu - alt) / alt < 1e-3, 'Länge bleibt annähernd erhalten');
});

test('Lotfang: Startpunkt darf in attachTolerance neben der Linie liegen', () => {
  const result = tabletPenAngleGuide({
    start: [50, 1.4],
    end: [50, 60],
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
  near(result.point, [50, 60]);
});

test('Lotfang: außerhalb von attachTolerance gibt keinen Treffer', () => {
  const result = tabletPenAngleGuide({
    start: [50, 2.0],
    end: [50, 60],
    lines: [{ start: [0, 0], end: [100, 0] }],
    attachTolerance: 1.5,
  });
  assert.equal(result, null);
});

test('Lotfang: Richtung exakt auf der 5°-Grenze wird noch erkannt', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [50 + 60 * Math.cos((85 * Math.PI) / 180), 60 * Math.sin((85 * Math.PI) / 180)], // 85°, also 5° ab von 90°
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
});

test('Lotfang: Richtung knapp außerhalb von ±5° wird verworfen', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [50 + 60 * Math.cos((84.9 * Math.PI) / 180), 60 * Math.sin((84.9 * Math.PI) / 180)], // 5.1° ab von 90°
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result, null);
});

test('Lotfang: parallele Richtung wird nicht als Senkrecht behandelt', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [110, 0],
    lines: [{ start: [0, 0], end: [100, 0] }],
  });
  assert.equal(result, null);
});

test('Tangential: exakter Tangenten-Treffer an einem Kreis', () => {
  const result = tabletPenAngleGuide({
    start: [150, 100],
    end: [150, 140],
    circles: [{ center: [100, 100], radius: 50 }],
  });
  assert.equal(result.kind, 'tangent');
  assert.equal(result.label, 'Tangential');
  near(result.point, [150, 140]);
  near(result.reference, [150, 100]);
});

test('Tangential: Endpunkt wird auf die Tangente durch den Anlegepunkt projiziert', () => {
  const result = tabletPenAngleGuide({
    start: [150, 100],
    end: [152, 135], // ca. 86,7°, innerhalb von 5° zur Vertikalen (Tangente am rechten Kreisrand)
    circles: [{ center: [100, 100], radius: 50 }],
  });
  assert.equal(result.kind, 'tangent');
  near(result.point, [150, 135]);
  near(result.reference, [150, 100]);
  const neu = Math.hypot(result.point[0] - 150, result.point[1] - 100);
  const alt = Math.hypot(152 - 150, 135 - 100);
  assert.ok(Math.abs(neu - alt) / alt < 1e-2, 'Länge bleibt annähernd erhalten');
});

test('Tangential: auch der Endpunkt darf am Umfang kleben', () => {
  const result = tabletPenAngleGuide({
    start: [148, 60],
    end: [150, 100],
    circles: [{ center: [100, 100], radius: 50 }],
  });
  assert.equal(result.kind, 'tangent');
  near(result.point, [150, 100]);
  near(result.reference, [150, 100]);
});

test('Tangential: Bogen ohne eigenen Mittelpunkt wird aus drei Punkten ermittelt', () => {
  const result = tabletPenAngleGuide({
    start: [150, 100],
    end: [150, 140],
    arcs: [{ start: [150, 100], mid: [100, 150], end: [50, 100] }],
  });
  assert.equal(result.kind, 'tangent');
  near(result.point, [150, 140]);
});

test('Tangential: radialer Weg ist nicht tangential', () => {
  const result = tabletPenAngleGuide({
    start: [150, 100],
    end: [200, 100],
    circles: [{ center: [100, 100], radius: 50 }],
  });
  assert.equal(result, null);
});

test('Tangential: außerhalb von attachTolerance am Umfang gibt keinen Treffer', () => {
  const result = tabletPenAngleGuide({
    start: [152, 100],
    end: [152, 140],
    circles: [{ center: [100, 100], radius: 50 }],
    attachTolerance: 1.0,
  });
  assert.equal(result, null);
});

test('45°-Hinweis: alle vier Diagonalen werden erkannt', () => {
  const cases = [
    [60, 60],   //  45°
    [-60, 60],  // 135°
    [60, -60],  // -45°
    [-60, -60], // -135°
  ];
  for (const [ex, ey] of cases) {
    const result = tabletPenAngleGuide({ start: [0, 0], end: [ex, ey] });
    assert.equal(result.kind, 'angle45', `Diagonale [${ex}, ${ey}]`);
    assert.equal(result.label, '45°');
    near(result.point, [ex, ey]);
  }
});

test('45°-Hinweis: Endpunkt wird auf die Diagonale durch den Startpunkt projiziert', () => {
  const result = tabletPenAngleGuide({ start: [0, 0], end: [58, 62] }); // ca. 46,8°, innerhalb von 5° zu 45°
  assert.equal(result.kind, 'angle45');
  near(result.point, [60, 60]);
  const neu = Math.hypot(result.point[0], result.point[1]);
  const alt = Math.hypot(58, 62);
  assert.ok(Math.abs(neu - alt) / alt < 1e-3, 'Länge bleibt annähernd erhalten');
});

test('45°-Hinweis: Richtung exakt auf der 5°-Grenze wird noch erkannt', () => {
  const result = tabletPenAngleGuide({
    start: [0, 0],
    end: [60 * Math.cos((44.9 * Math.PI) / 180), 60 * Math.sin((44.9 * Math.PI) / 180)], // 0,1° ab von 45°
  });
  assert.equal(result.kind, 'angle45');
});

test('45°-Hinweis: Richtung knapp außerhalb von ±5° wird verworfen', () => {
  const result = tabletPenAngleGuide({
    start: [0, 0],
    end: [60 * Math.cos((50.1 * Math.PI) / 180), 60 * Math.sin((50.1 * Math.PI) / 180)], // 5,1° ab von 45°
  });
  assert.equal(result, null);
});

test('45°-Hinweis: enable45: false deaktiviert den Hinweis', () => {
  const result = tabletPenAngleGuide({ start: [0, 0], end: [60, 60], enable45: false });
  assert.equal(result, null);
});

test('45°-Hinweis: enable45 nicht gesetzt ist aktiv (Standard)', () => {
  const result = tabletPenAngleGuide({ start: [0, 0], end: [60, 60] });
  assert.equal(result.kind, 'angle45');
});

test('Priorität: Lotfang vor Tangential', () => {
  // Startpunkt liegt sowohl auf der waagerechten Linie als auch auf dem Kreisumfang;
  // ein senkrechter Zug erfüllt Lotfang und Tangential zugleich.
  const result = tabletPenAngleGuide({
    start: [0, 0],
    end: [0, 60],
    lines: [{ start: [0, 0], end: [100, 0] }],
    circles: [{ center: [50, 0], radius: 50 }],
  });
  assert.equal(result.kind, 'perpendicular');
  assert.equal(result.label, 'Senkrecht');
});

test('Priorität: Tangential vor 45°', () => {
  // Anlegepunkt am Kreisumfang, Zug exakt tangential und exakt auf der 135°-Diagonale.
  const r = 50;
  const c = Math.SQRT2 / 2;
  const start = [100 + r * c, 100 + r * c]; // [135, 135] relativ zum Kreis [100, 100]
  const end = [start[0] + 60 * Math.cos((135 * Math.PI) / 180), start[1] + 60 * Math.sin((135 * Math.PI) / 180)];
  const result = tabletPenAngleGuide({
    start,
    end,
    circles: [{ center: [100, 100], radius: r }],
  });
  assert.equal(result.kind, 'tangent');
  assert.equal(result.label, 'Tangential');
});

test('Priorität: Lotfang vor 45°', () => {
  // Linie mit 135°-Richtung hat die Senkrechte bei 45°; Zug auf der Diagonale erfüllt beides.
  const result = tabletPenAngleGuide({
    start: [50, 50],
    end: [92, 92],
    lines: [{ start: [0, 100], end: [100, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
  assert.equal(result.label, 'Senkrecht');
});

test('ohne Treffer wird null zurückgegeben', () => {
  const result = tabletPenAngleGuide({
    start: [10, 10],
    end: [37, 8],
    lines: [{ start: [0, 0], end: [100, 0] }],
    circles: [{ center: [100, 100], radius: 50 }],
  });
  assert.equal(result, null);
});

test('Ungültige Eingaben liefern null', () => {
  assert.equal(tabletPenAngleGuide({ start: [NaN, 0], end: [10, 10] }), null);
  assert.equal(tabletPenAngleGuide({ start: [0, 0], end: [10, 'x'] }), null);
  assert.equal(tabletPenAngleGuide({ start: [0, 0], end: [0, 0] }), null); // Null-Länge
  assert.equal(tabletPenAngleGuide({ start: undefined, end: [10, 10] }), null);
  assert.equal(tabletPenAngleGuide({ start: [0, 0], end: [Infinity, 0] }), null);
  assert.equal(tabletPenAngleGuide({ start: [0, 0], end: [10, 10], toleranceDeg: NaN }), null);
  assert.equal(tabletPenAngleGuide({ start: [0, 0], end: [10, 10], attachTolerance: -1 }), null);
  assert.equal(tabletPenAngleGuide(), null);
  assert.equal(tabletPenAngleGuide(undefined), null);
});

test('Defekte Referenzeinträge werfen nicht um und werden übersprungen', () => {
  const result = tabletPenAngleGuide({
    start: [50, 0],
    end: [50, 60],
    lines: [{ start: [NaN, 0], end: [100, 0] }, { start: [0, 0], end: [100, 0] }],
    circles: [{ center: [100, 100], radius: -5 }],
    arcs: [{ start: [0, 0], mid: [0, 0], end: [0, 0] }],
  });
  assert.equal(result.kind, 'perpendicular');
  assert.equal(result.label, 'Senkrecht');
});
