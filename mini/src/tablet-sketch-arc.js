const MIN_POINTS = 8;
const MIN_LENGTH = 24;      // CSS pixels, mindestliche Bogenlänge der Spur
const MIN_RADIUS = 10;      // CSS pixels, Mindestradius des erkannten Bogens
const SWEEP_MIN_DEG = 35;   // unterhalb: keine Bogenabsicht (gerade Spur)
const SWEEP_MAX_DEG = 315;  // darüber: geschlossener Kreis statt Bogen
const SAMPLE_COUNT = 64;    // gleichmäßige Stichproben über die Spurlänge
const REVERSAL_BUDGET_RAD = 0.2; // zulässiger Winkel-Rücklauf trotz Zittern
const MEAN_ERROR_RATIO = 0.22; // mittlere Radialabweichung zum eingebauten Kreis
const MAX_ERROR_RATIO = 0.55;  // maximale Radialabweichung zum eingebauten Kreis
const CLOSURE_RATIO = 0.20;    // Start/Ende näher als das: geschlossener Kreis
const TURN = 2 * Math.PI;
const DEG_PER_RAD = 180 / Math.PI;

/**
 * Recognize an open freehand circular arc in CSS pixels.
 *
 * @param {Array<Array<number>>} points ordered [x, y] tablet stylus points
 * @returns {{start: Array<number>, mid: Array<number>, end: Array<number>, center: Array<number>, radius: number, sweep: number} | null}
 *   `start` and `end` are the first and last input points projected onto the
 *   detected circle, `mid` lies exactly on the circle at the angular midpoint
 *   between `start` and `end`, and `sweep` is the absolute arc extent in
 *   degrees. Returns `null` for straight lines, closed circles, slots
 *   (two parallel straights with small end arcs), jagged or NaN traces, and
 *   traces below the minimum point count, length, radius or sweep.
 */
export function recognizeTabletSketchArc(points) {
  if (!Array.isArray(points) || points.length < MIN_POINTS) return null;
  for (const point of points) {
    if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  }

  // Kumulative Sehnenlänge; nicht-endliche oder zu kurze Spuren verwerfen.
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    const [x, y] = points[index];
    const [previousX, previousY] = points[index - 1];
    distances.push(distances[index - 1] + Math.hypot(x - previousX, y - previousY));
  }
  const length = distances.at(-1);
  if (!Number.isFinite(length) || length < MIN_LENGTH) return null;

  // Gleichmäßige Stichproben über die Spurlänge (langsame Stellen dominieren nicht).
  const samples = [points[0]];
  let index = 1;
  for (let sample = 1; sample < SAMPLE_COUNT; sample += 1) {
    const distance = length * sample / SAMPLE_COUNT;
    while (index < points.length - 1 && distances[index] < distance) index += 1;
    const span = distances[index] - distances[index - 1] || 1;
    const fraction = (distance - distances[index - 1]) / span;
    const [x, y] = points[index - 1];
    const [nextX, nextY] = points[index];
    samples.push([x + fraction * (nextX - x), y + fraction * (nextY - y)]);
  }
  samples.push(points.at(-1));

  // Algebraische Kreis-Anpassung (Kåsa-Art) nach Zentroid-Abzug: 2x2-Lösung.
  // Degeneriert (collinear) für gerade Linien -> Determinant nahe Null -> null.
  let meanX = 0;
  let meanY = 0;
  for (const [x, y] of samples) {
    meanX += x / samples.length;
    meanY += y / samples.length;
  }
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let xs = 0;
  let ys = 0;
  for (const [pointX, pointY] of samples) {
    const x = pointX - meanX;
    const y = pointY - meanY;
    const squared = x * x + y * y;
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xs += x * squared / 2;
    ys += y * squared / 2;
  }
  const determinant = xx * yy - xy * xy;
  if (!Number.isFinite(determinant) || determinant <= 1e-6 * (xx + yy) ** 2) return null;
  const centerX = meanX + (xs * yy - ys * xy) / determinant;
  const centerY = meanY + (ys * xx - xs * xy) / determinant;
  let radius = 0;
  for (const [x, y] of samples) {
    radius += Math.hypot(x - centerX, y - centerY) / samples.length;
  }
  if (!Number.isFinite(radius) || radius < MIN_RADIUS) return null;

  // Die ganze Spur muss sich um einen Kreis beschreiben lassen (schließt Langlöcher aus).
  let meanError = 0;
  let maxError = 0;
  for (const [x, y] of samples) {
    const error = Math.abs(Math.hypot(x - centerX, y - centerY) - radius);
    meanError += error;
    maxError = Math.max(maxError, error);
  }
  meanError /= samples.length;
  if (meanError > MEAN_ERROR_RATIO * radius || maxError > MAX_ERROR_RATIO * radius) return null;

  // Abwickelter Winkelverlauf: monoton, kein Rücklauf, keine Schleifen.
  let travel = 0;
  let minPrefix = 0;
  let maxPrefix = 0;
  let previousAngle = Math.atan2(samples[0][1] - centerY, samples[0][0] - centerX);
  for (let sample = 1; sample < samples.length; sample += 1) {
    const [x, y] = samples[sample];
    const angle = Math.atan2(y - centerY, x - centerX);
    let delta = angle - previousAngle;
    if (delta > Math.PI) delta -= TURN;
    if (delta < -Math.PI) delta += TURN;
    travel += delta;
    minPrefix = Math.min(minPrefix, travel);
    maxPrefix = Math.max(maxPrefix, travel);
    previousAngle = angle;
  }
  const sweepRad = Math.abs(travel);
  if (sweepRad < SWEEP_MIN_DEG / DEG_PER_RAD || sweepRad > SWEEP_MAX_DEG / DEG_PER_RAD) return null;
  if (maxPrefix - minPrefix > sweepRad + REVERSAL_BUDGET_RAD) return null;

  // Geschlossener Kreis: Start- und Endpunkt fast identisch.
  const [startX, startY] = points[0];
  const [endX, endY] = points.at(-1);
  if (Math.hypot(endX - startX, endY - startY) < CLOSURE_RATIO * radius) return null;

  // Endpunkte auf den erkannten Bogen projiziert; Mitte exakt im Winkelhalbierenden.
  const startAngle = Math.atan2(startY - centerY, startX - centerX);
  const endAngle = startAngle + travel;
  const midAngle = startAngle + travel / 2;
  const start = [centerX + radius * Math.cos(startAngle), centerY + radius * Math.sin(startAngle)];
  const end = [centerX + radius * Math.cos(endAngle), centerY + radius * Math.sin(endAngle)];
  const mid = [centerX + radius * Math.cos(midAngle), centerY + radius * Math.sin(midAngle)];
  return {
    start,
    mid,
    end,
    center: [centerX, centerY],
    radius,
    sweep: sweepRad * DEG_PER_RAD,
  };
}
