export const STORAGE_KEYS = {
  showDimensions: 'formnaro-tablet-sketch-show-dimensions',
  showRadius: 'formnaro-tablet-sketch-show-radius',
};

function safeGet(storage, key) {
  try {
    return storage == null ? undefined : storage.getItem(key);
  } catch {
    return undefined;
  }
}

function safeSet(storage, key, value) {
  try {
    if (storage != null) storage.setItem(key, value);
  } catch {
    /* setting stays for this session */
  }
}

export function createSketchDimensionPrefs(storage = globalThis.localStorage) {
  const values = {
    showDimensions: safeGet(storage, STORAGE_KEYS.showDimensions) !== '0',
    showRadius: safeGet(storage, STORAGE_KEYS.showRadius) === '1',
  };
  const listeners = new Set();

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener(values);
      } catch {
        /* werfender Listener darf die anderen nicht blockieren */
      }
    }
  };

  const set = (key, bool) => {
    const next = Boolean(bool);
    if (key === 'showDimensions') {
      values.showDimensions = next;
      safeSet(storage, STORAGE_KEYS.showDimensions, next ? '1' : '0');
    } else if (key === 'showRadius') {
      values.showRadius = next;
      safeSet(storage, STORAGE_KEYS.showRadius, next ? '1' : '0');
    }
    notify();
  };

  const subscribe = (fn) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };

  return { values, set, subscribe };
}

export function filterSketchDimensionEntries(valuesObj, prefs) {
  if (!prefs || !prefs.showDimensions || !valuesObj) return {};
  const result = {};
  for (const [key, value] of Object.entries(valuesObj)) {
    if (key === 'radius' && !prefs.showRadius) continue;
    result[key] = value;
  }
  return result;
}
