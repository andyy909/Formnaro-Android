import { openTabletDimensionPad, closeTabletDimensionPad } from './tablet-number-pad.js';
import {
  createSketchDimensionPrefs,
  filterSketchDimensionEntries,
} from './tablet-sketch-dimension-prefs.js';

const labels = { length: 'Länge', radius: 'Radius', diameter: 'Durchmesser', x: 'X', y: 'Y', dx: 'ΔX', dy: 'ΔY' };
const axes = { x: { arrow: '→', description: 'X · waagerecht' }, y: { arrow: '↑', description: 'Y · senkrecht' } };
const format = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });

export function editTabletDrawingDimension(anchor, key, measurement, reportError) {
  openTabletDimensionPad({
    anchor,
    value: String(measurement.values[key]),
    caption: (axes[key]?.description ?? labels[key]) + ' (mm)',
    signed: key === 'dx' || key === 'dy',
    arithmetic: true,
    async accept(value) {
      try {
        await measurement.resize(key, value);
      } catch (error) {
        reportError(error);
        throw error;
      }
    },
  });
}

export function createTabletDrawingDimensions(reportError, options = {}) {
  const { prefs: externalPrefs, onChange } = options;
  const prefs = externalPrefs ?? createSketchDimensionPrefs();
  const row = document.createElement('div');
  row.className = 'tablet-drawing-dimensions';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Zeichenmaße');
  row.hidden = true;

  const fields = Array.from({ length: 2 }, () => {
    const button = document.createElement('button');
    button.type = 'button';
    const direction = document.createElement('span');
    direction.setAttribute('aria-hidden', 'true');
    const amount = document.createElement('span');
    button.append(direction, amount);
    row.append(button);
    return {button, direction, amount};
  });

  const allToggle = document.createElement('button');
  allToggle.type = 'button';
  allToggle.hidden = true;
  allToggle.onclick = () => {
    prefs.set('showDimensions', !prefs.values.showDimensions);
    show(lastMeasurement);
    onChange?.(prefs.values);
  };
  const radiusToggle = document.createElement('button');
  radiusToggle.type = 'button';
  radiusToggle.hidden = true;
  radiusToggle.onclick = () => {
    prefs.set('showRadius', !prefs.values.showRadius);
    show(lastMeasurement);
    onChange?.(prefs.values);
  };
  row.append(radiusToggle, allToggle);
  let lastMeasurement;

  function show(measurement) {
    lastMeasurement = measurement;
    const showAll = prefs.values.showDimensions;
    const showRadius = prefs.values.showRadius;
    row.hidden = !measurement;
    // Die Schalter spiegeln die gespeicherten Einstellungen; ausgeblendete Maße
    // werden über filterSketchDimensionEntries aus der Leiste entfernt.
    const hasRadius = measurement?.values?.radius !== undefined;
    allToggle.hidden = !measurement;
    allToggle.textContent = showAll ? 'Maße ausblenden' : 'Maße einblenden';
    allToggle.setAttribute('aria-pressed', String(showAll));
    radiusToggle.hidden = !hasRadius || !showAll;
    radiusToggle.textContent = showRadius ? 'Radius ausblenden' : 'Radius einblenden';
    radiusToggle.setAttribute('aria-pressed', String(showRadius));
    const values = Object.entries(filterSketchDimensionEntries(measurement?.values ?? {}, prefs.values));
    for (const [index, {button, direction, amount}] of fields.entries()) {
      const entry = values[index];
      button.hidden = !entry;
      button.disabled = !measurement?.resize;
      button.onclick = null;
      if (!entry) {
        closeTabletDimensionPad(button);
        continue;
      }
      const [key, value] = entry;
      const label = labels[key];
      const axis = axes[key];
      const text = label + ' ' + format.format(value) + ' mm';
      direction.hidden = !axis;
      direction.textContent = axis ? axis.arrow + ' ' : '';
      if (amount.textContent !== text) amount.textContent = text;
      const description = (axis?.description ?? label) + ' ' + format.format(value) + ' mm';
      button.setAttribute('aria-label', description + (measurement.resize ? ' · bearbeiten' : ''));
      button.title = measurement.resize ? 'Maß bearbeiten' : '';
      if (measurement.resize) button.onclick = () => editTabletDrawingDimension(button, key, measurement, reportError);
    }
  }

  return { row, show };
}
