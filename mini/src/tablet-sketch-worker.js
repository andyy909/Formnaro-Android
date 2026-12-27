import OCModule from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import {Matrix3, Matrix4, Quaternion, Vector3} from 'three';
import {cadSketchRecipe, resolveCadSketch} from '../../src/cad-sketch.js';
import {profilePointFields} from '../../src/cad-curves.js';
import {faceSketchNative} from '../../src/cad-face-sketch-native.js';
import {readCadBrep} from '../../src/cad-native-kernel.js';
import {CAD_PROJECT_LIMITS, createCadProject, cadProjectSnapshot, cadProjectRevision, serializeCadProject} from '../../src/cad-project.js';
import {createCadService} from '../../src/cad-service.js';
import {createCadTransactions} from '../../src/cad-transactions.js';
import {cadDisplayIsometry} from '../../src/cad-display-scale.js';
import {validateCadPrecisionFrame} from '../../src/cad-edge-display-native.js';
import {createCadFinishNative} from '../../src/cad-finish-native.js';
import {createCadPrecisionNative} from '../../src/cad-precision-native.js';
import {createCadDrawingNative} from '../../src/cad-drawing-native.js';
import {cadDrawingProblems, cadDrawingProjectionOptions, cadDrawingSourceSignatures, updateCadDrawingDetailViews, updateCadDrawingProjection} from '../../src/cad-drawing-data.js';
import {MAX_STEP_IMPORT_BYTES} from '../../src/cad-step-io.js';
import {hasGeometryRefs, isGeometryRef} from '../../src/cad-geometry-ref.js';
import {cadGroupFromSources, cadIdentity, inverseCadMatrix, multiplyCadMatrices} from '../../src/cad-affine.js';
import {attachCadSketchToFaceNative, cadSketchFaceHit} from '../../src/cad-sketch-attachment-native.js';
import {checkSketchAttachment} from '../../src/sketch-attachment.js';
import {cadPermanentlyVisible} from '../../src/cad-isolation.js';
import {flags} from '../../src/organization.js';
import {offsetSketchContour} from '../../src/sketch-offset-native.js';
import {prepareConstrainedSketch} from '../../src/sketch-constraints-solver.js';
import {crossThreadNow} from './tablet-cad-performance.js';
import {tabletCadDisplayQualities} from './tablet-cad-display-quality.js';
import {tabletCadEdges, tabletCadFace} from './tablet-cad-topology-native.js';
import {tabletDrillSolid} from './tablet-cad-drill-native.js';
import {planTabletDrillBatch,verifyTabletDrillBatch} from './tablet-cad-drill-batch.js';
import {measureAxes} from './tablet-cad-measure.js';
import {createTabletDrawingSheet,dimensionTabletSheet} from './tablet-cad-drawing.js';
import {tabletPrimitiveSizeValid, tabletPrimitiveParamsValid} from './tablet-cad-primitives.js';
import {parseTabletCadModel, serializeTabletCadModel} from './tablet-cad-model-text.js';
import {tabletCadAlignment, validTabletCadAlignment} from './tablet-cad-alignment.js';

// Each message owns this timing until it has posted its response. The lower
// queue guarantees that no other message is being handled concurrently.
let requestTiming;

let loading;
let loadingExtended;
function loadKernel() {
  loading ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw Error('Formnaro CAD-Kern konnte nicht geladen werden.');
    const oc = await OCModule({
      wasmBinary: new Uint8Array(await response.arrayBuffer()),
      print: () => {},
      printErr: () => {},
    });
    const service = createCadService({oc, finish: createCadFinishNative({oc}), onConstruct: ({id}) => requestTiming?.nativeBuilds?.push(id)});
    return {oc, service};
  })().catch(error => {
    loading = null;
    throw error;
  });
  return loading;
}

function loadExtendedCadService() {
  loadingExtended ??= (async () => {
    const {loadCadKernel} = await import('../../src/cad-kernel-loader.js');
    const oc = await loadCadKernel({print() {}, printErr() {}});
    return createCadService({oc});
  })().catch(error => {
    loadingExtended = undefined;
    throw error;
  });
  return loadingExtended;
}

function cacheSizes(service) {
  return {
    native: service.cacheState(),
    display: service.displayCacheState(),
    inspection: service.inspectionCacheState(),
    colorRegion: service.colorRegionCacheState(),
    exportMesh: service.exportMeshCacheState(),
  };
}

async function releaseKernelCaches(timing) {
  if (!loading) return;
  const {service} = await loading;
  const before = timing && cacheSizes(service);
  service.releaseCaches();
  if (loadingExtended) (await loadingExtended).releaseCaches();
  if (timing) timing.cacheRelease = {before, after: cacheSizes(service)};
}

// Only project text, measurements and display buffers cross the worker boundary.
const failure = (code, message) => Object.assign(Error(message), {code});

