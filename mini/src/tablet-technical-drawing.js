import { plateDrawing } from "./tablet-plate-drawing.js";
import { tabletPrimitiveSizeValid } from "./tablet-cad-primitives.js";
import { tabletCadWorker } from "./tablet-cad-worker-client.js";
import { tabletCadDrawing } from "./tablet-cad-drawing.js";

export async function showTechnicalDrawing(bridge, node, actual = false) {
  let svg, notice, sheet;
  if (node.partPhoto) {
    if (node.photoRelief) throw Error('Die Plattenzeichnung unterstützt nur flache Fototeile. Maße am 3D-Modell prüfen.');
    svg = plateDrawing(node);
    notice = "Modellmaße aus der MarkerCam-Kontur. Vor Fertigung prüfen.";
  } else {
    const { type, size, name } = node;
    if (
      !["box", "cylinder", "sphere", "cone", "tube"].includes(type) ||
      !tabletPrimitiveSizeValid(type, size) ||
      node.mesh
    )
      throw Error(
        "Für dieses Teil bitte im CAD-Projekt den Originalkörper wählen und „Technische Zeichnung“ öffnen.",
      );
    const recipe = {
      type,
      size,
      ...(type === "tube" ? { params: { wall: size[0] * 0.16 } } : {}),
    };
    const result = await tabletCadWorker.request("drawing.primitive", {
      name,
      recipe,
    });
    sheet = result.sheet;
    svg = tabletCadDrawing(result, { forExport: true });
    notice =
      result.report.added +
      " Maße · Achsen des Teils. " +
      result.report.warnings.join(" ");
  }
  const { showDrawingViewer } = await import("./tablet-drawing-viewer.js");
  return showDrawingViewer(bridge, {
    name: node.name,
    svg,
    notice,
    sheet,
    actual,
  });
}
