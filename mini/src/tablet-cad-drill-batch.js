import {Matrix4,Vector3} from 'three';
import {cadPoint,multiplyCadMatrices} from '../../src/cad-affine.js';
import {findAssociativeDrillBox} from '../../src/cad-associative-drill.js';
import {measureCadBore} from '../../src/cad-bore-check-native.js';
import {remapCadBoxFaceAnchor} from '../../src/cad-box-face-anchor.js';
import {remapCadCylinderFaceAnchor} from '../../src/cad-cylinder-face-anchor.js';
import {cadDisplayIsometry} from '../../src/cad-display-scale.js';
import {cadDrillPatternAnchors} from '../../src/cad-drill-pattern.js';
import {cadPermanentlyVisible} from '../../src/cad-isolation.js';
import {flags} from '../../src/organization.js';
import {tabletDrillFeature} from './tablet-cad-drill.js';

const fail = (code, message) => { throw Object.assign(Error(message),{code}); };
const detectable = node => !!node.drill || !!node.children?.some(detectable);

function boreTargets(root, feature) {
  const drill = feature.drill;
  const stock = findAssociativeDrillBox(feature.children[0],drill.version);
  const remap = drill.version === 2 ? remapCadCylinderFaceAnchor : remapCadBoxFaceAnchor;
  const bounds = stock?.node.stats?.bounds;
  const featureFrame = feature === root ? root.transform : multiplyCadMatrices(root.transform,feature.transform);
  const frame = stock && multiplyCadMatrices(featureFrame,stock.matrix);
  if (!bounds || !cadDisplayIsometry(frame) || drill.gap !== 0)
    fail('INVALID_CAD_DRILL_BATCH','Für die Bohrungsprüfung ist eine starre native Quelle ohne zusätzliches Spiel erforderlich.');
  const anchor = remap({feature:drill.feature,anchor:drill.anchor,previousBounds:drill.sourceBounds,currentBounds:bounds});
  if (!anchor) fail('INVALID_CAD_DRILL_BATCH','Die ursprüngliche Bohrungsfläche ist nicht mehr eindeutig.');
  const axisIndex = anchor.normal.findIndex(value => Math.abs(value) > .5);
  if (axisIndex < 0) fail('INVALID_CAD_DRILL_BATCH','Die Bohrungsrichtung ist nicht eindeutig.');
  const through = drill.termination === 'through';
  const depth = through ? bounds.max[axisIndex]-bounds.min[axisIndex] : drill.depth;
  const direction = new Vector3(...anchor.normal).transformDirection(new Matrix4().fromArray(frame)).negate();
  const checks = cadDrillPatternAnchors({feature:drill.feature,anchor,bounds,pattern:drill.pattern}).map(entry => {
    const from = cadPoint(frame,entry.point);
    const to = new Vector3(...from).addScaledVector(direction,depth).toArray();
    return {from,to,depth};
  });
  return {id:root.id,name:root.name,beforeDiameter:drill.diameter,depth:drill.depth,through,checks};
}

export function planTabletDrillBatch(project,{targetId,count,diameter}) {
  const applicable = project.nodes.filter(node => node.kind === 'cad' && node.solid !== false &&
    cadPermanentlyVisible(node,project) && !flags(node,project).locked && detectable(node));
  const selected = applicable.find(node => node.id === targetId);
  if (targetId && !selected)
    fail('INVALID_CAD_DRILL_BATCH','Wähle einen bearbeitbaren Körper mit mitwachsender Bohrung.');
  const featureFor = body => tabletDrillFeature(body,true);
  // Restrict a selected part to its own holes. A project-wide request must
  // have no selected part and match the complete count of supported holes.
  const scoped = selected ? [selected] : applicable;
  if (!scoped.length || scoped.some(node => !featureFor(node)))
    fail('INVALID_CAD_DRILL_BATCH','Für diese Änderung sind eindeutig bearbeitbare einfache Bohrungen erforderlich.');
  const entries = scoped.map(node => boreTargets(node,featureFor(node)));
  const found = entries.reduce((total,entry)=> total+entry.checks.length,0);
  if (found !== count) fail('AMBIGUOUS_CAD_DRILL_BATCH',`${found} bearbeitbare Bohrungen im Ziel gefunden. Angefordert sind ${count}.`);
  return {count,diameter,entries};
}

export function verifyTabletDrillBatch(oc,project,plan) {
  const tolerance = .01;
  const results = plan.entries.map(entry => {
    const node = project.nodes.find(body => body.id === entry.id);
    if (!node) fail('CAD_DRILL_CHECK_FAILED','Ein Zielkörper fehlt in der Vorschau.');
    const object = {kind:'cad',solid:true,hidden:false,target:{rootId:node.id,path:[]},worldMatrix:node.transform};
    const actual = entry.checks.map(check => measureCadBore({oc,project,object,
      check:{from:check.from,to:check.to,tolerance}}));
    const different = new Set(actual.map(item => JSON.stringify([item.from,item.to])));
    if (different.size !== entry.checks.length || actual.some((item,i) =>
      !item.clear || !item.surroundingMaterial || Math.abs(item.diameter-plan.diameter)>tolerance ||
      Math.abs(item.depth-entry.checks[i].depth)>tolerance || item.endpointError>tolerance ||
      item.axisOffset>tolerance || item.axisAngleDegrees>.05))
      fail('CAD_DRILL_CHECK_FAILED','Der CAD-Kern konnte Anzahl, Maß, Lage oder Richtung der Bohrungen nicht bestätigen.');
    return {id:entry.id,name:entry.name,beforeDiameter:entry.beforeDiameter,bores:actual};
  });
  if (results.reduce((sum,target)=>sum+target.bores.length,0)!==plan.count)
    fail('CAD_DRILL_CHECK_FAILED','Die gemessene Bohrungsanzahl stimmt nicht.');
  return results;
}