function loadProject(payload) {
  const {text, revision} = payload ?? {};
  if (text !== undefined && typeof text !== 'string') throw failure('INVALID_PROJECT', 'Ungültiger Projekttext.');
  let project;
  try {
    project = text === undefined ? createCadProject() : parseTabletCadModel(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw failure('INVALID_PROJECT', error.message);
  }
  if (revision !== undefined && revision !== cadProjectRevision(project))
    throw failure('STALE_REVISION', 'Der Körperstand ist veraltet.');
  return project;
}

const isSolid = node => node.kind === 'cad' && node.solid !== false;

function findBody(project, id) {
  const node = typeof id === 'string' ? project.nodes.find(node => node.id === id && isSolid(node)) : undefined;
  if (!node) throw failure('SOLID_NOT_FOUND', 'Unbekannte Körper-ID.');
  return node;
}

function bodySummary(service, node) {
  return {id: node.id, name: node.name, recipeType: node.recipe?.type ?? null, transform: [...node.transform], ...service.inspect(node)};
}

function measurementBody(project, id) {
  const node = findBody(project, id);
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  return node;
}

function measurementContext(project, revision, targetId) {
  const node = targetId == null ? null : measurementBody(project, targetId);
  return {
    revision,
    units: {length: 'mm'},
    coordinateSystem: 'world',
    selection: node ? [{rootId: node.id, name: node.name}] : [],
    tools: [{
      id: 'project.measure',
      readOnly: true,
      scope: 'selectedRoot',
      quantity: 'extent',
      axes: [...measureAxes, 'shortest'],
    }, {
      id:'project.previewDrillBatch', readOnly:false, previewOnly:true, scope:'selectionOrProject',
      quantity:'boreDiameter', maximumHoles:16,
    }],
  };
}

async function measureConfirmedBody(project, revision, {targetId, axis = 'shortest'}) {
  const node = measurementBody(project, targetId);
  if (axis !== 'shortest' && !measureAxes.includes(axis))
    throw failure('INVALID_MEASURE_AXIS', 'Bitte X, Y oder Z als Messachse wählen.');
  const {service} = await loadKernel();
  const {min, max, size} = service.inspect(node).worldBounds;
  const index = axis === 'shortest' ? size.indexOf(Math.min(...size)) : measureAxes.indexOf(axis);
  return {
    revision, rootId: node.id, name: node.name, coordinateSystem: 'world',
    axis: measureAxes[index], axisChoice: axis, unit: 'mm',
    value: size[index], bounds: [min[index], max[index]],
  };
}

function collectNodeIds(nodes, ids = new Set()) {
  for (const node of nodes) {
    ids.add(node.id);
    if (node.children) collectNodeIds(node.children, ids);
  }
  return ids;
}

async function buildNewSolids(service, project, bodies, {layerId = 'default', folderId = null, signal} = {}) {
  if (!Array.isArray(bodies) || !bodies.length)
    throw failure('INVALID_BODIES', 'Körperliste benötigt mindestens einen neuen Körper.');
  if (project.nodes.length + bodies.length > CAD_PROJECT_LIMITS.roots)
    throw failure('INVALID_BODIES', 'Zu viele Körper im Projekt.');
  if (flags({layerId, folderId}, project).locked)
    throw failure('INVALID_CONTAINER', 'Die Zielebene oder der Zielordner ist gesperrt.');
  const ids = collectNodeIds(project.nodes);
  const nodes = bodies.map(body => {
    const {id, name, recipe, transform} = body ?? {};
    if (typeof id !== 'string' || !id || ids.has(id) || !recipe || typeof recipe !== 'object')
      throw failure('INVALID_BODIES', 'Neue Körper benötigen eindeutige IDs und Rezepte.');
    ids.add(id);
    return service.nativeNode(recipe, {id, name, transform});
  });
  // Check the new geometry in isolation. Existing native and mesh sources,
  // organizational data, and project references all remain in the original draft.
  const checked = await service.rebuild(createCadProject({nodes}), {signal});
  const added = checked.nodes.map(node => ({...node, layerId, folderId}));
  return {project: cadProjectSnapshot({...project, nodes: [...project.nodes, ...added]}), added};
}

async function createSolids(service, payload) {
  const {project, added} = await buildNewSolids(service, loadProject(payload), payload?.bodies);
  return {text: serializeCadProject(project), revision: cadProjectRevision(project),
    bodies: added.map(node => bodySummary(service, node))};
}

function inspectSolids(service, payload) {
  const project = loadProject(payload), {ids} = payload ?? {};
  if (ids !== undefined && (!Array.isArray(ids) || new Set(ids).size !== ids.length)) throw failure('INVALID_BODIES', 'Ungültige ID-Liste.');
  const nodes = ids ? ids.map(id => findBody(project, id)) : project.nodes.filter(isSolid);
  return {revision: cadProjectRevision(project), bodies: nodes.map(n => bodySummary(service, n))};
}

// Selection is a targeted query by node id. Nothing is remembered, and only the
// requested body is tessellated.
function selectSolid(service, payload) {
  const project = loadProject(payload), {id, quality} = payload ?? {}, node = findBody(project, id);
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  if (quality !== undefined && !(quality && Number.isFinite(quality.deflection) && quality.deflection > 0 && Number.isFinite(quality.angleDegrees) && quality.angleDegrees > 0))
    throw failure('INVALID_QUALITY', 'Ungültige Darstellungsqualität.');
  return {
    revision: cadProjectRevision(project),
    target: {rootId: node.id, path: []},
    body: bodySummary(service, node),
    meshes: service.display(project, quality, {ids: [node.id]}),
  };
}

function tabletQuality(name = 'standard') {
  if (typeof name !== 'string' || !Object.hasOwn(tabletCadDisplayQualities, name))
    throw failure('INVALID_QUALITY', 'Ungültige Darstellungsqualität.');
  return tabletCadDisplayQualities[name];
}

function pickNativeTopology(oc, payload) {
  const project = loadProject(payload), {id, kind} = payload;
  const node = findBody(project, id);
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  if (hasGeometryRefs(node)) throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des CAD-Körpers.');
  const revision = cadProjectRevision(project);
  if (kind === 'edge') return {revision, edges: tabletCadEdges(oc, node, revision)};
  const {faceIndex, point, quality} = payload;
  if (kind !== 'face' || !Number.isSafeInteger(faceIndex) || faceIndex < 1 ||
      !Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite))
    throw failure('INVALID_PAYLOAD', 'Ungültiger CAD-Flächentreffer.');
  return {revision, face: tabletCadFace(oc, node, faceIndex, point, tabletQuality(quality).deflection)};
}

async function photoFace(project, {id, faceIndex}) {
  if (!Number.isSafeInteger(faceIndex) || faceIndex < 1 || faceIndex > 8000)
    throw failure('FACE_SKETCH_INVALID_FACE', 'Eine gültige CAD-Fläche für den Fotovergleich wählen.');
  const node = measurementBody(project, id);
  if (hasGeometryRefs(node)) throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des CAD-Körpers.');
  const {oc} = await loadKernel();
  const shape = readCadBrep(oc, node.brep.data);
  let copied;
  try {
    // Display and contour extraction enumerate the same unique faces of the local BRep.
    copied = faceSketchNative(oc, shape, faceIndex);
  } finally {
    shape.delete();
  }

  const placement = new Matrix4().fromArray(node.transform);
  const linear = new Matrix3().setFromMatrix4(placement);
  const u = new Vector3().fromArray(copied.frame, 0).applyMatrix3(linear);
  const v = new Vector3().fromArray(copied.frame, 4).applyMatrix3(linear);
  const z = new Vector3().fromArray(copied.frame, 8).applyMatrix3(new Matrix3().getNormalMatrix(placement)).normalize();
  // Use an orthonormal world frame, with scale and shear in the 2D coordinates.
  const x = u.clone().normalize(), y = new Vector3().crossVectors(z, x);
  const origin = new Vector3().fromArray(copied.frame, 12).applyMatrix4(placement);
  const frame = validateCadPrecisionFrame(new Matrix4().makeBasis(x, y, z).setPosition(origin).toArray());
  const scale = u.length(), vAlongX = v.dot(x), vAlongY = v.dot(y);
  const tolerance = 1e-10 * Math.max(scale, v.length());
  const preservesCircles = Math.abs(vAlongX) <= tolerance && Math.abs(Math.abs(vAlongY) - scale) <= tolerance;
  const elements = copied.sketch.elements.map(element => {
    if (element.type !== 'line' && !preservesCircles)
      throw failure('FACE_SKETCH_UNSUPPORTED_CURVE', 'Die Körpertransformation verformt Kreise oder Kreisbögen zu Ellipsen.');
    const placed = {...element};
    for (const field of profilePointFields(element)) {
      const [a, b] = element[field].map(Number);
      placed[field] = [a * scale + b * vAlongX, b * vAlongY];
    }
    if (element.type === 'circle') placed.diameter = Number(element.diameter) * scale;
    return placed;
  });
  return {sketch: resolveCadSketch({...copied.sketch, elements}).sketch, frame};
}

