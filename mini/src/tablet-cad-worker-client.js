import {crossThreadNow, recordWorkerTiming} from './tablet-cad-performance.js';

let worker;
let serial = 0;
let generation = 0;
const pending = new Map();

function reset(message) {
  worker?.terminate();
  worker = undefined;
  generation++;
  const error = Object.assign(Error(message), {code: 'CAD_WORKER_RESET'});
  for (const request of pending.values()) {
    clearTimeout(request.timeout);
    request.reject(error);
  }
  pending.clear();
}

export const tabletCadWorker = {
  get generation() { return generation; },

  releaseCaches(timing) {
    return worker && tabletCadWorker.request('cache.release', undefined, timing);
  },

  request(action, payload, timing) {
    return new Promise((resolve, reject) => {
      if (!worker) {
        worker = new Worker(new URL('./tablet-sketch-worker.js', import.meta.url), {type: 'module'});
        worker.onmessage = ({data}) => {
          const request = pending.get(data.id);
          if (!request) return;
          clearTimeout(request.timeout);
          pending.delete(data.id);
          if (request.timing && data.timing)
            recordWorkerTiming(request.timing, request.action, request.postedAt, crossThreadNow(), data.timing);
          if (data.error) request.reject(Object.assign(Error(data.error), {code: data.code}));
          else request.resolve(data.result);
        };
        worker.onerror = () => reset('Der lokale CAD-Kern wurde beendet. Bitte erneut versuchen.');
        worker.onmessageerror = () => reset('Die Antwort des lokalen CAD-Kerns ist ungültig.');
      }
      const id = ++serial;
      const timeoutMs = action === 'project.previewStep' ? 240000 : 90000;
      const timeout = setTimeout(() => reset('Zeitlimit für die lokale CAD-Berechnung erreicht.'), timeoutMs);
      pending.set(id, {resolve, reject, timeout, action, timing, postedAt: timing ? crossThreadNow() : undefined});
      try {
        worker.postMessage({id, action, payload, ...(timing ? {measure: true} : {})});
      } catch (error) {
        clearTimeout(timeout);
        pending.delete(id);
        reject(error);
      }
    });
  },
};
