import assert from 'node:assert/strict';
import test from 'node:test';
import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {readTabletSketchFile} from '../src/tablet-sketch-import.js';

function circleDxf(unit) {
  const header = unit === undefined ? [] : [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, unit, 0, 'ENDSEC'];
  return [
    ...header, 0, 'SECTION', 2, 'ENTITIES', 0, 'CIRCLE', 8, '0', 10, 1, 20, 2, 40, 3,
    0, 'ENDSEC', 0, 'EOF',
  ].join('\n');
}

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

test('foreign or malformed files fail before a sketch is returned', () => {
  assert.throws(() => readTabletSketchFile({name: 'Bild.png', text: '{}'}), /OCAD, SVG oder DXF/);
  assert.throws(() => readTabletSketchFile({name: 'Kreis.dxf', text: 'invalid'}), /DXF/);
  assert.throws(() => readTabletSketchFile({name: 'Leer.ocad', text: serializeCadProject(createCadProject())}), /genau einem/);
});
