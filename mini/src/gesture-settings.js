const STORAGE_KEY = 'formnaro-mini-tablet-gestures';

export const fingerDrawingModes = Object.freeze({auto: 'Auto', on: 'Ein', off: 'Aus'});

export const gestureDefaults = Object.freeze({
  pan: true,
  zoom: true,
  twist: true,
  oneOrbit: true,
  tilt: true,
  focus: true,
  precise: true,
  rectangle: true,
  fingerDrawingMode: 'auto',
  tapUndoRedo: false,
  angleGuide45: true,
});

export function createGestureSettings() {
  const values = {...gestureDefaults};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    for (const key of Object.keys(values)) {
      if (typeof values[key] === 'boolean' && typeof saved?.[key] === 'boolean') values[key] = saved[key];
    }
    if (Object.hasOwn(fingerDrawingModes, saved?.fingerDrawingMode)) {
      values.fingerDrawingMode = saved.fingerDrawingMode;
    } else if (saved?.fingerDrawing === true) {
      values.fingerDrawingMode = 'on';
    }
  } catch {
    // An unreadable preference file starts with the defaults.
  }
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  }
  return {
    values,
    set(key, value) {
      values[key] = value;
      save();
    },
    reset() {
      Object.assign(values, gestureDefaults);
      save();
    },
  };
}
