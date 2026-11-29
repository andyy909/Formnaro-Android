const defaultTapTolerance = 4;

export function createPhotoPointPicker({tapTolerance = defaultTapTolerance} = {}) {
  const active = new Set();
  let candidate = null;

  return {
    reset() {
      active.clear();
      candidate = null;
    },
    start(event) {
      active.add(event.pointerId);
      if (active.size > 1) candidate = null;
      if (!event.isPrimary || event.button !== 0 || active.size > 1) return false;
      candidate = {id: event.pointerId, x: event.clientX, y: event.clientY};
      return true;
    },
    finish(event) {
      active.delete(event.pointerId);
      if (candidate?.id !== event.pointerId) return null;
      const {x, y} = candidate;
      candidate = null;
      return Math.hypot(x - event.clientX, y - event.clientY) <= tapTolerance
        ? {clientX: event.clientX, clientY: event.clientY}
        : null;
    },
    cancel(event) {
      active.delete(event.pointerId);
      if (candidate?.id === event.pointerId) candidate = null;
    },
  };
}

// Picks one reference point per deliberate tap. Touch events stay visible to the
// sketch surface so two fingers can pinch or pan without placing a point.
export function connectPhotoPicking({
  board, active, tap, tapTolerance = defaultTapTolerance,
}) {
  const picker = createPhotoPointPicker({tapTolerance});
  const listeners = new AbortController();
  const options = {capture: true, signal: listeners.signal};
  const touch = event => event.pointerType === 'touch';

  board.addEventListener('pointerdown', event => {
    if (!active()) return;
    event.preventDefault();
    if (!touch(event)) event.stopImmediatePropagation();
    if (picker.start(event)) board.setPointerCapture?.(event.pointerId);
  }, options);

  board.addEventListener('pointerup', event => {
    if (!active()) return;
    if (!touch(event)) event.stopImmediatePropagation();
    const point = picker.finish(event);
    if (point) tap(point);
  }, options);

  board.addEventListener('pointercancel', event => {
    if (!active()) return;
    picker.cancel(event);
  }, options);

  return {
    reset: picker.reset,
    dispose() {
      listeners.abort();
      picker.reset();
    },
  };
}
