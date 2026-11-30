import assert from 'node:assert/strict';
import test from 'node:test';
import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {cadSketchRecipe, resolveCadSketch} from '../../src/cad-sketch.js';
import {readTabletSketchFile} from '../src/tablet-sketch-import.js';

function circleDxf(unit) {
  const header = unit === undefined ? [] : [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, unit, 0, 'ENDSEC'];
  return [
    ...header, 0, 'SECTION', 2, 'ENTITIES', 0, 'CIRCLE', 8, '0', 10, 1, 20, 2, 40, 3,
    0, 'ENDSEC', 0, 'EOF',
  ].join('\n');
}

const section = (name, pairs) => [0, 'SECTION', 2, name, ...pairs, 0, 'ENDSEC'];
const circle = (x, y, radius, ...extra) => [0, 'CIRCLE', 10, x, 20, y, 40, radius, ...extra];
const line = (x1, y1, x2, y2) => [0, 'LINE', 10, x1, 20, y1, 11, x2, 21, y2];
const block = (name, x, y, ...entities) => [0, 'BLOCK', 2, name, 10, x, 20, y, ...entities.flat(), 0, 'ENDBLK'];
const insert = (name, x, y, ...extra) => [0, 'INSERT', 2, name, 10, x, 20, y, ...extra];

function dxfText(entities, sections = []) {
  return [
    ...section('HEADER', [9, '$INSUNITS', 70, 4]),
    ...sections.flat(), ...section('ENTITIES', entities.flat()), 0, 'EOF',
  ].join('\n');
}

function readDxf(entities, sections) {
  return readTabletSketchFile({name: 'Kontur.dxf', text: dxfText(entities, sections)});
}

test('DXF accepts CRLF with trailing blank lines', () => {
  const text = dxfText([circle(1, 2, 3)]).replaceAll('\n', '\r\n');
  const imported = readTabletSketchFile({name: 'Kreis.dxf', text: text + '\r\n\r\n \t\r\n'});
  assert.equal(imported.sketch.elements[0].diameter, 6);
});

test('DXF rejects actual records after EOF', () => {
  const text = dxfText([circle(1, 2, 3)]) + '\n999\nUnexpected record\n';
  assert.throws(() => readTabletSketchFile({name: 'Kreis.dxf', text}), /Daten nach dem DXF-Dateiende/);
});

test('DXF skips paper space, annotation and hidden layer geometry', () => {
  const tables = section('TABLES', [0, 'LAYER', 2, 'VERDECKT', 6, 'HIDDEN2']);
  const {sketch, notes} = readDxf([
    circle(50, 50, 2, 67, 1), circle(40, 40, 3, 410, 'Layout1'),
    circle(30, 30, 4, 8, 'verdeckt'), [0, 'TEXT'], [0, 'TEXT'], circle(1, 2, 5),
  ], [tables]);
  assert.deepEqual(sketch.elements, [{id: 'import-edge-1', type: 'circle', center: [1, 2], diameter: 10}]);
  assert.equal(notes, 'DXF: Ausgelassene Elemente: HIDDEN2, TEXT');
});

test('DXF joins and orients shuffled segments into a closed outer contour around a hole', () => {
  const {sketch} = readDxf([
    circle(10, 10, 2), line(0, 0, 20, 0), line(20, 20, 20, 0),
    line(0, 0, 0, 20), line(20, 20, 0, 20),
  ]);
  assert.deepEqual(sketch.loops.map(({role, elements}) => [role, elements.length]), [['hole', 1], ['outer', 4]]);
  assert.ok(Math.abs(resolveCadSketch(sketch).area - (400 - 4 * Math.PI)) < 1e-9);
});

test('DXF preserves an open sketch for editing without adding a closing segment', () => {
  const {sketch} = readDxf([line(0, 0, 12, 0), line(12, 0, 12, 8)]);
  assert.equal(sketch.elements.length, 2);
  assert.equal(sketch.loops.length, 1);
  assert.deepEqual(sketch.elements[0].end, sketch.elements[1].start);
  assert.deepEqual(new Set([sketch.elements[0].start.join(), sketch.elements[1].end.join()]), new Set(['0,0', '12,8']));
  assert.throws(() => resolveCadSketch(sketch), /Kontur ist offen/);
});

test('DXF with disjoint closed contours cannot become an extruded profile', () => {
  const {sketch} = readDxf([circle(0, 0, 10), circle(30, 0, 3)]);
  assert.equal(sketch.elements.length, 2);
  assert.throws(() => resolveCadSketch(sketch), /Innenöffnung.*Außenkontur/);
});

