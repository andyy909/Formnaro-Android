import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cadIdentity} from '../../src/cad-affine.js';
import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {makeNode} from '../src/engine/geometry.js';
import {decodeProject, emptyProject, encodeProject, History} from '../src/model.js';
import {saveTabletFnpack} from '../src/tablet-cad-fnpack.js';
import {createTabletCadProjectFiles} from '../src/tablet-cad-project.js';
import {workplaneSources, workplaneTree} from '../src/tablet-workplane-assembly.js';
import {compileWorkplaneMotion, motionTransfer, workplaneMotionControls} from '../src/tablet-workplane-motion.js';

const tetrahedron = {
  verts: [0, 0, 0, .5, 0, 0, 0, .5, 0, 0, 0, .5],
  triangles: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
};

function workplanePart(id, extra = {}) {
  return makeNode('import', undefined, {
    id, name: 'Bauteil ' + id, mesh: structuredClone(tetrahedron),
    cadWorkplaneSource: 'b'.repeat(64), cadSourceId: 'CAD-' + id,
    ...extra,
  });
}

function motionProject() {
  const nodes = [workplanePart('base'), workplanePart('slider')];
  const data = {
    version: 1, bases: ['CAD-base'], joints: [{
      id: 'travel', name: 'Führung', kind: 'prismatic',
      parentId: 'CAD-base', childId: 'CAD-slider',
      parentFrame: cadIdentity(), childFrame: cadIdentity(), value: 0, limits: {min: 0, max: 12},
    }],
  };
  const {id} = motionTransfer(data, nodes.map(node => ({id: node.cadSourceId})));
  const bindings = nodes.map(node => ({
    sourceId: node.cadSourceId, nodeId: node.id, frame: cadIdentity(), locked: false,
  }));
  return {...emptyProject(), nodes, cadMotions: [{id, data, bindings}]};
}

test('FMINI retains source hierarchy and repair provenance through undo, redo and reopening', () => {
  const importedTree = [
    {id: 'private-id', name: 'Träger', color: '#778899', children: [{name: 'Bohrung Ø 6'}]},
    {name: 'Gegenplatte', children: []},
  ];
  const expectedTree = [{name: 'Träger', children: [{name: 'Bohrung Ø 6'}]}, {name: 'Gegenplatte'}];
  const part = workplanePart('carrier', {
    cadSourceTree: workplaneSources(importedTree),
    repairSource: structuredClone(tetrahedron),
    repairReport: {accepted: true, deviationMm: .03},
    hidden: true, locked: true, mirror: [-1, 1, 1],
  });
  assert.deepEqual(part.cadSourceTree, expectedTree);
  const project = {...emptyProject(), name: 'Prüfstück 🔧', nodes: [part]};
  const before = encodeProject(project);
  const changed = encodeProject({...project, nodes: [{...part, pos: [30, -12, 5]}]});
  const history = new History();
  history.push(before);
  assert.deepEqual(decodeProject(history.undo(changed)), project);
  assert.deepEqual(decodeProject(history.redo(before)).nodes[0], {...part, pos: [30, -12, 5]});
});

test('FMINI local folder overrides preserve the saved CAD ancestry, including explicit root', () => {
  const cadFolderPath = [{id: 'assembly', name: 'Baugruppe'}, {id: 'parts', name: 'Teile'}];
  const nodes = [
    workplanePart('original', {cadFolderPath}),
    workplanePart('local', {cadFolderPath, folder: 'Teile'}),
    workplanePart('root', {cadFolderPath, folder: ''}),
  ];
  const loaded = decodeProject(encodeProject({...emptyProject(), nodes}));
  const tree = workplaneTree(loaded.nodes);
  assert.deepEqual(tree.children.get('assembly').children.get('parts').nodes.map(node => node.id), ['original']);
  assert.deepEqual(tree.children.get('local:Teile').nodes.map(node => node.id), ['local']);
  assert.deepEqual(tree.nodes.map(node => node.id), ['root']);
  for (const node of loaded.nodes) assert.deepEqual(node.cadFolderPath, cadFolderPath);
});

for (const [description, change, error] of [
  ['missing CAD origin for a source identifier', node => { delete node.cadWorkplaneSource; }, /Baugruppenzuordnung/],
  ['repeated CAD folder identifier', node => { node.cadFolderPath.push({...node.cadFolderPath[0]}); }, /Baugruppenzuordnung/],
  ['nested source item without a name', node => { node.cadSourceTree[0].children[0].name = ' '; }, /CAD-Quellenbaum/],
  ['repair source triangle with an out-of-range vertex', node => { node.repairSource.triangles[0] = 4; }, /Reparaturquelle/],
  ['repair report without preserved source geometry', node => { delete node.repairSource; }, /Reparaturbericht/],
]) {
  test('FMINI rejects ' + description, () => {
    const node = workplanePart('part', {
      cadFolderPath: [{id: 'parts', name: 'Teile'}],
      cadSourceTree: [{name: 'Träger', children: [{name: 'Bohrung'}]}],
      repairSource: structuredClone(tetrahedron), repairReport: {accepted: true},
    });
    const project = {...emptyProject(), nodes: [node]};
    assert.deepEqual(decodeProject(encodeProject(project)), project);
    change(node);
    assert.throws(() => encodeProject(project), error);
    assert.throws(() => decodeProject(JSON.stringify(project)), error);
  });
}

