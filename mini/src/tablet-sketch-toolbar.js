import {bindSketchPenButton} from '../../src/sketch-alignment-guides.js';
import bundledLayout from './tablet-sketch-default-layout.json';

const storageKey = 'formnaro-tablet-sketch-toolbar-v1';
const labels = {
  tools: 'Zeichenwerkzeuge',
  actions: 'Aktionen',
  files: 'Skizzendetails',
};
const originalOrder = {
  tools: ['pen', 'line', 'circle', 'circle3', 'rectangle', 'arc', 'construction', 'select', 'move', 'resize',
    'align', 'group', 'ungroup', 'view', 'contour', 'finger', 'fit', 'redo', 'grid', 'edges', 'dimensions', 'fillet', 'trim', 'offset', 'practice'],
  actions: ['undo', 'copy', 'paste', 'details', 'layout', 'preview', 'transfer', 'save', 'close'],
  files: ['import', 'gestures', 'notebook', 'photo', 'cutout', 'acceptPhoto', 'dismissPhoto',
    'togglePhoto', 'editPhoto', 'photoOpacity', 'photoLoupe', 'calibratePhoto', 'measurePhoto', 'checkPhoto', 'removePhoto', 'refreshTarget', 'retryTransfer'],
};
export const sketchToolbarCaptions = {
  pen: 'Stift erkennen', line: 'Linie', circle: 'Kreis', circle3: 'Kreis durch 3 Punkte', rectangle: 'Rechteck',
  arc: 'Dreipunktbogen', construction: 'Hilfslinie', select: 'Auswahl', move: 'Verschieben', resize: 'Größe ändern',
  align: 'Ausrichten', group: 'Gruppieren', ungroup: 'Gruppe lösen', view: 'Ansicht bewegen', fit: 'Einpassen', redo: 'Wiederholen', grid: 'Raster',
  dimensions: 'Maße', fillet: 'Ecken verrunden', trim: 'Kante stutzen', offset: 'Kontur versetzen', practice: 'Üben',
  undo: 'Rückgängig', copy: 'Kopieren', paste: 'Einfügen', preview: '3D-Vorschau', save: 'Extrudieren / Übernehmen',
  contour: 'Konturrolle', finger: 'Finger-Eingabe', edges: 'Verdeckte Kanten', details: 'Maße und Details',
  layout: 'Leiste anpassen', close: 'Skizze schließen', transfer: 'In Hauptansicht übernehmen / An PC senden',
  import: 'Skizze öffnen', gestures: 'Gesten', notebook: 'Skizzenblock', photo: 'Foto öffnen', cutout: 'Ausschneiden',
  acceptPhoto: 'Geteiltes Foto verwenden', dismissPhoto: 'Geteiltes Foto verwerfen', togglePhoto: 'Foto anzeigen', editPhoto: 'Foto bewegen',
  photoOpacity: 'Foto-Deckkraft', photoLoupe: 'Fotolupe', calibratePhoto: 'Foto kalibrieren', measurePhoto: 'Foto messen',
  checkPhoto: 'Fotomessung prüfen', removePhoto: 'Foto entfernen', refreshTarget: 'PC-Ziel aktualisieren',
  retryTransfer: 'Letzte Übergabe prüfen / erneut senden',
};

export function moveSketchToolbarItem(value, key, zone, index) {
  const next = Object.fromEntries(Object.keys(originalOrder).map(name => [name, value[name].filter(item => item !== key)]));
  next[zone].splice(index ?? next[zone].length, 0, key);
  next.grid = {...value.grid};
  delete next.grid[key];
  return next;
}

export function sketchToolbarDisplayGrid(grid, narrow) {
  if (!narrow) return grid;
  return Object.fromEntries(Object.entries(grid).filter(([key, position]) => {
    const standard = bundledLayout.grid[key];
    return !standard || position.some((coordinate, axis) => coordinate !== standard[axis]);
  }));
}

