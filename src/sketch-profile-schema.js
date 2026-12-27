const expression = { oneOf: [{ type: 'string', minLength: 1, maxLength: 200 }, { type: 'number' }] },
  point = { type: 'array', minItems: 2, maxItems: 2, items: expression },
  id = { type: 'string', minLength: 1, maxLength: 100 };
const element = (type, properties) => ({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'type', ...Object.keys(properties)],
  properties: { id, type: { const: type }, ...properties, construction: { type: 'boolean' } },
});
const profileV2 = {
  type: 'object',
  additionalProperties: false,
  required: ['version', 'kind', 'variables', 'dimensions', 'elements', 'loops'],
  properties: {
    version: { const: 2 },
    kind: { const: 'profile' },
    variables: {
      type: 'array',
      maxItems: 40,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'value'],
        properties: { name: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,39}$' }, value: expression },
      },
    },
    dimensions: {
      type: 'object',
      additionalProperties: false,
      required: ['height'],
      properties: { height: expression },
    },
    elements: {
      type: 'array',
      maxItems: 128,
      items: {
        oneOf: [
          element('line', { start: point, end: point }),
          element('arc', { start: point, through: point, end: point }),
          element('circle', { center: point, diameter: expression }),
        ],
      },
    },
    loops: {
      type: 'array',
      maxItems: 64,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'role', 'elements'],
        properties: {
          id,
          role: { enum: ['outer', 'hole'] },
          elements: { type: 'array', minItems: 1, maxItems: 128, uniqueItems: true, items: id },
        },
      },
    },
  },
};
const reference = {
    type: 'object',
    additionalProperties: false,
    required: ['element'],
    properties: { element: id, point: { enum: ['start', 'end', 'through', 'center'] } },
  },
  numericPoint = {
    type: 'array',
    minItems: 2,
    maxItems: 2,
    items: { type: 'number', minimum: -100000, maximum: 100000 },
  };
const relations = [
  'coincident',
  'horizontal',
  'vertical',
  'parallel',
  'perpendicular',
  'equalLength',
  'equalRadius',
  'concentric',
  'symmetric',
  'tangent',
  'fixed',
  'length',
  'distance',
  'angle',
  'radius',
].map((type) => {
  const count = ['horizontal', 'vertical', 'fixed', 'length', 'angle', 'radius'].includes(type)
      ? 1
      : type === 'symmetric'
        ? 3
        : 2,
    dim = ['length', 'distance', 'angle', 'radius'].includes(type),
    fixed = type === 'fixed';
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'type', 'refs', ...(dim || fixed ? ['value'] : [])],
    properties: {
      id,
      type: { const: type },
      refs: { type: 'array', minItems: count, maxItems: count, items: reference },
      ...(dim ? { value: expression } : {}),
      ...(fixed
        ? {
            value: {
              oneOf: [
                numericPoint,
                {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    start: numericPoint,
                    end: numericPoint,
                    through: numericPoint,
                    center: numericPoint,
                    diameter: { type: 'number', minimum: 0.01, maximum: 10000 },
                  },
                  oneOf: [
                    {
                      required: ['start', 'end'],
                      not: { anyOf: [{ required: ['center'] }, { required: ['diameter'] }] },
                    },
                    {
                      required: ['center', 'diameter'],
                      not: { anyOf: [{ required: ['start'] }, { required: ['end'] }, { required: ['through'] }] },
                    },
                  ],
                },
              ],
            },
          }
        : {}),
      ...(type === 'tangent' ? { mode: { enum: ['external', 'internal'] } } : {}),
    },
  };
});
const profileV3 = structuredClone(profileV2);
profileV3.required.push('constraints');
profileV3.properties.version = { const: 3 };
profileV3.properties.constraints = { type: 'array', maxItems: 256, items: { oneOf: relations } };
const profileV4 = structuredClone(profileV3);
profileV4.properties.version = { const: 4 };
const controls = Object.fromEntries(Array.from({ length: 14 }, (_, i) => ['control' + (i + 1), point]));
profileV4.properties.elements.items.oneOf.push(
  element('bezier', { start: point, control1: point, control2: point, end: point }),
);
const spline = element('bspline', { start: point, control1: point, control2: point, end: point });
Object.assign(spline.properties, controls);
profileV4.properties.elements.items.oneOf.push(spline);
function extendCurveReferences(value) {
  if (!value || typeof value !== 'object') return;
  if (value.properties?.element && value.properties?.point?.enum)
    value.properties.point.enum.push(...Object.keys(controls));
  if (value.properties?.start && value.properties?.end && value.properties?.diameter)
    Object.assign(value.properties, Object.fromEntries(Object.keys(controls).map((key) => [key, numericPoint])));
  for (const child of Object.values(value))
    if (Array.isArray(child)) child.forEach(extendCurveReferences);
    else extendCurveReferences(child);
}
extendCurveReferences(profileV4.properties.constraints);
// Dense unconstrained linear profiles are used by the tablet photo import.
profileV2.properties.elements.maxItems = 512;
profileV2.properties.elements.anyOf = [{maxItems:128}, {items:{properties:{type:{const:'line'}}}}];
profileV2.properties.loops.items.properties.elements.maxItems = 512;
export const SKETCH_PROFILE_SCHEMA = { oneOf: [profileV2, profileV3, profileV4] };
