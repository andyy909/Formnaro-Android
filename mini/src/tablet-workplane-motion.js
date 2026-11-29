import {Euler, Matrix4, Quaternion} from 'three';
import {cadPoint, inverseCadMatrix, multiplyCadMatrices} from '../../src/cad-affine.js';
import {cadGeometryDigest} from '../../src/cad-geometry-digest.js';
import {compileCadJointMotion, validateCadJoints} from '../../src/cad-joints-data.js';
import {validateAffineMatrix} from '../../src/cad-project.js';
import {matrixArray} from './engine/geometry.js';

const affectedRoots = data => new Set([...data.bases, ...data.joints.flatMap(joint => [joint.parentId, joint.childId])]);

export function motionTransfer(data, bodies) {
  if (!data?.joints.some(joint => joint.kind !== 'fixed')) return undefined;
  const roots = affectedRoots(data);
  const selected = new Set(bodies.map(body => body.id));
  if ([...roots].some(id => !selected.has(id))) return undefined;
  return {id:cadGeometryDigest(JSON.stringify(data.joints.map(joint => joint.id).sort())), data, roots};
}

export function motionBinding(body, original, nodeId) {
  return {sourceId:body.id, nodeId, locked:!!body.motionLocked,
    frame:multiplyCadMatrices(inverseCadMatrix(matrixArray(original)), body.transform)};
}

export function validateWorkplaneMotions(sets) {
  if (!Array.isArray(sets) || sets.length > 200 || new Set(sets.map(set => set?.id)).size !== sets.length)
    throw Error('Ungültige CAD-Antriebe.');
  for (const set of sets) {
    if (!set || typeof set.id !== 'string' || !/^[a-f0-9]{64}$/.test(set.id)) throw Error('Ungültiger CAD-Antrieb.');
    const roots = affectedRoots(validateCadJoints(set.data));
    if (!Array.isArray(set.bindings) || set.bindings.length !== roots.size
      || new Set(set.bindings.map(binding => binding?.nodeId)).size !== roots.size)
      throw Error('Ungültige CAD-Antriebsteile.');
    for (const binding of set.bindings) {
      if (!binding || !roots.delete(binding.sourceId) || typeof binding.nodeId !== 'string'
        || !binding.nodeId || binding.nodeId.length > 100 || typeof binding.locked !== 'boolean')
        throw Error('Ungültige CAD-Antriebsbindung.');
      validateAffineMatrix(binding.frame);
    }
  }
}

export function workplaneMotionControls(project) {
  const nodes = new Set(project.nodes.filter(node => node.solid).map(node => node.id));
  return (project.cadMotions ?? []).flatMap(set => {
    if (set.bindings.some(binding => !nodes.has(binding.nodeId))) return [];
    const screwLabels = new Map((set.data.drives ?? []).filter(drive => drive.kind === 'screw')
      .map(drive => [drive.rotary, drive.name]));
    return set.data.joints.filter(joint => joint.kind !== 'fixed')
      .sort((a, b) => Number(screwLabels.has(b.id)) - Number(screwLabels.has(a.id)))
      .map(joint => ({setId:set.id, joint, driveName:screwLabels.get(joint.id)}));
  });
}

export function compileWorkplaneMotion(project, setId) {
  const set = project.cadMotions?.find(candidate => candidate.id === setId);
  if (!set) throw Error('CAD-Antrieb fehlt.');
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const solverNodes = set.bindings.map(binding => {
    const node = nodes.get(binding.nodeId);
    if (!node?.solid) throw Error('Bitte alle verbundenen CAD-Teile gemeinsam in die Hauptansicht übernehmen.');
    return {id:binding.sourceId, kind:'cad', solid:true, locked:node.locked || binding.locked,
      transform:multiplyCadMatrices(matrixArray(node), binding.frame)};
  });
  const motion = compileCadJointMotion({nodes:solverNodes, layers:[], folders:[]}, set.data);
  const targets = new Map(set.bindings.map(({sourceId, nodeId}) => [sourceId, nodeId]));
  return (jointId, value) => {
    // Every frame is derived from the same committed Mini pose, including a
    // return to the original position where the solver emits no placements.
    const result = motion.preview([{jointId, value}]);
    const deltas = new Map(result.placements.map(({rootId, delta}) => [targets.get(rootId), delta]));
    const updated = project.nodes.map(node => {
      const delta = deltas.get(node.id);
      if (!delta) return node;
      const turn = new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(delta));
      const current = new Quaternion().setFromEuler(new Euler(...node.rot.map(degree => degree * Math.PI / 180), 'ZYX'));
      const rotation = new Euler().setFromQuaternion(turn.multiply(current), 'ZYX');
      return {...node, pos:cadPoint(delta, node.pos), rot:[rotation.x,rotation.y,rotation.z].map(rad => rad * 180 / Math.PI)};
    });
    return {...project, nodes:updated,
      cadMotions:project.cadMotions.map(other => other === set ? {...set, data:motion.data()} : other)};
  };
}
