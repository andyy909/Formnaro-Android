import { openTabletDimensionPad, closeTabletDimensionPad } from './tablet-number-pad.js';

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

export function createTabletDrawingDimensions(reportError) {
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

  const radiusKey = 'formnaro-tablet-sketch-show-radius';
  const readRadius = () => { try { return localStorage.getItem(radiusKey) === '1'; } catch { return false; } };
  let showRadius = readRadius();
  const allKey = 'formnaro-tablet-sketch-show-dimensions';
  const readAll = () => { try { return localStorage.getItem(allKey) !== '0'; } catch { return true; } };
  let showAll = readAll();
  const allToggle = document.createElement('button');
  allToggle.type = 'button';
  allToggle.hidden = true;
  allToggle.onclick = () => {
    showAll = !showAll;
    try { localStorage.setItem(allKey, showAll ? '1' : '0'); } catch { /* setting stays for this session */ }
    show(lastMeasurement);
  };
  const radiusToggle = document.createElement('button');
  radiusToggle.type = 'button';
  radiusToggle.hidden = true;
  radiusToggle.onclick = () => {
    showRadius = !showRadius;
    try { localStorage.setItem(radiusKey, showRadius ? '1' : '0'); } catch { /* setting stays for this session */ }
    show(lastMeasurement);
  };
  row.append(radiusToggle, allToggle);
  let lastMeasurement;

  function show(measurement) {
    lastMeasurement = measurement;
    row.hidden = !measurement;
    // Dimensions along straight lines are always shown; the radius can be switched on.
    const hasRadius = measurement?.values?.radius !== undefined;
    allToggle.hidden = !measurement;
    allToggle.textContent = showAll ? 'Maße ausblenden' : 'Maße einblenden';
    allToggle.setAttribute('aria-pressed', String(showAll));
    radiusToggle.hidden = !hasRadius || !showAll;
    radiusToggle.textContent = showRadius ? 'Radius ausblenden' : 'Radius einblenden';
    radiusToggle.setAttribute('aria-pressed', String(showRadius));
    const values = Object.entries(measurement?.values ?? {}).filter(([key]) => showAll && (showRadius || key !== 'radius'));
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
