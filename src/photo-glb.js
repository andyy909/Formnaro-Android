import { cadExportTriangleNormal } from './cad-export-triangles.js';

const aligned = (size) => Math.ceil(size / 4) * 4;
const flat = (a) => Array.isArray(a) || (ArrayBuffer.isView(a) && !(a instanceof DataView));

function checkPng(image) {
  if (
    !(image instanceof Uint8Array) ||
    image.length < 57 ||
    image.length > 16 * 1024 * 1024 ||
    image.subarray(0, 8).join(',') !== '137,80,78,71,13,10,26,10'
  )
    throw Error('GLB benötigt ein eingebettetes PNG-Foto bis 16 MiB.');
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 || !view.getUint32(16) || !view.getUint32(20))
    throw Error('Ungültiger PNG-Bildkopf.');
  let hasPixels = false;
  for (let at = 33; at + 12 <= image.length;) {
    const length = view.getUint32(at);
    const type = view.getUint32(at + 4);
    at += 12 + length;
    if (type === 0x49444154 && length) hasPixels = true; // IDAT
    if (type === 0x49454e44 && !length && at === image.length && hasPixels) return; // IEND
  }
  throw Error('Das PNG-Foto ist unvollständig.');
}

function packGlb(document, bin) {
  const json = new TextEncoder().encode(JSON.stringify(document));
  const end = 20 + aligned(json.length);
  const bytes = new Uint8Array(end + 8 + aligned(bin.length));
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, end - 20, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.set(json, 20);
  bytes.fill(32, 20 + json.length, end);
  view.setUint32(end, bytes.length - end - 8, true);
  view.setUint32(end + 4, 0x004e4942, true);
  bytes.set(bin, end + 8);
  return bytes;
}

// CAD world space in mm, one OpenGL UV pair per vertex and one photo flag per triangle.
export function encodePhotoGlb({ name = 'MarkerCam', positions, indices, uv, photoFaces, image }, { cleanRelief = false } = {}) {
  if (
    typeof name !== 'string' ||
    name.length > 1000 ||
    ![positions, indices, uv, photoFaces].every(flat) ||
    positions.length < 9 ||
    positions.length % 3 ||
    positions.length > 3000000 ||
    uv.length !== (positions.length / 3) * 2 ||
    !indices.length ||
    indices.length !== photoFaces.length * 3
  )
    throw Error('Ungültige GLB-Teiledaten.');
  checkPng(image);
  function point(index) {
    if (!Number.isInteger(index) || index < 0 || index >= positions.length / 3)
      throw Error('Ungültiger GLB-Dreiecksindex.');
    const i = index * 3;
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2];
    if (![x, y, z].every(Number.isFinite)) throw Error('Ungültige GLB-Position.');
    // Right-handed Z-up to right-handed Y-up. Compute normals from the stored float32 positions.
    return [Math.fround(x / 1000), Math.fround(z / 1000), Math.fround(-y / 1000)];
  }
  let photoCount = 0;
  for (const flag of photoFaces) {
    if (flag === true || flag === 1) photoCount++;
    else if (flag !== false && flag !== 0) throw Error('Ungültige GLB-Flächenzuordnung.');
  }
  if (!photoCount) throw Error('Am Teil ist keine Fotooberfläche vorhanden.');
  // Split triangle corners at hard edges. The second primitive needs no texture coordinates.
  const imageOffset = indices.length * 24 + photoCount * 3 * 8;
  if (imageOffset + image.length > 50 * 1024 * 1024 - 4096) throw Error('GLB-Export überschreitet 50 MiB.');
  // Coincident step edges can round to the same float32 point in metres.
  // Only for relief meshes, omit exactly zero area at output precision.
  // Keep the source indices and the photo/side mapping intact.
  if (cleanRelief) {
    let kept, flags;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      if (!cadExportTriangleNormal(point(a), point(b), point(c))) {
        if (!kept) {
          kept = Array.from(indices.slice(0, i));
          flags = Array.from(photoFaces.slice(0, i / 3));
        }
      } else if (kept) {
        kept.push(a, b, c);
        flags.push(photoFaces[i / 3]);
      }
    }
    if (kept) return encodePhotoGlb({ name, positions, indices: kept, uv, photoFaces: flags, image });
  }
  const bin = new Uint8Array(imageOffset + image.length);
  const data = new DataView(bin.buffer);
  const bufferViews = [];
  const accessors = [];
  let offset = 0;
  function attribute(count, type, bounds = {}) {
    const byteLength = count * (type === 'VEC3' ? 12 : 8);
    const bufferView = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength, target: 34962 });
    offset += byteLength;
    accessors.push({ bufferView, componentType: 5126, count, type, ...bounds });
    return bufferView;
  }
  function primitive(material, count) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    const attributes = { POSITION: attribute(count, 'VEC3', { min, max }), NORMAL: attribute(count, 'VEC3') };
    const photo = material === 0;
    if (photo) attributes.TEXCOORD_0 = attribute(count, 'VEC2');
    let vertex = 0;
    for (let i = 0; i < indices.length; i += 3) {
      if (Boolean(photoFaces[i / 3]) !== photo) continue;
      const points = [point(indices[i]), point(indices[i + 1]), point(indices[i + 2])];
      const normal = cadExportTriangleNormal(...points);
      if (!normal) throw Error('Entartetes Dreieck beim GLB-Export.');
      for (let corner = 0; corner < 3; corner++, vertex++) {
        for (let axis = 0; axis < 3; axis++) {
          const value = points[corner][axis];
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
          data.setFloat32(bufferViews[attributes.POSITION].byteOffset + vertex * 12 + axis * 4, value, true);
          data.setFloat32(bufferViews[attributes.NORMAL].byteOffset + vertex * 12 + axis * 4, normal[axis], true);
        }
        if (photo) {
          const id = indices[i + corner] * 2;
          const u = uv[id],
            v = uv[id + 1];
          if (![u, v].every((x) => Number.isFinite(x) && Number.isFinite(Math.fround(x))))
            throw Error('Ungültige GLB-Fotokoordinaten.');
          const address = bufferViews[attributes.TEXCOORD_0].byteOffset + vertex * 8;
          data.setFloat32(address, u, true);
          data.setFloat32(address + 4, 1 - v, true); // glTF starts at the top left.
        }
      }
    }
    return { attributes, material };
  }
  const primitives = [primitive(0, photoCount * 3)];
  const materials = [{ name: 'Foto', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }];
  if (photoCount < photoFaces.length) {
    primitives.push(primitive(1, indices.length - photoCount * 3));
    materials.push({
      name: 'Körper',
      pbrMetallicRoughness: { baseColorFactor: [0.42, 0.42, 0.42, 1], metallicFactor: 0 },
    });
  }
  const bufferView = bufferViews.length;
  bufferViews.push({ buffer: 0, byteOffset: imageOffset, byteLength: image.length });
  bin.set(image, imageOffset);
  return packGlb(
    {
      asset: { version: '2.0', generator: 'Formnaro CAD' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name, mesh: 0 }],
      meshes: [{ name, primitives }],
      materials,
      samplers: [{ wrapS: 33071, wrapT: 33071 }],
      textures: [{ sampler: 0, source: 0 }],
      images: [{ bufferView, mimeType: 'image/png' }],
      accessors,
      bufferViews,
      buffers: [{ byteLength: bin.length }],
    },
    bin,
  );
}
