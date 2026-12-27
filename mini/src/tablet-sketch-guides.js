/** S02: Winkel-, Lot- und Tangential-Hinweise für das Zeichnen mit dem Tablet-Stift.
 *
 * Reine Geometrie ohne DOM- oder WebGL-Abhängigkeit. Siehe VERTRAG.md Abschnitt 2.
 */

/** Prüft, ob `value` eine endliche Zahl ist. */
function isFiniteValue(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Prüft, ob `point` ein endliches [x, y]-Paar ist. */
function isPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    isFiniteValue(point[0]) &&
    isFiniteValue(point[1])
  );
}

/** Nächstgelegener Punkt auf dem geschlossenen Streckenabschnitt von `a` nach `b` für den Punkt `p`. */
function closestPointOnSegment(p, a, b) {
  const abX = b[0] - a[0];
  const abY = b[1] - a[1];
  const ab2 = abX * abX + abY * abY;
  if (ab2 === 0) return [a[0], a[1]];
  let t = ((p[0] - a[0]) * abX + (p[1] - a[1]) * abY) / ab2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return [a[0] + abX * t, a[1] + abY * t];
}

/** Kreis durch drei Punkte als { center: [x, y], radius }; null bei kollinearen oder ungültigen Punkten. */
function circleThrough(p1, p2, p3) {
  if (!isPoint(p1) || !isPoint(p2) || !isPoint(p3)) return null;
  const x1 = p1[0];
  const y1 = p1[1];
  const x2 = p2[0];
  const y2 = p2[1];
  const x3 = p3[0];
  const y3 = p3[1];
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (d === 0) return null;
  const sq1 = x1 * x1 + y1 * y1;
  const sq2 = x2 * x2 + y2 * y2;
  const sq3 = x3 * x3 + y3 * y3;
  const cx = (sq1 * (y2 - y3) + sq2 * (y3 - y1) + sq3 * (y1 - y2)) / d;
  const cy = (sq1 * (x3 - x2) + sq2 * (x1 - x3) + sq3 * (x2 - x1)) / d;
  return { center: [cx, cy], radius: Math.hypot(cx - x1, cy - y1) };
}

/** Tangentialer Treffer an einem Kreis mit dem angegebenen Zentrum und Radius. */
function tangentHit(start, end, center, radius, attachTolerance, sinTol, vx, vy, length, vxN, vyN) {
  const dStart = Math.abs(Math.hypot(start[0] - center[0], start[1] - center[1]) - radius);
  const dEnd = Math.abs(Math.hypot(end[0] - center[0], end[1] - center[1]) - radius);
  let attach;
  if (dStart <= attachTolerance) attach = start;
  else if (dEnd <= attachTolerance) attach = end;
  else return null;

  const rX = attach[0] - center[0];
  const rY = attach[1] - center[1];
  const rLen = Math.hypot(rX, rY);
  if (!Number.isFinite(rLen) || rLen === 0) return null;
  const rXN = rX / rLen;
  const rYN = rY / rLen;

  // Tangential bedeutet: die gezeichnete Richtung steht senkrecht zum Radiusvektor.
  if (Math.abs(vxN * rXN + vyN * rYN) > sinTol) return null;

  const tX = -rYN;
  const tY = rXN;
  const dX = end[0] - attach[0];
  const dY = end[1] - attach[1];
  const s = dX * tX + dY * tY;
  return {
    kind: 'tangent',
    label: 'Tangential',
    point: [attach[0] + tX * s, attach[1] + tY * s],
    reference: [center[0] + rXN * radius, center[1] + rYN * radius],
  };
}

/**
 * Lot-, Tangential- und 45°-Hinweis für einen Stiftzug von `start` nach `end`.
 *
 * Rückgabe: `null` oder
 * `{ kind: 'perpendicular' | 'tangent' | 'angle45', label: 'Senkrecht' | 'Tangential' | '45°', point: [x, y], reference?: [x, y] }`
 * wobei `point` der auf die Referenzrichtung projizierte Endpunkt ist (Länge bleibt annähernd erhalten).
 *
 * Priorität bei Treffer: Lotfang (perpendicular) → Tangential (tangent) → 45° (angle45).
 * Bei Null-Länge oder NaN-Koordinaten wird `null` zurückgegeben.
 *
 * @param {Object} params
 * @param {number[]} params.start Startpunkt in Skizzen-mm
 * @param {number[]} params.end Endpunkt in Skizzen-mm
 * @param {Array<{start: number[], end: number[]}>} [params.lines] Referenzlinien
 * @param {Array<{center: number[], radius: number}>} [params.circles] Referenzkreise
 * @param {Array<{start: number[], mid: number[], end: number[], center?: number[], radius?: number}>} [params.arcs] Referenzbögen
 * @param {boolean} [params.enable45=true] ob der 45°-Hinweis aktiv ist
 * @param {number} [params.toleranceDeg=5] Winkel-Toleranz in Grad
 * @param {number} [params.attachTolerance=1.5] Anlege-Toleranz in mm
 * @returns {Object|null}
 */
