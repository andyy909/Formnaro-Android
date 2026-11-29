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

  function show(measurement) {
    row.hidden = !measurement;
    const values = Object.entries(measurement?.values ?? {});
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
