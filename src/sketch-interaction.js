// Pure sketch interaction state. Nothing here mutates model/history or loads a kernel.
export const literalCoordinate = (value) =>
  typeof value === 'number'
    ? Number.isFinite(value)
    : typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim());
export function createSketchHistory(initial, { limit = 100, checkpoint, baseline } = {}) {
  const isSketch = (value) => value && [1, 2, 3, 4].includes(value.version) &&
    Array.isArray(value.variables) && value.dimensions &&
    (value.version === 1 ? Array.isArray(value.points) : Array.isArray(value.elements) &&
      Array.isArray(value.loops) && (value.version < 3 || Array.isArray(value.constraints)));
  const restored = checkpoint && Array.isArray(checkpoint.past) && Array.isArray(checkpoint.future) &&
    checkpoint.past.length + checkpoint.future.length < limit && checkpoint.past.every(isSketch) && checkpoint.future.every(isSketch);
  const past = restored ? checkpoint.past
    : baseline && limit > 1 && JSON.stringify(baseline) !== JSON.stringify(initial) ? [baseline] : [];
  let values = structuredClone([...past, initial, ...(restored ? checkpoint.future : [])]),
    at = past.length;
  let lastGroup;
  return {
    record(value, group) {
      const serialized = JSON.stringify(value);
      if (serialized === JSON.stringify(values[at])) return;
      if (group && group === lastGroup && at > 0) {
        if (serialized === JSON.stringify(values[at - 1])) {
          values.pop();
          at--;
          lastGroup = undefined;
        } else {
          values[at] = structuredClone(value);
        }
        return;
      }
      values = values.slice(0, at + 1);
      values.push(structuredClone(value));
      if (values.length > limit) values.splice(baseline && limit > 1 ? 1 : 0, 1);
      at = values.length - 1;
      lastGroup = group;
    },
    undo() {
      lastGroup = undefined;
      if (at > 0) at--;
      return structuredClone(values[at]);
    },
    redo() {
      lastGroup = undefined;
      if (at < values.length - 1) at++;
      return structuredClone(values[at]);
    },
    state: () => ({ undo: at, redo: values.length - at - 1 }),
    checkpoint(current) {
      const recorded = JSON.stringify(current) === JSON.stringify(values[at]);
      return {
        past: values.slice(0, recorded ? at : at + 1),
        future: recorded ? values.slice(at + 1) : [],
      };
    },
  };
}
export function sketchSnap(point, { points = [], midpoints = null, grid = 1, gridMode = 'corners', tolerance = 0.5, gridTolerance = tolerance, exclude = [] } = {}) {
  const excluded = new Set(exclude),
    candidates = points.flatMap((p, i) =>
      excluded.has(i) ? [] : [{ point: p, kind: 'endpoint', distance: Math.hypot(...p.map((v, k) => v - point[k])) }],
    );
  const mids =
    midpoints ??
    points.map((p, i) => ({
      point: p.map((v, k) => (v + points[(i + 1) % points.length][k]) / 2),
      indices: [i, (i + 1) % points.length],
    }));
  for (const m of mids) {
    if (m.indices.some((i) => excluded.has(i))) continue;
    const p = m.point;
    candidates.push({ point: p, kind: 'midpoint', distance: Math.hypot(...p.map((v, k) => v - point[k])) });
  }
  const nearest = candidates.filter((c) => c.distance <= tolerance).sort((a, b) => a.distance - b.distance)[0];
  if (nearest) return { ...nearest, point: [...nearest.point] };
  if (grid > 0 && Number.isFinite(grid)) {
    const corners = point.map((value) => Math.round(value / grid) * grid);
    if (gridMode !== 'corners') {
      const center = point.map((value) => (Math.floor(value / grid) + 0.5) * grid);
      const centerDistance = Math.hypot(...center.map((value, axis) => value - point[axis]));
      const cornerDistance = Math.hypot(...corners.map((value, axis) => value - point[axis]));
      if (gridMode === 'centers' || centerDistance < cornerDistance) {
        return centerDistance <= gridTolerance ? { point: center, kind: 'grid-center' } : { point: [...point], kind: null };
      }
    }
    if (Math.hypot(...corners.map((value, axis) => value - point[axis])) <= gridTolerance)
      return { point: corners, kind: 'grid' };
  }
  return { point: [...point], kind: null };
}
export function moveSketchPoints(sketch, indices, delta) {
  if (
    sketch.kind !== 'polygon' ||
    !Array.isArray(indices) ||
    indices.some((i) => !Number.isInteger(i) || !sketch.points[i])
  )
    throw Error('Konturpunkte auswählen.');
  if (indices.some((i) => sketch.points[i].some((v) => !literalCoordinate(v))))
    throw Error('Formelgesteuerter Punkt: die Maßformel im Eingabefeld ändern.');
  const out = structuredClone(sketch);
  for (const i of indices)
    out.points[i] = out.points[i].map((v, k) => String(Number((Number(v) + delta[k]).toPrecision(14))));
  return out;
}
export function createSketchCamera() {
  let box = null;
  return {
    fit(points = [], diameter = 0, { minimum = 50 } = {}) {
      const extent = Math.max(
        minimum,
        diameter,
        ...points
          .flat()
          .filter(Number.isFinite)
          .map((v) => Math.abs(v) * 1.15),
      );
      box = [-extent, -extent, extent * 2, extent * 2];
      return [...box];
    },
    view: () => box && [...box],
    pan(dx, dy) {
      if (box) {
        box[0] += dx;
        box[1] += dy;
      }
      return [...box];
    },
    zoom(factor, point) {
      if (!box) return null;
      const width = Math.max(0.02, Math.min(200000, box[2] * factor)),
        ratio = width / box[2];
      box = [point[0] + (box[0] - point[0]) * ratio, point[1] + (box[1] - point[1]) * ratio, width, box[3] * ratio];
      return [...box];
    },
  };
}
