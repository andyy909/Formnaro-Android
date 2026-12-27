import { photoPackage } from "../../src/cad-photo-package.js";
import { makePhotoProject } from "./tablet-photo-cad.js";
import { tabletCadWorker } from "./tablet-cad-worker-client.js";

export function choosePhotoExport(node) {
  const d = document.createElement("dialog");
  d.innerHTML =
    '<form method="dialog" style="display:grid;gap:12px;padding:12px;max-width:80vw"><strong>Fototeil exportieren</strong>' +
    '<button value="fnpack" class="primary">FNPACK · Skizze, CAD-Körper und Foto</button>' +
    '<button value="3dm">3DM · Rhino-Körper mit Foto</button>' +
    '<button value="glb">GLB · Modell mit Foto für Blender</button>' +
    '<button value="drawing">Technische Zeichnung · Maße und SVG</button>' +
    '<button value="stl">STL · Nur Geometrie</button><button value="">Abbrechen</button></form>';
  if (node?.photoRelief) {
    for (const b of d.querySelectorAll('button[value="3dm"],button[value="fnpack"],button[value="drawing"]')) b.remove();
    d.querySelector('strong').textContent='Foto mit Aufbauten exportieren';
  }
  document.body.append(d);
  return new Promise((resolve) => {
    d.addEventListener(
      "close",
      () => {
        d.remove();
        resolve(d.returnValue);
      },
      { once: true },
    );
    d.showModal();
  });
}

export async function savePhotoExport(bridge, node, format) {
  if (node.photoRelief && format==='glb') {
    const {exportPhotoPart}=await import('../../src/cad-photo-export.js');
    const {matrixArray}=await import('./engine/geometry.js');
    const {photoFace}=await import('./part-photo.js');
    const {verts,triangles}=node.mesh;
    const mask=k=>photoFace(verts,triangles,k,node.photoRelief.base);
    const bytes=await exportPhotoPart(format,{...node,transform:matrixArray(node)},node.mesh,mask);
    return bridge.saveBinaryExport(node.name,format,bytes);
  }
  let record;
  const project = await makePhotoProject(node, async (...args) => {
    const result = await tabletCadWorker.request(...args);
    record = result.meshes.find(
      (m) => m.id === result.target || m.rootId === result.target,
    );
    return result;
  });
  if (format === "fnpack")
    return bridge.saveBinaryExport(node.name, format, photoPackage(project));
  const { exportPhotoPart } = await import("../../src/cad-photo-export.js");
  return bridge.saveBinaryExport(
    node.name,
    format,
    await exportPhotoPart(format, project.nodes[0], record.mesh),
  );
}
