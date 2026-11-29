/** Suggest a persistent axis only for a line already within 5° of it. */
export function tabletPenLineDirection({start, end}) {
  const width = Math.abs(end[0] - start[0]);
  const height = Math.abs(end[1] - start[1]);
  if (!Number.isFinite(width + height) || width + height === 0) return null;
  const limit = Math.tan(5 * Math.PI / 180);
  if (height <= width * limit) return 'horizontal';
  if (width <= height * limit) return 'vertical';
  return null;
}

/** Recognize a line from ordered [x, y] samples in CSS pixels. */
export function recognizeTabletSketchLine(points) {
  if (points.length < 2) return null;
  const start = points[0];
  const end = points.at(-1);
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 16) return null;

  const unitX = dx / length;
  const unitY = dy / length;
  const tolerance = Math.min(14, Math.max(4, length / 14));
  const reverseTolerance = Math.min(12, Math.max(3, length / 15));
  let furthest = 0;
  let previousDeviation = 0;
  let squaredError = 0;
  for (const [x, y] of points) {
    const offsetX = x - start[0];
    const offsetY = y - start[1];
    const progress = offsetX * unitX + offsetY * unitY;
    const deviation = Math.abs(offsetX * unitY - offsetY * unitX);
    if (!Number.isFinite(progress) || deviation > tolerance || progress < furthest - reverseTolerance) return null;
    if (progress <= furthest) continue;
    // Weight by distance traveled so a long hold or densely sampled section does not dominate.
    const advance = progress - furthest;
    squaredError += advance * (previousDeviation ** 2 + deviation ** 2) / 2;
    previousDeviation = deviation;
    furthest = progress;
  }

  if (Math.sqrt(squaredError / furthest) > tolerance * 0.72) return null;
  return {start: [...start], end: [...end]};
}
