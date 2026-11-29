import {resolveCadSketch} from '../../src/cad-sketch.js';
import {readTabletSketchDraft, writeTabletSketchDraft} from './tablet-sketch-drafts.js';

const prefix = 'formnaro-tablet-face-sketch-';
const deliveryId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function isTabletFaceSketchDraft(key) {
  return tabletFaceSketchDeliveryId(key) !== null;
}

export function tabletFaceSketchDeliveryId(key) {
  if (typeof key !== 'string' || !key.startsWith(prefix)) return null;
  const id = key.slice(prefix.length);
  return deliveryId.test(id) ? id : null;
}

export function storeTabletFaceSketch(delivery, storage = localStorage) {
  const {id, name, sketch} = delivery ?? {};
  if (typeof id !== 'string' || !deliveryId.test(id) || typeof name !== 'string' ||
      !name.trim() || name.length > 200 || sketch?.version !== 2 || sketch.kind !== 'profile') {
    throw Error('Die Flächenskizze vom PC ist ungültig.');
  }
  const key = prefix + id;
  if (readTabletSketchDraft(key, storage)?.sketch) return {key, added: false};
  const resolved = resolveCadSketch(sketch);
  if (!resolved.area) throw Error('Die Flächenskizze vom PC enthält keine geschlossene Kontur.');
  writeTabletSketchDraft(key, {name, receivedAt: Date.now(), sketch: resolved.sketch}, storage);
  return {key, added: true};
}

export function listTabletFaceSketches(storage = localStorage) {
  const items = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!isTabletFaceSketchDraft(key)) continue;
    const draft = readTabletSketchDraft(key, storage);
    if (draft?.sketch) items.push({key, name: draft.name, receivedAt: draft.receivedAt});
  }
  return items.sort((a, b) => b.receivedAt - a.receivedAt);
}