export function createSketchToolbarLayout(storage = globalThis.localStorage) {
  const zones = Object.keys(originalOrder);
  const known = new Set(zones.flatMap(zone => originalOrder[zone]));
  function normalize(value) {
    const seen = new Set();
    const next = Object.fromEntries(zones.map(zone => [zone, []]));
    for (const zone of zones) {
      for (const key of Array.isArray(value?.[zone]) ? value[zone] : []) {
        if (!known.has(key) || seen.has(key)) continue;
        next[zone].push(key);
        seen.add(key);
      }
    }
    for (const zone of zones) next[zone].push(...originalOrder[zone].filter(key => !seen.has(key)));
    next.grid = {};
    for (const key of known) {
      const position = value?.grid?.[key];
      if (Array.isArray(position) && position.length === 2 &&
          position.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) next.grid[key] = [...position];
    }
    return next;
  }
  const standardLayout = normalize(bundledLayout);
  const originalLayout = normalize(originalOrder);
  const previousStandard = moveSketchToolbarItem(standardLayout, 'view', 'tools', standardLayout.tools.indexOf('ungroup') + 1);
  previousStandard.grid.view = [0.6896551724137931, 0.18591549295774648];
  previousStandard.grid.layout = [1, 0.061971830985915494];
  let saved;
  try { saved = JSON.parse(storage.getItem(storageKey)); } catch {}
  const savedLayout = saved && typeof saved === 'object' && !Array.isArray(saved) ? normalize(saved) : null;
  let value = savedLayout && JSON.stringify(savedLayout) !== JSON.stringify(normalize(previousStandard))
    ? savedLayout : normalize(standardLayout);
  const listeners = new Set();
  function set(next) {
    const normalized = normalize(next);
    storage.setItem(storageKey, JSON.stringify(normalized));
    value = normalized;
    listeners.forEach(listener => listener(value));
  }
  return {
    current: () => value,
    usesOriginalOrder: current => JSON.stringify(current) === JSON.stringify(originalLayout),
    set,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    move(key, zone, index) {
      if (!known.has(key) || !zones.includes(zone)) return;
      set(moveSketchToolbarItem(value, key, zone, index));
    },
    reset() { set(standardLayout); },
  };
}

export function mountSketchToolbarSettings(root, layout, startEditing) {
  const doc = root.ownerDocument;
  const section = doc.createElement('section');
  section.className = 'tablet-settings-section tablet-sketch-toolbar-settings';
  const heading = doc.createElement('h3');
  heading.textContent = 'Knöpfe der Skizzenleiste';
  const note = doc.createElement('p');
  note.textContent = 'Wähle für jeden Knopf eine Leiste oder platziere ihn direkt in der Skizze.';
  const list = doc.createElement('div');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  function apply(action) {
    try { action(); status.textContent = 'Gespeichert.'; }
    catch { status.textContent = 'Die Anordnung konnte nicht gespeichert werden.'; }
  }
  function button(text, label, action) {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.setAttribute('aria-label', label);
    bindSketchPenButton(control, () => apply(action));
    return control;
  }
  function render(value = layout.current()) {
    list.replaceChildren();
    for (const [zone, zoneLabel] of Object.entries(labels)) {
      const items = value[zone];
      const title = doc.createElement('h4');
      title.textContent = zoneLabel;
      list.append(title);
      items.forEach((key, index) => {
        const caption = sketchToolbarCaptions[key];
        const row = doc.createElement('div');
        row.className = 'tablet-sketch-toolbar-row';
        row.dataset.sketchLayoutKey = key;
        const label = doc.createElement('span');
        label.textContent = caption;
        const target = doc.createElement('select');
        target.setAttribute('aria-label', caption + ' · Position');
        for (const [name, text] of Object.entries(labels)) target.add(new Option(text, name));
        if (value.grid[key]) target.add(new Option('Frei platziert', 'grid'));
        target.value = value.grid[key] ? 'grid' : zone;
        target.onchange = () => apply(() => layout.move(key, target.value));
        const earlier = button('↑', caption + ' früher', () => layout.move(key, zone, index - 1));
        const later = button('↓', caption + ' später', () => layout.move(key, zone, index + 1));
        earlier.disabled = !!value.grid[key] || index === 0;
        later.disabled = !!value.grid[key] || index === items.length - 1;
        row.append(label, target, earlier, later);
        list.append(row);
      });
    }
  }
  const reset = button('Standard wiederherstellen', 'Standard-Anordnung der Skizzenleiste wiederherstellen', () => layout.reset());
  section.append(heading, note);
  if (startEditing) {
    const edit = button('Layout bearbeiten', 'Layout bearbeiten', startEditing);
    section.append(edit);
  }
  section.append(list, status, reset);
  root.append(section);
  render();
  const unsubscribe = layout.subscribe(render);
  return () => { unsubscribe(); section.remove(); };
}
