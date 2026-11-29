const width = { key: 'x', caption: 'Breite X', axis: 0 };
const depth = { key: 'y', caption: 'Tiefe Y', axis: 1 };
const height = { key: 'z', caption: 'Höhe Z', axis: 2 };
const diameter = { key: 'diameter', caption: 'Durchmesser', axis: 0 };
const baseDiameter = { ...diameter, caption: 'Unterer Durchmesser' };
const outerDiameter = { ...diameter, caption: 'Außendurchmesser' };
const acrossFlats = { key: 'flats', caption: 'Schlüsselweite', axis: 1 };
const dimensionsXYZ = [width, depth, height];
const diameterXY = value => [value[0], value[0], value[1]];
const sphereSize = ([value]) => [value, value, value];
const hexagonSize = ([flats, z]) => [2 * flats / Math.sqrt(3), flats, z];

export const tabletCadPrimitives = {
  box: { name: 'Quader', defaults: [40, 30, 10], dimensions: dimensionsXYZ },
  cylinder: { name: 'Zylinder', defaults: [24, 24, 16], dimensions: [diameter, height], toSize: diameterXY },
  sphere: { name: 'Kugel', defaults: [20, 20, 20], dimensions: [diameter], toSize: sphereSize },
  cone: {
    name: 'Kegel', defaults: [24, 24, 20], dimensions: [baseDiameter, height], toSize: diameterXY,
    parameter: { key: 'topDiameter', caption: 'Oberer Durchmesser', min: 0, max: 10000 },
  },
  roundbox: {
    name: 'Rundquader', defaults: [40, 30, 10], dimensions: dimensionsXYZ,
    parameter: { key: 'edgeSize', caption: 'Radius / Fasenmaß', min: 0, max: 500 },
  },
  tube: {
    name: 'Rohr', defaults: [24, 24, 20], dimensions: [outerDiameter, height], toSize: diameterXY,
    parameter: { key: 'wall', caption: 'Wandstärke', min: 0.01, max: 500 },
  },
  hexagon: {
    name: 'Sechskant', defaults: hexagonSize([20, 12]), dimensions: [acrossFlats, height], toSize: hexagonSize,
  },
  pyramid: { name: 'Pyramide', defaults: [30, 30, 22], dimensions: dimensionsXYZ },
};

export const primitiveNames = Object.fromEntries(Object.entries(tabletCadPrimitives).map(([type, value]) => [type, value.name]));

export function tabletPrimitiveSizeValid(type, size) {
  if (!Object.hasOwn(tabletCadPrimitives, type) || !Array.isArray(size) || size.length !== 3 ||
      !Array.from(size).every(value => Number.isFinite(value) && value > 0 && value <= 10000)) return false;
  const {dimensions, toSize} = tabletCadPrimitives[type];
  if (!toSize) return true;
  const implied = toSize(dimensions.map(field => size[field.axis]));
  return implied.every((value, axis) => type === 'hexagon' ? Math.abs(value - size[axis]) <= 1e-7 : value === size[axis]);
}

export function tabletPrimitiveParamsValid(type, params) {
  if (params === undefined) return true;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
  const parameter = tabletCadPrimitives[type]?.parameter;
  return Object.entries(params).every(([key, value]) => key === parameter?.key &&
    Number.isFinite(value) && value >= parameter.min && value <= parameter.max);
}
