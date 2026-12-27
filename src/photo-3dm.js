// Rhino stores one exact closed BRep and a separate, textured front skin.
// A single bitmap on every BRep face would repeat the label inside the holes.
export function encodePhoto3dm(r, { name, positions, indices, uv, photoFaces, image, profile, transform }) {
  const owned = [];
  function keep(x) {
    if (!x) throw Error('3DM-Geometrie konnte nicht erzeugt werden.');
    owned.push(x);
    return x;
  }
  function need(v) {
    if (!v) throw Error('Die Kontur ergibt keinen geschlossenen 3DM-Körper.');
  }
  const point = (x, y, z = 0) => new r.Point3d(x, y, z);
  try {
    const file = keep(new r.File3dm());
    file.applicationName = 'Formnaro';
    file.settings.modelUnitSystem = r.UnitSystem.Millimeters;
    const ex = keep(new r.Extrusion());
    need(ex.setPathAndUp(point(0, 0), point(0, 0, profile.height), new r.Vector3d(0, 1, 0)));
    for (const [i, loop] of profile.polygons.entries()) {
      const points = loop.map(([x, y]) => point(x, y));
      points.push(points[0]);
      const curve = keep(new r.PolylineCurve(points));
      need(i ? ex.addInnerProfile(curve) : ex.setOuterProfile(curve, true));
    }
    need(ex.profileCount === profile.polygons.length);
    const solid = keep(ex.toBrep(true)),
      matrix = new r.Transform(1);
    transform.forEach((value, i) => {
      matrix['M' + (i % 4) + Math.floor(i / 4)] = value;
    });
    need(solid.transform(matrix) && solid.isSolid && solid.isValid);
    const body = keep(new r.ObjectAttributes());
    body.name = name;
    const group = file.allGroups.addGroup();
    if (Number.isInteger(group)) body.addToGroup(group);
    file.objects.addBrep(solid, body);
    const fileName = 'Formnaro-Oberflaeche.png';
    const picture = keep(r.File3dmEmbeddedFile.fromByteArray(image, fileName));
    need(file.embeddedFiles.add(picture));
    const mat = keep(new r.Material());
    mat.name = 'Formnaro Foto';
    mat.diffuseColor = { r: 255, g: 255, b: 255, a: 255 };
    need(mat.setBitmapTexture(fileName));
    file.materials.add(mat);
    const appearance = keep(new r.ObjectAttributes());
    appearance.name = name + ' · Foto';
    if (Number.isInteger(group)) appearance.addToGroup(group);
    appearance.materialIndex = 0;
    appearance.materialSource = r.ObjectMaterialSource.MaterialFromObject;
    const skin = keep(new r.Mesh()),
      lookup = new Map();
    const length = Math.hypot(...transform.slice(8, 11));
    function vertex(id) {
      if (!lookup.has(id)) {
        const xyz = [0, 1, 2].map((k) => positions[3 * id + k] + (0.002 * transform[8 + k]) / length);
        lookup.set(id, skin.vertices.add(...xyz));
        skin.textureCoordinates.add(uv[2 * id], uv[2 * id + 1]);
      }
      return lookup.get(id);
    }
    photoFaces.forEach((photo, i) => {
      if (photo)
        need(skin.faces.addFace(vertex(indices[3 * i]), vertex(indices[3 * i + 1]), vertex(indices[3 * i + 2])) >= 0);
    });
    skin.normals.computeNormals();
    need(skin.isValid);
    file.objects.addMesh(skin, appearance);
    const data = file.toByteArray().slice();
    const test = keep(r.File3dm.fromByteArray(data));
    need(test.objects.count === 2 && test.embeddedFiles.count === 1 && test.materials.count === 1);
    return data;
  } finally {
    for (const obj of owned.reverse()) obj.delete?.();
  }
}