function viewSolids(service, payload, project = loadProject(payload)) {
  const {ids, quality, shareMeshes} = payload ?? {}, viewQuality = tabletQuality(quality);
  if (ids !== undefined && (!Array.isArray(ids) || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length))
    throw failure('INVALID_BODIES', 'Ungültige ID-Liste.');
  const requested = ids === undefined ? null : new Set(ids);
  const view = project.nodes.filter(node =>
    isSolid(node) && cadPermanentlyVisible(node, project) && (requested === null || requested.has(node.id)));
  if (view.some(node => isGeometryRef(node.brep)))
    throw failure('GEOMETRY_NOT_LOADED', 'Für die Darstellung zuerst die Körpergeometrie laden.');
  if (!view.length) return {meshes: []};
  const timings = requestTiming ? {tessellationMs: 0} : undefined;
  const before = timings ? performance.now() : 0;
  const appearance = new Map(view.map(({id, color, opacity}) => [id, {
    ...(color !== undefined ? {color} : {}), ...(opacity !== undefined ? {opacity} : {}),
  }]));
  const meshes = service.display(project, viewQuality, {ids: [...appearance.keys()], timings,
    knownMeshes: shareMeshes === true ? [] : undefined})
    .map(mesh => ({...appearance.get(mesh.rootId ?? mesh.id), ...mesh}));
  if (requestTiming) {
    requestTiming.displayMs = performance.now() - before;
    requestTiming.displayDetail = timings;
    const counts = new Map();
    requestTiming.triangles = meshes.reduce((sum, {mesh, meshToken}) => {
      if (mesh && meshToken) counts.set(meshToken, mesh.triangles.length / 3);
      return sum + (mesh ? mesh.triangles.length / 3 : counts.get(meshToken));
    }, 0);
  }
  return {meshes};
}

function checkPrimitiveSize(type, size) {
  if (!tabletPrimitiveSizeValid(type, size))
    throw failure('INVALID_PRIMITIVE_SIZE', 'Ungültige Abmessungen oder Proportionen für diesen CAD-Grundkörper.');
}

// As in the desktop's restricted source edits, reject references that would
// require a separate update. Other nodes' BReps and mesh buffers are untouched.
function referencesBody(value, ids) {
  return ids.has(value) || (!!value && typeof value === 'object' &&
    Object.values(value).some(item => referencesBody(item, ids)));
}

function hasBodyDependencies(project, ids, {moving = false, updateDrawings = false} = {}) {
  const {workplane, attachedSketch, projectParameters, contourLinks, joints, drawings, linkedPatterns, featureReferences, inspection, photos} = project;
  if (!moving && [workplane.reference, attachedSketch?.workplane.reference].some(value => referencesBody(value, ids))) return true;
  if ([projectParameters, contourLinks, joints, updateDrawings ? undefined : drawings, linkedPatterns, featureReferences, inspection, photos]
    .some(value => referencesBody(value, ids))) return true;
  function consumes(node) {
    const {drill, finish, partition, extraction, modeling, annotations, metadata} = node;
    return [drill, finish, partition, extraction, modeling, annotations, metadata?.sourceReference,
      metadata?.parametricSource, metadata?.freecadSource].some(value => referencesBody(value, ids))
      || node.children?.some(consumes);
  }
  return project.nodes.some(node => !ids.has(node.id) && consumes(node));
}

async function editSolidSize(service, project, edit, {baseline, signal}) {
  const {id, size, params} = edit;
  const node = findBody(project, id);
  if (flags(node, project).locked) throw failure('LOCKED_CAD_OBJECT', 'Der CAD-Körper oder sein Container ist gesperrt.');
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  const type = node.recipe?.type;
  if (node.source !== 'native' || !tabletPrimitiveSizeValid(type, node.recipe?.size) ||
      isGeometryRef(node.brep) || node.geometryIdentity || node.definitionId || node.metadata?.meshRepair || node.annotations?.length ||
      ['plugin', 'sourceReference', 'parametricSource', 'freecadSource', 'stepFaceColors', 'pendingFaceColors', 'photoReconstruction']
        .some(field => node.metadata?.[field] !== undefined))
    throw failure('SOLID_NOT_EDITABLE', 'Dieser Körper besitzt kein unabhängiges, hier bearbeitbares Grundkörperrezept.');
  checkPrimitiveSize(type, size);
  if (!tabletPrimitiveParamsValid(type, params))
    throw failure('INVALID_PRIMITIVE_PARAMS', 'Die Formparameter sind für diesen CAD-Grundkörper ungültig.');
  if (hasBodyDependencies(project, new Set([id])))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für diesen Körper gibt es abhängige oder gebundene Daten. Maße am PC ändern.');

  node.recipe = {...node.recipe, size: [...size]};
  if (params && Object.keys(params).length) node.recipe.params = {...node.recipe.params, ...params};
  // This edit leaves the workplane alone. Exclude its reference from the native
  // rebind pass so even an unrelated, unresolved face is preserved in the file.
  const workplane = {...project.workplane, reference: null};
  const checked = await service.rebuildSubset({...project, workplane}, {
    baseline: {...baseline, workplane}, rootIds: [id], touchedIds: [id], geometryIds: [id], signal,
  });
  return {...project, nodes: checked.nodes};
}

const booleanNames = {union: 'Vereinigung', subtract: 'Abzug', intersect: 'Schnittmenge'};

function checkBooleanSource(project, node) {
  if (flags(node, project).locked)
    throw failure('LOCKED_CAD_OBJECT', 'Einer der CAD-Körper, seine Quelle oder sein Container ist gesperrt.');
  if (node.geometryIdentity || node.definitionId || node.metadata?.meshRepair || node.annotations?.length || node.metadata?.sourceReference ||
      node.metadata?.parametricSource || node.metadata?.freecadSource)
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für diesen Körper gibt es gebundene Daten. Bearbeite ihn am PC.');
  for (const child of node.children ?? []) checkBooleanSource(project, child);
}

async function rebuildGroup(service, project, group, signal) {
  const {layers, folders, activeLayerId, activeFolderId} = project;
  const draft = createCadProject({nodes: [group], layers, folders, activeLayerId, activeFolderId});
  // Only build the new group. Existing source geometry stays byte-identical.
  const {nodes: [checked]} = await service.rebuildSubset(draft, {
    baseline: draft, rootIds: [group.id], touchedIds: [group.id], geometryIds: [group.id], signal,
  });
  return checked;
}

