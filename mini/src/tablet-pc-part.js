
import { hasGeometryRefs } from '../../src/cad-geometry-ref.js';
import { cadSelectionContext } from '../../src/cad-interface-state.js';
import { cadPermanentlyVisible } from '../../src/cad-isolation.js';
import { captureCadLinkedClipboard } from '../../src/cad-linked-contours-clipboard.js';
import { stampCadProjectParameters } from '../../src/cad-project-parameters-data.js';
import { createCadProject, parseCadProject, serializeCadProject } from '../../src/cad-project.js';

export function createTabletPartOffer({text, sourceId, sourceRevision}) {
  const project = parseCadProject(text);
  const root = project.nodes.find(node => node.id === sourceId);
  if (!root || root.kind !== 'cad' || !root.solid || !cadPermanentlyVisible(root, project))
    throw Error('Wähle genau einen sichtbaren CAD-Körper im Tablet-Projekt.');

  const {closure} = captureCadLinkedClipboard(project, [{rootId:sourceId, path:[]}]);
  const {nodes, contourLinks, parameterData} = closure;
  const isLinkedInstance = node => node.definitionId || node.children?.some(isLinkedInstance);
  if (nodes.some(isLinkedInstance))
    throw Error('Verknüpfte Bauteilinstanzen bitte als vollständiges Projekt am PC öffnen.');
  if (parameterData?.freecad?.length || parameterData?.variants.some(variant => variant.states.length))
    throw Error('FreeCAD-Parameter und Varianten mit Teilzuständen können hier nicht übertragen werden.');
  if (hasGeometryRefs(nodes))
    throw Error('Das Teil oder eine seiner Konturquellen benötigt externe Geometrieblöcke.');
  for (const [index, node] of nodes.entries()) {
    const context = cadSelectionContext(project,closure.targets[index]);
    if (context.hidden || context.chain.some(part => part.suppressed)) node.hidden = true;
    if (context.locked) node.locked = true;
    node.layerId = 'default';
    node.folderId = null;
  }
  const part = createCadProject({
    name:root.name, nodes, ...(contourLinks.links.length ? {contourLinks} : {}),
  });
  if (parameterData?.bindings.length) part.projectParameters = stampCadProjectParameters(part, parameterData);
  const partText = serializeCadProject(part);
  return {version:1, sourceId, sourceRevision, partText};
}
