import {markerCamPart} from './marker-cam-part.js';
import {writeTabletSketchDraft, writeTabletSketchPhoto} from './tablet-sketch-drafts.js';

export const markerCamDraftPrefix = 'formnaro-tablet-markercam-sketch-';

export function markerCamGroup(entries) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 64)
    throw Error('Ungültige MarkerCam-Gruppe.');
  const used = new Set();
  let count = 0;
  const items = entries.map(entry => {
    const {number, blob, rings} = entry;
    if (entry.format !== 'MarkerCamPart1' || !Number.isInteger(number) || number < 1 || number > 64 ||
        used.has(number) || !!blob !== !!entries[0].blob ||
        (!!blob !== !!entry.corners) || (blob && (!(blob instanceof Blob) || !blob.size || blob.type !== 'image/webp')))
      throw Error('Unvollständige oder doppelte MarkerCam-Teile.');
    used.add(number);
    try {
      count += rings.reduce((sum,r) => sum + r.length, 0);
      if (count > 16000) throw Error('Zu viele Konturpunkte.');
      const part = markerCamPart(entry, blob);
      return {...part, number, name:'MarkerCam-Teil ' + number, warning:!!entry.warning || part.review,
        defaultHeight: !(Number.isFinite(entry.objectHeightMm) && entry.objectHeightMm >= .01 && entry.objectHeightMm <= 10000)};
    } catch (error) {
      throw Error('Teil ' + number + ' · ' + error.message);
    }
  });

  // All crops share the same two image axes. Translate the local templates
  // in that frame and invert Y exactly once, as in markerCamPart.
  const {u,v,origin} = items[0].placement;
  const det = u[0]*v[1] - u[1]*v[0];
  for (const item of items) {
    const p = item.placement;
    if (p.u.some((n,i) => Math.abs(n-u[i]) > 1e-5) || p.v.some((n,i) => Math.abs(n-v[i]) > 1e-5))
      throw Error('Die Fotos verwenden unterschiedliche Messachsen.');
    const dx = p.origin[0]-origin[0], dy = p.origin[1]-origin[1];
    item.offset = [(dx*v[1]-dy*v[0])/det, (dx*u[1]-dy*u[0])/det];
  }
  for (const axis of [0,1]) {
    const positions = items.map(part => part.offset[axis]);
    const mid = (Math.min(...positions)+Math.max(...positions))/2;
    for (const item of items) item.offset[axis] -= mid;
  }
  return items;
}

// Save each editable source separately. If a body, a photo, or a storage
// operation fails before commit, remove only the drafts created here.
export async function commitMarkerCamGroup(items, commit, storage = localStorage, writePhoto = writeTabletSketchPhoto) {
  const keys = [], time = Date.now();
  try {
    for (const {name, sketch, photo} of items) {
      const photoDraftId = crypto.randomUUID();
      const key = markerCamDraftPrefix + time + '-' + photoDraftId;
      keys.push(key);
      if (photo) await writePhoto(key, {...photo, markerCamScale:true, opacity:50, draftId:photoDraftId});
      writeTabletSketchDraft(key, {name, sketch, photoDraftId}, storage);
    }
    await commit();
  } catch (error) {
    for (const key of keys) {
      storage.removeItem(key);
      await writePhoto(key,null).catch(() => {});
    }
    throw error;
  }
}