async function combineSolids(service, project, {operation, targetId, toolId, resultId}, signal) {
  const find = id => project.nodes.find(node => node.id === id && isSolid(node));
  const target = find(targetId), tool = find(toolId);
  if (!target || !tool || target === tool)
    throw failure('INVALID_BOOLEAN_SELECTION', 'Wähle zwei unterschiedliche positive CAD-Körper auf der Hauptebene.');
  if (![target, tool].every(node => cadPermanentlyVisible(node, project)))
    throw failure('SOLID_NOT_VISIBLE', 'Einer der ausgewählten CAD-Körper ist ausgeblendet.');
  for (const node of [target, tool]) checkBooleanSource(project, node);
  if (hasGeometryRefs([target, tool]))
    throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie der ausgewählten CAD-Körper.');
  if (hasBodyDependencies(project, collectNodeIds([target, tool])))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für einen der Körper gibt es abhängige oder gebundene Daten. Bearbeite ihn am PC.');

  const sources = [target, operation === 'subtract' ? {...tool, solid: false} : tool];
  const group = cadGroupFromSources(sources, {
    first: target, id: resultId, name: booleanNames[operation], solid: true,
    operation: operation === 'intersect' ? 'intersection' : 'union', frame: cadIdentity(),
  });
  let checked;
  try {
    checked = await rebuildGroup(service, project, group, signal);
  } catch (error) {
    if (error.code === 'CAD_EMPTY_RESULT')
      throw failure('CAD_EMPTY_RESULT', 'Das Ergebnis enthält keinen Körper.');
    if (error.code === 'CAD_AFFINE_UNAVAILABLE')
      throw failure(error.code, 'Mindestens ein Körper ist ungleichmäßig skaliert oder geschert. Führe die Kombination am PC aus.');
    throw error;
  }
  const at = Math.min(project.nodes.indexOf(target), project.nodes.indexOf(tool));
  const nodes = project.nodes.filter(node => node !== target && node !== tool);
  nodes.splice(at, 0, checked);
  return {...project, nodes};
}

function spatialVector(value) {
  return Array.isArray(value) && value.length === 3 && Array.from(value).every(Number.isFinite);
}