test('workplane only offers motion for the complete set of solid bound parts', () => {
  const project = decodeProject(encodeProject(motionProject()));
  const [motion] = project.cadMotions;
  assert.deepEqual(workplaneMotionControls(project).map(control => [control.setId, control.joint.id]), [[motion.id, 'travel']]);
  for (const nodes of [[project.nodes[0]], [project.nodes[0], {...project.nodes[1], solid: false}]]) {
    const incomplete = {...project, nodes};
    assert.deepEqual(workplaneMotionControls(incomplete), []);
    assert.throws(() => compileWorkplaneMotion(incomplete, motion.id), /alle verbundenen CAD-Teile/);
  }
});

for (const [description, corrupt, error] of [
  ['duplicate motion sets', motions => motions.push(structuredClone(motions[0])), /Ungültige CAD-Antriebe/],
  ['two source parts bound to the same workplane node', ([motion]) => { motion.bindings[1].nodeId = motion.bindings[0].nodeId; }, /CAD-Antriebsteile/],
  ['one source part bound twice', ([motion]) => { motion.bindings[1].sourceId = motion.bindings[0].sourceId; }, /CAD-Antriebsbindung/],
  ['non-affine binding matrix', ([motion]) => { motion.bindings[0].frame[3] = 1; }, /[Mm]atrix|[Aa]ffin/],
]) {
  test('FMINI rejects motion metadata with ' + description, () => {
    const project = motionProject();
    corrupt(project.cadMotions);
    assert.throws(() => decodeProject(JSON.stringify(project)), error);
  });
}

function cadProjectText() {
  return serializeCadProject(createCadProject({nodes: [{
    id: 'plate', kind: 'cad', name: 'Platte', transform: cadIdentity(), solid: true, source: 'step',
    brep: {format: 'OpenCascade-BRep', data: 'FixtureBRep', triangulation: false},
    stats: {bounds: {min: [0, 0, 0], max: [20, 12, 6]}, volume: 1440, solids: 1},
  }]}));
}

async function packedProject(text) {
  const chunks = [];
  let expectedOffset = 0;
  const bridge = {
    fnpackBegin: async () => ({ok: true, sourceId: 'written'}),
    fnpackAppend: async (id, offset, bytes) => {
      assert.equal(id, 'written');
      assert.equal(offset, expectedOffset);
      chunks.push(Buffer.from(bytes));
      expectedOffset += bytes.length;
      return {ok: true};
    },
    saveCadFnpack: async () => ({ok: true}),
    fnpackRelease: async id => assert.equal(id, 'written'),
  };
  assert.equal(await saveTabletFnpack(bridge, 'Platte.fnpack', text), true);
  return Buffer.concat(chunks);
}

for (const [description, corrupt, error] of [
  ['reserved header field', bytes => { bytes[48] = 1; }, /Ungültiger Kopf/],
  ['index checksum', bytes => { bytes[16] ^= 1; }, /Prüfsumme des Geometriepaket-Index/],
  ['geometry block checksum', bytes => { bytes[bytes.length - 2] ^= 1; }, /Geometrieblock-Prüfsumme/],
  ['short bridge read', bytes => bytes.subarray(0, -1), /Geometriepaket ist unvollständig/],
]) {
  test('invalid FNPACK ' + description + ' releases the source and keeps the active project', async () => {
    const text = cadProjectText();
    const packed = await packedProject(text);
    const readable = corrupt(packed) ?? packed;
    const released = [];
    const files = createTabletCadProjectFiles({bridge: {
      fnpackRead: async (id, offset, length) => {
        assert.equal(id, 'read-source');
        return readable.subarray(offset, offset + length);
      },
      fnpackRelease: async id => { released.push(id); },
    }});
    const current = await files.open({ok: true, name: 'Current.ocad', text});
    await assert.rejects(files.open({
      ok: true, format: 'fnpack', name: 'Corrupt.fnpack', sourceId: 'read-source', size: packed.length,
    }), error);
    assert.strictEqual(files.current, current);
    assert.deepEqual(released, ['read-source']);
  });
}

test('FNPACK append failure releases the temporary source before invoking the save picker', async () => {
  const calls = [];
  const bridge = {
    fnpackBegin: async () => ({ok: true, sourceId: 'pending'}),
    fnpackAppend: async (id, offset) => {
      calls.push(['append', id, offset]);
      return offset === 0 ? {ok: true} : {ok: false, error: 'Schreiben fehlgeschlagen'};
    },
    saveCadFnpack: async () => { assert.fail('Save picker called after failed staging'); },
    fnpackRelease: async id => { calls.push(['release', id]); },
  };
  await assert.rejects(saveTabletFnpack(bridge, 'Platte.fnpack', cadProjectText()), /Schreiben fehlgeschlagen/);
  assert.deepEqual(calls, [['append', 'pending', 0], ['append', 'pending', 64], ['release', 'pending']]);
});
