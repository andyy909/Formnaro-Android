import { profilePointFields } from './cad-curves.js';
import { profileId, resolveSketchProfile } from './sketch-profile.js';

export function copySketchGeometry(sketch, geometry, selectedIds) {
  const resolved = new Map(geometry.map(element => [element.id, element]));
  const selected = new Set(selectedIds);
  const used = new Set();
  const contours = [];
  for (const loop of sketch.loops) {
    if (!loop.elements.some(id => selected.has(id))) continue;
    if (!loop.elements.every(id => resolved.has(id))) continue;
    loop.elements.forEach(id => used.add(id));
    contours.push({ elements: loop.elements.map(id => structuredClone(resolved.get(id))) });
  }
  const loose = [...selected].filter(id => resolved.has(id) && !used.has(id));
  if (!contours.length && !loose.length) return null;
  return { version: sketch.version, contours, loose: loose.map(id => structuredClone(resolved.get(id))) };
}

export function pasteSketchGeometry(sketch, clipboard, offset, expression) {
  const next = structuredClone(sketch);
  next.version = Math.max(next.version, clipboard.version);
  if (next.version >= 3) next.constraints ??= [];
  const ids = [];
  function append(source) {
    const element = { id: profileId(source.type), type: source.type, construction: source.construction };
    for (const field of profilePointFields(source)) {
      element[field] = source[field].map((coordinate, axis) => coordinate + offset[axis]);
    }
    if (source.type === 'circle') element.diameter = source.radius * 2;
    next.elements.push(element);
    ids.push(element.id);
    return element.id;
  }
  for (const contour of clipboard.contours) {
    const role = next.loops.some(loop => loop.role === 'outer') ? 'hole' : 'outer';
    next.loops.push({ id: profileId('loop'), role, elements: contour.elements.map(append) });
  }
  clipboard.loose.forEach(append);
  resolveSketchProfile(next, expression, { geometryOnly: true });
  return { sketch: next, ids };
}
