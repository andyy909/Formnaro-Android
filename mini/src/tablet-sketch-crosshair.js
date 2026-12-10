export const FINGER_CROSSHAIR_HOLD_MS = 300;
export const FINGER_CROSSHAIR_OFFSET_PX = 56;
export const FINGER_CROSSHAIR_TOLERANCE_PX = 8;

const defaultNow = () => (globalThis.performance?.now?.() ?? Date.now());
const defaultSetTimer = (callback, delay) => setTimeout(callback, delay);
const defaultClearTimer = timer => clearTimeout(timer);

// The aim is always the finger position plus this shift. Keeping it pure lets the
// input layer shift every coalesced sample with the same rule as the overlay.
export function fingerCrosshairShift([, y]) {
  const shift = Math.max(0, y - FINGER_CROSSHAIR_OFFSET_PX) - y;
  return [0, shift === 0 ? 0 : shift];
}

// Hold state only. The sketch input owns both the SVG overlay and the drawing it replaces.
export function createFingerCrosshair({
  now = defaultNow,
  setTimer = defaultSetTimer,
  clearTimer = defaultClearTimer,
  onChange = () => {},
} = {}) {
  let finger = null;
  let origin = null;
  let active = false;
  let holdTimer = null;

  function aimOf([x, y]) {
    const [dx, dy] = fingerCrosshairShift([x, y]);
    return [x + dx, y + dy];
  }

  function clearHoldTimer() {
    if (holdTimer === null) return;
    clearTimer(holdTimer);
    holdTimer = null;
  }

  function reset(notify) {
    const changed = finger !== null;
    clearHoldTimer();
    finger = null;
    origin = null;
    active = false;
    if (changed && notify) onChange();
  }

  function state() {
    return {
      active,
      finger: finger ? [finger[0], finger[1]] : null,
      aim: finger ? aimOf(finger) : null,
    };
  }

  function down(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    reset(false);
    finger = [x, y];
    origin = [x, y];
    holdTimer = setTimer(() => {
      holdTimer = null;
      if (finger === null || active) return;
      active = true;
      onChange();
    }, FINGER_CROSSHAIR_HOLD_MS);
    onChange();
  }

  function move(x, y) {
    if (finger === null || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!active && Math.hypot(x - origin[0], y - origin[1]) > FINGER_CROSSHAIR_TOLERANCE_PX) {
      reset(true);
      return;
    }
    finger = [x, y];
    onChange();
  }

  function up() {
    reset(true);
  }

  function cancel() {
    reset(true);
  }

  return {down, move, up, cancel, state};
}
