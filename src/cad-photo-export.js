import { Matrix4, Vector3 } from 'three';
import { surfaceCoordinates, validateSurfacePhoto } from './cad-surface-photo.js';
import { resolveCadSketch } from './cad-sketch.js';

export function photoExportData(part, mesh, image, faceMask) {
  const vertices = mesh.vertices ?? mesh.verts,
    indices = Array.from(mesh.triangles);
  const photo = validateSurfacePhoto(part.partPhoto);
  const { uv, photoFaces } = surfaceCoordinates(vertices, indices, photo);
  if (faceMask) for (let i=0;i<photoFaces.length;i++) photoFaces[i]=faceMask(i*3);
  if (!photoFaces.some(Boolean)) throw Error('Keine ebene Fotooberseite im gewählten Teil.');
  const positions = [],
    v = new Vector3(),
    matrix = new Matrix4().fromArray(part.transform);
  for (let i = 0; i < vertices.length; i += 3) v.fromArray(vertices, i).applyMatrix4(matrix).toArray(positions, i);
  if (matrix.determinant() < 0)
    for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  return { name: part.name, positions, indices, uv, photoFaces, image, transform: part.transform };
}
async function png(url) {
  const bitmap = await createImageBitmap(
    new Blob([Uint8Array.from(atob(url.slice(23)), (v) => v.charCodeAt(0))], { type: 'image/webp' }),
  );
  try {
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    if (!blob) throw Error('Foto konnte nicht als PNG eingebettet werden.');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
let rhino;
async function loadRhino() {
  const [{ default: init }, { default: url }] = await Promise.all([
    import('rhino3dm/rhino3dm.module.js'),
    import('rhino3dm/rhino3dm.wasm?url'),
  ]);
  const response = await fetch(url);
  if (!response.ok) throw Error('3DM-Modul konnte nicht geladen werden.');
  return init({ wasmBinary: new Uint8Array(await response.arrayBuffer()) });
}
export async function exportPhotoPart(format, part, mesh, faceMask) {
  const photo = validateSurfacePhoto(part.partPhoto);
  const data = photoExportData(part, mesh, await png(photo.url), faceMask);
  if (format === 'glb') return (await import('./photo-glb.js')).encodePhotoGlb(data, { cleanRelief: !!part.photoRelief });
  if (format !== '3dm' || part.recipe?.type !== 'sketch')
    throw Error('Für 3DM ein einzelnes extrudiertes Fototeil wählen.');
  const profile = resolveCadSketch(part.recipe.sketch);
  if (!profile.polygons || profile.elements.some((e) => e.type !== 'line'))
    throw Error('3DM unterstützt hier die geschlossenen Linienkonturen von MarkerCam.');
  const { encodePhoto3dm } = await import('./photo-3dm.js');
  rhino ??= loadRhino().catch((error) => {
    rhino = null;
    throw error;
  });
  return encodePhoto3dm(await rhino, { ...data, profile });
}
