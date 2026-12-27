// Card 05: two native solids in tablet-sketch-worker.js with the real OCCT kernel.
// Run from mini/:  node --test tests/solids-worker.test.mjs
// The worker is imported unchanged. Vite's `?url` import and `self` are
// emulated for Node, and fetch() of the file: URL reads the WASM from disk.
import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {register} from 'node:module';
import {fileURLToPath} from 'node:url';
import {ATTACHED_SKETCH_PROJECT_VERSION, createCadProject, parseCadProject, serializeCadProject} from '../../src/cad-project.js';
import {defaultCadSketch, resolveCadSketch} from '../../src/cad-sketch.js';
import {createCadService} from '../../src/cad-service.js';
import {createCadFinishNative} from '../../src/cad-finish-native.js';
import {cadEditableDrillFeatures} from '../../src/cad-drill-source-data.js';
import {createCadDisplayDecoder} from '../../src/cad-display-cache.js';
import {createCadDrawingNative} from '../../src/cad-drawing-native.js';
import {cadDrawingDimension} from '../../src/cad-drawing-data.js';
import {loadCadKernel} from '../../src/cad-kernel-loader.js';
import {createCadToolsNative} from '../../src/cad-tools-native.js';
import {createCadTransactions} from '../../src/cad-transactions.js';
import {createTabletCadProjectFiles} from '../src/tablet-cad-project.js';
import {templateSketch} from '../src/cad-tablet-templates.js';
import {answerThicknessQuestion, axisFromThicknessQuestion,drillChangeFromQuestion} from '../src/tablet-cad-measure.js';
import {planTabletDrillBatch,verifyTabletDrillBatch} from '../src/tablet-cad-drill-batch.js';
import {tabletCadDrawing} from '../src/tablet-cad-drawing.js';
import {DoubleSide, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector2, Vector3} from 'three';
import {cadDisplayGeometry, cadFaceGroupAtTriangle, cadVisibleRayHit} from '../../src/cad-renderer-geometry.js';
import {tabletCadDisplayQualities} from '../src/tablet-cad-display-quality.js';
import {pickTabletCadEdge} from '../src/tablet-cad-topology-picking.js';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.endsWith('?url')) {
    const resolved = await next(specifier.slice(0, -4), context);
    return {url: 'asset-url:' + resolved.url, shortCircuit: true};
  }
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url.startsWith('asset-url:'))
    return {format: 'module', source: 'export default ' + JSON.stringify(url.slice(10)), shortCircuit: true};
  return next(url, context);
}`));

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, ...rest) => String(url).startsWith('file:')
  ? new Response(await readFile(fileURLToPath(String(url))))
  : realFetch(url, ...rest);

const arrivals = [], waiting = new Map();
globalThis.self = {
  postMessage(message) {
    const copy = structuredClone(message); // fails on anything that is not structured-cloneable
    arrivals.push(copy.id);
    const resolve = waiting.get(copy.id);
    waiting.delete(copy.id);
    resolve?.(copy);
  },
};

let serial = 0;
const ask = (action, payload, measure) => new Promise(resolve => {
  const id = ++serial;
  waiting.set(id, resolve);
  self.onmessage({data: {id, action, payload, measure}});
});
const ok = async (action, payload) => {
  const reply = await ask(action, payload);
  assert.equal(reply.error, undefined, reply.error);
  return reply.result;
};
const translation = (x, y, z) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];
const near = (actual, expected, tolerance = 1e-6, what = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} != ${expected}`);
const nearAll = (actual, expected, tolerance, what) => {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, i) => near(actual[i], value, tolerance, what + '[' + i + ']'));
};
const find = (bodies, id) => bodies.find(body => body.id === id);
// World position of the body = local bounds centre moved by the translation.
const centreOffset = body => body.worldBounds.center.map((v, i) => v - body.localBounds.center[i]);

test('tablet CAD aligns exact native bounds in the active workplane as one reversible edit', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'box', recipe: {type: 'box', size: [20, 10, 6]}, transform: translation(3, 6, 2)},
    {id: 'cylinder', recipe: {type: 'cylinder', size: [6, 6, 8]}, transform: translation(21, 28, 7)},
    {id: 'locked', recipe: {type: 'sphere', size: [4, 4, 4]}, transform: translation(5, 42, 2)},
    {id: 'unselected', recipe: {type: 'box', size: [9, 8, 7]}, transform: translation(80, 80, 30)},
  ]});
  const project = parseCadProject(fixture.text);
  project.nodes.find(node => node.id === 'locked').locked = true;
  project.coordinateMode = 'plane';
  project.workplane = {origin: [5, -7, 3], orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], reference: null};
  const original = await ok('project.load', {text: serializeCadProject(project)});
  const ids = ['box', 'cylinder', 'locked'];
  const options = {revision: original.revision, ids};
  const context = await ok('project.alignment', options);
  assert.deepEqual(context.axisNames, ['U', 'V', 'N']);
  nearAll(context.frame.slice(0, 3), [0, 1, 0]);
  assert.equal(find(context.bodies, 'locked').locked, true);

  const align = {ids, axis: 0, mode: 'center'};
  const extents = context.bodies.map(body => body.bounds);
  const selectionCenter = (Math.min(...extents.map(bounds => bounds.min[0])) +
    Math.max(...extents.map(bounds => bounds.max[0]))) / 2;
  const pending = await ok('project.preview', {revision: original.revision, align});
  const preview = parseCadProject(pending.text);
  assert.deepEqual(await ok('project.state'), original);
  assert.deepEqual(preview.workplane, project.workplane);
  for (const source of project.nodes) {
    const result = preview.nodes.find(node => node.id === source.id);
    if (source.id === 'locked' || source.id === 'unselected') {
      assert.deepEqual(result, source);
      continue;
    }
    assert.deepEqual({...result, transform: source.transform}, source);
    const amount = selectionCenter - find(context.bodies, source.id).bounds.center[0];
    nearAll(result.transform.slice(12, 15), [source.transform[12], source.transform[13] + amount, source.transform[14]]);
  }
  assert.deepEqual(await ok('project.discard', {revision: original.revision}), original);
  assert.equal((await ask('project.apply', {revision: original.revision, previewId: pending.previewId})).code, 'UNKNOWN_PREVIEW');

  const referenceAlign = {...align, referenceId: 'box', mode: 'max'};
  const candidate = await ok('project.preview', {revision: original.revision, align: referenceAlign});
  const applied = await ok('project.apply', {revision: original.revision, previewId: candidate.previewId});
  assert.deepEqual([applied.undo, applied.redo], [1, 0]);
  const current = await ok('project.alignment', {...options, revision: applied.revision});
  near(find(current.bodies, 'box').bounds.max[0], find(current.bodies, 'cylinder').bounds.max[0]);
  assert.deepEqual(find(current.bodies, 'box'), find(context.bodies, 'box'));
  assert.deepEqual(find(current.bodies, 'locked'), find(context.bodies, 'locked'));
  assert.equal((await ask('project.preview', {revision: original.revision, align})).code, 'STALE_REVISION');
  const undone = await ok('project.undo', {revision: applied.revision});
  assert.equal(undone.text, original.text);
  assert.equal((await ok('project.redo', {revision: undone.revision})).text, applied.text);
});

test('tablet CAD context binds measured plate thickness to the selected root and confirmed revision', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'plate', name: 'Platte', recipe: {type: 'box', size: [60, 40, 6]}},
    {id: 'other', name: 'Andere Platte', recipe: {type: 'box', size: [25, 15, 2]}, transform: translation(80, 0, 0)},
  ]});
  const {revision} = await ok('project.load', {text: fixture.text});
  const {answer, context, measurement: measure} = await answerThicknessQuestion('Wie dick ist diese Platte?', {
    request: ok, revision, targetId: 'plate',
  });
  assert.equal(context.revision, revision);
  assert.equal(context.units.length, 'mm');
  assert.equal(context.coordinateSystem, 'world');
  assert.deepEqual(context.selection, [{rootId: 'plate', name: 'Platte'}]);
  assert.ok(context.tools.some(tool => tool.id === 'project.measure' && tool.readOnly));
  assert.equal(measure.revision, revision);
  assert.equal(measure.rootId, 'plate');
  assert.equal(measure.axis, 'Z');
  assert.equal(measure.unit, 'mm');
  near(measure.value, 6);
  assert.match(answer, /„Platte“ misst 6 mm entlang der Z-Achse/);
  const width = await ok('project.measure', {revision, targetId: 'plate', axis: axisFromThicknessQuestion('Wie dick ist sie entlang X?')});
  near(width.value, 60);
  assert.equal(width.axis, 'X');
  assert.equal((await ok('project.state')).revision, revision);
  assert.deepEqual((await ok('project.context', {revision})).selection, []);
  assert.equal((await ask('project.measure', {revision, axis: 'shortest'})).code, 'SOLID_NOT_FOUND');
  assert.equal((await ask('project.measure', {revision, targetId: 'plate', axis: 'A'})).code, 'INVALID_MEASURE_AXIS');
  assert.equal((await ask('project.measure', {revision: 'alt', targetId: 'plate', axis: 'Z'})).code, 'STALE_REVISION');
  assert.throws(() => axisFromThicknessQuestion('Wie dick ist sie in X und Z?'), /einzige Messachse/);
  assert.throws(() => axisFromThicknessQuestion('Bohre ein Loch.'), /Fragen zur Dicke/);

  const replaced = parseCadProject(fixture.text);
  replaced.nodes[0].transform[10] = 2;
  replaced.nodes[1].hidden = true;
  const latest = await ok('project.load', {text: serializeCadProject(replaced)});
  const scaled = await ok('project.measure', {revision: latest.revision, targetId: 'plate', axis: 'Z'});
  near(scaled.value, 12);
  assert.equal((await ask('project.measure', {revision: latest.revision, targetId: 'other', axis: 'Z'})).code, 'SOLID_NOT_VISIBLE');
});

test('tablet blind drill saves an associative recipe editable in the desktop transaction after reopen', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'plate', recipe: {type: 'box', size: [30,20,10]}, transform: translation(2,4,1)},
    {id: 'other', recipe: {type: 'box', size: [10,10,10]}, transform: translation(50,0,0)},
  ]});
  const initial = await ok('project.load', {text: fixture.text});
  const original = parseCadProject(initial.text);
  const drill = {id: 'plate', point: [2,4,6], diameter: 6, depth: 4, through: false};
  const preview = await ok('project.preview', {revision: initial.revision, drill});
  assert.equal(parseCadProject(preview.text).nodes[0].drill.diameter, 6);
  assert.equal((await ok('project.state')).text, initial.text);
  const confirmed = await ok('project.apply', {revision: initial.revision, previewId: preview.previewId});
  const saved = parseCadProject(confirmed.text);
  const [group, other] = saved.nodes;
  assert.equal(group.id, preview.resultId);
  assert.equal(group.drill.termination, 'depth');
  assert.deepEqual(group.children[0], original.nodes[0]);
  assert.deepEqual(other, original.nodes[1]);
  near(group.stats.volume, 6000 - Math.PI * 9 * 4);
  const undone = await ok('project.undo', {revision: confirmed.revision});
  assert.equal(undone.text, initial.text);

  const {default: factory} = await import('replicad-opencascadejs');
  const {default: wasmUrl} = await import('replicad-opencascadejs/wasm?url');
  const wasmBinary = new Uint8Array(await (await fetch(wasmUrl)).arrayBuffer());
  const oc = await factory({wasmBinary, print() {}, printErr() {}});
  const service = createCadService({oc});
  try {
    const transactions = createCadTransactions({initial: saved, build: service.rebuild});
    const tools = createCadToolsNative({oc, service, transactions});
    const revised = await tools.previewEditDrill({id: group.id, patch: {diameter: 8}, revision: transactions.revision()});
    transactions.apply({revision: transactions.revision(), previewId: revised.previewId});
    const latest = parseCadProject(transactions.serialize());
    assert.equal(latest.nodes[0].drill.diameter, 8);
    assert.deepEqual(latest.nodes[0].drill.anchor, group.drill.anchor);
    near(latest.nodes[0].stats.volume, 6000 - Math.PI * 16 * 4);
    assert.deepEqual(latest.nodes[1], other);
  } finally {
    service.dispose();
  }
});

