import {defaults} from '../../src/parameters.js';
import {tabletCadPrimitives, tabletPrimitiveSizeValid} from './tablet-cad-primitives.js';
import './tablet-cad-primitive-form.css';

const decimal = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
const format = new Intl.NumberFormat('de-DE');

function readMm({input, caption, min = .01, max = 10000}) {
  const text = input.value.trim();
  const value = Number(text.replace(',', '.'));
  if (!decimal.test(text) || !Number.isFinite(value) || value < min || value > max) {
    input.setAttribute('aria-invalid', 'true');
    throw Error(`${caption} muss zwischen ${format.format(min)} und ${format.format(max)} mm liegen.`);
  }
  input.removeAttribute('aria-invalid');
  return value;
}

export function createTabletCadPrimitiveForm(host, { onChange }) {
  const doc = host.ownerDocument;
  const fields = doc.createElement('fieldset');
  fields.className = 'tablet-cad-primitive-form';
  fields.setAttribute('aria-label', 'Grundkörpermaße in Millimetern');
  fields.hidden = true;
  host.append(fields);
  let activeType = null;
  let inputs = [];

  fields.addEventListener('input', (event) => {
    if (fields.disabled) return;
    event.target.removeAttribute('aria-invalid');
    onChange();
  });

  return {
    set(type, recipe) {
      if (type === null) {
        fields.replaceChildren();
        fields.hidden = true;
        activeType = null;
        inputs = [];
        return;
      }
      if (!Object.hasOwn(tabletCadPrimitives, type)) throw Error('Unbekannter Grundkörper.');
      const shape = tabletCadPrimitives[type];
      const size = recipe?.size ?? shape.defaults;
      const parameter = shape.parameter;
      const fieldsToShow = parameter ? [...shape.dimensions, parameter] : shape.dimensions;
      const parameterValue = parameter && (recipe?.params?.[parameter.key] ?? defaults(type)[parameter.key]);
      const labels = [];
      inputs = fieldsToShow.map(field => {
        const {key, caption, axis} = field;
        const label = doc.createElement('label');
        const input = doc.createElement('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.dataset.tabletDecimal = '';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.id = 'tablet-cad-primitive-' + key;
        input.value = String(axis === undefined ? parameterValue : size[axis]);
        label.append(caption + ' (mm)', input);
        labels.push(label);
        return {...field, input};
      });
      fields.replaceChildren(...labels);
      fields.hidden = false;
      activeType = type;
    },

    read() {
      if (!activeType) throw Error('Wähle zuerst einen Grundkörper.');
      const {dimensions, parameter, toSize} = tabletCadPrimitives[activeType];
      const values = inputs.slice(0, dimensions.length).map(readMm);
      const size = toSize ? toSize(values) : values;
      if (!tabletPrimitiveSizeValid(activeType, size)) throw Error('Die Außenmaße des Körpers dürfen 10.000 mm nicht überschreiten.');
      return parameter ? {size, params: {[parameter.key]: readMm(inputs.at(-1))}} : {size};
    },

    setDisabled(disabled) {
      fields.disabled = disabled;
    },
  };
}
