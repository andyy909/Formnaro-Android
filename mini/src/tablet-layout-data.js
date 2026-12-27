export const TABLET_LAYOUT_KEY = 'formnaro-tablet-layout-v1';
export const TABLET_LAYOUT_GRID_STEP = 44;

export const TABLET_LAYOUT_ZONES = ['header', 'toolbar', 'controls', 'view'];
export const TABLET_LAYOUT_LOCKED = ['settings-open', 'save', 'undo'];

const NAMED_LAYOUTS_KEY = 'formnaro-tablet-layouts-v1';
const MAX_NAMED_LAYOUTS = 20;
const MAX_NAME_LENGTH = 60;
const MAX_IMPORT_BYTES = 64 * 1024;
const GRID_LIMIT = 255;
const WIDTH_MIN = 140;
const WIDTH_MAX = 420;
const GRIP_MIN = 12;
const GRIP_MAX = 32;

const item = (key, zone, label, locked = false) => ({key, zone, label, locked});

export const TABLET_LAYOUT_ITEMS = Object.freeze([
  item('new', 'header', 'Neu'),
  item('open', 'header', 'Öffnen'),
  item('ai-open', 'header', 'KI'),
  item('library-open', 'header', 'Bibliothek'),
  item('save', 'header', 'Speichern', true),
  item('theme-toggle', 'header', 'Design'),
  item('settings-open', 'header', 'Einstellungen', true),

  item('copy', 'toolbar', 'Kopieren'),
  item('paste', 'toolbar', 'Einfügen'),
  item('duplicate', 'toolbar', 'Duplizieren'),
  item('delete', 'toolbar', 'Löschen'),
  item('undo', 'toolbar', 'Rückgängig', true),
  item('redo', 'toolbar', 'Wiederholen'),
  item('show-all', 'toolbar', 'Alles zeigen'),
  item('visibility-tool', 'toolbar', 'Sichtbarkeit'),
  item('group', 'toolbar', 'Gruppe'),
  item('ungroup', 'toolbar', 'Gruppe lösen'),
  item('align-tool', 'toolbar', 'Ausrichten'),
  item('align-options', 'toolbar', 'Ausrichtoptionen'),
  item('mirror-tool', 'toolbar', 'Spiegeln'),
  item('place', 'toolbar', 'Platzieren'),
  item('measure', 'toolbar', 'Messen'),
  item('drop', 'toolbar', 'Ablegen'),
  item('repair', 'toolbar', 'Reparieren'),
  item('import', 'toolbar', 'Importieren'),
  item('export', 'toolbar', 'Exportieren'),

  item('tablet-shapes', 'controls', 'Formen'),
  item('tablet-tree', 'controls', 'Objektbaum'),
  item('tablet-joints', 'controls', 'Verbindungen'),
  item('tablet-properties', 'controls', 'Eigenschaften'),
  item('tablet-view', 'controls', 'Ansicht'),
  item('tablet-multi', 'controls', 'Mehrfachauswahl'),
  item('tablet-sketch', 'controls', 'Skizze'),
  item('tablet-sketchbook', 'controls', 'Skizzenbuch'),
  item('tablet-templates', 'controls', 'Vorlagen'),
  item('tablet-gestures', 'controls', 'Gesten'),
  item('tablet-face-sketches', 'controls', 'Flächenskizzen'),
  item('tablet-cad-project', 'controls', 'CAD-Projekt'),

  item('move', 'view', 'Verschieben'),
  item('rotate', 'view', 'Drehen'),
  item('tablet-send-part', 'view', 'Teil senden'),
  item('fit', 'view', 'Einpassen'),
  item('top', 'view', 'Oben'),
  item('iso', 'view', 'Isometrisch'),
  item('part-photo', 'view', 'Fotooberfläche'),
  item('photo-lift', 'view', 'Foto anheben'),
].map(entry => Object.freeze(entry)));

const itemsByKey = new Map(TABLET_LAYOUT_ITEMS.map(entry => [entry.key, entry]));
const zoneNames = new Set(TABLET_LAYOUT_ZONES);
const lockedKeys = new Set(TABLET_LAYOUT_LOCKED);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const gridCoordinate = value => clamp(Math.round(value), 0, GRID_LIMIT);