test('tablet through drill respects cylinder cap, reopens for editing and rejects invalid points', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'flange', recipe: {type: 'cylinder', size: [24,24,10]}},
  ]});
  const initial = await ok('project.load', {text: fixture.text});
  const drill = {id: 'flange', point: [0,0,5], diameter: 6, depth: 2, through: true};
  for (const changes of [{point: [12,0,0]}, {diameter: -1}, {point: [10,0,5]}, {through: false, depth: 15}]) {
    const rejected = await ask('project.preview', {revision: initial.revision, drill: {...drill, ...changes}});
    assert.ok(rejected.error);
    assert.equal((await ok('project.state')).text, initial.text);
  }
  const preview = await ok('project.preview', {revision: initial.revision, drill});
  const [group] = parseCadProject(preview.text).nodes;
  assert.equal(group.drill.termination, 'through');
  assert.equal(group.drill.version, 2);
  near(group.stats.volume, Math.PI * (144 - 9) * 10);
  const confirmed = await ok('project.apply', {revision: initial.revision, previewId: preview.previewId});
  const loaded = await ok('project.load', {text: confirmed.text});
  const edit = {id: group.id, diameter: 8, depth: 3, through: false};
  const adjusted = await ok('project.preview', {revision: loaded.revision, drill: edit});
  assert.equal(adjusted.resultId, group.id);
  near(parseCadProject(adjusted.text).nodes[0].stats.volume, Math.PI * (1440 - 48));
});

const booleanFixture = () => ok('solids.create', {bodies: [
  {id: 'base', recipe: {type: 'box', size: [20, 10, 6]}, transform: translation(0, 0, 0)},
  {id: 'tool', recipe: {type: 'box', size: [12, 10, 6]}, transform: translation(8, 0, 0)},
  {id: 'unrelated', recipe: {type: 'box', size: [4, 10, 6]}, transform: translation(80, 0, 0)},
  {id: 'cover', recipe: {type: 'box', size: [20, 10, 6]}, transform: translation(0, 0, 0)},
  {id: 'touch', recipe: {type: 'box', size: [4, 10, 6]}, transform: translation(12, 0, 0)},
]});
const booleanPreview = (revision, operation, targetId = 'base', toolId = 'tool') => ({
  revision, boolean: {operation, targetId, toolId},
});

test('Boolean previews use native volumes, keep ordered sources, and apply through project history', async () => {
  const {text} = await booleanFixture();
  const first = JSON.parse(text).nodes;
  for (const [operation, targetId, toolId, volume] of [
    ['union', 'base', 'tool', 1440],
    ['subtract', 'base', 'tool', 720],
    ['subtract', 'tool', 'base', 240],
    ['intersect', 'base', 'tool', 480],
  ]) {
    const initial = await ok('project.load', {text});
    const preview = await ok('project.preview', booleanPreview(initial.revision, operation, targetId, toolId));
    const [result, ...untouched] = JSON.parse(preview.text).nodes;
    assert.equal(result.id, preview.resultId);
    assert.equal(result.source, 'group');
    assert.equal(result.operation, operation === 'intersect' ? 'intersection' : 'union');
    assert.deepEqual(result.children.map(child => child.id), [targetId, toolId]);
    assert.deepEqual(result.children[0], first.find(node => node.id === targetId));
    assert.deepEqual(result.children[1], {
      ...first.find(node => node.id === toolId), solid: operation !== 'subtract',
    });
    assert.deepEqual(untouched, first.slice(2));
    const inspect = await ok('solids.inspect', {text: preview.text, ids: [preview.resultId]});
    near(inspect.bodies[0].volume, volume, 1e-6, operation);
    assert.equal(inspect.bodies[0].solids, 1);
    const view = await ok('solids.view', {text: preview.text, ids: [preview.resultId]});
    assert.equal(view.meshes[0].id, preview.resultId);
    assert.deepEqual(await ok('project.state'), initial);

    const committed = await ok('project.apply', {revision: initial.revision, previewId: preview.previewId});
    assert.equal(committed.text, preview.text);
    const undone = await ok('project.undo', {revision: committed.revision});
    assert.equal(undone.text, initial.text);
    const redone = await ok('project.redo', {revision: undone.revision});
    assert.equal(redone.text, committed.text);
    const reopened = await ok('project.load', {text: redone.text});
    assert.equal(reopened.revision, redone.revision);
    assert.equal(reopened.text, redone.text);
  }
});

test('empty Boolean results, invalid operands, and canceled previews leave the confirmed project usable', async () => {
  const {text} = await booleanFixture();
  const initial = await ok('project.load', {text});
  for (const [operation, toolId] of [['intersect', 'unrelated'], ['intersect', 'touch'], ['subtract', 'cover']]) {
    const reply = await ask('project.preview', booleanPreview(initial.revision, operation, 'base', toolId));
    assert.equal(reply.code, 'CAD_EMPTY_RESULT', reply.error);
    assert.match(reply.error, /Das Ergebnis enthält keinen Körper/);
  }
  for (const toolId of ['base', 'missing', null]) {
    const reply = await ask('project.preview', booleanPreview(initial.revision, 'union', 'base', toolId));
    assert.equal(reply.code, 'INVALID_BOOLEAN_SELECTION', reply.error);
    assert.match(reply.error, /zwei unterschiedliche.*CAD-Körper/);
  }
  const options = booleanPreview(initial.revision, 'union');
  assert.equal((await ask('project.preview', {...options, edit: {}})).code, 'INVALID_PAYLOAD');
  assert.deepEqual(await ok('project.state'), initial);
  const preview = await ok('project.preview', options);
  assert.deepEqual(await ok('project.discard', {revision: initial.revision}), initial);
  assert.equal((await ask('project.apply', {revision: initial.revision, previewId: preview.previewId})).code, 'UNKNOWN_PREVIEW');
});

test('Boolean transactions reject hidden, locked and non-positive roots before changing project state', async () => {
  const {text} = await booleanFixture();
  for (const [property, value, code] of [
    ['hidden', true, 'SOLID_NOT_VISIBLE'],
    ['locked', true, 'LOCKED_CAD_OBJECT'],
    ['solid', false, 'INVALID_BOOLEAN_SELECTION'],
  ]) {
    const project = JSON.parse(text);
    project.nodes[1][property] = value;
    const initial = await ok('project.load', {text: JSON.stringify(project)});
    const reply = await ask('project.preview', booleanPreview(initial.revision, 'union'));
    assert.equal(reply.code, code, reply.error);
    assert.deepEqual(await ok('project.state'), initial);
  }
});

test('Boolean previews explain unsupported scaling on an imported body and keep the project', async () => {
  const {text} = await ok('solids.create', {bodies: [
    {id: 'base', recipe: {type: 'sphere', size: [20, 20, 20]}},
    {id: 'tool', recipe: {type: 'box', size: [12, 12, 12]}, transform: translation(8, 0, 0)},
  ]});
  const project = JSON.parse(text);
  project.nodes[0].transform[0] = 1.7;
  const initial = await ok('project.load', {text: JSON.stringify(project)});
  const reply = await ask('project.preview', booleanPreview(initial.revision, 'union'));
  assert.equal(reply.code, 'CAD_AFFINE_UNAVAILABLE');
  assert.match(reply.error, /ungleichmäßig skaliert oder geschert.*am PC/);
  assert.deepEqual(await ok('project.state'), initial);
});

test('an existing sketch is bound to a trimmed native side and follows project translation and file reopen', async () => {
  const {text} = await ok('solids.create', {bodies: [
    {id: 'box', recipe: {type: 'box', size: [40, 30, 20]}},
    {id: 'separate', recipe: {type: 'sphere', size: [20, 20, 20]}, transform: translation(70, 0, 0)},
  ]});
  const start = await ok('project.load', {text});
  const sketch = defaultCadSketch();
  const preview = await ok('project.preview', {revision: start.revision,
    attach: {supportId: 'box', point: [20, 2, 3], normal: [1, 0, 0], name: 'Existing sketch', sketch}});
  const result = parseCadProject(preview.text);
  assert.equal(result.version, ATTACHED_SKETCH_PROJECT_VERSION);
  assert.deepEqual(result.nodes, parseCadProject(start.text).nodes);
  assert.deepEqual(result.workplane, parseCadProject(start.text).workplane);
  assert.deepEqual(result.attachedSketch.sketch, sketch);
  const plane = result.attachedSketch.workplane;
  assert.equal(plane.reference.objectId, 'box');
  nearAll(plane.origin, [20, 2, 3], 1e-8, 'Chosen side');
  nearAll(plane.reference.topology.anchor.normal, [1, 0, 0], 1e-8, 'Outward CAD normal');
  assert.deepEqual(await ok('project.state'), start);
  const bound = await ok('project.apply', {revision: start.revision, previewId: preview.previewId});
  assert.equal(bound.text, preview.text);
  assert.equal((await ask('project.preview', {revision: bound.revision, edit: {id: 'box', size: [44,30,20]}})).code,
    'CAD_DEPENDENCIES_UNSUPPORTED');
  assert.equal((await ask('project.preview', {revision: bound.revision,
    boolean: {operation: 'union', targetId: 'box', toolId: 'separate'}})).code, 'CAD_DEPENDENCIES_UNSUPPORTED');
  const movement = await ok('project.preview', {revision: bound.revision, move: {id: 'box', delta: [12, -4, 7]}});
  const moved = parseCadProject(movement.text);
  nearAll(moved.attachedSketch.workplane.origin, [32, -2, 10], 1e-8, 'Translated sketch');
  nearAll(moved.attachedSketch.workplane.orientation, plane.orientation, 1e-8, 'Sketch orientation');
  assert.deepEqual(moved.attachedSketch.workplane.reference, plane.reference);
  assert.deepEqual(moved.nodes[0].brep, result.nodes[0].brep);
  assert.deepEqual(moved.nodes[1], result.nodes[1]);
  const applied = await ok('project.apply', {revision: bound.revision, previewId: movement.previewId});
  const undone = await ok('project.undo', {revision: applied.revision});
  assert.equal(undone.text, bound.text);
  const redone = await ok('project.redo', {revision: undone.revision});
  assert.equal(redone.text, applied.text);
  const files = createTabletCadProjectFiles({bridge: {}});
  assert.deepEqual((await files.open({ok: true, text: redone.text})).project, moved);
  assert.equal((await ok('project.load', {text: redone.text})).text, redone.text);
  const stale = JSON.parse(redone.text);
  stale.attachedSketch.workplane.origin = [0, 0, 0];
  assert.equal(serializeCadProject(stale), redone.text);
});

test('sketch attachment rejects curved, outside-trim and ambiguous hits without changing the project', async () => {
  const {text} = await ok('solids.create', {bodies: [
    {id: 'box', recipe: {type: 'box', size: [40, 30, 20]}},
    {id: 'sphere', recipe: {type: 'sphere', size: [20, 20, 20]}, transform: translation(70, 0, 0)},
  ]});
  const start = await ok('project.load', {text});
  for (const [supportId, point, code] of [
    ['sphere', [80, 0, 0], 'CAD_PLANAR_FACE_REQUIRED'],
    ['box', [20, 16, 2], 'CAD_PLANAR_FACE_REQUIRED'],
    ['box', [20, 15, 2], 'AMBIGUOUS_CAD_FACE'],
  ]) {
    const reply = await ask('project.preview', {revision: start.revision,
      attach: {supportId, point, sketch: defaultCadSketch()}});
    assert.equal(reply.code, code, reply.error);
  }
  assert.deepEqual(await ok('project.state'), start);
});

async function attachedExtrusionFixture({points, locked} = {}) {
  const {text} = await ok('solids.create', {bodies: [
    {id: 'base', recipe: {type: 'box', size: [40, 30, 20]}},
    {id: 'separate', recipe: {type: 'sphere', size: [20, 20, 20]}, transform: translation(70, 0, 0)},
  ]});
  const project = JSON.parse(text);
  if (locked) project.nodes[0].locked = true;
  const initial = await ok('project.load', {text: JSON.stringify(project)});
  const sketch = {version: 1, kind: 'polygon', variables: [], dimensions: {height: '2'},
    points: points ?? [['0', '0'], ['4', '0'], ['4', '2'], ['0', '2']]};
  const preview = await ok('project.preview', {revision: initial.revision, attach: {
    supportId: 'base', point: [20, 0, 0], normal: [1, 0, 0], name: 'Asymmetric sketch', sketch,
  }});
  return ok('project.apply', {revision: initial.revision, previewId: preview.previewId});
}

