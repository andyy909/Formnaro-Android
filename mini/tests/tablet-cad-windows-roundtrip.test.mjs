import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import { createCadProject, parseCadProject, serializeCadProject } from '../../src/cad-project.js';
import { addCadDrawingDetailView, cadDrawingBalloon, cadDrawingDetailProjection, cadDrawingProjectionOptions, cadDrawingSourceSignatures, cadDrawingViewFrame, createCadDrawingSheet, updateCadDrawingProjection } from '../../src/cad-drawing-data.js';
import {createCadDrawingNative} from '../../src/cad-drawing-native.js';
import {loadCadKernel} from '../../src/cad-kernel-loader.js';
import {createCadService} from '../../src/cad-service.js';
import {importCadStepAssembly} from '../../src/cad-step-io.js';
import { createTabletCadProjectFiles } from '../src/tablet-cad-project.js';
import {CAD_QUALITY_DEFAULTS} from '../../src/cad-quality.js';
import {defaultLayout} from '../../src/layout-preferences.js';
import {tabletCadDrawing} from '../src/tablet-cad-drawing.js';

// The format 35–38 tests use an opaque BRep placeholder.
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function windowsBody(extra = {}) {
  return {
    id: 'body',
    kind: 'cad',
    name: 'Windows-Körper',
    transform: [...IDENTITY],
    solid: true,
    source: 'step',
    brep: { format: 'OpenCascade-BRep', data: 'WindowsFixtureBRep', triangulation: false },
    stats: { bounds: { min: [0, 0, 0], max: [20, 12, 6] }, volume: 1440, solids: 1 },
    ...extra,
  };
}

function windowsSheet() {
  const sheet = createCadDrawingSheet({ sourceIds: ['body'], scale: 1 });
  const sourceSignatures = [{ id: 'body', signature: 'a'.repeat(64) }];
  sheet.views = [{
    id: 'front', kind: 'front', sourceIds: ['body'], position: [50, 50],
    projection: {
      kind: 'cad-drawing-projection', view: 'front', frame: cadDrawingViewFrame('front'), sourceSignatures,
      curves: [{ id: 'hole', kind: 'circle', hidden: false, center: [5, 5], radius: 3 }],
      bounds: { min: [2, 2], max: [8, 8] }, tolerance: 1e-7, approximation: 'exact-native-curves',
    },
  }];
  sheet.annotations = [{
    id: 'center', kind: 'centermark', viewId: 'front', curveIds: ['hole'], sourceSignatures, position: [55, 45],
  }];
  return sheet;
}

function projectsByVersion() {
  const sheet = windowsSheet();
  const detail = addCadDrawingDetailView(sheet, 'front', { center: [5, 5], radius: 6 }, { scale: 2 });
  const repair = {
    version: 1, id: 'a'.repeat(64), origin_sha256: 'b'.repeat(64), result_sha256: 'c'.repeat(64),
    budget_mm: 0.15, samples: 6000, accepted: true,
  };
  return [
    [35, { nodes: [windowsBody({ metadata: { partProperties: { version: 1, partNumber: 'PL-35' } } })] }],
    [36, { nodes: [windowsBody({ definitionId: 'plate' })], componentDefinitions: { version: 1, definitions: [{ id: 'plate', name: 'Platte' }] } }],
    [37, { nodes: [windowsBody()], drawings: { version: 1, sheets: [sheet] } }],
    [38, { nodes: [windowsBody()], drawings: { version: 1, sheets: [detail] } }],
    [38, { nodes: [windowsBody({ metadata: { meshRepair: repair } })] }],
  ];
}

function ocadFiles(text) {
  const saved = [];
  const files = createTabletCadProjectFiles({
    bridge: {
      openCadProject: async () => ({ ok: true, name: 'Windows.ocad', text }),
      saveCadProject: async (name, value) => {
        saved.push({ name, text: value });
        return { ok: true };
      },
    },
  });
  return { files, saved };
}