test('DXF keeps ARC across zero degrees as a short analytic arc', () => {
  const {sketch} = readDxf([[0, 'ARC', 10, 0, 20, 0, 40, 5, 50, 350, 51, 10]]);
  const [arc] = sketch.elements;
  assert.equal(arc.type, 'arc');
  assert.ok(Math.hypot(arc.through[0] - 5, arc.through[1]) < 1e-9);
  assert.ok(arc.start[1] * arc.end[1] < 0);
  assert.ok(arc.start[0] > 4.9 && arc.end[0] > 4.9);
});

test('DXF LWPOLYLINE keeps bulge direction and the closing edge', () => {
  const {sketch} = readDxf([[0, 'LWPOLYLINE', 90, 3, 70, 1, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0, 10, 5, 20, 10]]);
  assert.deepEqual(sketch.elements[0], {id: 'import-edge-1', type: 'arc', start: [0, 0], through: [5, -5], end: [10, 0]});
  assert.equal(sketch.elements.length, 3);
  assert.deepEqual(sketch.elements.at(-1).end, [0, 0]);
  assert.ok(resolveCadSketch(sketch).area > 50);
});

test('DXF rejects a mismatched LWPOLYLINE vertex count', () => {
  assert.throws(
    () => readDxf([[0, 'LWPOLYLINE', 90, 3, 10, 0, 20, 0, 10, 10, 20, 0]]),
    /Ungültige DXF-Polylinie/,
  );
});

test('DXF applies block base, reflected rotation and nested insert scale', () => {
  const blocks = section('BLOCKS', [
    ...block('INNER', 3, 4, circle(5, 4, 2)),
    ...block('OUTER', 1, 2, insert('inner', 1, 2, 41, -2, 42, 2, 50, 90)),
  ]);
  const {sketch} = readDxf([insert('outer', 20, 30, 41, 3, 42, 3)], [blocks]);
  assert.deepEqual(sketch.elements, [{id: 'import-edge-1', type: 'circle', center: [20, 18], diameter: 24}]);
});

test('DXF rejects a block insert with a Z offset', () => {
  const blocks = section('BLOCKS', block('KREIS', 0, 0, circle(0, 0, 3)));
  assert.throws(() => readDxf([insert('KREIS', 0, 0, 30, 4)], [blocks]), /außerhalb der XY-Ebene/);
});

test('DXF rejects unequal block scales and rectangular block arrays', () => {
  const blocks = section('BLOCKS', block('KREIS', 0, 0, circle(0, 0, 3)));
  for (const placement of [insert('KREIS', 0, 0, 41, 2, 42, 3), insert('KREIS', 0, 0, 70, 2)]) {
    assert.throws(() => readDxf([placement], [blocks]), /ungleicher XY-Skalierung oder Rechteckanordnung/);
  }
});

test('DXF rejects missing and recursive block definitions', () => {
  const blocks = section('BLOCKS', block('ZYKLUS', 0, 0, insert('ZYKLUS', 0, 0)));
  assert.throws(() => readDxf([insert('FEHLT', 0, 0)], [blocks]), /Blockdefinition fehlt/);
  assert.throws(() => readDxf([insert('ZYKLUS', 0, 0)], [blocks]), /zyklisch oder zu tief/);
});

test('DXF rejects degenerate and out-of-bounds geometry', () => {
  assert.throws(() => readDxf([line(1, 2, 1, 2)]), /besitzt keine Länge/);
  assert.throws(() => readDxf([circle(100001, 0, 3)]), /Koordinate außerhalb/);
  assert.throws(() => readDxf([circle(0, 0, 0)]), /Kreisdurchmesser außerhalb/);
});

test('DXF rejects unsupported 3D plane and unsupported model geometry', () => {
  assert.throws(() => readDxf([circle(0, 0, 3, 210, 1, 230, 0)]), /abweichenden 3D-Ebene/);
  assert.throws(() => readDxf([[0, 'SPLINE']]), /Nicht unterstütztes DXF-Element: SPLINE/);
});

test('DXF enforces independent element and contour limits', () => {
  const lines = Array.from({length: 129}, (_, x) => line(x, 0, x + 1, 0));
  const circles = Array.from({length: 65}, (_, x) => circle(x * 10, 0, 2));
  assert.equal(readDxf(lines.slice(0, 128)).sketch.elements.length, 128);
  assert.throws(() => readDxf(lines), /höchstens 128 Elemente/);
  assert.throws(() => readDxf(circles), /höchstens 64 Konturen/);
});