export function tabletPenAngleGuide({
  start,
  end,
  lines = [],
  circles = [],
  arcs = [],
  enable45 = true,
  toleranceDeg = 5,
  attachTolerance = 1.5,
} = {}) {
  if (!isPoint(start) || !isPoint(end)) return null;
  const vx = end[0] - start[0];
  const vy = end[1] - start[1];
  const length = Math.hypot(vx, vy);
  if (!Number.isFinite(length) || length === 0) return null;
  if (!Number.isFinite(toleranceDeg) || toleranceDeg < 0) return null;
  if (!Number.isFinite(attachTolerance) || attachTolerance < 0) return null;

  const sinTol = Math.sin((toleranceDeg * Math.PI) / 180);
  const vxN = vx / length;
  const vyN = vy / length;

  // 1. Lotfang: Senkrecht zu einer Referenzlinie (inkl. Endpunkte), Startpunkt am Stück.
  for (const line of lines || []) {
    if (!line || !isPoint(line.start) || !isPoint(line.end)) continue;
    const lX = line.end[0] - line.start[0];
    const lY = line.end[1] - line.start[1];
    const lLen = Math.hypot(lX, lY);
    if (!Number.isFinite(lLen) || lLen === 0) continue;
    const uX = lX / lLen;
    const uY = lY / lLen;

    const closest = closestPointOnSegment(start, line.start, line.end);
    const d = Math.hypot(start[0] - closest[0], start[1] - closest[1]);
    if (d > attachTolerance) continue;

    // Die gezeichnete Richtung muss innerhalb von ±toleranceDeg zur Senkrechten stehen.
    if (Math.abs(vxN * uX + vyN * uY) > sinTol) continue;

    const nX = -uY;
    const nY = uX;
    const s = vx * nX + vy * nY;
    return {
      kind: 'perpendicular',
      label: 'Senkrecht',
      point: [start[0] + nX * s, start[1] + nY * s],
      reference: closest,
    };
  }

  // 2. Tangential: Senkrecht zum Radiusvektor eines Kreises oder Bogens.
  for (const circle of circles || []) {
    if (!circle || !isPoint(circle.center)) continue;
    const radius = circle.radius;
    if (!Number.isFinite(radius) || radius <= 0) continue;
    const hit = tangentHit(
      start,
      end,
      circle.center,
      radius,
      attachTolerance,
      sinTol,
      vx,
      vy,
      length,
      vxN,
      vyN,
    );
    if (hit) return hit;
  }
  for (const arc of arcs || []) {
    if (!arc) continue;
    let center = arc.center;
    let radius = arc.radius;
    if (
      (!isPoint(center) || !Number.isFinite(radius) || radius <= 0) &&
      isPoint(arc.start) &&
      isPoint(arc.mid) &&
      isPoint(arc.end)
    ) {
      const fitted = circleThrough(arc.start, arc.mid, arc.end);
      if (!fitted) continue;
      center = fitted.center;
      radius = fitted.radius;
    }
    if (!isPoint(center) || !Number.isFinite(radius) || radius <= 0) continue;
    const hit = tangentHit(
      start,
      end,
      center,
      radius,
      attachTolerance,
      sinTol,
      vx,
      vy,
      length,
      vxN,
      vyN,
    );
    if (hit) return hit;
  }

  // 3. 45°-Hinweis auf die vier Diagonalen (45°, 135°, -45°, -135°), nur wenn aktiviert.
  if (enable45 !== false) {
    const theta = ((Math.atan2(vy, vx) * 180) / Math.PI + 360) % 360;
    for (const angle of [45, 135, 225, 315]) {
      let delta = Math.abs(theta - angle);
      if (delta > 180) delta = 360 - delta;
      if (delta <= toleranceDeg) {
        const rad = (angle * Math.PI) / 180;
        const uX = Math.cos(rad);
        const uY = Math.sin(rad);
        const s = vx * uX + vy * uY;
        return {
          kind: 'angle45',
          label: '45°',
          point: [start[0] + uX * s, start[1] + uY * s],
        };
      }
    }
  }

  return null;
}