function fnpackFiles(packed) {
  let blocks = [];
  const released = [];
  const bridge = {
    fnpackBegin: async () => ({ ok: true, sourceId: 'test' }),
    fnpackAppend: async (_, offset, bytes) => {
      assert.equal(offset, blocks.reduce((size, block) => size + block.length, 0));
      blocks.push(Buffer.from(bytes));
      return { ok: true };
    },
    saveCadFnpack: async () => {
      packed = Buffer.concat(blocks);
      return { ok: true };
    },
    fnpackRead: async (_, offset, size) => packed.subarray(offset, offset + size),
    fnpackRelease: async sourceId => {
      released.push(sourceId);
      blocks = [];
    },
  };
  return {
    files: createTabletCadProjectFiles({ bridge }),
    packed: () => packed,
    released,
    result: () => ({ ok: true, format: 'fnpack', name: 'Windows.fnpack', sourceId: 'test', size: packed.length }),
  };
}

test('Tablet opens Windows FNPACK using a local fallback for an incompatible layout', async () => {
  const original = createCadProject({
    nodes: [windowsBody()],
    workspace: {
      version:1, view:{projection:'perspective',position:[10,20,30],target:[0,0,0],up:[0,0,1],zoom:1},
      selection:[],mode:'translate',snap:1,quality:CAD_QUALITY_DEFAULTS,layout:defaultLayout(),
    },
  });
  const source = fnpackFiles();
  await source.files.saveCopy({name:'Windows.fnpack',text:serializeCadProject(original)});
  const packed = source.packed(), end = 64 + packed.readUInt32LE(12);
  const format = JSON.parse(packed.subarray(64,end));
  format.project.workspace.layout.grid = {};
  const index = Buffer.from(JSON.stringify(format));
  const header = Buffer.from(packed.subarray(0,64));
  header.writeUInt32LE(index.length,12);
  createHash('sha256').update(index).digest().copy(header,16);
  const tablet = fnpackFiles(Buffer.concat([header,index,packed.subarray(end)]));
  const opened = await tablet.files.open(tablet.result());
  assert.deepEqual(opened.project.nodes,original.nodes);
  assert.deepEqual(opened.project.workspace.view,original.workspace.view);
  assert.deepEqual(opened.project.workspace.layout,defaultLayout());
  assert.equal(format.project.workspace.layout.grid !== undefined,true);
});

function storedIndexProject(packed) {
  const length = packed.readUInt32LE(12);
  return JSON.parse(packed.subarray(64, 64 + length).toString('utf8')).project;
}

test('Windows formats 35–38 survive two OCAD and FNPACK read/write generations', async () => {
  for (const [version, fields] of projectsByVersion()) {
    const text = serializeCadProject(createCadProject(fields));

    const ocad = ocadFiles(text);
    const firstOcad = await ocad.files.open();
    assert.equal(firstOcad.version, version);
    assert.ok(firstOcad.project);
    assert.equal(serializeCadProject(firstOcad.project), text);
    assert.equal(await ocad.files.saveCopy(), true);
    assert.deepEqual(ocad.saved, [{ name: 'Windows.ocad', text }]);

    const fnpack = fnpackFiles();
    assert.equal(await fnpack.files.saveCopy({ name: 'Windows.fnpack', text }), true);
    const firstPack = fnpack.result();
    const first = await fnpack.files.open(firstPack);
    assert.equal(first.version, version);
    assert.deepEqual(first.project, firstOcad.project);
    assert.equal(storedIndexProject(fnpack.packed()).version, version);

    assert.equal(await fnpack.files.saveCopy(), true);
    const secondPacked = fnpack.packed();
    assert.ok(secondPacked.length > 64);
    const second = await fnpack.files.open({ ...fnpack.result(), size: secondPacked.length });
    assert.equal(second.version, version);
    assert.deepEqual(second.project, firstOcad.project);
    assert.equal(serializeCadProject(second.project), text);
    assert.equal(storedIndexProject(secondPacked).version, version);
  }
});


const fixture = name => readFile(new URL('fixtures/windows-format-39-40/' + name, import.meta.url));