test('attached-sketch hidden edges are a read-only projection and edits preserve the plane', async () => {
  const solids = await ok('solids.create',{bodies:[
    {id:'base',recipe:{type:'box',size:[40,30,20]}},
    {id:'lug',recipe:{type:'box',size:[16,12,16]},transform:translation(-4,2,-15)},
  ]});
  const initial = await ok('project.load',{text:solids.text});
  const union = await ok('project.preview',booleanPreview(initial.revision,'union','base','lug'));
  const combined = await ok('project.apply',{revision:initial.revision,previewId:union.previewId});
  const sketch = {version:1,kind:'rectangle',variables:[],dimensions:{width:'24',depth:'20',height:'2'}};
  const attachment = await ok('project.preview',{revision:combined.revision,attach:{
    supportId:union.resultId,point:[0,0,10],normal:[0,0,1],sketch,
  }});
  const bound = await ok('project.apply',{revision:combined.revision,previewId:attachment.previewId});
  const result = await ok('project.attachedSketchHiddenEdges',{revision:bound.revision});
  assert.ok(result.paths.length >= 4);
  assert.ok(result.paths.every(path => /^M/.test(path)));
  assert.deepEqual(await ok('project.state'),bound);
  assert.equal((await ask('project.attachedSketchHiddenEdges',{revision:initial.revision})).code,'STALE_REVISION');

  const edited = {...sketch,dimensions:{...sketch.dimensions,width:'26'}};
  const preview = await ok('project.previewAttachedSketch',{revision:bound.revision,sketch:edited});
  const committed = await ok('project.apply',{revision:bound.revision,previewId:preview.previewId});
  const before = parseCadProject(bound.text), after = parseCadProject(committed.text);
  assert.deepEqual(after.attachedSketch.workplane,before.attachedSketch.workplane);
  assert.deepEqual(after.nodes,before.nodes);
  assert.equal(after.attachedSketch.sketch.dimensions.width,'26');
  assert.equal((await ok('project.undo',{revision:committed.revision})).text,bound.text);
});

test('the same attached sketch pads outward and pockets to the specified depth from the chosen plane', async () => {
  const attached = await attachedExtrusionFixture();
  const original = parseCadProject(attached.text);
  for (const [mode, direction, delta, extreme] of [
    ['add', 'normal', 32, 24], ['cut', 'opposite', -32, 16],
  ]) {
    const bound = await ok('project.load', {text: attached.text});
    const preview = await ok('project.preview', {revision: bound.revision, extrude: {mode, direction, depth: 4}});
    const project = parseCadProject(preview.text);
    assert.equal(project.attachedSketch, undefined);
    const [result, unrelated] = project.nodes;
    assert.equal(result.id, preview.resultId);
    assert.equal(result.source, 'group');
    assert.equal(result.operation, 'union');
    assert.deepEqual(result.children[0], original.nodes[0]);
    assert.deepEqual(unrelated, original.nodes[1]);
    const tool = result.children[1];
    assert.equal(tool.recipe.size[2], 4);
    assert.equal(tool.solid, mode === 'add');
    assert.deepEqual(tool.recipe.sketch.points, original.attachedSketch.sketch.points);
    nearAll(tool.transform.slice(0, 3), [0, 1, 0], 1e-8, 'Preserved profile X');
    nearAll(tool.transform.slice(4, 7), [0, 0, 1], 1e-8, 'Preserved profile Y');
    nearAll(tool.transform.slice(8, 11), [mode === 'add' ? 1 : -1, 0, 0], 1e-8, 'Tool direction');
    near(tool.transform[12] + tool.transform[8] * tool.recipe.size[2], extreme, 1e-8, 'Tool endpoint');
    const {bodies: [measured]} = await ok('solids.inspect', {text: preview.text, ids: [result.id]});
    assert.equal(measured.solids, 1);
    near(measured.volume, 40 * 30 * 20 + delta, 1e-5, 'Material volume');
    assert.deepEqual(await ok('project.state'), bound);

    const applied = await ok('project.apply', {revision: bound.revision, previewId: preview.previewId});
    const undone = await ok('project.undo', {revision: applied.revision});
    assert.equal(undone.text, bound.text);
    const redone = await ok('project.redo', {revision: undone.revision});
    const reopened = await ok('project.load', {text: redone.text});
    assert.equal(reopened.text, preview.text);
  }
});

test('attached extrusion refuses a no-op, disconnected pad, invalid depth and locked support', async () => {
  const bound = await attachedExtrusionFixture();
  for (const [extrude, code] of [
    [{mode: 'add', direction: 'opposite', depth: 4}, 'CAD_EXTRUSION_NO_MATERIAL'],
    [{mode: 'cut', direction: 'normal', depth: 4}, 'CAD_EXTRUSION_NO_MATERIAL'],
    [{mode: 'cut', direction: 'opposite', depth: 0}, 'INVALID_PAYLOAD'],
  ]) {
    const reply = await ask('project.preview', {revision: bound.revision, extrude});
    assert.equal(reply.code, code, reply.error);
    assert.deepEqual(await ok('project.state'), bound);
  }
  const detached = await attachedExtrusionFixture({points: [['50', '0'], ['54', '0'], ['54', '2'], ['50', '2']]});
  let reply = await ask('project.preview', {revision: detached.revision,
    extrude: {mode: 'add', direction: 'normal', depth: 4}});
  assert.equal(reply.code, 'CAD_EXTRUSION_NO_MATERIAL', reply.error);
  assert.deepEqual(await ok('project.state'), detached);

  const locked = await attachedExtrusionFixture({locked: true});
  reply = await ask('project.preview', {revision: locked.revision, extrude: {mode: 'add', direction: 'normal', depth: 4}});
  assert.equal(reply.code, 'LOCKED_CAD_OBJECT', reply.error);
  assert.deepEqual(await ok('project.state'), locked);
});

before(async () => { await import('../src/tablet-sketch-worker.js'); });

test('opt-in timings separate native projects and tessellation without changing worker results', async () => {
  const state = await ok('project.load', {});
  const args = {revision: state.revision, body: {id: 'measured', recipe: {type: 'sphere', size: [20,20,20]}}};
  const plain = await ask('project.preview', args);
  assert.ok(plain.result);
  assert.equal(plain.timing, undefined);

  const measured = await ask('project.preview', args, true);
  assert.equal(measured.result.text, plain.result.text);
  assert.ok(measured.timing.geometryMs >= 0);
  assert.ok(measured.timing.kernelReadyMs >= 0);
  assert.ok(measured.timing.receivedAt <= measured.timing.startedAt);
  assert.ok(measured.timing.startedAt <= measured.timing.sentAt);

  const viewArgs = {text: measured.result.text};
  const view = await ask('solids.view', viewArgs, true);
  assert.equal(view.timing.triangles, view.result.meshes[0].mesh.triangles.length / 3);
  assert.ok(view.timing.triangles > 0);
  assert.ok(view.timing.displayDetail.tessellationMs >= 0);
  assert.ok(view.timing.displayMs >= view.timing.displayDetail.tessellationMs);
  const cached = await ask('solids.view', viewArgs, true);
  assert.equal(cached.timing.displayDetail.tessellationMs, 0);
  assert.deepEqual(cached.result, view.result);
  assert.deepEqual(await ok('project.state'), state);
});

test('a cold dimension edit constructs only its own root and preserves the other solid', async () => {
  const {text} = await ok('solids.create', {bodies: [
    {id: 'card19-edited', recipe: {type: 'box', size: [13, 21, 7]}},
    {id: 'card19-independent', recipe: {type: 'sphere', size: [27, 27, 27]}, transform: translation(89, 0, 0)},
  ]});
  const initial = await ok('project.load', {text});
  const original = parseCadProject(initial.text);
  const ids = ['card19-independent'];
  const before = await ok('solids.view', {text: initial.text, ids});
  const response = await ask('project.preview', {revision: initial.revision,
    edit: {id: 'card19-edited', size: [17, 21, 7]}}, true);
  assert.equal(response.error, undefined, response.error);
  assert.deepEqual(response.timing.nativeBuilds, ['card19-edited']);
  const preview = parseCadProject(response.result.text);
  near(preview.nodes[0].stats.volume, 17 * 21 * 7);
  assert.deepEqual(preview.nodes[1], original.nodes[1]);
  const unchanged = await ask('solids.view', {text: response.result.text, ids}, true);
  assert.equal(unchanged.timing.displayDetail.tessellationMs, 0);
  assert.deepEqual(unchanged.result, before);
  const applied = await ok('project.apply', {revision: initial.revision, previewId: response.result.previewId});
  const undone = await ok('project.undo', {revision: applied.revision});
  assert.deepEqual(parseCadProject(undone.text).nodes, original.nodes);
});

test('cache release clears native handles and display records while the project history stays usable', async () => {
  const state = await ok('project.load', {});
  const proposal = await ok('project.preview', {revision: state.revision,
    body: {id: 'card19-caches', recipe: {type: 'cylinder', size: [29, 29, 11]}}});
  const applied = await ok('project.apply', {revision: state.revision, previewId: proposal.previewId});
  const viewArgs = {text: applied.text};
  await ok('solids.view', viewArgs);
  await ok('solids.inspect', {...viewArgs, ids: ['card19-caches']});
  const failedLoad = await ask('project.load', {text: '{'});
  assert.equal(failedLoad.code, 'INVALID_PROJECT');
  const hot = await ask('solids.view', viewArgs, true);
  assert.equal(hot.timing.displayDetail.tessellationMs, 0);

  const released = await ask('cache.release', {}, true);
  assert.equal(released.error, undefined, released.error);
  const {before, after} = released.timing.cacheRelease;
  assert.ok(before.native.entries > 0 && before.display.entries > 0 && before.inspection.entries > 0);
  assert.ok(Object.values(after).every(cache => cache.entries === 0 && cache.bytes === 0));
  assert.deepEqual(await ok('project.state'), applied);
  const cold = await ask('solids.view', viewArgs, true);
  assert.ok(cold.timing.displayDetail.tessellationMs > 0);
  assert.deepEqual(cold.result, hot.result);
  const undo = await ok('project.undo', {revision: applied.revision});
  assert.equal(parseCadProject(undo.text).nodes.length, 0);
  const redo = await ok('project.redo', {revision: undo.revision});
  assert.deepEqual(parseCadProject(redo.text).nodes, parseCadProject(applied.text).nodes);

  await ok('project.load', {text: redo.text});
  const replaced = await ask('solids.view', viewArgs, true);
  assert.ok(replaced.timing.displayDetail.tessellationMs > 0);
  assert.deepEqual(replaced.result, cold.result);
});

let state;

test('two different native solids, placed differently', async () => {
  state = await ok('solids.create', {bodies: [
    {id: 'body-a', name: 'Block', recipe: {type: 'box', size: [40, 20, 10]}, transform: translation(30, 0, 0)},
    {id: 'body-b', name: 'Zylinder', recipe: {type: 'cylinder', size: [16, 16, 30]}, transform: translation(-50, 20, 5)},
  ]});
  assert.deepEqual(state.bodies.map(b => b.id), ['body-a', 'body-b']);
  const a = find(state.bodies, 'body-a'), b = find(state.bodies, 'body-b');
  assert.equal(a.recipeType, 'box');
  assert.equal(b.recipeType, 'cylinder');
  assert.equal(a.solids, 1);
  assert.equal(b.solids, 1);
  near(a.volume, 40 * 20 * 10, 8000 * 1e-6, 'Volumen A');
  near(b.volume, Math.PI * 8 * 8 * 30, 6032 * 1e-4, 'Volumen B');
  nearAll(a.worldBounds.size, [40, 20, 10], 1e-5, 'Maße A');
  nearAll(b.worldBounds.size, [16, 16, 30], 1e-4, 'Maße B');
  nearAll(centreOffset(a), [30, 0, 0], 1e-5, 'Lage A');
  nearAll(centreOffset(b), [-50, 20, 5], 1e-5, 'Lage B');
  assert.notDeepEqual(a.worldBounds.center, b.worldBounds.center);
});

test('inspect by id, revision is stable across the text round trip', async () => {
  const both = await ok('solids.inspect', {text: state.text, revision: state.revision});
  assert.equal(both.revision, state.revision);
  assert.deepEqual(both.bodies.map(b => b.id), ['body-a', 'body-b']);
  const only = await ok('solids.inspect', {text: state.text, ids: ['body-b']});
  assert.deepEqual(only.bodies.map(b => b.id), ['body-b']);
  near(only.bodies[0].volume, state.bodies[1].volume, 1e-9);
  const missing = await ask('solids.inspect', {text: state.text, ids: ['nope']});
  assert.equal(missing.code, 'SOLID_NOT_FOUND');
  const stale = await ask('solids.inspect', {text: state.text, revision: '0000000000000000'});
  assert.equal(stale.code, 'STALE_REVISION');
});

test('adding a body preserves existing locked solids and meshes', async () => {
  const nodes = JSON.parse(state.text).nodes;
  nodes[0].locked = true;
  nodes.push({id: 'mesh', kind: 'mesh', name: 'Reference', transform: translation(5, 5, 1),
    mesh: {verts: [0,0,0, 1,0,0, 0,1,0], triangles: [0,1,2]}});
  const text = serializeCadProject(createCadProject({nodes}));
  const body = {id: 'new-body', recipe: {type: 'box', size: [50, 20, 10]}};
  const result = await ok('solids.create', {text, bodies: [body]});
  assert.deepEqual(JSON.parse(result.text).nodes.slice(0, 3), JSON.parse(text).nodes);
  assert.deepEqual(result.bodies.map(node => node.id), ['new-body']);
  assert.deepEqual((await ok('solids.inspect', {text: result.text})).bodies.map(node => node.id), ['body-a', 'body-b', 'new-body']);
  assert.equal((await ask('solids.create', {text, bodies: [{...body, id: 'body-a'}]})).code, 'INVALID_BODIES');
  const locked = JSON.parse(text);
  locked.layers[0].locked = true;
  assert.equal((await ask('solids.create', {text: JSON.stringify(locked), bodies: [body]})).code, 'INVALID_CONTAINER');
});

