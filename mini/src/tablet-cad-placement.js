import { cadIdentity } from '../../src/cad-affine.js';
import { request } from './client.js';
import { tabletCadPrimitives } from './tablet-cad-primitives.js';
import { tabletCadWorker } from './tablet-cad-worker-client.js';

export async function prepareTabletCadPlacement(type, color) {
  const primitive = Object.hasOwn(tabletCadPrimitives, type) && tabletCadPrimitives[type];
  if (!primitive) throw Error('Unbekannter CAD-Grundkörper.');

  const body = {
    id: crypto.randomUUID(),
    name: primitive.name,
    recipe: {type, size: [...primitive.defaults]},
    transform: cadIdentity(),
  };
  // Keep the primitive recipe with its display geometry in the active workplane.
  // Its pose and size then follow the same placement, history and save path as other parts.
  const {text, bodies} = await tabletCadWorker.request('solids.create', {bodies: [body]});
  const {meshes} = await tabletCadWorker.request('solids.view', {text, ids: [body.id]});
  const node = await request('import-cad-body', {name: body.name, meshes});
  node.size = bodies[0].worldBounds.size;
  node.color = color;
  node.pos = [0, 0, node.size[2] / 2];
  node.cadPrimitive = body.recipe;
  return {node, data: node.mesh};
}