for (const [version, basename] of [[39, 'focused-parts'], [40, 'Montage-und-Explosion']]) {
  test('Accepted Windows format ' + version + ' survives two tablet generations of each file type', async () => {
    const originalOcad = await fixture(basename + '.ocad');
    const originalPack = await fixture(basename + '.fnpack');
    const originalProject = JSON.parse(originalOcad);
    const ocadText = originalOcad.toString('utf8');
    const ocad = ocadFiles(ocadText);
    const fnpack = fnpackFiles(originalPack);

    const firstOcad = await ocad.files.open();
    const firstPack = await fnpack.files.open(fnpack.result());
    assert.equal(firstOcad.version, version);
    assert.equal(firstPack.version, version);
    assert.deepEqual(firstOcad.project.drawings, originalProject.drawings);
    assert.deepEqual(firstPack.project, firstOcad.project);

    for (let generation = 0; generation < 2; generation++) {
      assert.equal(await ocad.files.saveCopy(), true);
      const stored = ocad.saved.at(-1);
      assert.deepEqual(Buffer.from(stored.text, 'utf8'), originalOcad);
      const reopenedOcad = await ocad.files.open({ ok: true, ...stored });
      assert.deepEqual(reopenedOcad.project, firstOcad.project);

      assert.equal(await fnpack.files.saveCopy(), true);
      const indexed = storedIndexProject(fnpack.packed());
      assert.equal(indexed.version, version);
      assert.deepEqual(indexed.drawings, originalProject.drawings);
      const reopenedPack = await fnpack.files.open(fnpack.result());
      assert.deepEqual(reopenedPack.project, firstOcad.project);
      assert.deepEqual(reopenedPack.project.nodes.map(node => node.transform), originalProject.nodes.map(node => node.transform));
    }

    const sheet = firstPack.project.drawings.sheets[0];
    const svg = tabletCadDrawing({sheet});
    if (version === 39) {
      assert.equal(sheet.partsList.rows[0].position, 1);
      assert.match(svg, /Stückliste/);
      assert.match(svg, /DEMO-1/);
    } else {
      const [assembly, exploded] = sheet.views;
      assert.equal(exploded.assemblyViewId, assembly.id);
      assert.deepEqual(exploded.sourceIds, assembly.sourceIds);
      assert.deepEqual(exploded.explosion, exploded.projection.explosion);
      assert.equal(exploded.explosion.distance, 20);
      assert.match(svg, /Explosionsansicht/);
      assert.deepEqual(firstPack.project.nodes.map(node => node.transform.slice(12, 15)), [[-30, 4, 12], [31, -2, 16]]);
    }

    const underdeclared = {...originalProject, version: version - 1};
    assert.throws(() => parseCadProject(underdeclared), new RegExp('Projektformat ' + version));
  });
}

test('Format 39 keeps an inactive position across a tablet package copy and omits it from SVG', async () => {
  const project = JSON.parse(await fixture('focused-parts.ocad'));
  const list = project.drawings.sheets[0].partsList;
  // The accepted binary pair includes the active rows. A separate variant
  // exercises the optional reservation field in the accepted B05 schema.
  const reservation = {
    position: 42,
    identityKey: JSON.stringify(['standalone', 'removed-table-part']),
    instanceIds: ['removed-table-part'],
  };
  list.retainedPositions = [reservation];
  const text = JSON.stringify(project);
  const ocad = ocadFiles(text);
  const fnpack = fnpackFiles();

  const opened = await ocad.files.open();
  const sheet = opened.project.drawings.sheets[0];
  assert.deepEqual(sheet.partsList.retainedPositions, [reservation]);
  assert.equal(await fnpack.files.saveCopy({name: 'Windows.fnpack', text: serializeCadProject(opened.project)}), true);
  const reopened = (await fnpack.files.open(fnpack.result())).project.drawings.sheets[0];
  assert.deepEqual(reopened, sheet);
  const withoutReservation = {...sheet, partsList: {...sheet.partsList}};
  delete withoutReservation.partsList.retainedPositions;
  assert.equal(tabletCadDrawing({sheet}), tabletCadDrawing({sheet: withoutReservation}));
});