test('independent selection by id returns only that body, matching its bounds', async () => {
  for (const id of ['body-a', 'body-b']) {
    const picked = await ok('solids.select', {text: state.text, id});
    assert.deepEqual(picked.target, {rootId: id, path: []});
    assert.equal(picked.body.id, id);
    assert.equal(picked.meshes.length, 1);
    assert.equal(picked.meshes[0].id, id);
    const {vertices} = picked.meshes[0].mesh, matrix = picked.meshes[0].transform;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i += 3) for (let k = 0; k < 3; k++) {
      const v = vertices[i + k] + matrix[12 + k];
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    }
    // The cylinder is tessellated. Its display vertices approximate the exact BRep.
    nearAll(min, picked.body.worldBounds.min, 0.02, id + ' Netz min');
    nearAll(max, picked.body.worldBounds.max, 0.02, id + ' Netz max');
  }
  const a = await ok('solids.select', {text: state.text, id: 'body-a'});
  const b = await ok('solids.select', {text: state.text, id: 'body-b'});
  assert.notDeepEqual(a.body.worldBounds, b.body.worldBounds);
  assert.equal((await ask('solids.select', {text: state.text, id: 'nope'})).code, 'SOLID_NOT_FOUND');
  assert.equal((await ask('solids.select', {text: state.text, id: 'body-a', quality: {deflection: -1}})).code, 'INVALID_QUALITY');
});

test('requests are answered strictly in order', async () => {
  arrivals.length = 0;
  const first = ask('solids.create', {text: state.text, bodies: [{id: 'body-c', recipe: {type: 'box', size: [2, 3, 4]}}]});
  const second = ask('solids.inspect', {text: state.text});
  const third = ask('solids.select', {text: state.text, id: 'body-b'});
  const replies = await Promise.all([first, second, third]);
  assert.deepEqual(arrivals, replies.map(r => r.id));
  assert.ok(arrivals[0] < arrivals[1] && arrivals[1] < arrivals[2]);
  replies.forEach(r => assert.equal(r.error, undefined, r.error));
});

test('invalid requests fail with codes, not crashes', async () => {
  assert.equal((await ask('solids.create', {bodies: []})).code, 'INVALID_BODIES');
  assert.equal((await ask('solids.create', {bodies: [{id: 'x'}]})).code, 'INVALID_BODIES');
  assert.equal((await ask('solids.create', {bodies: [{id: 'x', recipe: {type: 'box', size: [1, 1, 1]}}, {id: 'x', recipe: {type: 'box', size: [1, 1, 1]}}]})).code, 'INVALID_BODIES');
  assert.equal((await ask('solids.inspect', {text: 42})).code, 'INVALID_PROJECT');
  assert.equal((await ask('solids.inspect', {text: '{'})).code, 'INVALID_PROJECT');
  assert.ok((await ask('nonsense', {})).error);
  // the worker is still usable afterwards
  assert.equal((await ok('solids.inspect', {text: state.text})).bodies.length, 2);
});

test('old preview contract is unchanged', async () => {
  const preview = await ok('preview', {sketch: templateSketch('plate')});
  assert.equal(typeof preview.target, 'string');
  assert.ok(Array.isArray(preview.meshes) && preview.meshes.length === 1);
  assert.equal(typeof preview.text, 'string');
  nearAll(preview.worldBounds.size, [80, 50, 6], 1e-4, 'Plattenmaß');
  const offset = await ok('offset', {sketch: templateSketch('sleeve'), loopId: 'loop-1', distance: 2});
  assert.equal(offset.kind, 'native-contour-offset');
  assert.equal(offset.sourceLoopId, 'loop-1');
  assert.ok(offset.segments.length);
  // and the multi-solid state was not touched by it
  assert.equal((await ok('solids.inspect', {text: state.text})).bodies.length, 2);
});

const box = (id, transform) => ({id, name: 'Platte', recipe: {type: 'box', size: [20, 10, 5]}, transform});
const projectWith = (text, edit) => {
  const project = JSON.parse(text);
  edit(project);
  return serializeCadProject(project);
};

test('project preview is isolated until Apply, and Undo/Redo restore exact confirmed projects', async () => {
  const start = await ok('project.load', {});
  assert.deepEqual(Object.keys(start).sort(), ['redo', 'revision', 'text', 'undo']);
  assert.deepEqual([start.undo, start.redo], [0, 0]);
  assert.deepEqual(JSON.parse(start.text).nodes, []);
  const candidate = await ok('project.preview', {
    revision: start.revision, body: box('first', translation(40, -30, 7)),
  });
  assert.equal(candidate.revision, start.revision);
  assert.deepEqual(await ok('project.state', {}), start);
  const [measured] = (await ok('solids.inspect', {text: candidate.text, ids: ['first']})).bodies;
  near(measured.volume, 1000);
  nearAll(centreOffset(measured), [40, -30, 7], 1e-6, 'Projektlage');
  const applied = await ok('project.apply', {revision: start.revision, previewId: candidate.previewId});
  assert.equal(applied.text, candidate.text);
  assert.notEqual(applied.revision, start.revision);
  assert.deepEqual([applied.undo, applied.redo], [1, 0]);
  const undone = await ok('project.undo', {revision: applied.revision});
  assert.deepEqual(undone, {...start, redo: 1});
  const redone = await ok('project.redo', {revision: undone.revision});
  assert.deepEqual(redone, applied);
  const reloaded = await ok('project.load', {text: applied.text});
  assert.deepEqual(reloaded, {...applied, undo: 0});
});

test('discard queued during a preview blocks later approval without changing the confirmed state', async () => {
  const start = await ok('project.load', {text: state.text});
  const pending = ok('project.preview', {revision: start.revision, body: box('pending')});
  const discarded = ok('project.discard', {revision: start.revision});
  const [candidate, unchanged] = await Promise.all([pending, discarded]);
  assert.deepEqual(unchanged, start);
  assert.equal((await ask('project.apply', {revision: start.revision, previewId: candidate.previewId})).code, 'UNKNOWN_PREVIEW');
  assert.deepEqual(await ok('project.state', {}), start);

  const older = await ok('project.preview', {revision: start.revision, body: box('older')});
  const chosen = await ok('project.preview', {revision: start.revision, body: box('chosen')});
  const applied = await ok('project.apply', {revision: start.revision, previewId: chosen.previewId});
  assert.equal((await ask('project.apply', {revision: start.revision, previewId: older.previewId})).code, 'STALE_REVISION');
  assert.equal((await ask('project.discard', {revision: start.revision})).code, 'STALE_REVISION');
  assert.equal((await ask('project.undo', {revision: start.revision})).code, 'STALE_REVISION');
  assert.equal((await ask('project.redo', {revision: start.revision})).code, 'STALE_REVISION');
  const undone = await ok('project.undo', {revision: applied.revision});
  assert.equal(undone.revision, start.revision);
  for (const previewId of [older.previewId, chosen.previewId])
    assert.equal((await ask('project.apply', {revision: undone.revision, previewId})).code, 'UNKNOWN_PREVIEW');

  const oldSession = await ok('project.preview', {revision: undone.revision, body: box('old-session')});
  const reopened = await ok('project.load', {text: start.text});
  assert.deepEqual(reopened, start);
  assert.equal((await ask('project.apply', {revision: reopened.revision, previewId: oldSession.previewId})).code, 'UNKNOWN_PREVIEW');
});

test('transactional creation preserves a locked source, mixed data and active organization', async () => {
  const text = projectWith(state.text, project => {
    const source = project.nodes[0];
    source.locked = true;
    const {recipe, ...group} = source;
    project.nodes[0] = {...group, id: 'locked-group', source: 'group', operation: 'union', children: [source]};
    project.layers.push({id: 'other', name: 'Weitere', hidden: false, locked: false});
    project.folders.push({id: 'parts', name: 'Teile', hidden: false, locked: false, layerId: 'other', parentId: null});
    project.activeLayerId = 'other';
    project.activeFolderId = 'parts';
    project.nodes.push({id: 'mesh', kind: 'mesh', name: 'Referenz', transform: translation(5, 5, 1),
      mesh: {verts: [0,0,0, 1,0,0, 0,1,0], triangles: [0,1,2]}});
  });
  const start = await ok('project.load', {text});
  assert.equal(start.text, text);
  const existing = await ask('project.preview', {revision: start.revision, body: box('body-a')});
  assert.equal(existing.code, 'INVALID_BODIES');
  const candidate = await ok('project.preview', {revision: start.revision, body: box('inside')});
  const result = JSON.parse(candidate.text);
  assert.deepEqual(result.nodes.slice(0, -1), JSON.parse(text).nodes);
  const added = result.nodes.at(-1);
  assert.deepEqual([added.layerId, added.folderId], ['other', 'parts']);
  assert.deepEqual(await ok('project.state', {}), start);

  const lockedText = projectWith(text, project => {
    project.folders.unshift({id: 'parent', name: 'Gesperrt', hidden: false, locked: true, layerId: 'other', parentId: null});
    project.folders[1].parentId = 'parent';
  });
  const locked = await ok('project.load', {text: lockedText});
  assert.equal((await ask('project.preview', {revision: locked.revision, body: box('reject')})).code, 'INVALID_CONTAINER');
  assert.deepEqual(await ok('project.state', {}), locked);
});

test('transaction failures preserve the previous session and the preview remains usable', async () => {
  const start = await ok('project.load', {text: state.text});
  const candidate = await ok('project.preview', {revision: start.revision, body: box('still-ready')});
  for (const text of ['{', projectWith(state.text, () => {}).replace(/"version":\d+/, '"version":999')])
    assert.equal((await ask('project.load', {text})).code, 'INVALID_PROJECT');
  assert.equal((await ask('project.load', 'not a payload')).code, 'INVALID_PAYLOAD');
  assert.equal((await ask('project.preview', {revision: 'not-the-revision', body: box('stale')})).code, 'STALE_REVISION');
  assert.equal((await ask('project.preview', {revision: start.revision, body: {id: 'missing'}})).code, 'INVALID_BODIES');
  const badGeometry = await ask('project.preview', {revision: start.revision, body: box('outside', translation(200000, 0, 0))});
  assert.equal(badGeometry.code, 'CAD_ERROR');
  assert.deepEqual(await ok('project.state', {}), start);
  const applied = await ok('project.apply', {revision: start.revision, previewId: candidate.previewId});
  assert.equal(applied.text, candidate.text);
});

test('batch view returns only visible positive root CAD and retains the model transform', async () => {
  const text = projectWith(state.text, project => {
    const [a, b] = project.nodes;
    project.layers.push({id: 'hidden', name: 'Ausgeblendet', hidden: true, locked: false});
    project.nodes.push(
      {...a, id: 'hidden', layerId: 'hidden'},
      {...a, id: 'suppressed', suppressed: true},
      {...a, id: 'negative', solid: false},
      {id: 'mesh', kind: 'referenceMesh', name: 'Referenz', transform: translation(0, 0, 0),
        mesh: {verts: [0,0,0, 1,0,0, 0,1,0], triangles: [0,1,2]}},
    );
    a.locked = true;
    b.name = 'Zylinder';
    b.color = '#315f88';
  });
  const {meshes} = await ok('solids.view', {text});
  assert.deepEqual(meshes.map(mesh => mesh.id), ['body-a', 'body-b']);
  assert.deepEqual(meshes[0].transform, translation(30, 0, 0));
  assert.deepEqual(meshes[1].transform, translation(-50, 20, 5));
  assert.equal(meshes[1].color, '#315f88');
  const picked = await ok('solids.select', {text, id: 'body-b'});
  assert.deepEqual(meshes[1].mesh, picked.meshes[0].mesh);
  const subset = await ok('solids.view', {text, ids: ['mesh', 'hidden', 'body-b', 'negative']});
  assert.deepEqual(subset.meshes.map(mesh => mesh.id), ['body-b']);
  assert.deepEqual(await ok('solids.view', {text, ids: []}), {meshes: []});
  assert.equal((await ask('solids.view', {text, ids: ['body-b', 'body-b']})).code, 'INVALID_BODIES');
});

