import {Matrix3, Matrix4, Vector3} from 'three';
import {cadGroupFromSources, cadIdentity, cadPoint, inverseCadMatrix, multiplyCadMatrices} from '../../src/cad-affine.js';
import {identifyCadBoxFaceAnchor} from '../../src/cad-box-face-anchor.js';
import {identifyCadCylinderFaceAnchor} from '../../src/cad-cylinder-face-anchor.js';
import {cadProjectRevision, createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {cadSketchFaceHit} from '../../src/cad-sketch-attachment-native.js';
import {tabletDrillFeature, tabletDrillMode} from './tablet-cad-drill.js';
import {tabletCadEdges} from './tablet-cad-topology-native.js';

function drillError(message) {
  return Object.assign(Error(message), {code: 'INVALID_CAD_DRILL'});
}

function newDrillGroup(oc, service, node, point, resultId) {
  const hit = cadSketchFaceHit(oc, service, node, point);
  const inverse = inverseCadMatrix(node.transform);
  const normalMatrix = new Matrix3().getNormalMatrix(new Matrix4().fromArray(inverse));
  const anchor = {
    point: cadPoint(inverse, hit.point),
    normal: new Vector3(...hit.normal).applyNormalMatrix(normalMatrix).toArray(),
  };
  const {min, max} = service.inspect(node).localBounds;
  const sourceBounds = {min, max};
  const cylinder = node.recipe.type === 'cylinder';
  const feature = (cylinder ? identifyCadCylinderFaceAnchor : identifyCadBoxFaceAnchor)(anchor, sourceBounds);
  if (!feature) throw drillError('Tippe in eine Quaderfläche oder eine ebene Stirnfläche des Zylinders.');

  const group = cadGroupFromSources([node], {
    first: node, id: resultId, name: node.name, solid: true, operation: 'union', frame: cadIdentity(),
  });
  if (node.metadata) group.metadata = structuredClone(node.metadata);
  group.drill = {
    version: cylinder ? 2 : 1, sourceId: node.id, boxId: node.id,
    feature, anchor, sourceBounds, kind: 'plain', headDiameter: 8, headDepth: 3, angle: 90, gap: 0,
  };
  return group;
}

function replaceBody(project, node) {
  return {...project, nodes: project.nodes.map(root => root.id === node.id ? node : root)};
}

async function rebuildDrillRoot(service, project, node, signal) {
  const {layers, folders, activeLayerId, activeFolderId} = project;
  const draft = createCadProject({nodes: [node], layers, folders, activeLayerId, activeFolderId});
  const ids = [node.id];
  const {nodes: [checked]} = await service.rebuildSubset(draft, {
    baseline: draft, rootIds: ids, touchedIds: ids, geometryIds: ids, signal,
  });
  return checked;
}

async function rebuildDependentFinishes(oc, service, project, finished, drilled, rebind, signal) {
  const steps = structuredClone(finished.finish.steps);
  const draft = {...finished, children: [drilled], finish: {steps}};
  const used = new Set();
  for (;;) {
    try {
      const result = await rebuildDrillRoot(service, project, draft, signal);
      if (used.size !== rebind.length) throw drillError('Mindestens eine Kantenauswahl gehört nicht zur aktuellen Änderung.');
      return result;
    } catch (error) {
      if (!error.finishEdge) throw error;
      const {stepId, edgeIndex} = error.finishEdge;
      const stepIndex = steps.findIndex(step => step.id === stepId);
      if (stepIndex < 0) throw error;
      const key = rebind.findIndex(choice => choice.stepId === stepId && choice.edgeIndex === edgeIndex);
      if (used.has(key)) throw error;
      // Show the exact native input of the affected operation, including any
      // successfully rebuilt earlier operations. It is never an Apply target.
      const beforeStep = stepIndex
        ? {...draft, finish: {steps: steps.slice(0, stepIndex)}}
        : {...draft, source: 'group', operation: 'union', finish: undefined};
      const body = await rebuildDrillRoot(service, project, beforeStep, signal);
      const candidate = replaceBody(project, body);
      const revision = cadProjectRevision(candidate);
      const edges = tabletCadEdges(oc, body, revision);
      if (key < 0) {
        const {kind, amount} = steps[stepIndex];
        if (used.size !== rebind.length) throw drillError('Mindestens eine Kantenauswahl gehört nicht zur aktuellen Änderung.');
        error.drillRepair = {stepId, edgeIndex, kind, amount, revision, text: serializeCadProject(candidate), edges};
        throw error;
      }
      const matches = edges.filter(edge => edge.edgeToken === rebind[key].edgeId);
      if (matches.length !== 1) throw drillError('Wähle eine eindeutige Kante im aktuellen Zwischenstand.');
      steps[stepIndex].edges[edgeIndex] = matches[0].reference;
      used.add(key);
    }
  }
}

export async function tabletDrillSolid(oc, service, project, node, {point, resultId, diameter, depth, through, rebind = [], allowPattern = false}, signal) {
  const feature = tabletDrillFeature(node, allowPattern);
  const mode = feature ? 'edit' : tabletDrillMode(node);
  if (point === undefined ? mode !== 'edit' : mode !== 'pick')
    throw drillError('Wähle einen Quader, eine ebene Zylinderstirnfläche oder eine einfache mitwachsende Bohrung.');

  const group = feature ? {...feature, drill: {...feature.drill}} : newDrillGroup(oc, service, node, point, resultId);
  Object.assign(group.drill, {termination: through ? 'through' : 'depth', diameter, depth});

  // Rebuild exactly the new or adjusted feature. Other roots and the
  // project's existing workplane are serialized without recomputation.
  const checked = await rebuildDrillRoot(service, project, group, signal);
  const source = group.children[0];
  const stockVolume = service.inspect(source, multiplyCadMatrices(group.transform, source.transform)).volume;
  if (stockVolume - service.inspect(checked).volume <= Math.max(stockVolume * 1e-12, 1e-8))
    throw Object.assign(Error('Die Bohrung entfernt an dieser Stelle kein Material.'), {code: 'NO_CAD_DRILL_MATERIAL'});
  if (feature && feature !== node) {
    const finished = await rebuildDependentFinishes(oc, service, project, node, checked, rebind, signal);
    return replaceBody(project, finished);
  }
  if (rebind.length) throw drillError('Dieser Körper hat keine nachgelagerte Kantenbearbeitung.');
  return {...project, nodes: project.nodes.map(root => root.id === node.id ? checked : root)};
}