test('Unknown format 42 can be copied verbatim as OCAD and a package is explicitly rejected', async () => {
  const text = '\uFEFF' + JSON.stringify({format: 'OfflineCAD', version: 42, nodes: []}) + '\r\n';
  const ocad = ocadFiles(text);
  const original = await ocad.files.open();
  assert.equal(original.project, null);
  assert.equal(await ocad.files.saveCopy(), true);
  assert.deepEqual(ocad.saved, [{name: 'Windows.ocad', text}]);

  const packed = await fixture('Montage-und-Explosion.fnpack');
  const indexLength = packed.readUInt32LE(12);
  const index = JSON.parse(packed.subarray(64, 64 + indexLength));
  index.project.version = 42;
  const encoded = Buffer.from(JSON.stringify(index));
  const header = Buffer.from(packed.subarray(0, 64));
  header.writeUInt32LE(encoded.length, 12);
  createHash('sha256').update(encoded).digest().copy(header, 16);
  const futurePack = fnpackFiles(Buffer.concat([header, encoded, packed.subarray(64 + indexLength)]));
  const previous = await futurePack.files.open({ok: true, name: 'Windows.ocad', text});
  await assert.rejects(futurePack.files.open(futurePack.result()), /Projektformat 42 .* nicht unterstützt/);
  assert.equal(futurePack.files.current, previous);
  assert.deepEqual(futurePack.released, ['test']);
});


test('Tablet reprojects the saved explosion while STEP stays in assembly placement', async () => {
  const pack = fnpackFiles(await fixture('Montage-und-Explosion.fnpack'));
  const {project} = await pack.files.open(pack.result());
  const original = structuredClone(project);
  const oc = await loadCadKernel({print() {}, printErr() {}});
  const service = createCadService({oc});

  try {
    const projectDrawing = createCadDrawingNative({oc, service});
    for (const view of project.drawings.sheets[0].views) {
      assert.deepEqual(projectDrawing(project, cadDrawingProjectionOptions(view)), view.projection);
    }
    assert.deepEqual(project, original);

    const leaves = nodes => nodes.flatMap(node => node.children?.length ? leaves(node.children) : node);
    const assembly = importCadStepAssembly(oc, service.exportStep(project));
    const parts = leaves(assembly).sort((a, b) => a.stats.bounds.min[0] - b.stats.bounds.min[0]);
    assert.equal(parts.length, 2);
    for (const [index, {stats}] of parts.entries()) {
      assert.ok(Math.abs(stats.volume - [1680, 192][index]) < 1e-6);
      const center = stats.bounds.min.map((minimum, axis) => (minimum + stats.bounds.max[axis]) / 2);
      const expected = project.nodes[index].transform.slice(12, 15);
      center.forEach((coordinate, axis) => assert.ok(Math.abs(coordinate - expected[axis]) < 1e-6));
    }
  } finally {
    service.dispose();
  }
});

test('Windows detail refresh on tablet clips a flange arc to its off-axis aperture', () => {
  const projection = {
    kind: 'cad-drawing-projection', view: 'top', frame: IDENTITY,
    curves: [
      { id: 'flange', kind: 'circle', hidden: false, center: [0, 0], radius: 40 },
      { id: 'tangent', kind: 'circle', hidden: false, center: [18, 12], radius: 3 },
      { id: 'bore', kind: 'circle', hidden: false, center: [31, 12], radius: 3 },
    ],
    bounds: { min: [-40, -40], max: [40, 40] },
    sourceSignatures: [{ id: 'body', signature: '0'.repeat(64) }],
    tolerance: 0.01,
    approximation: 'exact-native-curves',
  };
  const { curves } = cadDrawingDetailProjection(projection, { sourceViewId: 'top', center: [31, 12], radius: 10 });
  assert.deepEqual(curves.map(({ kind, radius }) => [kind, radius]), [['arc', 40], ['circle', 3]]);
  const arc = curves[0];
  for (const angle of [arc.startAngle, arc.endAngle]) {
    const distance = Math.hypot(arc.center[0] + 40 * Math.cos(angle), arc.center[1] + 40 * Math.sin(angle));
    assert.ok(Math.abs(distance - 10) < 1e-8);
  }
});


