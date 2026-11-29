import {Vector3} from 'three';
import {cadPoint, inverseCadMatrix} from '../../src/cad-affine.js';
import {cadEdgeDisplayNative} from '../../src/cad-edge-display-native.js';
import {cadGeometryDigest} from '../../src/cad-geometry-digest.js';
import {cadFaceByDisplayIndex, readCadBrep, writeCadBrep} from '../../src/cad-native-kernel.js';

const xyz = point => [point.X(), point.Y(), point.Z()];

export function tabletCadEdges(oc, node, revision) {
  const {edges} = cadEdgeDisplayNative(oc, node, {revision});
  return edges.map(({reference, points}) => {
    const topologyId = cadGeometryDigest(reference.anchor.edgeDomain.data);
    return {edgeToken: topologyId, points, reference: {...reference, topologyId}};
  });
}

export function tabletCadFace(oc, node, faceIndex, worldPoint, deflection) {
  const localPoint = cadPoint(inverseCadMatrix(node.transform), worldPoint);
  const shape = readCadBrep(oc, node.brep.data);
  let face, point, maker, vertex, distance, nearest, surface, derivatives;
  try {
    face = cadFaceByDisplayIndex(oc, shape, faceIndex);
    point = new oc.gp_Pnt(...localPoint);
    maker = new oc.BRepBuilderAPI_MakeVertex(point);
    vertex = maker.Vertex();
    distance = new oc.BRepExtrema_DistShapeShape(vertex, face);
    if (!distance.IsDone() || distance.NbSolution() < 1) return null;

    nearest = distance.PointOnShape2(1);
    const anchorPoint = xyz(nearest);
    const world = cadPoint(node.transform, anchorPoint);
    if (Math.hypot(...world.map((value, axis) => value - worldPoint[axis])) > Math.max(0.005, 2 * deflection)) return null;
    const anchor = {point: anchorPoint};
    try {
      const {u, v} = distance.ParOnFaceS2(1);
      surface = new oc.BRepAdaptor_Surface(face);
      derivatives = surface.EvalD1(u, v);
      const normal = new Vector3(...xyz(derivatives.D1U)).cross(new Vector3(...xyz(derivatives.D1V)));
      if (normal.lengthSq() > 0) {
        const reversed = oc.TopAbs_Orientation.TopAbs_REVERSED;
        const orientation = face.Orientation();
        if ((orientation.value ?? orientation) === (reversed.value ?? reversed)) normal.negate();
        anchor.normal = normal.normalize().toArray();
      }
    } catch {
      // A hit at the trim boundary still has a native face and point.
    }
    return {kind: 'face', origin: {rootId: node.id, path: []}, anchor,
      topologyId: cadGeometryDigest(writeCadBrep(oc, face))};
  } finally {
    derivatives?.D1V.delete();
    derivatives?.D1U.delete();
    derivatives?.Point.delete();
    surface?.delete();
    nearest?.delete();
    distance?.delete();
    vertex?.delete();
    maker?.delete();
    point?.delete();
    face?.delete();
    shape.delete();
  }
}
