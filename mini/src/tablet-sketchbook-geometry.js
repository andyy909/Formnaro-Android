export const paperLimit = 32768;
const tau = 2 * Math.PI;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function roundPaperPoint(point) {
  return point.map(value => Math.round(value * 10) / 10 || 0);
}

export function snapPaperPoint(point, { spacing, gridSnap, pointSnap }, strokes, radius, exclude = -1) {
  let nearest;
  if (pointSnap) {
    let distance = radius ** 2;
    strokes.forEach((stroke, index) => {
      if (index === exclude) return;
      for (const vertex of stroke) {
        const squared = (vertex[0] - point[0]) ** 2 + (vertex[1] - point[1]) ** 2;
        if (squared < distance) {
          nearest = vertex;
          distance = squared;
        }
      }
    });
  }
  if (nearest) return {point: nearest, kind: 'point'};
  if (gridSnap) {
    const rounded = point.map(value => Math.round(value / spacing) * spacing);
    if (rounded.every(value => Math.abs(value) <= paperLimit)) {
      return {point: roundPaperPoint(rounded), kind: 'grid'};
    }
  }
  return {point, kind: null};
}

function sampleCurve(center, radius, start, sweep, first, last, minSegments) {
  const required = Math.ceil(Math.abs(sweep) * Math.sqrt(radius / 2));
  const segments = clamp(Math.ceil(required / 4) * 4, minSegments, 256);
  return Array.from({length: segments + 1}, (_, index) => {
    if (index === 0) return first;
    if (index === segments) return last;
    const angle = start + sweep * index / segments;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}

function arcThrough([first, middle, last]) {
  const [bx, by] = [middle[0] - first[0], middle[1] - first[1]];
  const [cx, cy] = [last[0] - first[0], last[1] - first[1]];
  const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const determinant = 2 * (bx * cy - by * cx);
  if (Math.abs(determinant) < 1e-7 * Math.max(b2, c2, 1)) return null;
  const center = [first[0] + (b2 * cy - c2 * by) / determinant,
    first[1] + (bx * c2 - cx * b2) / determinant];
  const radius = Math.hypot(first[0] - center[0], first[1] - center[1]);
  const angle = point => Math.atan2(point[1] - center[1], point[0] - center[0]);
  const sweep = (from, to) => determinant > 0 ? (to - from + tau) % tau : -(from - to + tau) % tau;
  const start = angle(first), through = angle(middle), end = angle(last);
  return [
    ...sampleCurve(center, radius, start, sweep(start, through), first, middle, 4),
    ...sampleCurve(center, radius, through, sweep(through, end), middle, last, 4).slice(1),
  ];
}

export function createPaperStroke(tool, points) {
  const [first, second] = points;
  if (!first) return null;
  if (tool === 'point') return [first];
  if (!second || (first[0] === second[0] && first[1] === second[1])) return null;
  let stroke;
  if (tool === 'line') stroke = [first, second];
  if (tool === 'rectangle' && first[0] !== second[0] && first[1] !== second[1]) {
    stroke = [first, [second[0], first[1]], second, [first[0], second[1]], first];
  }
  if (tool === 'circle') {
    const radius = Math.hypot(second[0] - first[0], second[1] - first[1]);
    const start = Math.atan2(second[1] - first[1], second[0] - first[0]);
    stroke = sampleCurve(first, radius, start, tau, second, second, 24);
  }
  if (tool === 'arc' && points.length === 3) stroke = arcThrough(points);
  if (!stroke?.every(point => point.every(value => Number.isFinite(value) && Math.abs(value) <= paperLimit))) return null;
  return stroke.map(roundPaperPoint);
}

export function translatePaperStroke(points, offset) {
  const min = [...points[0]], max = [...points[0]];
  for (const point of points) {
    for (let axis = 0; axis < 2; axis++) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  }
  const delta = offset.map((value, axis) => clamp(value, -paperLimit - min[axis], paperLimit - max[axis]));
  return points.map(([x, y]) => roundPaperPoint([x + delta[0], y + delta[1]]));
}