export function defaultTabletLayout() {
  const zones = {};
  for (const zone of TABLET_LAYOUT_ZONES) {
    zones[zone] = TABLET_LAYOUT_ITEMS.filter(entry => entry.zone === zone).map(entry => entry.key);
  }
  return {
    version: 1,
    zones,
    hidden: [],
    grid: {},
    swapSides: false,
    leftWidth: null,
    rightWidth: null,
    gripSize: 18,
  };
}

function checkedWidth(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Die ${label} muss eine Zahl oder leer sein.`);
  }
  return clamp(Math.round(value), WIDTH_MIN, WIDTH_MAX);
}

function checkedGrip(value) {
  if (value === undefined) return 18;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Die Griffgröße muss eine Zahl sein.');
  }
  return clamp(Math.round(value), GRIP_MIN, GRIP_MAX);
}

function checkedBoolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error(`${label} muss an oder aus sein.`);
  return value;
}

export function validateTabletLayout(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Die Layoutdaten fehlen.');
  }
  if (value.version !== 1) throw new Error('Diese Layoutversion wird nicht unterstützt.');

  const sourceZones = value.zones === undefined ? {} : value.zones;
  if (!sourceZones || typeof sourceZones !== 'object' || Array.isArray(sourceZones)) {
    throw new Error('Die Layoutzonen sind ungültig.');
  }
  const zones = {};
  for (const zone of TABLET_LAYOUT_ZONES) zones[zone] = [];
  const seen = new Set();
  const add = (key, zone) => {
    if (!itemsByKey.has(key) || seen.has(key)) return;
    seen.add(key);
    zones[zone].push(key);
  };
  for (const zone of TABLET_LAYOUT_ZONES) {
    const keys = sourceZones[zone];
    if (keys === undefined) continue;
    if (!Array.isArray(keys)) throw new Error(`Die Layoutzone „${zone}“ ist ungültig.`);
    for (const key of keys) {
      if (typeof key !== 'string') throw new Error('Ein Werkzeugname im Layout ist ungültig.');
      add(key, zone);
    }
  }
  for (const entry of TABLET_LAYOUT_ITEMS) add(entry.key, entry.zone);

  const sourceHidden = value.hidden === undefined ? [] : value.hidden;
  if (!Array.isArray(sourceHidden)) throw new Error('Die ausgeblendeten Werkzeuge sind ungültig.');
  const hidden = [];
  for (const key of sourceHidden) {
    if (typeof key !== 'string') throw new Error('Ein Werkzeugname zum Ausblenden ist ungültig.');
    if (!itemsByKey.has(key) || lockedKeys.has(key) || hidden.includes(key)) continue;
    hidden.push(key);
  }

  const sourceGrid = value.grid === undefined ? {} : value.grid;
  if (!sourceGrid || typeof sourceGrid !== 'object' || Array.isArray(sourceGrid)) {
    throw new Error('Die Rasterpositionen sind ungültig.');
  }
  const grid = {};
  for (const [key, position] of Object.entries(sourceGrid)) {
    if (!itemsByKey.has(key)) continue;
    if (!Array.isArray(position) || position.length !== 2) {
      throw new Error(`Die Rasterposition für „${key}“ ist ungültig.`);
    }
    const [column, row] = position;
    if (!Number.isFinite(column) || !Number.isFinite(row)) {
      throw new Error(`Die Rasterposition für „${key}“ ist ungültig.`);
    }
    grid[key] = [gridCoordinate(column), gridCoordinate(row)];
  }

  return {
    version: 1,
    zones,
    hidden,
    grid,
    swapSides: checkedBoolean(value.swapSides, false, 'Der Seitenwechsel'),
    leftWidth: checkedWidth(value.leftWidth, 'linke Breite'),
    rightWidth: checkedWidth(value.rightWidth, 'rechte Breite'),
    gripSize: checkedGrip(value.gripSize),
  };
}

export function moveTabletLayoutItem(layout, key, zone, index) {
  const next = validateTabletLayout(layout);
  if (!itemsByKey.has(key)) throw new Error('Dieses Werkzeug gibt es nicht.');
  if (!zoneNames.has(zone)) throw new Error('Diese Layoutzone gibt es nicht.');
  for (const keys of Object.values(next.zones)) {
    const at = keys.indexOf(key);
    if (at >= 0) keys.splice(at, 1);
  }
  const keys = next.zones[zone];
  const position = index === undefined || index === null ? keys.length : index;
  if (!Number.isInteger(position) || position < 0) {
    throw new Error('Die Zielposition im Layout ist ungültig.');
  }
  keys.splice(Math.min(position, keys.length), 0, key);
  return next;
}

export function setTabletLayoutHidden(layout, key, hidden) {
  const next = validateTabletLayout(layout);
  if (!itemsByKey.has(key)) throw new Error('Dieses Werkzeug gibt es nicht.');
  if (lockedKeys.has(key)) throw new Error('Dieses Werkzeug lässt sich nicht ausblenden.');
  if (typeof hidden !== 'boolean') throw new Error('Der Ausblendewert ist ungültig.');
  next.hidden = next.hidden.filter(entry => entry !== key);
  if (hidden) next.hidden.push(key);
  return next;
}

export function createTabletLayoutStore(storage) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new Error('Der Speicher für Layouts fehlt.');
  }

  const readCurrent = () => {
    try {
      const text = storage.getItem(TABLET_LAYOUT_KEY);
      return text ? validateTabletLayout(JSON.parse(text)) : defaultTabletLayout();
    } catch {
      return defaultTabletLayout();
    }
  };

  const writeCurrent = layout => {
    const valid = validateTabletLayout(layout);
    storage.setItem(TABLET_LAYOUT_KEY, JSON.stringify(valid));
    return valid;
  };

  const cleanName = name => {
    const text = typeof name === 'string' ? name.trim() : '';
    if (!text) throw new Error('Bitte einen Layoutnamen eingeben.');
    if (text.length > MAX_NAME_LENGTH) {
      throw new Error(`Der Layoutname darf höchstens ${MAX_NAME_LENGTH} Zeichen haben.`);
    }
    return text;
  };

  const readNamed = () => {
    try {
      const text = storage.getItem(NAMED_LAYOUTS_KEY);
      if (!text) return [];
      const data = JSON.parse(text);
      const entries = Array.isArray(data?.layouts) ? data.layouts : [];
      const named = [];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string') continue;
        const name = entry.name.trim();
        if (!name || name.length > MAX_NAME_LENGTH || named.some(item => item.name === name)) continue;
        named.push({name, layout: entry.layout});
      }
      return named;
    } catch {
      return [];
    }
  };

  const writeNamed = entries => {
    storage.setItem(NAMED_LAYOUTS_KEY, JSON.stringify({version: 1, layouts: entries}));
  };

  return {
    current: readCurrent,
    set: writeCurrent,
    reset() {
      return writeCurrent(defaultTabletLayout());
    },
    list() {
      return readNamed().map(entry => entry.name);
    },
    saveAs(name) {
      const clean = cleanName(name);
      const entries = readNamed();
      const layout = readCurrent();
      const at = entries.findIndex(entry => entry.name === clean);
      if (at >= 0) entries[at] = {name: clean, layout};
      else {
        if (entries.length >= MAX_NAMED_LAYOUTS) {
          throw new Error(`Du kannst höchstens ${MAX_NAMED_LAYOUTS} eigene Layouts speichern.`);
        }
        entries.push({name: clean, layout});
      }
      writeNamed(entries);
      return clean;
    },
    load(name) {
      const clean = cleanName(name);
      const entry = readNamed().find(item => item.name === clean);
      if (!entry) throw new Error('Dieses Layout wurde nicht gefunden.');
      return writeCurrent(entry.layout);
    },
    remove(name) {
      const clean = typeof name === 'string' ? name.trim() : '';
      const entries = readNamed();
      const remaining = entries.filter(entry => entry.name !== clean);
      if (remaining.length !== entries.length) writeNamed(remaining);
    },
    exportText() {
      return JSON.stringify(readCurrent());
    },
    importText(text) {
      if (typeof text !== 'string') throw new Error('Die Layoutdatei enthält keinen Text.');
      if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) {
        throw new Error('Die Layoutdatei ist größer als 64 KiB.');
      }
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        throw new Error('Die Layoutdatei ist kein gültiges JSON.');
      }
      return writeCurrent(value);
    },
  };
}