test('DXF sketch import keeps circles and converts declared units to millimetres', () => {
  const {name, sketch} = readTabletSketchFile({name: 'Kreis.DXF', text: '\uFEFF' + circleDxf(5)});
  assert.equal(name, 'Kreis');
  assert.deepEqual(sketch.elements[0], {id: 'import-edge-1', type: 'circle', center: [10, 20], diameter: 60});
  assert.equal(sketch.loops[0].role, 'outer');
});

test('DXF without units waits for a choice and uses the selected scale', () => {
  const {withUnit, sketch} = readTabletSketchFile({name: 'Kreis.dxf', text: circleDxf()});
  assert.equal(sketch, undefined);
  assert.throws(() => withUnit(0), /Längeneinheit/);
  assert.ok(Math.abs(withUnit(25.4).sketch.elements[0].diameter - 152.4) < 1e-9);
});

test('OCAD sketch ignores the Windows workspace while preserving validated sketch data', () => {
  const base = createCadProject();
  const sketch = {
    version: 1, kind: 'circle', dimensions: {diameter: '8', height: '3'}, variables: [],
  };
  const project = createCadProject({attachedSketch: {name: 'Bohrprofil', sketch, workplane: base.workplane}});
  const text = JSON.stringify({...JSON.parse(serializeCadProject(project)), workspace: {layout: {windowsOnly: true}}});
  const imported = readTabletSketchFile({name: 'Bohrprofil.ocad', text});
  assert.equal(imported.name, 'Bohrprofil');
  assert.deepEqual(imported.sketch, project.attachedSketch.sketch);
});

function nativeSketchNode(id = 'sketch') {
  const sketch = {
    version: 1, kind: 'rectangle', dimensions: {width: 'Breite', depth: 'Breite/2', height: '3'},
    variables: [{name: 'Breite', value: '12'}],
  };
  return {
    id, name: 'Maßprofil', kind: 'cad', source: 'native', solid: true,
    recipe: cadSketchRecipe(sketch), transform: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 12, -4, 7, 1],
    // The sketch importer validates the recipe without opening the cached solid.
    brep: {format: 'OpenCascade-BRep', data: 'SketchImportFixtureBRep', triangulation: false},
    stats: {bounds: {min: [9, -10, 7], max: [15, 2, 10]}, volume: 216, solids: 1},
  };
}

test('OCAD native sketch keeps its name, formula and translated rotated frame', () => {
  const node = nativeSketchNode();
  const text = '\uFEFF' + serializeCadProject(createCadProject({nodes: [node]}));
  const imported = readTabletSketchFile({name: 'Anderer Dateiname.OCAD', text});
  assert.equal(imported.name, node.name);
  assert.deepEqual(imported.frame, node.transform);
  assert.deepEqual(imported.sketch.variables, [{name: 'Breite', value: '12'}]);
  assert.equal(imported.sketch.dimensions.depth, 'Breite/2');
  assert.deepEqual(resolveCadSketch(imported.sketch).size, [12, 6, 3]);
});

test('OCAD sketch import rejects multiple native sketches and non-sketch native bodies', () => {
  const node = nativeSketchNode();
  const box = {...node, recipe: {type: 'box', size: [12, 6, 3]}};
  for (const nodes of [[node, nativeSketchNode('second')], [box]]) {
    const text = serializeCadProject(createCadProject({nodes}));
    assert.throws(() => readTabletSketchFile({name: 'Körper.ocad', text}), /genau einem nativen Skizzenkörper/);
  }
});

test('OCAD rejects a stored native sketch whose physical size contradicts its formulas', () => {
  const node = nativeSketchNode();
  const document = JSON.parse(serializeCadProject(createCadProject({nodes: [node]})));
  document.nodes[0].recipe.size[0] = 13;
  const text = JSON.stringify(document);
  assert.throws(() => readTabletSketchFile({name: 'Maßprofil.ocad', text}), /Skizzengröße widerspricht/);
});

test('foreign or malformed files fail before a sketch is returned', () => {
  assert.throws(() => readTabletSketchFile({name: 'Bild.png', text: '{}'}), /OCAD, SVG oder DXF/);
  assert.throws(() => readTabletSketchFile({name: 'Kreis.dxf', text: 'invalid'}), /DXF/);
  assert.throws(() => readTabletSketchFile({name: 'Leer.ocad', text: serializeCadProject(createCadProject())}), /genau einem/);
});
