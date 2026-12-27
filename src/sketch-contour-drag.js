import { sketchContourHandles } from './sketch-align.js';
import { sketchLiteral } from './sketch-constraints-data.js';
import { appendProfileLoop, profileElementExtrema, profileElementSamples, profileLines } from './sketch-profile.js';

// Contour hit tests and legacy rectangle upgrade for dragging a whole profile.
const JOIN_TOLERANCE = 1e-7;
const RECTANGLE_ERROR = 'Formelgesteuertes Rechteck: zuerst das Ausgangsmaß ändern.';

function loopChain(geometry, loop) {
  const byId = new Map((geometry?.elements ?? []).map((element) => [element.id, element]));
  const chain = Array.isArray(loop?.elements) ? loop.elements.map((id) => byId.get(id)) : [];
  if (!chain.length || chain.some((element) => !element)) return null;
  if (chain.length === 1) return chain[0].type === 'circle' ? chain : null;
  if (chain.some((element) => element.type === 'circle')) return null;
  for (let index = 0; index < chain.length; index++) {
    const previous = chain[index],
      next = chain[(index + 1) % chain.length];
    if (
      !previous.end ||
      !next.start ||
      Math.hypot(previous.end[0] - next.start[0], previous.end[1] - next.start[1]) > JOIN_TOLERANCE
    )
      return null;
  }
  return chain;
}

function polygon(chain) {
  return chain.flatMap((element) => profileElementSamples(element).slice(0, -1));
}

function surface(points) {
  let sum = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index],
      b = points[(index + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum / 2);
}

function contains(points, [x, y]) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const a = points[index],
      b = points[previous];
    if (
      (a[1] > y) !== (b[1] > y) &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}

export function sketchContourAt(sketch, data, point) {
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) return null;
  if (!data?.geometry?.elements) return null;
  let hit = null,
    hitArea = Infinity;
  for (const loop of sketch?.loops ?? []) {
    const chain = loopChain(data.geometry, loop);
    if (!chain) continue;
    const shape = polygon(chain);
    if (shape.length < 3 || !contains(shape, point)) continue;
    const area = surface(shape);
    if (area < hitArea) {
      hit = loop.id;
      hitArea = area;
    }
  }
  return hit;
}

export function sketchContourDragHandles(sketch, data, loopId) {
  const handles = Array.isArray(data?.handles) ? data.handles : [];
  const loop = sketch?.loops?.find((item) => item.id === loopId);
  if (!loop || !handles.length) return [];
  const ids = new Set(loop.elements);
  const source = handles.findIndex((handle) => handle.references?.some(({ id }) => ids.has(id)));
  if (source < 0) return [];
  return sketchContourHandles(sketch, handles, source).filter(
    (index) => index >= 0 && index < handles.length,
  );
}

export function sketchFrameHandles(sketch, data, first, last) {
  const min = first.map((value, axis) => Math.min(value, last[axis]));
  const max = first.map((value, axis) => Math.max(value, last[axis]));
  const within = point => point.every((value, axis) => value >= min[axis] && value <= max[axis]);
  if (!data.geometry) {
    const points = data.resolved?.points ?? [];
    return sketch.kind === 'polygon' && points.every(within) ? points.map((_, index) => index) : [];
  }
  const inside = new Set(data.geometry.elements.filter(element => profileElementExtrema(element).every(within)).map(element => element.id));
  const inLoops = new Set();
  const included = new Set();
  for (const loop of sketch.loops) {
    loop.elements.forEach(id => inLoops.add(id));
    if (loop.elements.every(id => inside.has(id))) loop.elements.forEach(id => included.add(id));
  }
  for (const id of inside) if (!inLoops.has(id)) included.add(id);
  return data.handles.flatMap((handle, index) =>
    handle.references.some(ref => included.has(ref.id)) ? [index] : []);
}

export function legacyRectangleProfile(sketch) {
  const dimensions = sketch?.dimensions ?? {};
  if (
    sketch?.version !== 1 ||
    sketch.kind !== 'rectangle' ||
    !sketchLiteral(dimensions.width) ||
    !sketchLiteral(dimensions.depth)
  )
    throw Error(RECTANGLE_ERROR);
  const width = Number(String(dimensions.width).trim()),
    depth = Number(String(dimensions.depth).trim());
  if (!Number.isFinite(width) || !Number.isFinite(depth)) throw Error(RECTANGLE_ERROR);
  const half = [width / 2, depth / 2];
  return appendProfileLoop(
    {
      version: 2,
      kind: 'profile',
      variables: structuredClone(sketch.variables ?? []),
      dimensions: { height: sketch.dimensions.height },
      elements: [],
      loops: [],
    },
    profileLines([[-half[0], -half[1]], [half[0], -half[1]], [half[0], half[1]], [-half[0], half[1]]]),
    'outer',
  );
}