const balloonFixture = extension => readFile(new URL(
  'fixtures/windows-format-41/B06-Montageblatt.' + extension, import.meta.url,
));

function balloonNumbers(project) {
  const sheet = project.drawings.sheets[0];
  const sourceSignatures = cadDrawingSourceSignatures(project);
  return sheet.annotations.map(annotation => cadDrawingBalloon(sheet, annotation, {sourceSignatures}).row.position);
}

for (const stale of [false, true]) {
  test('Windows format 41 keeps ' + (stale ? 'stale' : 'current') + ' balloon data across two tablet file generations', async () => {
    const originalOcad = (await balloonFixture('ocad')).toString('utf8');
    const accepted = parseCadProject(originalOcad);
    assert.throws(() => parseCadProject({...accepted, version: 40}), /Positionsballons .* Projektformat 41/);
    const removedId = accepted.drawings.sheets[0].annotations[0].instanceId;
    const candidate = stale ? {...accepted, nodes:accepted.nodes.filter(node => node.id !== removedId)} : accepted;
    const text = stale ? serializeCadProject(candidate) : originalOcad;
    const ocad = ocadFiles(text);
    const fnpack = fnpackFiles(await balloonFixture('fnpack'));
    if (stale) assert.equal(await fnpack.files.saveCopy({name:'Windows.fnpack',text}), true);

    await ocad.files.open();
    await fnpack.files.open(fnpack.result());
    for (let generation = 0; generation < 2; generation++) {
      assert.equal(await ocad.files.saveCopy(), true);
      const file = ocad.saved.at(-1);
      assert.equal(file.text, text);
      const reopenedOcad = await ocad.files.open({ok:true,...file});

      assert.equal(await fnpack.files.saveCopy(), true);
      const indexed = storedIndexProject(fnpack.packed());
      assert.equal(indexed.version, 41);
      assert.deepEqual(indexed.drawings, accepted.drawings);
      const reopenedPack = await fnpack.files.open(fnpack.result());
      assert.deepEqual(reopenedOcad.project, candidate);
      assert.deepEqual(reopenedPack.project, candidate);
      const sheet = reopenedPack.project.drawings.sheets[0];
      const sourceSignatures = cadDrawingSourceSignatures(reopenedPack.project);
      if (stale) {
        assert.match(tabletCadDrawing({sheet,sourceSignatures}), /Positionsballon: Bezug verloren/);
        assert.throws(() => tabletCadDrawing({sheet,sourceSignatures},{forExport:true}),
          {code:'CAD_DRAWING_UPDATE_REQUIRED'});
      } else {
        assert.deepEqual(balloonNumbers(reopenedPack.project), [1,1,2]);
        assert.deepEqual(sheet.partsList.rows.map(row => [row.position,row.partNumber,row.quantity]),
          [[1,'M8-L18',2],[2,'M8-L22',1]]);
        assert.match(tabletCadDrawing({sheet,sourceSignatures},{forExport:true}), /M8-L22/);
      }
    }
  });
}

test('Native tablet reprojection keeps the accepted STEP screw edge anchors', async () => {
  const project = parseCadProject((await balloonFixture('ocad')).toString('utf8'));
  const sourceSignatures = cadDrawingSourceSignatures(project);
  const oc = await loadCadKernel({print() {}, printErr() {}});
  const service = createCadService({oc});

  try {
    const projectDrawing = createCadDrawingNative({oc,service});
    const sheet = project.drawings.sheets[0];
    const [view] = sheet.views;
    const next = updateCadDrawingProjection(sheet, view.id, projectDrawing(project, cadDrawingProjectionOptions(view)));
    const witnesses = candidate => candidate.annotations.map(annotation => {
      const {row, target} = cadDrawingBalloon(candidate, annotation, {sourceSignatures});
      return {position:row.position,target};
    });
    assert.deepEqual(witnesses(next), witnesses(sheet));
    assert.deepEqual(next.annotations.map(a => a.sourceReferences), sheet.annotations.map(a => a.sourceReferences));
  } finally {
    service.dispose();
  }
});
