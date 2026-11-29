const modes = ['min', 'center', 'max'];
const axes = [0, 1, 2];

export function validTabletCadAlignment(axis, mode) {
  return axes.includes(axis) && modes.includes(mode);
}

export function tabletCadAlignment({bodies, frame, axisNames}, referenceId) {
  const reference = bodies.find(body => body.id === referenceId)?.bounds;
  const min = reference?.min ?? axes.map(axis => Math.min(...bodies.map(body => body.bounds.min[axis])));
  const max = reference?.max ?? axes.map(axis => Math.max(...bodies.map(body => body.bounds.max[axis])));
  const bounds = {min, max, center: min.map((value, axis) => (value + max[axis]) / 2)};
  const plans = axes.map(axis => Object.fromEntries(modes.map(mode => [mode, bodies.flatMap(body => {
    if (body.locked || body.id === referenceId) return [];
    const amount = bounds[mode][axis] - body.bounds[mode][axis];
    if (Math.abs(amount) < 1e-7) return [];
    const delta = axes.map(coordinate => frame[axis * 4 + coordinate] * amount);
    return [{id: body.id, delta}];
  })])));
  return {bounds, plans, frame, axisNames};
}
