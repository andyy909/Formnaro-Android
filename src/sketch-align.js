import { moveSketchPoints } from './sketch-interaction.js';
import { moveProfilePoints, profileElementExtrema } from './sketch-profile.js';
import { profilePointFields } from './cad-curves.js';
import { sketchLiteral } from './sketch-constraints-data.js';

function isPoint(point) {
  return Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

export function sketchContourHandles(sketch, handles, source) {
  const references = handles[source]?.references ?? [];
  const group = sketch.loops.find((loop) => references.some(({ id }) => loop.elements.includes(id)));
  const members = new Set(group?.elements ?? references.slice(0, 1).map(({ id }) => id));
  return handles.flatMap((handle, index) => handle.references.some(({ id }) => members.has(id)) ? [index] : []);
}

export function outerSketchContourAnchor(sketch, handles) {
  if (sketch.version < 2) return sketch.kind === 'polygon' ? 0 : undefined;
  const outer = sketch.loops.find(loop => loop.role === 'outer');
  if (!outer) return undefined;
  const anchor = handles.findIndex(handle => handle.references.some(({id}) => outer.elements.includes(id)));
  return anchor < 0 ? undefined : anchor;
}

export function alignSketchPoints(sketch, { points, source, target, axes, selected = [source] }, expression) {
  const indices = [...new Set(selected)];
  const hasPoint = (index) => Number.isInteger(index) && index >= 0 && isPoint(points?.[index]);
  if (!indices.includes(source) || !indices.every(hasPoint)) throw Error('Gültige Skizzenpunkte zum Ausrichten auswählen.');
  if (!['x', 'y', 'xy'].includes(axes)) throw Error('Zum Ausrichten X, Y oder beide Achsen wählen.');

  const targetPoint = hasPoint(target) ? points[target] : target;
  if (!isPoint(targetPoint)) throw Error('Einen Bezugspunkt zum Ausrichten wählen.');
  if (indices.includes(target)) throw Error('Einen Bezugspunkt außerhalb der Auswahl wählen.');

  const delta = points[source].map((coordinate, axis) =>
    axes.includes(axis === 0 ? 'x' : 'y') ? targetPoint[axis] - coordinate || 0 : 0,
  );
  if (delta.some((offset) => !Number.isFinite(offset))) throw Error('Der Ausrichtungsversatz ist zu groß.');
  if (delta.every((offset) => Math.abs(offset) < 1e-8)) throw Error('Die Auswahl ist bereits so ausgerichtet.');

  const aligned = [2, 3, 4].includes(sketch.version)
    ? moveProfilePoints(sketch, indices, delta, expression)
    : moveSketchPoints(sketch, indices, delta);
  return { sketch: aligned, delta };
}

export function sketchGuideTargets(sketch, data, selected, groups) {
  if (!data.geometry) return [];
  const resolved = new Map(data.geometry.elements.map(element => [element.id, element]));
  const loopIds = new Set(sketch.loops.flatMap(loop => loop.elements));
  const units = new Map([
    ...sketch.loops.filter(loop => loop.elements.length && loop.elements.every(id => resolved.has(id)))
      .map(loop => [loop.id, loop.elements]),
    ...data.geometry.elements.filter(element => !loopIds.has(element.id)).map(element => [element.id, [element.id]]),
  ]);
  const selectedIds = new Set([...selected].flatMap(index => data.handles[index]?.references.map(ref => ref.id) ?? []));
  const grouped = new Set();
  const targets = [];
  function add(members, group = null) {
    const ids = members.flatMap(id => units.get(id));
    if (!ids.some(id => selectedIds.has(id))) return;
    const points = ids.flatMap(id => profileElementExtrema(resolved.get(id)));
    const min = [0, 1].map(axis => Math.min(...points.map(point => point[axis])));
    const max = [0, 1].map(axis => Math.max(...points.map(point => point[axis])));
    targets.push({ members, ids, group, min, max });
  }
  for (const group of groups) {
    const members = group.members.filter(id => units.has(id) && !grouped.has(id));
    if (members.length < 2) continue;
    members.forEach(id => grouped.add(id));
    add(members, group.id);
  }
  for (const id of units.keys()) if (!grouped.has(id)) add([id]);
  return targets;
}

export function sketchGuideHandles(data, targets) {
  const ids = new Set(targets.flatMap(target => target.ids));
  return data.handles.flatMap((handle, index) => handle.references.some(ref => ids.has(ref.id)) ? [index] : []);
}

export function sketchGuideBounds(targets) {
  return {
    min: [0, 1].map(axis => Math.min(...targets.map(target => target.min[axis]))),
    max: [0, 1].map(axis => Math.max(...targets.map(target => target.max[axis]))),
  };
}

export function alignSketchGuides(sketch, targets, axis, edge, referenceId) {
  const fixed = targets.find(target => target.members.includes(referenceId));
  const bounds = fixed ?? sketchGuideBounds(targets);
  const coordinate = target => edge === 'center' ? (target.min[axis] + target.max[axis]) / 2 : target[edge][axis];
  const goal = coordinate(bounds);
  const offsets = new Map(targets.filter(target => target !== fixed).flatMap(target => {
    const delta = goal - coordinate(target);
    return Math.abs(delta) < 1e-8 ? [] : target.ids.map(id => [id, delta]);
  }));
  if (!offsets.size) return null;
  const next = structuredClone(sketch);
  for (const element of next.elements) {
    if (!offsets.has(element.id)) continue;
    for (const field of profilePointFields(element)) {
      if (!sketchLiteral(element[field][axis])) throw Error('Formelgesteuerten Punkt zuerst im Maßfeld ändern.');
      element[field][axis] = String(Number((Number(element[field][axis]) + offsets.get(element.id)).toPrecision(14)));
    }
  }
  return next;
}