test('native Box, Cylinder and Sphere dimensions survive reopen, edit, reapplication and Undo/Redo', async () => {
  const parts = [
    {type: 'box', size: [20, 10, 5], next: [24, 12, 6], volume: ([x, y, z]) => x * y * z},
    {type: 'cylinder', size: [12, 12, 10], next: [16, 16, 12], volume: ([d, ,h]) => Math.PI * d ** 2 * h / 4},
    {type: 'sphere', size: [10, 10, 10], next: [14, 14, 14], volume: ([d]) => Math.PI * d ** 3 / 6},
  ];
  const commit = ({revision}, {previewId}) => ok('project.apply', {revision, previewId});
  let confirmed = await ok('project.load', {});
  for (const [index, {type, size}] of parts.entries()) {
    const transform = [0,1,0,0, -1,0,0,0, 0,0,1,0, 40 + index * 60,-30,7,1];
    const body = {id: type, name: 'Original ' + type, recipe: {type, size}, transform};
    const preview = await ok('project.preview', {revision: confirmed.revision, body});
    assert.deepEqual(await ok('project.state', {}), confirmed);
    confirmed = await commit(confirmed, preview);
  }
  const withMetadata = projectWith(confirmed.text, project => {
    project.nodes[0].color = '#224466';
    project.nodes[0].opacity = .6;
    project.nodes[0].locked = false;
    project.nodes[0].metadata = {notes: 'Vorhandener Quader', tags: ['Maßquelle']};
    project.nodes[0].recipe.params = {edgeStyle: 'none'};
  });
  confirmed = await ok('project.load', {text: withMetadata});
  assert.equal(confirmed.text, withMetadata);
  assert.equal(confirmed.undo, 0);

  for (const part of parts) {
    const before = JSON.parse(confirmed.text);
    const inspected = await ok('solids.inspect', {text: confirmed.text, ids: [part.type]});
    near(inspected.bodies[0].volume, part.volume(part.size), 0.001, part.type);
    const preview = await ok('project.preview', {
      revision: confirmed.revision, edit: {id: part.type, size: part.next},
    });
    assert.deepEqual(await ok('project.state', {}), confirmed);
    const after = JSON.parse(preview.text);
    for (const [index, original] of before.nodes.entries()) {
      if (original.id !== part.type) {
        assert.deepEqual(after.nodes[index], original);
        continue;
      }
      const {recipe, brep, stats, ...unchanged} = original;
      const {recipe: next, brep: nextBrep, stats: nextStats, ...remaining} = after.nodes[index];
      assert.deepEqual(remaining, unchanged);
      assert.deepEqual(next, {...recipe, size: part.next});
      assert.notEqual(nextBrep.data, brep.data);
      assert.equal(nextStats.solids, 1);
    }
    const [resized] = (await ok('solids.inspect', {text: preview.text, ids: [part.type]})).bodies;
    near(resized.volume, part.volume(part.next), 0.001, part.type);
    nearAll(resized.worldBounds.size, [part.next[1], part.next[0], part.next[2]], 1e-5, part.type);
    nearAll(centreOffset(resized), inspected.bodies[0].transform.slice(12, 15), 1e-5, part.type + ' Lage');
    const applied = await commit(confirmed, preview);
    assert.equal(applied.text, preview.text);
    const restored = await ok('project.undo', {revision: applied.revision});
    assert.equal(restored.text, confirmed.text);
    const redone = await ok('project.redo', {revision: restored.revision});
    assert.equal(redone.text, applied.text);
    confirmed = await ok('project.load', {text: redone.text});
  }
});

test('primitive edit validates against the confirmed revision and rejects incompatible intent', async () => {
  const start = await ok('project.load', {text: state.text});
  const dimensions = {id: 'body-a', size: [41, 21, 11]};
  const preview = await ok('project.preview', {revision: start.revision, edit: dimensions});
  await ok('project.discard', {revision: start.revision});
  assert.equal((await ask('project.apply', {revision: start.revision, previewId: preview.previewId})).code, 'UNKNOWN_PREVIEW');
  assert.equal((await ask('project.preview', {revision: 'old', edit: dimensions})).code, 'STALE_REVISION');
  assert.equal((await ask('project.preview', {revision: start.revision, body: box('both'), edit: dimensions})).code, 'INVALID_PAYLOAD');
  for (const size of [[1, 2], [1, , 2], [0, 1, 2], [Infinity, 1, 2], [10001, 1, 2], ['3', 1, 2]]) {
    const error = await ask('project.preview', {revision: start.revision, edit: {id: 'body-a', size}});
    assert.equal(error.code, 'INVALID_PRIMITIVE_SIZE');
  }
  assert.equal((await ask('project.preview', {revision: start.revision, edit: {id: 'body-b', size: [16, 17, 30]}})).code,
    'INVALID_PRIMITIVE_SIZE');
  assert.deepEqual(await ok('project.state', {}), start);
});

test('extra tablet ground shapes have native volume and keep unedited recipe parameters', async () => {
  const shapes = [
    [{type: 'cone', size: [24, 24, 20], params: {topDiameter: 12}}, Math.PI * 20 * (144 + 72 + 36) / 3],
    [{type: 'roundbox', size: [40, 30, 10], params: {edgeSize: 4}}, (1200 - (4 - Math.PI) * 16) * 10],
    [{type: 'tube', size: [24, 24, 20], params: {wall: 3, edgeScope: 'top'}}, Math.PI * (144 - 81) * 20],
    [{type: 'hexagon', size: [40 / Math.sqrt(3), 20, 12]}, Math.sqrt(3) * 200 * 12],
    [{type: 'pyramid', size: [30, 30, 22]}, 6600],
  ];
  let current = await ok('project.load', {text: serializeCadProject(createCadProject())});
  for (const [recipe, volume] of shapes) {
    const preview = await ok('project.preview', {revision: current.revision, body: {id: recipe.type, recipe}});
    current = await ok('project.apply', {revision: current.revision, previewId: preview.previewId});
    const [body] = (await ok('solids.inspect', {text: current.text, ids: [recipe.type]})).bodies;
    near(body.volume, volume, 0.001, recipe.type);
    nearAll(body.localBounds.size, recipe.size, 1e-5, recipe.type);
  }

  const invalid = await ask('project.preview', {revision: current.revision, edit: {
    id: 'tube', size: [24, 24, 20], params: {topDiameter: 2},
  }});
  assert.equal(invalid.code, 'INVALID_PRIMITIVE_PARAMS');
  const tooThick = await ask('project.preview', {revision: current.revision, edit: {
    id: 'tube', size: [24, 24, 20], params: {wall: 12},
  }});
  assert.match(tooThick.error, /Rohrwand/);
  assert.deepEqual(await ok('project.state', {}), current);

  const preview = await ok('project.preview', {revision: current.revision, edit: {
    id: 'tube', size: [26, 26, 21], params: {wall: 4},
  }});
  const applied = await ok('project.apply', {revision: current.revision, previewId: preview.previewId});
  const reopened = await ok('project.load', {text: applied.text});
  const tube = JSON.parse(reopened.text).nodes.find(node => node.id === 'tube');
  assert.deepEqual(tube.recipe.params, {wall: 4, edgeScope: 'top'});
  assert.ok(tube.brep);
});

test('protected, nested, dependent and legacy native shapes retain all saved data', async () => {
  const target = 'body-a';
  const resize = {id: target, size: [60, 20, 10]};
  for (const [mutate, code] of [
    [project => { project.nodes[0].locked = true; }, 'LOCKED_CAD_OBJECT'],
    [project => { project.layers[0].locked = true; }, 'LOCKED_CAD_OBJECT'],
    [project => { project.nodes[0].hidden = true; }, 'SOLID_NOT_VISIBLE'],
    [project => { project.layers[0].hidden = true; }, 'SOLID_NOT_VISIBLE'],
    [project => { project.nodes[0].suppressed = true; }, 'SOLID_NOT_VISIBLE'],
    [project => {
      project.folders.push(
        {id: 'parent', name: 'Gesperrt', hidden: false, locked: true, layerId: 'default', parentId: null},
        {id: 'child', name: 'Teilordner', hidden: false, locked: false, layerId: 'default', parentId: 'parent'},
      );
      project.nodes[0].folderId = 'child';
    }, 'LOCKED_CAD_OBJECT'],
    [project => {
      const original = project.nodes[0];
      const {recipe, ...group} = original;
      project.nodes[0] = {...group, id: 'group', source: 'group', operation: 'union', children: [original]};
    }, 'SOLID_NOT_FOUND'],
    [project => {
      project.projectParameters = {version: 1, parameters: [{id: 'width', name: 'breite', value: 40}],
        bindings: [{id: 'bound', parameterId: 'width', target: {rootId: target, path: []}, field: 'size.0'}],
        variants: [], activeVariantId: null};
    }, 'CAD_DEPENDENCIES_UNSUPPORTED'],
  ]) {
    const text = projectWith(state.text, mutate);
    const start = await ok('project.load', {text});
    const error = await ask('project.preview', {revision: start.revision, edit: resize});
    assert.equal(error.code, code);
    assert.deepEqual(await ok('project.state', {}), start);
  }
  const ellipse = {id: 'ellipse', recipe: {type: 'cylinder', size: [10, 14, 20]}};
  const ellipseResult = await ok('solids.create', {bodies: [ellipse]});
  nearAll(ellipseResult.bodies[0].localBounds.size, ellipse.recipe.size, 1e-5, 'Legacy-Zylinder');

  // The tablet WASM kernel cannot construct a new nonuniform sphere. Check
  // that an existing BRep remains intact when its saved legacy recipe is read.
  const sphere = {id: 'sphere', recipe: {type: 'sphere', size: [10, 10, 10]}};
  const sphereResult = await ok('solids.create', {bodies: [sphere]});
  const legacySphere = projectWith(sphereResult.text, project => {
    project.nodes[0].recipe.size = [10, 14, 16];
  });
  for (const text of [ellipseResult.text, legacySphere]) {
    const start = await ok('project.load', {text});
    assert.equal(start.text, text);
    const {id} = JSON.parse(text).nodes[0];
    const error = await ask('project.preview', {revision: start.revision, edit: {id, size: [8, 8, 8]}});
    assert.equal(error.code, 'SOLID_NOT_EDITABLE');
    assert.deepEqual(await ok('project.state', {}), start);
  }
});

test('inspect reopens the desktop-style affine placement without changing the project', async () => {
  const original = await ok('solids.create', {bodies: [
    {id: 'grundplatte', recipe: {type: 'box', size: [20, 12, 6]}},
    {id: 'abstandszylinder', recipe: {type: 'cylinder', size: [8, 8, 10]}, transform: translation(-17, 11, 10)},
  ]});
  const desktop = projectWith(original.text, project => {
    project.nodes[0].transform = [0,1.2,0,0, -1,0,0,0, 0,0,1,0, 18,-8,3,1];
  });
  const opened = await ok('project.load', {text: desktop});
  const {bodies: [plate, spacer]} = await ok('solids.inspect', {text: opened.text, revision: opened.revision});
  assert.deepEqual(plate.localBounds.size, [20, 12, 6]);
  nearAll(plate.worldBounds.min, [12, -20, 0], 1e-7, 'Platte Minimum');
  nearAll(plate.worldBounds.max, [24, 4, 6], 1e-7, 'Platte Maximum');
  nearAll(plate.worldBounds.size, [12, 24, 6], 1e-7, 'Platte Maße');
  near(plate.volume, 1728, 1e-7, 'Platte Volumen');
  assert.equal(plate.solids, 1);
  assert.deepEqual(spacer, original.bodies[1]);
  assert.equal(opened.text, desktop);
  assert.deepEqual(await ok('project.state', {}), opened);
});

test('inspect sheared reflected sphere uses native support and determinant, including cached translations', async () => {
  const original = await ok('solids.create', {
    bodies: [{id: 'sphere', recipe: {type: 'sphere', size: [10, 10, 10]}}],
  });
  // Triangular shear/reflection. det = -3, and each sphere support radius
  // is r times the Euclidean length of its corresponding matrix row.
  const transform = [-2,0,0,0, .7,1.5,0,0, .35,.3,1,0, 18,-8,3,1];
  const affine = projectWith(original.text, project => {
    project.nodes[0].transform = transform;
    project.nodes[0].stats.volume = 1;
  });
  const rows = [[-2, .7, .35], [0, 1.5, .3], [0, 0, 1]];
  const support = rows.map(row => 5 * Math.hypot(...row));
  const [body] = (await ok('solids.inspect', {text: affine})).bodies;
  near(body.volume, 3 * Math.PI * 10 ** 3 / 6, 1e-6, 'Kugel Volumen');
  nearAll(body.worldBounds.min, support.map((d, i) => transform[12+i] - d), 1e-6, 'Kugel Minimum');
  nearAll(body.worldBounds.max, support.map((d, i) => transform[12+i] + d), 1e-6, 'Kugel Maximum');
  nearAll(body.localBounds.size, [10, 10, 10], 1e-6, 'Kugel lokale Maße');
  assert.equal(body.solids, 1);
  const moved = projectWith(affine, project => {
    project.nodes[0].transform[12] += 7;
    project.nodes[0].transform[14] -= 9;
  });
  const [translated] = (await ok('solids.inspect', {text: moved})).bodies;
  assert.equal(translated.volume, body.volume);
  assert.deepEqual(translated.worldBounds.size, body.worldBounds.size);
  nearAll(translated.worldBounds.center, [25, -8, -6], 1e-6, 'Kugel verschobener Mittelpunkt');
});