function attachSketch(oc, service, project, attachment) {
  const support = findBody(project, attachment.supportId);
  if (!cadPermanentlyVisible(support, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  if (hasGeometryRefs(support)) throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des Bezugskörpers.');
  const attachedSketch = attachCadSketchToFaceNative(oc, service, support, attachment);
  return cadProjectSnapshot({...project, attachedSketch});
}

function attachedSketchSupport(project) {
  const attachment = project.attachedSketch;
  if (!attachment?.workplane.reference)
    throw failure('CAD_SKETCH_ATTACHMENT_REQUIRED', 'Zuerst eine Skizze an eine ebene Körperfläche binden.');
  return {attachment, support: measurementBody(project, attachment.workplane.reference.objectId)};
}

async function attachedSketchHiddenEdges(project) {
  const {attachment, support} = attachedSketchSupport(project);
  if (hasGeometryRefs(support))
    throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des Bezugskörpers.');
  const {origin, orientation} = attachment.workplane;
  const frame = new Matrix4().compose(
    new Vector3(...origin), new Quaternion(...orientation), new Vector3(1, 1, 1),
  ).toArray();
  const service = await loadExtendedCadService();
  const precision = createCadPrecisionNative({oc:service.kernel, service});
  const {paths} = precision.svgProjection({nodes:[support], frame, includeHidden:true, maxPoints:20000});
  const visible = new Set(paths.filter(path => !path.hidden).map(path => path.d));
  return [...new Set(paths.filter(path => path.hidden && !visible.has(path.d)).map(path => path.d))];
}

async function extrudeAttachedSketch(oc, service, project, {mode, depth, direction, resultId}, signal) {
  const attachment = project.attachedSketch;
  if (!attachment) throw failure('CAD_SKETCH_ATTACHMENT_REQUIRED', 'Zuerst eine Skizze an eine ebene Körperfläche binden.');
  const plane = attachment.workplane;
  if (!plane.reference) throw Error('Vor dem Anbauen oder Ausschneiden eine ebene Körperfläche zuweisen.');
  const support = findBody(project, plane.reference.objectId);
  if (!cadPermanentlyVisible(support, project))
    throw failure('SOLID_NOT_VISIBLE', 'Der Bezugskörper ist ausgeblendet.');
  checkBooleanSource(project, support);
  if (hasGeometryRefs(support))
    throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des Bezugskörpers.');

  // Consuming the attachment replaces its reference with the two native
  // sources in the feature. Undo restores the original attachment.
  const workplane = project.workplane.reference?.objectId === support.id
    ? {...project.workplane, reference: null} : project.workplane;
  const next = {...project, attachedSketch: undefined, workplane};
  if (hasBodyDependencies(next, collectNodeIds([support])))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für den Bezugskörper gibt es abhängige Daten. Bearbeite ihn am PC.');

  const orientation = new Quaternion(...plane.orientation);
  const normal = new Vector3(0, 0, 1).applyQuaternion(orientation);
  const hit = cadSketchFaceHit(oc, service, support, plane.origin, normal.toArray());
  const frame = new Matrix4().compose(
    new Vector3(...hit.point), orientation, new Vector3(1, 1, direction === 'normal' ? 1 : -1),
  ).toArray();
  const sketch = prepareConstrainedSketch(attachment.sketch);
  const recipe = cadSketchRecipe({...sketch, dimensions: {...sketch.dimensions, height: String(depth)}});
  const name = mode === 'add' ? 'Aufpolsterung' : 'Tasche';
  const tool = service.nativeNode(recipe, {name: attachment.name, transform: frame, solid: mode === 'add',
    layerId: support.layerId, folderId: support.folderId});
  const group = cadGroupFromSources([support, tool], {
    first: support, id: resultId, name, solid: true, operation: 'union', frame: cadIdentity(),
  });
  let built;
  try {
    built = await rebuildGroup(service, project, group, signal);
  } catch (error) {
    if (error.code === 'CAD_EMPTY_RESULT')
      throw failure(error.code, 'Das Ergebnis enthält keinen Körper. Prüfe Richtung, Tiefe und Kontur.');
    throw error;
  }
  try {
    checkSketchAttachment(service.inspect(support), service.inspect(built), {
      mode, engine: 'cad', sourceId: support.id, requestedDepth: depth, overlap: 0, sketch: recipe.sketch,
    });
  } catch (error) {
    throw failure('CAD_EXTRUSION_NO_MATERIAL', error.message);
  }
  return {...next, nodes: project.nodes.map(node => node === support ? built : node)};
}

function moveSolid(oc, service, project, {id, delta}) {
  const node = findBody(project, id);
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  checkBooleanSource(project, node);
  if (hasGeometryRefs(node)) throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des CAD-Körpers.');
  if (hasBodyDependencies(project, collectNodeIds([node]), {moving: true}))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für diesen Körper gibt es abhängige Daten. Verschiebe ihn am PC.');
  for (let i = 0; i < 3; i++) node.transform[12 + i] += delta[i];
  if (project.workplane.reference?.objectId === id)
    project.workplane.origin = project.workplane.origin.map((value, i) => value + delta[i]);
  const next = cadProjectSnapshot(project), plane = next.attachedSketch?.workplane;
  if (plane?.reference?.objectId === id) {
    const normal = new Vector3(0,0,1).applyQuaternion(new Quaternion(...plane.orientation));
    cadSketchFaceHit(oc, service, findBody(next, id), plane.origin, normal.toArray());
  }
  return next;
}

function alignmentContext(service, project, ids, signal) {
  const plane = project.coordinateMode === 'plane' ? project.workplane : undefined;
  const frame = plane ? new Matrix4().makeRotationFromQuaternion(new Quaternion(...plane.orientation))
    .setPosition(...plane.origin).toArray() : cadIdentity();
  const inverse = plane && inverseCadMatrix(frame);
  const bodies = ids.map(id => {
    signal?.throwIfAborted();
    const body = measurementBody(project, id);
    const placement = inverse ? multiplyCadMatrices(inverse, body.transform) : body.transform;
    return {id, locked: flags(body, project).locked, bounds: service.inspect(body, placement).worldBounds};
  });
  return {bodies, frame, axisNames: plane ? ['U', 'V', 'N'] : ['X', 'Y', 'Z']};
}

function validateAlignmentIds(ids) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > CAD_PROJECT_LIMITS.roots ||
      new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string'))
    throw failure('INVALID_PAYLOAD', 'Mindestens zwei CAD-Körper für die Ausrichtung auswählen.');
}

function alignSolids(oc, service, project, {ids, axis, mode, referenceId}, signal) {
  const {plans} = tabletCadAlignment(alignmentContext(service, project, ids, signal), referenceId);
  const moves = plans[axis][mode];
  if (!moves.length) throw failure('ALREADY_ALIGNED', 'Die CAD-Körper sind an diesem Punkt bereits ausgerichtet.');
  let next = project;
  for (const move of moves) {
    signal.throwIfAborted();
    next = moveSolid(oc, service, next, move);
  }
  return next;
}

const previewLimit = 10;
let transactions;
const previewIds = new Set();

async function finishSolid(oc, service, project, {id, edgeId, kind, amount}, signal) {
  const node = findBody(project, id);
  if (!cadPermanentlyVisible(node, project)) throw failure('SOLID_NOT_VISIBLE', 'Der CAD-Körper ist ausgeblendet.');
  checkBooleanSource(project, node);
  if (hasGeometryRefs(node)) throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des CAD-Körpers.');
  if (hasBodyDependencies(project, collectNodeIds([node])))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED', 'Für diesen Körper gibt es gebundene Daten. Bearbeite ihn am PC.');
  if (!cadDisplayIsometry(node.transform))
    throw failure('CAD_FINISH_TRANSFORM_UNSUPPORTED', 'Bearbeite skalierte oder verzerrte Kanten am PC.');

  const matches = tabletCadEdges(oc, node, cadProjectRevision(project)).filter(edge => edge.edgeToken === edgeId);
  if (matches.length !== 1)
    throw failure('CAD_EDGE_LOST', 'Die native CAD-Kante ist nicht mehr eindeutig. Wähle die Kante erneut.');
  const [edge] = matches;
  const step = {id: globalThis.crypto.randomUUID(), kind, amount, edges: [edge.reference]};
  let draft;
  if (!node.drill && ['group', 'finish', 'partition', 'extraction', 'modeling'].includes(node.source)) {
    draft = {...node, finish: {steps: [...(node.finish?.steps ?? []), step]}};
  } else {
    const child = {...node, id: globalThis.crypto.randomUUID(), transform: cadIdentity()};
    edge.reference.origin.path.unshift(child.id);
    draft = {...node, source: 'finish', children: [child], finish: {steps: [step]}};
    for (const field of ['recipe', 'operation', 'drill']) delete draft[field];
  }
  const checked = await rebuildGroup(service, project, draft, signal);
  const before = service.inspect(node), after = service.inspect(checked);
  if (after.solids !== before.solids || before.volume - after.volume <= Math.max(1e-8, before.volume * 1e-12))
    throw failure('CAD_FINISH_FAILED', 'Die Kantenbearbeitung verändert den Körper nicht wie erwartet. Prüfe das Maß.');
  return {...project, nodes: project.nodes.map(root => root === node ? checked : root)};
}

async function buildProjectGeometry(oc, service, project, {operation, baseline, signal}) {
  if (operation.drawing) {
    const result = await drawingViews(project,operation.drawing.targetId,true);
    signal.throwIfAborted();
    const sheet = operation.drawing.dimension
      ? dimensionTabletSheet(result,{mode:operation.drawing.dimension}).sheet
      : createTabletDrawingSheet(result,true);
    return {...project,drawings:{version:1,sheets:[...(project.drawings?.sheets??[]),sheet]}};
  }
  if (operation.step) return importStep(service, project, operation.step, signal);
  if (operation.edit) return editSolidSize(service, project, operation.edit, {baseline, signal});
  if (operation.boolean) return combineSolids(service, project, operation.boolean, signal);
  if (operation.attach) return attachSketch(oc, service, project, operation.attach);
  if (operation.editAttachedSketch) {
    const {attachment, support} = attachedSketchSupport(project);
    if (flags(support, project).locked) throw Error('Der Bezugskörper ist gesperrt.');
    const {sketch} = resolveCadSketch(operation.editAttachedSketch);
    return cadProjectSnapshot({...project, attachedSketch:{...attachment, sketch}});
  }
  if (operation.move) return moveSolid(oc, service, project, operation.move);
  if (operation.align) return alignSolids(oc, service, project, operation.align, signal);
  if (operation.extrude) return extrudeAttachedSketch(oc, service, project, operation.extrude, signal);
  if (operation.finish) return finishSolid(oc, service, project, operation.finish, signal);
  if (operation.drill) return editProjectDrill(oc,service,project,operation.drill,signal);
  if (operation.batch) {
    let result = project;
    for (const {id,depth,through} of operation.batch.entries) {
      signal.throwIfAborted();
      result = await editProjectDrill(oc,service,result,{id,depth,through,diameter:operation.batch.diameter,allowPattern:true},signal);
    }
    return result;
  }
  const {recipe} = operation.body ?? {};
  if (['box', 'cylinder', 'sphere'].includes(recipe?.type)) checkPrimitiveSize(recipe.type, recipe.size);
  const result = await buildNewSolids(service, project, [operation.body], {
    layerId: project.activeLayerId, folderId: project.activeFolderId, signal,
  });
  return result.project;
}

async function editProjectDrill(oc,service,project,change,signal) {
  const target = findBody(project,change.id);
  if (!cadPermanentlyVisible(target,project))
    throw failure('SOLID_NOT_VISIBLE','Der CAD-Körper ist ausgeblendet.');
  checkBooleanSource(project,target);
  if (hasGeometryRefs(target))
    throw failure('GEOMETRY_NOT_LOADED','Lade zuerst die Geometrie des Bezugskörpers.');
  if (hasBodyDependencies(project,collectNodeIds([target]),{updateDrawings:true}))
    throw failure('CAD_DEPENDENCIES_UNSUPPORTED','Für diesen Körper gibt es gebundene Daten. Bearbeite ihn am PC.');
  const edited = await tabletDrillSolid(oc,service,project,target,change,signal);
  const affected = edited.drawings?.sheets.some(sheet=>sheet.views.some(view=>view.sourceIds.includes(target.id)));
  if (!affected) return edited;
  const extended = await loadExtendedCadService();
  signal.throwIfAborted();
  const projection = createCadDrawingNative({oc:extended.kernel,service:extended});
  const sheets = edited.drawings.sheets.map(sheet=>refreshDrawing(edited,sheet,target.id,projection));
  return {...edited,drawings:{...edited.drawings,sheets}};
}

function refreshDrawing(project,sheet,targetId,projection) {
  let refreshed = sheet;
  for (const view of sheet.views) {
    if (view.kind === 'detail' || !view.sourceIds.includes(targetId)) continue;
    const projected = projection(project,cadDrawingProjectionOptions(view));
    refreshed = updateCadDrawingProjection(refreshed,view.id,projected);
  }
  return updateCadDrawingDetailViews(refreshed).sheet;
}

const drawingFor = (project,targetId) => project.drawings?.sheets.find(sheet=>sheet.views.length &&
  sheet.views.every(view=>view.sourceIds.length===1&&view.sourceIds[0]===targetId));

async function drawingViews(project,targetId,includeTop = false,dimension = false) {
  const body = measurementBody(project,targetId);
  if (hasGeometryRefs(body))
    throw failure('GEOMETRY_NOT_LOADED','Lade zuerst die Geometrie des CAD-Körpers.');
  const assemblyDrawing = !includeTop && project.drawings?.sheets.find(sheet =>
    sheet.annotations.some(item => item.kind === 'balloon') &&
    sheet.views.some(view => view.sourceIds.includes(targetId)));
  if (assemblyDrawing) {
    const sourceIds = assemblyDrawing.views.flatMap(view => view.sourceIds);
    const sourceSignatures = cadDrawingSourceSignatures(project, sourceIds);
    return {targetId, name:assemblyDrawing.name, sheet:assemblyDrawing, sourceSignatures,
      problems:cadDrawingProblems(assemblyDrawing, {sourceSignatures})};
  }
  const service = await loadExtendedCadService();
  const projectView = createCadDrawingNative({oc:service.kernel,service});
  const saved = drawingFor(project,targetId);
  if (saved && !includeTop)
    return {targetId,name:body.name,sheet:refreshDrawing(project,saved,targetId,projectView)};
  const section = {axis:1,offset:service.inspect(body).worldBounds.center[1]};
  const kinds = includeTop || dimension ? ['front','side','section','top'] : ['front','side','section'];
  const views = kinds.map(kind=>({
    kind,...(kind==='section'?{section}:{}),
    projection:projectView(project,{ids:[targetId],view:kind,...(kind==='section'?{section}:{})}),
  }));
  return {targetId,name:body.name,views};
}

function newSession(initial) {
  return createCadTransactions({
    initial,
    previewLimit,
    serializeModel: serializeTabletCadModel,
    async build(project, options) {
      const timing = requestTiming;
      const kernelStart = timing ? performance.now() : 0;
      const {oc, service} = await loadKernel();
      options.signal.throwIfAborted();
      if (!timing) return buildProjectGeometry(oc, service, project, options);
      if (options.operation.edit) timing.nativeBuilds = [];
      const geometryStart = performance.now();
      timing.kernelReadyMs = geometryStart - kernelStart;
      try {
        return await buildProjectGeometry(oc, service, project, options);
      } finally {
        timing.geometryMs = performance.now() - geometryStart;
      }
    },
  });
}

async function importStep(service, project, {bytes, name, resultId, assembly}, signal) {
  if (project.nodes.length >= CAD_PROJECT_LIMITS.roots)
    throw failure('INVALID_BODIES', 'Das Projekt kann keinen weiteren Körper aufnehmen.');
  const {activeLayerId: layerId, activeFolderId: folderId} = project;
  const container = flags({layerId, folderId}, project);
  if (container.hidden || container.locked)
    throw failure('INVALID_CONTAINER', 'Zum Import eine sichtbare und ungesperrte Zielebene wählen.');
  const node = assembly ? null : service.stepNode(bytes, {id: resultId, name});
  if (!node || node.stats.solids !== 1) {
    const assemblyService = await loadExtendedCadService();
    signal.throwIfAborted();
    assemblyService.stepAssembly(project, bytes, {id:resultId, name, layerId, folderId, separatePlacement:true});
    return cadProjectSnapshot(project);
  }
  const {nodes: [checked]} = await service.rebuild(createCadProject({nodes: [node]}), {signal});
  return cadProjectSnapshot({...project, nodes: [...project.nodes, {...checked, layerId, folderId}]});
}

function discardPreviews() {
  for (const id of previewIds) transactions.discard(id);
  previewIds.clear();
}

async function prepareProjectPreview(revision, operation, resultId) {
  let text, verification;
  let preview;
  try {
    preview = await transactions.preview({
      revision, project: transactions.readSnapshot(), operation,
      validateResult: async project => {
        if (operation.batch) {
          const service = await loadExtendedCadService();
          verification = {count:operation.batch.count, diameter:operation.batch.diameter,
            targets:verifyTabletDrillBatch(service.kernel,project,operation.batch)};
        }
        text = serializeTabletCadModel(project);
      },
    });
  } catch (error) {
    if (error.drillRepair && operation.drill) {
      return {revision, resultId, drillRepair: error.drillRepair};
    }
    throw error;
  }
  previewIds.add(preview.previewId);
  if (previewIds.size > previewLimit) previewIds.delete(previewIds.values().next().value);
  return {text, revision: preview.revision, previewId: preview.previewId, ...(resultId ? {resultId} : {}),
    ...(verification ? {verification} : {})};
}

async function projectAction(action, payload) {
  if (typeof payload !== 'object' || Array.isArray(payload))
    throw failure('INVALID_PAYLOAD', 'Ungültiger Projektauftrag.');
  if (action === 'project.load') {
    const session = newSession(loadProject({text: payload.text}));
    session.serialize();
    if (transactions) await releaseKernelCaches();
    transactions = session;
    previewIds.clear();
  }
  transactions ??= newSession(createCadProject());
  const {revision, previewId} = payload;
  if (action !== 'project.load' && action !== 'project.state' && revision !== transactions.revision())
    throw failure('STALE_REVISION', 'Das CAD-Modell wurde geändert. Vorschau neu berechnen.');
  switch (action) {
    case 'project.previewStep': {
      const {bytes, name, assembly} = payload;
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_STEP_IMPORT_BYTES || typeof name !== 'string'
          || (assembly !== undefined && typeof assembly !== 'boolean'))
        throw failure('INVALID_STEP', 'Zum Import eine STEP-Datei bis 40 MiB wählen.');
      const resultId = globalThis.crypto.randomUUID();
      const partName = name.replace(/\.(step|stp)$/i, '').trim().slice(0, 200) || 'STEP-Körper';
      return prepareProjectPreview(revision, {step: {bytes, name: partName, resultId, assembly}}, resultId);
    }
    case 'project.exportStep': {
      const project = transactions.readSnapshot(), node = findBody(project, payload.id);
      if (!cadPermanentlyVisible(node, project))
        throw failure('SOLID_NOT_VISIBLE', 'Zum Export einen sichtbaren CAD-Körper auswählen.');
      if (hasGeometryRefs(node))
        throw failure('GEOMETRY_NOT_LOADED', 'Lade zuerst die Geometrie des CAD-Körpers.');
      const {service} = await loadKernel();
      if (service.inspect(node).solids !== 1)
        throw failure('STEP_SINGLE_SOLID_REQUIRED', 'Für den STEP-Export einen einzelnen geschlossenen CAD-Körper auswählen.');
      const name = node.name || 'STEP-Körper';
      // Preserve the single BRep even when the display colors it by source.
      const nodes = project.nodes.map(candidate => candidate === node ? {...node, name, multicolor: false} : candidate);
      return {bytes: service.exportStep({...project, nodes}, {ids: [node.id]}), name};
    }
    case 'project.view': {
      const {service} = await loadKernel();
      return viewSolids(service, payload, transactions.readSnapshot());
    }
    case 'project.context':
      return measurementContext(transactions.readSnapshot(), revision, payload.targetId);
    case 'project.measure':
      return measureConfirmedBody(transactions.readSnapshot(), revision, payload);
    case 'project.photoFace':
      return photoFace(transactions.readSnapshot(), payload);
    case 'project.alignment': {
      validateAlignmentIds(payload.ids);
      const {service} = await loadKernel();
      return alignmentContext(service, transactions.readSnapshot(), payload.ids);
    }
    case 'project.previewDrillBatch': {
      const {targetId,count,diameter} = payload;
      if ((targetId != null && typeof targetId !== 'string') || !Number.isInteger(count) || count<1 || count>16 ||
          !Number.isFinite(diameter) || diameter<.1 || diameter>1000)
        throw failure('INVALID_CAD_DRILL_BATCH','Ein bis 16 Bohrungen und ein Durchmesser von 0,1 bis 1.000 mm sind zulässig.');
      const batch = planTabletDrillBatch(transactions.readSnapshot(),{targetId,count,diameter});
      return prepareProjectPreview(revision,{batch},batch.entries[0].id);
    }
    case 'project.attachedSketchHiddenEdges':
      return {paths: await attachedSketchHiddenEdges(transactions.readSnapshot())};
    case 'project.previewAttachedSketch': {
      if (!payload.sketch || typeof payload.sketch !== 'object' || Array.isArray(payload.sketch))
        throw failure('INVALID_PAYLOAD', 'Eine gültige Flächenskizze übergeben.');
      return prepareProjectPreview(revision, {editAttachedSketch:payload.sketch});
    }
    case 'project.drawingViews': {
      const result=await drawingViews(transactions.readSnapshot(),payload.targetId,false,payload.dimension);
      if(payload.dimension && !result.sheet) {
        const {sheet,report}=dimensionTabletSheet(result,{mode:payload.dimension});
        return {revision,name:result.name,sheet,report,generated:true};
      }
      return {revision,...result};
    }
    case 'project.previewDrawing': {
      const {targetId} = payload;
      if (drawingFor(transactions.readSnapshot(),targetId))
        throw failure('DRAWING_EXISTS','Für diesen Körper gibt es bereits eine Zeichnung.');
      return prepareProjectPreview(revision,{drawing:{targetId,dimension:payload.dimension}},targetId);
    }
    case 'project.preview': {
      const {body, edit, boolean, attach, move, align, extrude, drill, finish} = payload;
      if ([body, edit, boolean, attach, move, align, extrude, drill, finish].filter(value => value !== undefined).length > 1)
        throw failure('INVALID_PAYLOAD', 'Eine CAD-Änderung pro Vorschau auswählen.');
      if (edit !== undefined && (body !== undefined || !edit || typeof edit !== 'object' || Array.isArray(edit)
          || Object.keys(edit).some(key => !['id', 'size', 'params'].includes(key))))
        throw failure('INVALID_PAYLOAD', 'Entweder einen neuen Körper oder eine Maßänderung übergeben.');
      if (boolean !== undefined && (body !== undefined || edit !== undefined || !boolean ||
          typeof boolean !== 'object' || Array.isArray(boolean) ||
          Object.keys(boolean).some(key => !['operation', 'targetId', 'toolId'].includes(key)) ||
          !Object.hasOwn(booleanNames, boolean.operation)))
        throw failure('INVALID_PAYLOAD', 'Die boolesche Vorschau benötigt eine Operation und zwei Körper-IDs.');
      if (attach !== undefined && (!attach || typeof attach !== 'object' || Array.isArray(attach) ||
          Object.keys(attach).some(key => !['supportId', 'point', 'normal', 'sketch', 'name'].includes(key)) ||
          typeof attach.supportId !== 'string' || !spatialVector(attach.point) ||
          (attach.normal !== undefined && (!spatialVector(attach.normal) || Math.hypot(...attach.normal) === 0)) ||
          (attach.name !== undefined && (typeof attach.name !== 'string' || !attach.name.trim() || attach.name.length > 200))))
        throw failure('INVALID_PAYLOAD', 'Zum Binden eine Skizze und einen gültigen CAD-Flächenpunkt auswählen.');
      if (move !== undefined && (!move || typeof move !== 'object' || Array.isArray(move) ||
          Object.keys(move).some(key => !['id', 'delta'].includes(key)) ||
          typeof move.id !== 'string' || !spatialVector(move.delta) || move.delta.some(value => Math.abs(value) > 10000) ||
          move.delta.every(value => value === 0)))
        throw failure('INVALID_PAYLOAD', 'Eine Verschiebung mit endlichen Maßen bis 10.000 mm eingeben.');
      if (align !== undefined && (!align || typeof align !== 'object' || Array.isArray(align) ||
          Object.keys(align).some(key => !['ids', 'axis', 'mode', 'referenceId'].includes(key)) ||
          !validTabletCadAlignment(align.axis, align.mode) ||
          (align.referenceId !== undefined && (!Array.isArray(align.ids) || !align.ids.includes(align.referenceId)))))
        throw failure('INVALID_PAYLOAD', 'Mindestens zwei CAD-Körper und einen gültigen Ausrichtpunkt wählen.');
      if (align) validateAlignmentIds(align.ids);
      if (extrude !== undefined && (!extrude || typeof extrude !== 'object' || Array.isArray(extrude) ||
          Object.keys(extrude).some(key => !['mode', 'depth', 'direction'].includes(key)) ||
          !['add', 'cut'].includes(extrude.mode) || !['normal', 'opposite'].includes(extrude.direction) ||
          !Number.isFinite(extrude.depth) || extrude.depth < 0.01 || extrude.depth > 10000))
        throw failure('INVALID_PAYLOAD', 'Aufpolstern oder Tasche mit Richtung und einer Tiefe von 0,01 bis 10.000 mm wählen.');
      if (drill !== undefined && (!drill || typeof drill !== 'object' || Array.isArray(drill) ||
          Object.keys(drill).some(key => !['id', 'point', 'diameter', 'depth', 'through', 'rebind'].includes(key)) ||
          typeof drill.id !== 'string' || (drill.point !== undefined && !spatialVector(drill.point)) ||
          (drill.rebind !== undefined && (drill.point !== undefined || !Array.isArray(drill.rebind) || drill.rebind.length > 20 ||
            drill.rebind.some(choice => !choice || typeof choice !== 'object' || Array.isArray(choice) ||
              Object.keys(choice).some(key => !['stepId', 'edgeIndex', 'edgeId'].includes(key)) ||
              typeof choice.stepId !== 'string' || !choice.stepId || choice.stepId.length > 128 ||
              !Number.isInteger(choice.edgeIndex) || choice.edgeIndex < 0 || choice.edgeIndex >= 128 ||
              typeof choice.edgeId !== 'string' || !/^[a-f0-9]{64}$/.test(choice.edgeId)))) ||
          typeof drill.through !== 'boolean' || ![drill.diameter, drill.depth].every(Number.isFinite) ||
          drill.diameter < 0.1 || drill.diameter > 1000 || drill.depth < 0.1 || drill.depth > 10000))
        throw failure('INVALID_CAD_DRILL', 'Durchmesser 0,1 bis 1.000 mm und Tiefe 0,1 bis 10.000 mm eingeben.');
      if (finish !== undefined && (!finish || typeof finish !== 'object' || Array.isArray(finish) ||
          Object.keys(finish).some(key => !['id', 'edgeId', 'kind', 'amount'].includes(key)) ||
          typeof finish.id !== 'string' || typeof finish.edgeId !== 'string' || !/^[a-f0-9]{64}$/.test(finish.edgeId) ||
          !['round', 'chamfer'].includes(finish.kind) || !Number.isFinite(finish.amount) ||
          finish.amount < 0.01 || finish.amount > 1000))
        throw failure('INVALID_CAD_FINISH', 'Wähle eine Kante und ein Maß von 0,01 bis 1.000 mm.');
      const createsResult = boolean !== undefined || extrude !== undefined || drill?.point !== undefined;
      const resultId = createsResult ? globalThis.crypto.randomUUID() : drill?.id ?? finish?.id;
      return prepareProjectPreview(revision, {
        body, edit, boolean: boolean && {...boolean, resultId}, attach, move, align,
        extrude: extrude && {...extrude, resultId}, drill: drill && {...drill, resultId}, finish,
      }, resultId);
    }
    case 'project.apply':
      if (!previewIds.has(previewId)) throw failure('UNKNOWN_PREVIEW', 'Die CAD-Vorschau fehlt oder ist abgelaufen.');
      transactions.apply({revision, previewId});
      discardPreviews();
      break;
    case 'project.undo':
      transactions.undo();
      discardPreviews();
      break;
    case 'project.redo':
      transactions.redo();
      discardPreviews();
      break;
    case 'project.discard':
      discardPreviews();
      break;
    case 'project.load':
    case 'project.state':
      break;
    default:
      throw failure('UNKNOWN_ACTION', 'Unbekannter Projektauftrag.');
  }
  const state = transactions.state();
  return {text: transactions.serialize(), revision: state.revision, undo: state.undo, redo: state.redo};
}

