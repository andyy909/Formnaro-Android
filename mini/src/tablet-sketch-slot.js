const MIN_RADIUS = 6;
const SAMPLES = 96;

/**
 * Recognize a closed, elongated freehand stroke as a slot (Langloch) in CSS pixels.
 * Returns the two end-arc centers and the radius, or null if the stroke does not
 * follow a stadium outline closely enough.
 */
export function recognizeTabletSketchSlot(points) {
  if (points.length < 8) return null;
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(distances[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const length = distances.at(-1);
  if (!Number.isFinite(length) || length < 8 * MIN_RADIUS) return null;

  const samples = [];
  let index = 1;
  for (let k = 0; k < SAMPLES; k++) {
    const target = length * k / SAMPLES;
    while (index < points.length - 1 && distances[index] < target) index++;
    const span = distances[index] - distances[index - 1] || 1;
    const f = Math.min(1, Math.max(0, (target - distances[index - 1]) / span));
    samples.push([
      points[index - 1][0] + f * (points[index][0] - points[index - 1][0]),
      points[index - 1][1] + f * (points[index][1] - points[index - 1][1]),
    ]);
  }

  let mx = 0, my = 0;
  for (const [x, y] of samples) { mx += x / SAMPLES; my += y / SAMPLES; }
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of samples) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const ux = Math.cos(angle), uy = Math.sin(angle);

  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const local = samples.map(([x, y]) => {
    const u = (x - mx) * ux + (y - my) * uy, v = -(x - mx) * uy + (y - my) * ux;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    return [u, v];
  });
  const a = (maxU - minU) / 2, b = (maxV - minV) / 2;
  const cu = (maxU + minU) / 2, cv = (maxV + minV) / 2;
  if (!(b >= MIN_RADIUS) || a / b < 1.5) return null;

  const first = points[0], last = points.at(-1);
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > Math.max(14, b * 0.9)) return null;

  const straight = a - b;
  let total = 0, worst = 0;
  for (const [u0, v0] of local) {
    const u = u0 - cu, v = v0 - cv;
    const clamped = Math.max(-straight, Math.min(straight, u));
    const distance = Math.abs(Math.hypot(u - clamped, v) - b);
    total += distance; worst = Math.max(worst, distance);
  }
  if (total / SAMPLES > b * 0.22 || worst > b * 0.55) return null;
  const perimeter = 4 * straight + 2 * Math.PI * b;
  if (length < perimeter * 0.75 || length > perimeter * 1.3) return null;

  const center = (u) => [mx + (cu + u) * ux - cv * uy, my + (cu + u) * uy + cv * ux];
  return {start: center(-straight), end: center(straight), radius: b};
}