test('selected single part follows native STEP import, export and reimport with preserved world geometry', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'step-source', name: 'Translated test body', recipe: {type: 'box', size: [24,15,8]},
      transform: [0,1,0,0, -1,0,0,0, 0,0,1,0, 32,-17,21,1]},
    {id: 'keep', recipe: {type: 'cylinder', size: [4,4,4]}, transform: translation(-30,0,0)},
  ]});
  const started = await ok('project.load', {text: fixture.text});
  const first = await ok('project.exportStep', {id: 'step-source', revision: started.revision});
  assert.match(new TextDecoder().decode(first.bytes.subarray(0, 80)), /^ISO-10303-21;/);
  assert.equal((await ok('project.state')).text, started.text);

  const rejected = await ask('project.previewStep', {revision: started.revision, name: 'broken', bytes: new Uint8Array([0,1,2])});
  assert.ok(rejected.error);
  assert.equal((await ok('project.state')).text, started.text);
  const imported = await ok('project.previewStep', {revision: started.revision, name: 'First STEP', bytes: first.bytes});
  const original = parseCadProject(started.text).nodes;
  assert.deepEqual(parseCadProject(imported.text).nodes.slice(0, 2), original);
  assert.equal(parseCadProject(imported.text).nodes[2].source, 'step');
  assert.equal((await ok('project.state')).text, started.text);
  const confirmed = await ok('project.apply', {revision: started.revision, previewId: imported.previewId});

  const exported = await ok('project.exportStep', {id: imported.resultId, revision: confirmed.revision});
  const fresh = await ok('project.load', {text: serializeCadProject(createCadProject())});
  const reimported = await ok('project.previewStep', {revision: fresh.revision, name: 'Reimported STEP', bytes: exported.bytes});
  const {bodies: [body]} = await ok('solids.inspect', {text: reimported.text});
  assert.equal(body.id, reimported.resultId);
  assert.equal(body.solids, 1);
  near(body.volume, 2880);
  nearAll(body.worldBounds.min, [24.5,-29,17], 1e-7, 'STEP Minimum');
  nearAll(body.worldBounds.max, [39.5,-5,25], 1e-7, 'STEP Maximum');
});

test('STEP export of a multicolor union preserves the single solid rather than exporting its color regions', async () => {
  const fixture = await ok('solids.create', {bodies: [
    {id: 'left', recipe: {type: 'box', size: [8,10,10]}, transform: translation(-2,0,0)},
    {id: 'right', recipe: {type: 'box', size: [8,10,10]}, transform: translation(2,0,0)},
  ]});
  const base = await ok('project.load', {text: fixture.text});
  const union = await ok('project.preview', booleanPreview(base.revision, 'union', 'left', 'right'));
  const colorized = projectWith(union.text, draft => {
    const root = draft.nodes[0];
    root.multicolor = true;
    root.children[0].color = '#112233';
    root.children[1].color = '#aabbcc';
  });
  const started = await ok('project.load', {text: colorized});
  const exported = await ok('project.exportStep', {id: union.resultId, revision: started.revision});
  const imported = await ok('project.previewStep', {revision: started.revision, name: 'Reimport', bytes: exported.bytes});
  const [node, reimported] = parseCadProject(imported.text).nodes;
  assert.equal(node.multicolor, true);
  assert.equal(reimported.stats.solids, 1);
  near(reimported.stats.volume, 1200);
  nearAll(reimported.stats.bounds.min, [-6,-5,-5], 1e-7, 'STEP Minimum');
  nearAll(reimported.stats.bounds.max, [6,5,5], 1e-7, 'STEP Maximum');
});

