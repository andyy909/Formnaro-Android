import { Matrix4 } from "three";
import { matrixArray } from "./engine/geometry.js";
import { resolveCadSketch } from "../../src/cad-sketch.js";
import { createCadProject, parseCadProject } from "../../src/cad-project.js";
import { photoPackage, photoOfferText } from "../../src/cad-photo-package.js";
import { cadGeometryDigest } from "../../src/cad-geometry-digest.js";

// Legacy FMINI cards only retained a normalized prism. Follow the open boundary
// of its top triangulation, never the diagonals inside a face.
export function recoverPhotoSketch(node) {
  const { verts, triangles } = node.mesh,
    edges = new Map(),
    vertices = new Map(),
    points = [];
  const bad = () => {
    throw Error(
      "Das Fototeil ist keine ebene Extrusion. Bitte die MarkerCam-Skizze erneut öffnen.",
    );
  };
  const ids = [];
  for (let i = 0; i < verts.length; i += 3) {
    if (Math.abs(Math.abs(verts[i + 2]) - 0.5) > 0.00001) bad();
    const key = verts[i] + "," + verts[i + 1];
    if (!vertices.has(key)) {
      vertices.set(key, points.length);
      points.push([verts[i] * node.size[0], verts[i + 1] * node.size[1]]);
    }
    ids.push(vertices.get(key));
  }
  const bottom = new Set(),
    top = new Set();
  for (let i = 0; i < triangles.length; i += 3) {
    const face = triangles.slice(i, i + 3);
    const upper = face.filter((v) => verts[v * 3 + 2] > 0);
    if (upper.length !== 3 && upper.length !== 0) {
      if (new Set(face.map((v) => ids[v])).size !== 2) bad();
      continue;
    }
    const set = upper.length ? top : bottom;
    for (let j = 0; j < 3; j++) {
      const a = ids[face[j]],
        b = ids[face[(j + 1) % 3]],
        key = a + ":" + b;
      if (!set.delete(b + ":" + a)) {
        if (set.has(key)) bad();
        set.add(key);
      }
    }
  }
  if (!top.size || top.size > 512 || top.size !== bottom.size) bad();
  for (const key of top) {
    const [a, b] = key.split(":").map(Number);
    if (!bottom.has(b + ":" + a) || edges.has(a)) bad();
    edges.set(a, b);
  }
  const rings = [];
  while (edges.size) {
    const start = edges.keys().next().value,
      ring = [];
    let id = start;
    do {
      if (!edges.has(id)) bad();
      ring.push(points[id]);
      const next = edges.get(id);
      edges.delete(id);
      id = next;
    } while (id !== start);
    rings.push(ring);
  }
  const area = (r) =>
    Math.abs(
      r.reduce((a, [x, y], i) => {
        const [u, v] = r[(i + 1) % r.length];
        return a + x * v - y * u;
      }, 0),
    );
  rings.sort((a, b) => area(b) - area(a));
  const elements = [],
    loops = rings.map((ring, i) => ({
      id: "loop-" + i,
      role: i ? "hole" : "outer",
      elements: ring.map((start, j) => {
        const id = "edge-" + elements.length;
        elements.push({
          type: "line",
          id,
          start,
          end: ring[(j + 1) % ring.length],
        });
        return id;
      }),
    }));
  const sketch = {
    version: 2,
    kind: "profile",
    variables: [],
    dimensions: { height: String(node.size[2]) },
    elements,
    loops,
  };
  resolveCadSketch(sketch);
  return sketch;
}

export async function makePhotoProject(node, compute) {
  if (node.photoRelief) throw Error('Fototeil mit Aufbauten als GLB mit Foto oder als STL exportieren. Das Projekt bleibt in .fmini bearbeitbar.');
  const sketch = node.photoSketch ?? recoverPhotoSketch(node);
  const profile = resolveCadSketch(sketch);
  const { text, target } = await compute("preview", { sketch });
  const body = parseCadProject(text).nodes.find((n) => n.id === target);
  if (body?.recipe?.type !== "sketch" || !body.brep || !body.solid)
    throw Error("Kein nativer CAD-Körper verfügbar.");
  const matrix = new Matrix4()
    .fromArray(matrixArray(node))
    .multiply(new Matrix4().makeScale(...profile.size.map((x) => 1 / x)))
    .multiply(new Matrix4().makeTranslation(...profile.center.map((x) => -x)));
  return createCadProject({
    name: node.name,
    nodes: [
      {
        ...body,
        transform: matrix.toArray(),
        name: node.name,
        id: node.id,
        color: node.color,
        partPhoto: node.partPhoto,
      },
    ],
  });
}

export async function photoPartOffer(node) {
  const { tabletCadWorker } = await import("./tablet-cad-worker-client.js");
  const project = await makePhotoProject(node, tabletCadWorker.request);
  const partText = photoOfferText(photoPackage(project));
  return {
    version: 1,
    direct: true,
    sourceId: node.id,
    sourceRevision: cadGeometryDigest(partText),
    partText,
  };
}
