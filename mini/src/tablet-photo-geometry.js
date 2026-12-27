import {cadSketchExpression, resolveCadSketch} from '../../src/cad-sketch.js';
import {profileElementSamples, resolveSketchProfile} from '../../src/sketch-profile.js';

export const centerOf = ({x, y, width, height}) => [x + width / 2, y + height / 2];
export const degrees = radians => radians * 180 / Math.PI;
export const normalizeAngle = angle => ((angle % 360 + 540) % 360) - 180;

export function rotatePoint([x, y], [cx, cy], angle) {
  const rad = angle * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  return [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)];
}

export function photoContains({bounds, angle}, point) {
  const [x, y] = rotatePoint(point, centerOf(bounds), -angle);
  return x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height;
}

export function photoOutline({bounds, angle}, outline) {
  const center = centerOf(bounds);
  return outline.map(([u, v]) => rotatePoint([bounds.x + u * bounds.width, bounds.y + v * bounds.height], center, angle));
}

// All points here use the sketch SVG's coordinates (mm, positive Y down).
export function repositionPhoto(state, from, to, rotation = 0) {
  const move = point => {
    const [x, y] = rotatePoint(point, from, rotation);
    return [x + (to[0] - from[0]), y + (to[1] - from[1])];
  };
  const transform = line => line && {...line, points: line.points.map(move)};
  const {bounds, angle, reference, measurement} = state;
  const [cx, cy] = move(centerOf(bounds));
  return {
    bounds: {...bounds, x: cx - bounds.width / 2, y: cy - bounds.height / 2},
    angle: normalizeAngle(angle + rotation),
    reference: transform(reference), measurement: transform(measurement),
  };
}

const svgPoint = ([x, y]) => [x, -y];

export function modelOutline(sketch) {
  if (!sketch) return [];
  if (sketch.kind !== 'profile') {
    const {points, diameter} = resolveCadSketch(sketch);
    if (points) return points.map(svgPoint);
    return circlePoints(diameter / 2);
  }
  const loop = sketch.loops.find(item => item.role === 'outer');
  if (!loop) return [];
  // Resolve only the external loop. An unfinished line elsewhere must not
  // become a snap target or invalidate an already closed outline.
  const {elements} = resolveSketchProfile(sketch, cadSketchExpression, {geometryOnly: true});
  const byId = new Map(elements.map(e => [e.id, e]));
  const edges = loop.elements.map(id => byId.get(id));
  if (edges.some(e => !e || e.construction)) return [];
  const points = [];
  for (const edge of edges) {
    const samples = profileElementSamples(edge, 1024);
    if (points.length && distance(points.at(-1), samples[0]) > 1e-6) return [];
    if (points.length) points.pop();
    points.push(...samples);
  }
  if (points.length < 4 || distance(points[0], points.at(-1)) > 1e-6) return [];
  return points.slice(0, -1).map(svgPoint);
}

function circlePoints(radius) {
  return Array.from({length: 1024}, (_, i) => {
    const a = i * Math.PI / 512;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function nearestBoundary(points, tap, tolerance) {
  let best;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const t = Math.max(0, Math.min(1, ((tap[0] - a[0]) * dx + (tap[1] - a[1]) * dy) / length2));
    const point = [a[0] + t * dx, a[1] + t * dy];
    const gap = distance(tap, point);
    if (gap <= tolerance && (!best || gap < best.gap)) {
      best = {point, gap, angle: degrees(Math.atan2(dy, dx))};
    }
  }
  return best;
}

export function alignPhoto(state, source, target, parallel = true) {
  let delta = parallel ? normalizeAngle(target.angle - source.angle) : 0;
  if (Math.abs(delta) > 90) delta -= 180 * Math.sign(delta);
  return repositionPhoto(state, source.point, target.point, delta);
}