test('curved face and pen edge hits resolve to the same native domains after display remeshing', async () => {
  const created = await ok('solids.create', {bodies: [{
    id: 'cylinder', recipe: {type: 'cylinder', size: [30,30,14]}, transform: translation(6,8,1),
  }]});
  const started = await ok('project.load', {text: created.text});
  const payload = {text: started.text, revision: started.revision, id: 'cylinder'};
  const {edges} = await ok('solids.topology', {...payload, kind: 'edge'});
  const top = edges.find(edge => edge.reference.origin.featureId === 'cylinder-rim-top');
  assert.equal(top.reference.kind, 'edge');
  assert.match(top.reference.topologyId, /^[a-f0-9]{64}$/);
  assert.match(top.reference.anchor.edgeDomain.data, /Triangulations 0/);
  assert.notEqual(top.edgeToken, edges.find(edge => edge.reference.origin.featureId === 'cylinder-rim-bottom').edgeToken);

  const rect = {left: 9, top: 14, width: 830, height: 510};
  const camera = new PerspectiveCamera(38, rect.width / rect.height, 0.1, 400);
  camera.position.set(25,-52,39);
  camera.up.set(0,0,1);
  camera.lookAt(6,8,1);
  camera.updateMatrixWorld(true);
  const edgePoint = new Vector3(6 + 15 * Math.cos(-1.05), 8 + 15 * Math.sin(-1.05), 8).project(camera);
  const pen = {clientX: rect.left + (edgePoint.x + 1) * rect.width / 2,
    clientY: rect.top + (1 - edgePoint.y) * rect.height / 2};
  const facePointer = new Vector3(6 + 15 * Math.cos(-1.05), 8 + 15 * Math.sin(-1.05), 1).project(camera);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(facePointer.x, facePointer.y), camera);
  const references = [], triangleCounts = [], displayHits = [];
  const offscreenMouse = {clientX: -20, clientY: -20};
  for (const quality of ['standard', 'coarse']) {
    const {meshes: [record]} = await ok('solids.view', {...payload, quality});
    triangleCounts.push(record.mesh.triangles.length / 3);
    const mesh = new Mesh(cadDisplayGeometry(record.mesh), new MeshBasicMaterial({side: DoubleSide}));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(record.transform);
    mesh.updateMatrixWorld(true);
    try {
      const hit = cadVisibleRayHit(ray, [], [mesh]);
      assert.ok(hit);
      displayHits.push(hit.point.toArray());
      const faceIndex = cadFaceGroupAtTriangle(mesh.geometry.userData.cadFaceGroups, hit.faceIndex);
      const {face} = await ok('solids.topology', {...payload, kind: 'face', quality, faceIndex, point: hit.point.toArray()});
      assert.equal(face.kind, 'face');
      assert.match(face.topologyId, /^[a-f0-9]{64}$/);
      near(Math.hypot(...face.anchor.point.slice(0,2)), 15, 1e-7, 'Native cylinder radius');
      near(Math.hypot(...face.anchor.normal), 1);
      near(face.anchor.normal[2], 0);
      assert.deepEqual(face.origin, {rootId: 'cylinder', path: []});
      references.push(face.topologyId);
      assert.equal(pickTabletCadEdge(edges, camera, [mesh], rect, pen, tabletCadDisplayQualities[quality].deflection),
        top.edgeToken);
      assert.equal(pickTabletCadEdge(edges, camera, [mesh], rect, offscreenMouse, tabletCadDisplayQualities[quality].deflection), null);
    } finally {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  assert.ok(triangleCounts[0] > triangleCounts[1]);
  assert.ok(new Vector3(...displayHits[0]).distanceTo(new Vector3(...displayHits[1])) > 0.001);
  assert.equal(references[0], references[1]);
  assert.deepEqual(await ok('project.state'), started);
});

test('native topology rejects stale projects, invisible bodies and mismatched face hits', async () => {
  const created = await ok('solids.create', {bodies: [
    {id: 'box', recipe: {type: 'box', size: [30,20,10]}},
    {id: 'hidden', recipe: {type: 'box', size: [10,10,10]}, transform: translation(30,0,0)},
  ]});
  const text = projectWith(created.text, project => {project.nodes[1].hidden = true;});
  const started = await ok('project.load', {text});
  const request = {text, revision: started.revision, id: 'box'};
  assert.equal((await ask('solids.topology', {...request, revision: 'stale', kind: 'edge'})).code, 'STALE_REVISION');
  assert.equal((await ask('solids.topology', {...request, id: 'hidden', kind: 'edge'})).code, 'SOLID_NOT_VISIBLE');
  assert.equal((await ask('solids.topology', {...request, kind: 'face', faceIndex: null, point: [0,0,0]})).code, 'INVALID_PAYLOAD');
  assert.equal((await ok('solids.topology', {...request, kind: 'face', faceIndex: 1, point: [0,200,0]})).face, null);
  assert.deepEqual(await ok('project.state'), started);
});

test('photo face returns the selected planar contour in world millimetres without changing the model', async () => {
  const created = await ok('solids.create', {bodies: [
    {id: 'box', recipe: {type: 'box', size: [30,20,10]}},
    {id: 'cylinder', recipe: {type: 'cylinder', size: [12,12,8]}, transform: translation(60,0,0)},
    {id: 'stretched', recipe: {type: 'cylinder', size: [12,12,8]}, transform: translation(90,0,0)},
    {id: 'hidden', recipe: {type: 'box', size: [4,4,4]}},
  ]});
  const placement = [0,2,0,0, 1,0.5,0,0, 0,0,1.5,0, 6,8,1,1];
  const text = projectWith(created.text, project => {
    project.nodes[0].transform = placement;
    project.nodes[2].transform[0] = 2;
    project.nodes[3].hidden = true;
  });
  const started = await ok('project.load', {text});
  const {revision} = started;
  const {meshes} = await ok('project.view', {revision});
  async function pick(id, from, direction) {
    const record = meshes.find(entry => entry.id === id);
    const mesh = new Mesh(cadDisplayGeometry(record.mesh), new MeshBasicMaterial({side: DoubleSide}));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(record.transform);
    mesh.updateMatrixWorld(true);
    try {
      const hit = cadVisibleRayHit(new Raycaster(new Vector3(...from), new Vector3(...direction)), [], [mesh]);
      assert.ok(hit);
      const faceIndex = cadFaceGroupAtTriangle(mesh.geometry.userData.cadFaceGroups, hit.faceIndex);
      const {face} = await ok('solids.topology', {text, revision, id, kind: 'face', faceIndex, point: hit.point.toArray()});
      assert.equal(face.kind, 'face');
      return faceIndex;
    } finally {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  const faceIndex = await pick('box', [7,10,20], [0,0,-1]);
  const request = {revision, id: 'box', faceIndex};
  const {sketch, frame} = await ok('project.photoFace', request);
  const resolved = resolveCadSketch(sketch);
  near(resolved.area, 1200);
  const basis = new Matrix4().fromArray(frame);
  near(basis.determinant(), 1);
  nearAll(frame.slice(8,11), [0,0,1], 1e-8, 'Outward normal');
  const corners = resolved.elements.map(({start}) => new Vector3(...start, 0).applyMatrix4(basis));
  for (const x of [-15,15]) for (const y of [-10,10]) {
    const expected = new Vector3(x,y,5).applyMatrix4(new Matrix4().fromArray(placement));
    assert.ok(corners.some(corner => corner.distanceTo(expected) < 1e-7));
  }

  const cap = await pick('cylinder', [61,1,20], [0,0,-1]);
  const circle = await ok('project.photoFace', {revision, id: 'cylinder', faceIndex: cap});
  near(resolveCadSketch(circle.sketch).area, 36 * Math.PI);
  const side = await pick('cylinder', [70,0,0], [-1,0,0]);
  assert.equal((await ask('project.photoFace', {revision, id: 'cylinder', faceIndex: side})).code, 'FACE_SKETCH_NOT_PLANAR');
  const ellipse = await pick('stretched', [91,1,20], [0,0,-1]);
  assert.equal((await ask('project.photoFace', {revision, id: 'stretched', faceIndex: ellipse})).code, 'FACE_SKETCH_UNSUPPORTED_CURVE');
  assert.equal((await ask('project.photoFace', {...request, faceIndex: null})).code, 'FACE_SKETCH_INVALID_FACE');
  assert.equal((await ask('project.photoFace', {...request, faceIndex: 21})).code, 'FACE_SKETCH_FACE_LOST');
  assert.equal((await ask('project.photoFace', {...request, id: 'hidden'})).code, 'SOLID_NOT_VISIBLE');
  assert.equal((await ask('project.photoFace', {...request, revision: 'stale'})).code, 'STALE_REVISION');
  assert.deepEqual(await ok('project.state'), started);
});

test('holder edge previews R2 after correcting an excessive radius, roundtrips and undoes', async () => {
  const created = await ok('solids.create', {bodies: [
    {id: 'base', name: 'Ground plate', recipe: {type: 'box', size: [40,30,20]}},
    {id: 'lug', name: 'Holder support', recipe: {type: 'box', size: [16,12,16]}, transform: translation(-8,0,17)},
    {id: 'untouched', recipe: {type: 'sphere', size: [12,12,12]}, transform: translation(50,0,0)},
  ]});
  const initial = await ok('project.load', {text: created.text});
  const joined = await ok('project.preview', booleanPreview(initial.revision, 'union', 'base', 'lug'));
  const original = await ok('project.apply', {revision: initial.revision, previewId: joined.previewId});
  const [holder, untouched] = parseCadProject(original.text).nodes;
  assert.equal(holder.id, joined.resultId);
  const {edges} = await ok('solids.topology', {text: original.text, revision: original.revision, id: holder.id, kind: 'edge'});
  const target = edges.find(edge => edge.reference.anchor.point.every((value, i) => Math.abs(value - [20,-15,0][i]) < 1e-6));
  assert.ok(target);
  assert.deepEqual(target.reference.origin.path, ['base']);
  const finish = {id: holder.id, edgeId: target.edgeToken, kind: 'round'};
  const large = await ask('project.preview', {revision: original.revision, finish: {...finish, amount: 60}});
  assert.equal(large.code, 'CAD_FINISH_FAILED');
  assert.deepEqual(await ok('project.state'), original);
  const badSelection = await ask('project.preview', {revision: original.revision, finish: {...finish, edgeId: '0'.repeat(64), amount: 2}});
  assert.equal(badSelection.code, 'CAD_EDGE_LOST');

  const proposal = await ok('project.preview', {revision: original.revision, finish: {...finish, amount: 2}});
  assert.equal(proposal.resultId, holder.id);
  const [rounded, other] = parseCadProject(proposal.text).nodes;
  assert.deepEqual(other, untouched);
  assert.deepEqual(rounded.children, holder.children);
  assert.deepEqual(rounded.finish.steps[0].edges, [target.reference]);
  const expected = 26880 - 80 * (1 - Math.PI / 4);
  near(rounded.stats.volume, expected);
  assert.equal(rounded.stats.solids, 1);
  assert.deepEqual(await ok('project.state'), original);

  const confirmed = await ok('project.apply', {revision: original.revision, previewId: proposal.previewId});
  const undone = await ok('project.undo', {revision: confirmed.revision});
  assert.equal(undone.text, original.text);
  const redone = await ok('project.redo', {revision: undone.revision});
  assert.equal(redone.text, confirmed.text);
  const reopened = await ok('project.load', {text: confirmed.text});
  const {bodies: [checked]} = await ok('solids.inspect', {text: reopened.text, ids: [holder.id]});
  assert.equal(checked.solids, 1);
  near(checked.volume, expected);
});

test('desktop and tablet recompute a later chamfer after changing a reopened Ø6 bore to Ø8', async () => {
  const created = await ok('solids.create', {bodies: [
    {id: 'plate', recipe: {type: 'box', size: [30,20,10]}, transform: translation(20,-10,4)},
    {id: 'other', recipe: {type: 'sphere', size: [10,10,10]}, transform: translation(60,0,0)},
  ]});
  const initial = await ok('project.load', {text: created.text});
  const bore = await ok('project.preview', {revision: initial.revision,
    drill: {id: 'plate', point: [20,-10,9], diameter: 6, depth: 4, through: false}});
  const drilled = await ok('project.apply', {revision: initial.revision, previewId: bore.previewId});
  const edgeRequest = {...drilled, id: bore.resultId, kind: 'edge'};
  const {edges} = await ok('solids.topology', edgeRequest);
  const outer = edges.find(edge => edge.reference.anchor.point.every((value, axis) => Math.abs(value - [35,-20,4][axis]) < 1e-6));
  assert.ok(outer);
  const later = await ok('project.preview', {revision: drilled.revision,
    finish: {id: bore.resultId, edgeId: outer.edgeToken, kind: 'chamfer', amount: 1}});
  const reopened = await ok('project.load', {text: later.text});
  const project = parseCadProject(reopened.text);
  const [holder, other] = project.nodes;
  const [target] = cadEditableDrillFeatures(holder);
  assert.deepEqual(target.path, [holder.children[0].id]);
  assert.equal(target.drill.diameter, 6);
  const request = {id: holder.id, diameter: 8, depth: 4, through: false};

  const {default: loadOCCT} = await import('replicad-opencascadejs');
  const wasm = import.meta.resolve('replicad-opencascadejs/wasm');
  const oc = await loadOCCT({wasmBinary: await readFile(fileURLToPath(wasm))});
  const service = createCadService({oc, finish: createCadFinishNative({oc})});
  try {
    const transactions = createCadTransactions({initial: project, build: service.rebuild});
    const tools = createCadToolsNative({oc, service, transactions});
    const edited = await tools.previewEditDrill({id: holder.id, path: target.path,
      patch: {diameter: 8}, revision: transactions.revision()});
    transactions.apply({revision: transactions.revision(), previewId: edited.previewId});
    const pc = parseCadProject(transactions.serialize()).nodes[0];
    const next = await ok('project.load', {text: transactions.serialize()});
    const [mobile, untouched] = parseCadProject(next.text).nodes;
    assert.deepEqual(mobile.finish, holder.finish);
    assert.deepEqual(untouched, other);
    assert.equal(mobile.children[0].drill.diameter, 8);
    assert.deepEqual(mobile.children[0].drill.anchor, target.drill.anchor);
    near(service.inspect(pc).volume, 6000 - 5 - 64 * Math.PI);
  } finally {
    service.dispose();
  }

  await ok('project.load', {text: reopened.text});
  const preview = await ok('project.preview', {revision: reopened.revision, drill: request});
  assert.equal(preview.drillRepair, undefined);
  assert.deepEqual(parseCadProject(preview.text).nodes[0].finish, holder.finish);
  assert.deepEqual(await ok('project.state'), reopened);

  await ok('project.load', {text: reopened.text});
  const rimEdges = await ok('solids.topology', {text: reopened.text, revision: reopened.revision, id: holder.id, kind: 'edge'});
  const rim = rimEdges.edges.find(edge => edge.reference.anchor.curveType === 'circle' &&
    edge.reference.anchor.point[2] === 9);
  assert.ok(rim);
  const rimFinish = await ok('project.preview', {revision: reopened.revision,
    finish: {id: holder.id, edgeId: rim.edgeToken, kind: 'chamfer', amount: 1}});
  const original = await ok('project.load', {text: rimFinish.text});
  const repair = await ok('project.preview', {revision: original.revision, drill: request});
  assert.equal(repair.previewId, undefined);
  assert.deepEqual(await ok('project.state'), original);
  assert.equal((await ask('project.apply', {revision: original.revision, previewId: 'repair'})).code, 'UNKNOWN_PREVIEW');
  const candidate = repair.drillRepair;
  assert.equal(candidate.kind, 'chamfer');
  assert.equal(candidate.amount, 1);
  const provisional = parseCadProject(candidate.text).nodes[0];
  assert.equal(provisional.children[0].drill.diameter, 8);
  assert.deepEqual(provisional.finish, holder.finish);
  const bad = {stepId: candidate.stepId, edgeIndex: candidate.edgeIndex, edgeId: rim.edgeToken};
  assert.equal((await ask('project.preview', {revision: original.revision, drill: {...request, rebind: [bad]}})).code, 'INVALID_CAD_DRILL');
  const replacement = candidate.edges.find(edge => edge.reference.anchor.curveType === 'circle' &&
    edge.reference.anchor.point[2] === 9);
  assert.ok(replacement);
  const rebound = await ok('project.preview', {revision: original.revision,
    drill: {...request, rebind: [{...bad, edgeId: replacement.edgeToken}]}});
  const committed = await ok('project.apply', {revision: original.revision, previewId: rebound.previewId});
  assert.equal((await ask('project.preview', {revision: original.revision,
    drill: {...request, rebind: [{...bad, edgeId: replacement.edgeToken}]}})).code, 'STALE_REVISION');
  const [edited, unchanged] = parseCadProject(committed.text).nodes;
  assert.equal(edited.children[0].drill.diameter, 8);
  assert.deepEqual(edited.finish.steps[0], holder.finish.steps[0]);
  assert.equal(edited.finish.steps[1].id, candidate.stepId);
  assert.deepEqual(edited.finish.steps[1].edges, [replacement.reference]);
  assert.deepEqual(unchanged, other);
  near(edited.stats.volume, 6000 - 5 - (64 + 13 / 3) * Math.PI);
  assert.equal((await ok('project.undo', {revision: committed.revision})).text, original.text);
});

test('100 independently placed screws share display buffers and retain their exact IDs and measures', async () => {
  const created = await ok('solids.create', {bodies: [
    {id:'shank', recipe:{type:'cylinder', size:[6,6,12]}, transform:translation(0,0,-4)},
    {id:'head', recipe:{type:'hexagon', size:[9,9,3]}, transform:translation(0,0,2.8)},
  ]});
  const start = await ok('project.load', {text:created.text});
  const bolt = await ok('project.preview', booleanPreview(start.revision, 'union', 'shank', 'head'));
  const project = parseCadProject(bolt.text);
  const {children, operation, ...boltBody} = project.nodes[0];
  const original = {...boltBody, source:'step'};
  const nodes = Array.from({length:100}, (_, i) => ({...original, id:'screw-' + i,
    name:'Schraube ' + (i + 1), transform:translation(i % 10 * 11, Math.floor(i / 10) * 11, 0)}));
  const text = serializeCadProject({...project, nodes});
  const coarse = await ok('solids.view', {text, quality:'coarse', shareMeshes:true});
  assert.equal(coarse.meshes.filter(record => record.mesh).length, 1);
  const decoded = createCadDisplayDecoder().decode(coarse.meshes);
  assert.equal(decoded.length, 100);
  const shared = decoded[0].mesh;
  for (let i = 0; i < decoded.length; i++) {
    assert.equal(decoded[i].id, nodes[i].id);
    assert.equal(decoded[i].mesh, shared);
    assert.deepEqual(decoded[i].transform, nodes[i].transform);
  }
  const {meshes:[fine]} = await ok('solids.view', {text, quality:'standard', ids:['screw-99'], shareMeshes:true});
  assert.equal(fine.id, 'screw-99');
  assert.ok(fine.mesh.triangles.length > shared.triangles.length);
  const {bodies:[body]} = await ok('solids.inspect', {text, ids:['screw-99']});
  assert.equal(body.id, 'screw-99');
  near(body.volume, original.stats.volume);
  const loaded = await ok('project.load', {text});
  assert.equal(loaded.text, text);
});

test('STEP assembly preserves both nested occurrences, local geometry, placement and independent selection', async () => {
  const bytes = new Uint8Array(await readFile(new URL('./fixtures/repeated-step-assembly.step', import.meta.url)));
  for (const assembly of [true, false]) {
    const initial = await ok('project.load');
    const preview = await ok('project.previewStep', {revision:initial.revision, name:'Gestell.step', bytes, assembly});
    const project = parseCadProject(preview.text);
    assert.deepEqual(project.folders.map(folder => folder.name),
      ['Gestell','K25 Prüfgestell','Unterbau links','Unterbau rechts']);
    const [file,root,left,right] = project.folders;
    assert.deepEqual([root.parentId,left.parentId,right.parentId],[file.id,root.id,root.id]);
    assert.deepEqual(project.nodes.map(node=>node.name),['Bolzen A','Bolzen B','Bolzen A','Bolzen B']);
    assert.deepEqual(project.nodes.map(node=>node.folderId),[left.id,left.id,right.id,right.id]);
    assert.deepEqual(project.nodes.map(node=>node.transform.slice(12,15)),[[40,0,4],[52,0,4],[80,24,4],[80,36,4]]);
    assert.equal(new Set(project.nodes.map(node=>node.brep.data)).size,1);
    for (const node of project.nodes) {
      near(node.stats.volume,32*Math.PI);
      assert.equal(node.stats.solids,1);
    }
    const display = await ok('solids.view',{text:preview.text,shareMeshes:true});
    assert.equal(display.meshes.filter(record=>record.mesh).length,1);
    const moved = project.nodes[3];
    const {bodies:[selected]} = await ok('solids.inspect',{text:preview.text,ids:[moved.id]});
    assert.equal(selected.id,moved.id);
    assert.deepEqual(selected.worldBounds.min.map(value=>Math.round(value)),[78,34,0]);
    assert.deepEqual(await ok('project.state'),initial);
    const after=await ok('project.apply',{revision:initial.revision,previewId:preview.previewId});
    assert.equal(parseCadProject(after.text).nodes.length,4);
    const undone=await ok('project.undo',{revision:after.revision});
    assert.equal(undone.text,initial.text);
  }
});

test('tablet front, side and section views match the desktop projection of a native holder', async () => {
  const solids = await ok('solids.create',{bodies:[
    {id:'base',recipe:{type:'box',size:[40,30,20]}},
    {id:'lug',recipe:{type:'box',size:[16,12,16]},transform:translation(-8,0,17)},
  ]});
  const initial = await ok('project.load',{text:solids.text});
  const preview = await ok('project.preview', booleanPreview(initial.revision,'union','base','lug'));
  const holder = await ok('project.apply',{revision:initial.revision,previewId:preview.previewId});
  const targetId = preview.resultId;
  const measured = await ok('project.drawingViews',{revision:holder.revision,targetId});
  assert.deepEqual(measured.views.map(view=>view.kind),['front','side','section']);
  const oc = await loadCadKernel({print(){},printErr(){}});
  const service = createCadService({oc});
  try {
    const desktop = createCadDrawingNative({oc,service}), doc = parseCadProject(holder.text);
    for (const {kind,section,projection} of measured.views) {
      assert.deepEqual(projection,desktop(doc,{ids:[targetId],view:kind,...(section?{section}:{})}));
      const {min,max}=projection.bounds;
      near(max[0]-min[0],kind==='side'?30:40);
      near(max[1]-min[1],35);
    }
    const svg = tabletCadDrawing(measured);
    assert.equal((svg.match(/data-drawing-view=/g)??[]).length,3);
    assert.match(svg,/Vorderansicht/);
    assert.match(svg,/Seitenansicht/);
    assert.match(svg,/Schnitt Y = 0 mm/);

    const visibleCurveIds = measured.views.flatMap(({projection}) =>
      projection.curves.filter(curve => !curve.hidden).map(curve => curve.id));
    const hiddenCurveCount = measured.views.reduce((count, {projection}) =>
      count + projection.curves.filter(curve => curve.hidden).length, 0);
    assert.ok(hiddenCurveCount > 0, 'The native holder fixture must contain hidden edges.');
    assert.equal((svg.match(/data-drawing-curve="[^"]+" stroke-dasharray=/g) ?? []).length, hiddenCurveCount);
    const withoutHidden = tabletCadDrawing(measured, {includeHidden:false});
    assert.deepEqual(Array.from(withoutHidden.matchAll(/data-drawing-curve="([^"]+)"/g), match => match[1]), visibleCurveIds);
    assert.doesNotMatch(withoutHidden, /stroke-dasharray=/);
    assert.doesNotMatch(tabletCadDrawing(measured, {forExport:true, includeHidden:false}), /stroke-dasharray=/);
    assert.match(tabletCadDrawing(measured, {forExport:true}), /stroke-dasharray=/);
  } finally { service.dispose(); }
  assert.deepEqual(await ok('project.state'),holder);
  assert.equal((await ask('project.drawingViews',{revision:initial.revision,targetId})).code,'STALE_REVISION');
});

test('local request previews four verified Ø8 bores, refuses wrong count/diameter/axis and undoes together', async () => {
  const created = await ok('solids.create',{bodies:[
    {id:'stock',name:'Montageplatte',recipe:{type:'box',size:[30,30,10]}},
    {id:'other',recipe:{type:'sphere',size:[10,10,10]},transform:translation(40,0,0)},
  ]});
  const base = await ok('project.load',{text:created.text});
  const bore = await ok('project.preview',{revision:base.revision,drill:{id:'stock',point:[-8,-8,5],diameter:6,depth:10,through:true}});
  const oc = await loadCadKernel({print(){},printErr(){}});
  const service = createCadService({oc});
  try {
    const store = createCadTransactions({initial:parseCadProject(bore.text),build:service.rebuild});
    const desktop = createCadToolsNative({oc,service,transactions:store});
    const pattern={version:1,kind:'grid',columns:2,rows:2,step:[16,0],rowStep:[0,16],skip:[]};
    const staged=await desktop.previewEditDrill({id:bore.resultId,revision:store.revision(),patch:{pattern}});
    store.apply({revision:store.revision(),previewId:staged.previewId});
    const original=await ok('project.load',{text:store.serialize()});
    const change=drillChangeFromQuestion('Ändere die vier Bohrungen auf 8 mm');
    assert.deepEqual(change,{count:4,diameter:8});
    assert.equal(drillChangeFromQuestion('Ändere die vier Bohrungen auf 8 Zoll'),null);
    const command={revision:original.revision,targetId:bore.resultId,...change};
    assert.equal((await ask('project.previewDrillBatch',{...command,count:3})).code,'AMBIGUOUS_CAD_DRILL_BATCH');
    const before=parseCadProject(original.text);
    const plan=planTabletDrillBatch(before,command);
    assert.throws(()=>verifyTabletDrillBatch(oc,before,plan),{code:'CAD_DRILL_CHECK_FAILED'});
    const pending=await ok('project.previewDrillBatch',command);
    assert.deepEqual(await ok('project.state'),original);
    const after=parseCadProject(pending.text);
    assert.deepEqual(after.nodes[1],before.nodes[1]);
    assert.equal(after.nodes[0].drill.diameter,8);
    assert.deepEqual(after.nodes[0].drill.pattern,pattern);
    const measured=pending.verification.targets[0].bores;
    assert.deepEqual(measured.map(b=>b.from),[[-8,-8,5],[8,-8,5],[-8,8,5],[8,8,5]]);
    assert.ok(measured.every(b=>b.diameter===8&&b.depth===10&&b.axis[2]===-1));
    near(after.nodes[0].stats.volume,9000-640*Math.PI);
    const wrong=structuredClone(plan);
    wrong.entries[0].checks[0].to=[-8,-2,0];
    assert.throws(()=>verifyTabletDrillBatch(oc,after,wrong),{code:'CAD_DRILL_CHECK_FAILED'});
    const applied=await ok('project.apply',{revision:original.revision,previewId:pending.previewId});
    assert.equal((await ok('project.undo',{revision:applied.revision})).text,original.text);
  } finally {service.dispose();}
});

test('saved drawing updates an associative bore diameter and marks a removed native rim', async () => {
  const created=await ok('solids.create',{bodies:[{id:'plate',recipe:{type:'box',size:[30,30,10]}}]});
  const initial=await ok('project.load',{text:created.text});
  const drill={id:'plate',point:[3,4,5],diameter:6,depth:4,through:false};
  const bore=await ok('project.preview',{revision:initial.revision,drill});
  const confirmed=await ok('project.apply',{revision:initial.revision,previewId:bore.previewId});
  const targetId=bore.resultId;
  const pending=await ok('project.previewDrawing',{revision:confirmed.revision,targetId});
  const drawn=await ok('project.apply',{revision:confirmed.revision,previewId:pending.previewId});
  const getter=state=>ok('project.drawingViews',{revision:state.revision,targetId});
  const sheet6=(await getter(drawn)).sheet;
  const dimension=sheet=>sheet.annotations.find(value=>value.kind==='diameter');
  assert.equal(cadDrawingDimension(sheet6,dimension(sheet6)).value,6);
  const reopened=await ok('project.load',{text:drawn.text});
  const after=await ok('project.preview',{revision:reopened.revision,drill:{id:targetId,diameter:8,depth:4,through:false}});
  const final=await ok('project.apply',{revision:reopened.revision,previewId:after.previewId});
  const data=parseCadProject(final.text),sheet8=data.drawings.sheets[0];
  assert.equal(dimension(sheet8).id,dimension(sheet6).id);
  assert.equal(cadDrawingDimension(sheet8,dimension(sheet8)).value,8);
  assert.match(tabletCadDrawing({sheet:sheet8}),/Ø 8 mm/);
  assert.equal((await ok('project.undo',{revision:final.revision})).text,reopened.text);
  const retained=data.nodes[0].children[0];
  const removed=await ok('project.load',{text:serializeCadProject({...data,nodes:[{...retained,id:targetId}]})});
  const lost=(await getter(removed)).sheet;
  assert.equal(dimension(lost).unresolved,true);
  assert.match(tabletCadDrawing({sheet:lost}),/Bezug verloren/);
});

test('C2 chamfer retains the complete native source and reopens as an editable finish wrapper', async () => {
  const created = await ok('solids.create', {bodies: [{
    id: 'block', recipe: {type: 'box', size: [30,20,10]}, transform: translation(20,-10,4),
  }]});
  const initial = await ok('project.load', {text: created.text});
  const {edges} = await ok('solids.topology', {text: initial.text, revision: initial.revision, id: 'block', kind: 'edge'});
  const chosen = edges.find(edge => edge.reference.anchor.point.every((value, i) => Math.abs(value - [15,-10,0][i]) < 1e-6));
  assert.ok(chosen);
  const proposal = await ok('project.preview', {revision: initial.revision,
    finish: {id: 'block', edgeId: chosen.edgeToken, kind: 'chamfer', amount: 2}});
  const confirmed = await ok('project.apply', {revision: initial.revision, previewId: proposal.previewId});
  const reopened = await ok('project.load', {text: confirmed.text});
  const [original] = parseCadProject(initial.text).nodes;
  const [finished] = parseCadProject(reopened.text).nodes;
  assert.equal(finished.source, 'finish');
  assert.equal(finished.id, original.id);
  assert.deepEqual(finished.transform, original.transform);
  assert.deepEqual(finished.children[0].brep, original.brep);
  assert.deepEqual(finished.children[0].recipe, original.recipe);
  assert.deepEqual(finished.finish.steps[0].edges[0].origin.path, [finished.children[0].id]);
  assert.equal(finished.finish.steps[0].kind, 'chamfer');
  near(finished.stats.volume, 5980);
});


test('tablet worker displays assembly balloons and blocks SVG when a placement is removed', async () => {
  const text = await readFile(new URL('fixtures/windows-format-41/B06-Montageblatt.ocad',import.meta.url),'utf8');
  const project = parseCadProject(text);
  const state = await ok('project.load',{text});
  const sheet = project.drawings.sheets[0];
  const [left,right,variant] = sheet.annotations;
  const fresh = await ok('project.drawingViews',{revision:state.revision,targetId:right.instanceId});
  assert.deepEqual(fresh.sheet,sheet);
  assert.deepEqual(fresh.problems,[]);
  const svg = tabletCadDrawing(fresh);
  for (const balloon of [left,right,variant]) assert.ok(svg.includes('data-drawing-annotation="' + balloon.id + '"'));
  assert.doesNotMatch(svg,/Positionsballon: Bezug verloren/);
  assert.doesNotThrow(() => tabletCadDrawing(fresh,{forExport:true}));
  assert.deepEqual(await ok('project.state'),state);

  const removed = {...project,nodes:project.nodes.filter(node => node.id !== left.instanceId)};
  const stale = await ok('project.load',{text:serializeCadProject(removed)});
  const lost = await ok('project.drawingViews',{revision:stale.revision,targetId:right.instanceId});
  assert.deepEqual(lost.sheet,sheet);
  assert.ok(lost.problems.some(issue => issue.code === 'LOST_BALLOON_REFERENCE' && issue.annotationId === left.id));
  assert.match(tabletCadDrawing(lost),/Positionsballon: Bezug verloren/);
  assert.throws(() => tabletCadDrawing(lost,{forExport:true}),{code:'CAD_DRAWING_UPDATE_REQUIRED'});
  assert.deepEqual(await ok('project.state'),stale);
});

test('technical drawing measures three axes and survives storing the detailed sheet',async()=>{
 const recipe={type:'box',size:[40,30,10]};
 const model=await ok('solids.create',{bodies:[{id:'measure',name:'Platte',recipe}]});
 const {revision}=await ok('project.load',{text:model.text});
 const query={revision,targetId:'measure',dimension:'detailed'};
 const drawing=await ok('project.drawingViews',query);
 assert.ok(drawing.report.added>=3);
 assert.deepEqual(drawing.sheet.views.map(v=>v.kind),['front','side','section','top']);
 const values=sheet=>sheet.annotations.filter(a=>a.kind==='distance').map(a=>cadDrawingDimension(sheet,a).value);
 for(const length of recipe.size)assert.ok(values(drawing.sheet).includes(length),JSON.stringify(values(drawing.sheet)));
 const preview=await ok('project.previewDrawing',query);
 const result=await ok('project.apply',{revision,previewId:preview.previewId});
 const reopened=await ok('project.load',{text:result.text});
 const saved=await ok('project.drawingViews',{revision:reopened.revision,targetId:'measure'});
 assert.deepEqual(values(saved.sheet),values(drawing.sheet));
 assert.match(tabletCadDrawing(saved),/40 mm/);
});
test('technical drawing on the workplane supports native shapes without changing a project',async()=>{
 for(const type of ['box','cylinder','sphere','cone','tube']){
 const recipe={type,size:type==='sphere'?[20,20,20]:[20,20,10],...(type==='tube'?{params:{wall:3.2}}:{})};
 const {sheet,report}=await ok('drawing.primitive',{name:type,recipe});
 assert.ok(report.added>0,type);
 assert.match(tabletCadDrawing({sheet},{forExport:true}),/mm/);
 }
});
