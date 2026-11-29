const optInKey = 'formnaro-cad-benchmark';
const retained = [];
let sequence = 0;

export const crossThreadNow = () => performance.timeOrigin + performance.now();

export function beginCadTiming() {
  try {
    if (sessionStorage.getItem(optInKey) === '1') {
      return {startedAt: performance.now(), worker: {}};
    }
  } catch { /* Timing remains off if the browser blocks session storage. */ }
}

export function recordWorkerTiming(timing, action, postedAt, receivedAt, worker) {
  const {receivedAt: workerReceivedAt, startedAt, sentAt, ...phases} = worker;
  timing.worker[action] = {
    ...phases,
    deliveryToWorkerMs: Math.max(0, workerReceivedAt - postedAt),
    workerQueueMs: Math.max(0, startedAt - workerReceivedAt),
    workerHandlingMs: Math.max(0, sentAt - startedAt),
    deliveryToViewMs: Math.max(0, receivedAt - sentAt),
  };
}

export function finishCadTiming(timing) {
  if (!timing?.frame) return;
  const {startedAt, frame, operation, worker} = timing;
  recordCadMeasure('preview', startedAt, frame.submittedAt, {operation, worker, frame});
}

export function finishCadCacheRelease(timing) {
  const worker = timing?.worker['cache.release'];
  if (worker?.cacheRelease) recordCadMeasure('cache-release', timing.startedAt, performance.now(), worker);
}

function recordCadMeasure(kind, start, end, detail) {
  try {
    const name = 'formnaro-cad-' + kind + '-' + ++sequence;
    performance.measure(name, {start, end, detail});
    retained.push(name);
    if (retained.length > 12) performance.clearMeasures(retained.shift());
  } catch { /* Optional diagnostics cannot change a CAD operation. */ }
}
