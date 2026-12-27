/**
 * Reine Berechnungslogik für den direkt ziehbaren 2D-Kontur-Versatz am Tablet
 * (Vertrag Abschnitt 4, Karte S04).
 *
 * Keine DOM- oder WebGL-Abhängigkeiten. Reine Funktionen.
 */

/**
 * Kurzester Abstand von Punkt `p` zur Strecke `a`-`b`.
 * @param {[number,number]} p
 * @param {[number,number]} a
 * @param {[number,number]} b
 * @returns {number}
 */
function pointToSegmentDistance(p, a, b) {
  const px = p[0];
  const py = p[1];
  const ax = a[0];
  const ay = a[1];
  const bx = b[0];
  const by = b[1];
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq === 0) {
    return Math.hypot(apx, apy);
  }
  let t = (apx * abx + apy * aby) / abLenSq;
  if (t < 0) {
    t = 0;
  } else if (t > 1) {
    t = 1;
  }
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(px - cx, py - cy);
}

/**
 * Point-in-Polygon per Ray-Casting (Strahl nach rechts).
 * @param {[number,number]} p
 * @param {Array<[number,number]>} polygon
 * @returns {boolean}
 */
function pointInPolygon(p, polygon) {
  const x = p[0];
  const y = p[1];
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    if ((yi > y) !== (yj > y)) {
      const xIntersect = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (x < xIntersect) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * Berechnet den exakten minimalen Abstand von `pointerPoint` zu allen Kanten des
 * geschlossenen `polygon` und bestimmt die Seite (innen/außen) per Ray-Casting.
 *
 * Rückgabe: `{ signed, distance, side, valid }`
 * - `signed`: signierter Abstand (+ außen, − innen, ungekürzt)
 * - `distance`: Betrag des Abstands, auf `maxDistance` geklemmt
 * - `side`: `'outside'` oder `'inside'`
 * - `valid`: `false` bei < 3 Eckpunkten, nicht-endlichen Werten oder Abstand < `minDistance`
 *
 * @param {Array<[number,number]>} polygon - geschlossene Punktliste [[x, y], ...]
 * @param {[number,number]} pointerPoint - [x, y]
 * @param {object} [options]
 * @param {number} [options.minDistance=0.2]
 * @param {number} [options.maxDistance=500]
 * @returns {{signed:number, distance:number, side:'outside'|'inside', valid:boolean}}
 */
export function signedContourOffsetDistance(
  polygon,
  pointerPoint,
  { minDistance = 0.2, maxDistance = 500 } = {}
) {
  // Strukturvalidierung: ein Polygon braucht mindestens 3 Eckpunkte.
  if (!Array.isArray(polygon) || polygon.length < 3) {
    return { signed: NaN, distance: NaN, side: 'outside', valid: false };
  }

  // Finitenitätsvalidierung aller Koordinaten.
  let finite = true;
  for (const point of polygon) {
    if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      finite = false;
      break;
    }
  }
  if (
    !finite ||
    !Number.isFinite(pointerPoint[0]) ||
    !Number.isFinite(pointerPoint[1])
  ) {
    return { signed: NaN, distance: NaN, side: 'outside', valid: false };
  }

  // Exakter minimaler Abstand zu allen Kanten (geschlossen: letzte→erste).
  let minDist = Infinity;
  const last = polygon.length - 1;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[i === last ? 0 : i + 1];
    const d = pointToSegmentDistance(pointerPoint, a, b);
    if (d < minDist) {
      minDist = d;
    }
  }

  const inside = pointInPolygon(pointerPoint, polygon);
  const side = inside ? 'inside' : 'outside';
  const signed = inside ? -minDist : minDist;
  const distance = minDist > maxDistance ? maxDistance : minDist;
  const valid = minDist >= minDistance;

  return { signed, distance, side, valid };
}

/**
 * Formatiert einen signierten Versatzwert lokalisiert (de-DE, max. 2 Nachkommastellen)
 * mit Vorzeichen und Richtung.
 *
 * @param {number} signed - signierter Wert (+ außen, − innen)
 * @returns {string} z. B. `'+3,5 mm (außen)'` oder `'-2 mm (innen)'`
 */
export function formatOffsetBadge(signed) {
  if (!Number.isFinite(signed)) {
    return '±0 mm';
  }
  const abs = Math.abs(signed);
  const formatted = abs.toLocaleString('de-DE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
  const sign = signed >= 0 ? '+' : '-';
  const direction = signed >= 0 ? 'außen' : 'innen';
  return `${sign}${formatted} mm (${direction})`;
}
