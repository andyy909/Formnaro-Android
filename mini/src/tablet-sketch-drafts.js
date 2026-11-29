import {defaultCadSketch} from '../../src/cad-sketch.js';

export const TABLET_SKETCH_DRAFT_KEY = 'formnaro-tablet-sketch-draft-v1';

export const TABLET_PC_SKETCH_DRAFT_KEY = TABLET_SKETCH_DRAFT_KEY + '-pc';

const photoStore = 'photos';
let draftPhotoDatabase;

export function emptyTabletSketch(source = defaultCadSketch()) {
  const version = Math.max(2, source.version);
  return {
    version, kind: 'profile', variables: structuredClone(source.variables),
    dimensions: {height: source.dimensions.height}, elements: [], loops: [],
    ...(version >= 3 ? {constraints: []} : {}),
  };
}

export function readTabletSketchDraft(key = TABLET_SKETCH_DRAFT_KEY, storage) {
  try {
    return JSON.parse((storage ?? localStorage).getItem(key));
  } catch {
    return null;
  }
}

function boundedHistory(history, limit = 240_000) {
  const past = [], future = [];
  let remaining = limit;
  const append = (stack, value) => {
    const length = JSON.stringify(value).length + 1;
    if (length > remaining) return false;
    remaining -= length;
    stack.push(value);
    return true;
  };
  if (history.past.length) append(past, history.past[0]);
  const recent = [];
  for (let i = history.past.length - 1; i >= 1 && recent.length + past.length < 98; i--) {
    if (!append(recent, history.past[i])) break;
  }
  past.push(...recent.reverse());
  for (const value of history.future) {
    if (past.length + future.length >= 99 || !append(future, value)) break;
  }
  return {past, future};
}

export function writeTabletSketchDraft(key, {history, ...draft}, storage = localStorage) {
  if (history) {
    try {
      storage.setItem(key, JSON.stringify({...draft, history: boundedHistory(history)}));
      return;
    } catch (error) {
      if (error.name !== 'QuotaExceededError') throw error;
    }
  }
  // Geometry and PC receipts still save when storage has room only for the current state.
  storage.setItem(key, JSON.stringify(draft));
}

function openDraftPhotoDatabase() {
  draftPhotoDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('formnaro-tablet-sketch-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(photoStore);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        draftPhotoDatabase = undefined;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => {
    draftPhotoDatabase = undefined;
    throw error;
  });
  return draftPhotoDatabase;
}

async function draftPhotoTransaction(mode, useStore) {
  const database = await openDraftPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(photoStore, mode);
    const request = useStore(transaction.objectStore(photoStore));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Foto-Speicherung abgebrochen.'));
  });
}

export async function readTabletSketchPhoto(key, draftId) {
  const photo = await draftPhotoTransaction('readonly', store => store.get(key));
  if (!photo || photo.draftId !== draftId) return null;
  const {blob, bounds} = photo;
  if (!(blob instanceof Blob) || !blob.size || !bounds
      || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
      || bounds.width <= 0 || bounds.height <= 0) {
    throw new Error('Die gespeicherte Fotovorlage ist ungültig.');
  }
  return photo;
}

export function writeTabletSketchPhoto(key, photo) {
  return draftPhotoTransaction('readwrite', store => photo ? store.put(photo, key) : store.delete(key));
}
