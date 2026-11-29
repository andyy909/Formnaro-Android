import {Raycaster, Vector2, Vector3} from 'three';
import {pickCadEdge} from '../../src/cad-edge-picking.js';
import {cadVisibleRayHit} from '../../src/cad-renderer-geometry.js';

export function pickTabletCadEdge(edges, camera, bodies, rect, event, deflection) {
  const raycaster = new Raycaster();
  function project(point) {
    const projected = new Vector3(...point).project(camera);
    return {x: rect.left + (projected.x + 1) * rect.width / 2,
      y: rect.top + (1 - projected.y) * rect.height / 2, z: projected.z};
  }
  function visible({x, y, z}) {
    const ndc = new Vector2(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height);
    raycaster.setFromCamera(ndc, camera);
    const hit = cadVisibleRayHit(raycaster, [], bodies);
    if (!hit) return true;
    const edgePoint = new Vector3(ndc.x, ndc.y, z).unproject(camera);
    return edgePoint.distanceTo(camera.position) <= hit.distance + deflection * 2 + 0.005;
  }
  return pickCadEdge(edges, project, event, visible);
}
