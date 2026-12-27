import {cadGeometryDigest} from '../../src/cad-geometry-digest.js';
import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {matrixArray} from './engine/geometry.js';

export function createWorkplanePartOffer(node, geometry) {
  if (!node || node.hidden || !node.solid || !geometry?.triangles.length) {
    throw Error('Wähle ein sichtbares Teil aus.');
  }
  const part = {
    id: node.id,
    name: node.name,
    kind: 'mesh',
    color: node.color,
    meshRole: 'solid',
    transform: matrixArray(node),
    mesh: {verts: geometry.verts, triangles: geometry.triangles},
  };
  const partText = serializeCadProject(createCadProject({name:node.name, nodes:[part]}));
  return {version:1, direct:true, sourceId:node.id, sourceRevision:cadGeometryDigest(partText), partText};
}

const messages = {
  applied: 'Teil am PC übernommen.',
  building: 'Der PC berechnet die Vorschau.',
  preview: 'Vorschau am PC bereit. Dort „Teil übernehmen“ wählen.',
  discarded: 'Vorschau am PC verworfen. Du kannst das Teil erneut senden.',
};

export function createWorkplanePartSender({bridge, openConnection}) {
  let retry;
  return async (node, geometry) => {
    const connection = await bridge.pcTransferConnection();
    if (!connection.ok || !connection.connected || !connection.live) {
      await openConnection();
      throw Error(connection.connected
        ? 'Am PC die PC-Steuerung freigeben und neu koppeln.'
        : 'Kopple das Tablet einmal über „Mit PC verbinden“.');
    }
    const connectionId = connection.rememberedId || connection.host;
    const response = await bridge.pcTransferLive();
    if (!response.ok) throw Error(response.error || 'PC-Verbindung nicht erreichbar.');
    const {project, directPartTarget, directPartOpening = project?.opening} = response.state;
    if (node.partPhoto && directPartTarget && !directPartTarget.photoFnpack)
      throw Error('Am PC die Formnaro-Version mit Foto-FNPACK öffnen und das Tablet damit verbinden.');
    const part = node.partPhoto
      ? await (await import('./tablet-photo-cad.js')).photoPartOffer(node)
      : createWorkplanePartOffer(node, geometry);
    const previous = retry?.offer;
    const sameOffer = previous && retry.connectionId === connectionId && previous.opening === directPartOpening
      && previous.sourceId === part.sourceId && previous.sourceRevision === part.sourceRevision;
    if (!sameOffer && !directPartTarget) {
      throw Error(response.state.canReceiveDirectPart
        ? 'Am PC zuerst den offenen Dialog oder die aktuelle Vorschau abschließen.'
        : 'Öffne die aktuelle Formnaro-Version mit direkter Teileübergabe am PC.');
    }
    const offer = sameOffer ? previous : {
      ...part, opening:directPartOpening, revision:directPartTarget.revision, deliveryId:crypto.randomUUID(),
    };
    retry = {connectionId, offer};
    const result = await bridge.pcTransferPart(offer);
    if (result.declined || result.status === 'discarded') retry = undefined;
    if (!result.ok) throw Error(result.error || 'Teil konnte nicht gesendet werden. Erneut versuchen.');
    return messages[result.status] ?? 'Der PC hat die Teileübergabe bestätigt.';
  };
}