// Requests run strictly one after another, including those that yield inside
// the service, so edits and queries never interleave.
let tail = Promise.resolve();
self.onmessage = ({data}) => {
  const timing = data?.measure === true ? {receivedAt: crossThreadNow()} : undefined;
  const run = () => handle(data, timing);
  tail = tail.then(run, run);
};

async function handle(data, timing) {
  const {id, action, payload} = data ?? {};
  requestTiming = timing;
  if (timing) timing.startedAt = crossThreadNow();
  const reply = value => {
    if (timing) timing.sentAt = crossThreadNow();
    self.postMessage({id, ...value, ...(timing ? {timing} : {})});
  };
  try {
    if (action === 'cache.release') {
      await releaseKernelCaches(timing);
      reply({result: {}});
      return;
    }
    if (typeof action === 'string' && action.startsWith('project.')) {
      const result = await projectAction(action, payload ?? {});
      reply({result});
      return;
    }
    const {oc, service} = await loadKernel();
    let result;
    if (action === 'drawing.primitive') {
      const {recipe,name}=payload;
      checkPrimitiveSize(recipe.type,recipe.size);
      const node=service.nativeNode(recipe,{name});
      const doc=await service.rebuild(createCadProject({nodes:[node]}));
      const views=await drawingViews(doc,node.id,true);
      result={name,...dimensionTabletSheet(views)};
    } else if (action === 'solids.create') {
      result = await createSolids(service, payload);
    } else if (action === 'solids.inspect') {
      result = inspectSolids(service, payload);
    } else if (action === 'solids.view') {
      result = viewSolids(service, payload);
    } else if (action === 'solids.topology') {
      result = pickNativeTopology(oc, payload);
    } else if (action === 'solids.select') {
      result = selectSolid(service, payload);
    } else if (action === 'offset') {
      result = offsetSketchContour(oc, payload);
    } else if (action === 'preview') {
      const recipe = cadSketchRecipe(prepareConstrainedSketch(payload.sketch));
      const node = service.nativeNode(recipe, {name: 'Tablet-Skizze', ...(payload.frame ? {transform: payload.frame} : {})});
      const project = await service.rebuild(createCadProject({name: 'Tablet-Skizze', nodes: [node]}));
      result = {
        target: node.id,
        meshes: service.display(project),
        worldBounds: service.inspect(project.nodes[0]).worldBounds,
        text: serializeCadProject(project),
      };
    } else {
      throw Error('Unbekannter Skizzenauftrag.');
    }
    reply({result});
  } catch (error) {
    const code = error.code ?? (typeof action === 'string' && (action.startsWith('project.') || ['solids.view', 'solids.topology'].includes(action)) ? 'CAD_ERROR' : null);
    reply({error: error.message, ...(code ? {code} : {})});
  } finally {
    requestTiming = undefined;
  }
}
