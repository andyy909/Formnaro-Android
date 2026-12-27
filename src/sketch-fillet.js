// Reine 2D-Geometrie zum Verrunden einer Ecke zwischen zwei geraden Skizzenkanten.
// Keine DOM-, UI- oder CAD-Kernel-Abhaengigkeiten.

const JOIN_TOLERANCE = 1e-4;
const PARALLEL_EPSILON = 1e-9;
const SNAP_FACTOR = 1e9;
const snap = (v) => Math.round(v * SNAP_FACTOR) / SNAP_FACTOR;

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (v, s) => [v[0] * s, v[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const length = (v) => Math.hypot(v[0], v[1]);
const unit = (v) => {
  const l = length(v);
  return [v[0] / l, v[1] / l];
};
const isFiniteRadius = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

// Gibt den gemeinsamen Endpunkt zweier Linien zurueck oder null.
// Bei einem Treffer sind endA/endB die jeweils andere Endpunkte der Linien.
function findSharedCorner(a, b) {
  const endsA = [a.start, a.end];
  const endsB = [b.start, b.end];
  for (const ea of endsA) {
    for (const eb of endsB) {
      if (dist(ea, eb) <= JOIN_TOLERANCE) {
        return {
          corner: [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2],
          endA: endsA.find((p) => dist(p, ea) > JOIN_TOLERANCE),
          endB: endsB.find((p) => dist(p, eb) > JOIN_TOLERANCE),
        };
      }
    }
  }
  return null;
}

// Gibt den eindeutigen Schnittpunkt der beiden Strecken oder null zurueck.
function segmentIntersectionPoint(a, b) {
  const u = sub(a.end, a.start);
  const v = sub(b.end, b.start);
  const w = sub(b.start, a.start);
  const d = cross(u, v);
  const scale2 = Math.max(1, length(u), length(v));
  if (Math.abs(d) <= PARALLEL_EPSILON * scale2) return null;
  const t = cross(w, v) / d;
  const q = cross(w, u) / d;
  const eps = PARALLEL_EPSILON * scale2;
  if (t < -eps || t > 1 + eps || q < -eps || q > 1 + eps) return null;
  return add(a.start, scale(u, Math.min(1, Math.max(0, t))));
}

function computeFillet(sketch, lineAId, lineBId, radius) {
  if (!sketch || typeof sketch !== 'object' || !Array.isArray(sketch.elements)) {
    return { ok: false, reason: 'Ungueltige Skizze.' };
  }
  if (
    typeof sketch.version !== 'number' ||
    !Number.isFinite(sketch.version) ||
    sketch.version < 2
  ) {
    return { ok: false, reason: 'Die Skizzenversion muss mindestens 2 sein.' };
  }
  if (lineAId === lineBId) {
    return { ok: false, reason: 'Die beiden Element-IDs muessen unterschiedlich sein.' };
  }
  const a = sketch.elements.find((e) => e.id === lineAId);
  const b = sketch.elements.find((e) => e.id === lineBId);
  if (!a || !b) {
    return { ok: false, reason: 'Ein angegebenes Element wurde in der Skizze nicht gefunden.' };
  }
  if (a.type !== 'line' || b.type !== 'line') {
    return { ok: false, reason: 'Beide Elemente muessen gerade Kanten (type line) sein.' };
  }
  if (!isFiniteRadius(radius)) {
    return { ok: false, reason: 'Der Radius muss eine endliche Zahl groesser als 0 sein.' };
  }

  let corner;
  let endA;
  let endB;
  const shared = findSharedCorner(a, b);
  if (shared) {
    if (!shared.endA || !shared.endB) {
      return { ok: false, reason: 'Die Linien sind parallel oder kollinear.' };
    }
    corner = shared.corner;
    endA = shared.endA;
    endB = shared.endB;
  } else {
    const hit = segmentIntersectionPoint(a, b);
    if (!hit) {
      return {
        ok: false,
        reason: 'Die Linien haben keinen gemeinsamen Endpunkt oder eindeutigen Schnittpunkt.',
      };
    }
    corner = hit;
    endA = a.end;
    endB = b.end;
  }

  const uA = unit(sub(endA, corner));
  const uB = unit(sub(endB, corner));
  if (Math.abs(cross(uA, uB)) <= PARALLEL_EPSILON) {
    return { ok: false, reason: 'Die Linien sind parallel oder kollinear.' };
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(uA, uB))));
  const half = theta / 2;
  const trimDistance = radius / Math.tan(half);
  const centerDistance = radius / Math.sin(half);
  const bisector = unit(add(uA, uB));

  const trimA = add(corner, scale(uA, trimDistance));
  const trimB = add(corner, scale(uB, trimDistance));
  const center = add(corner, scale(bisector, centerDistance));
  const arcMid = add(center, scale(bisector, -radius));

  const legA = dist(corner, endA);
  const legB = dist(corner, endB);
  if (legA - trimDistance <= JOIN_TOLERANCE || legB - trimDistance <= JOIN_TOLERANCE) {
    return {
      ok: false,
      reason:
        'Der Radius ist zu gross: ein Schenkel der Ecke wuerde auf 0,0001 mm oder weniger schrumpfen.',
    };
  }

  return {
    ok: true,
    corner: [snap(corner[0]), snap(corner[1])],
    trimA: [snap(trimA[0]), snap(trimA[1])],
    trimB: [snap(trimB[0]), snap(trimB[1])],
    arcMid: [snap(arcMid[0]), snap(arcMid[1])],
    center: [snap(center[0]), snap(center[1])],
    radius,
  };
}

export function previewSketchFillet(sketch, lineAId, lineBId, radius) {
  const result = computeFillet(sketch, lineAId, lineBId, radius);
  if (!result.ok) return { ok: false, reason: result.reason };
  return {
    ok: true,
    corner: result.corner,
    trimA: result.trimA,
    trimB: result.trimB,
    arcMid: result.arcMid,
    center: result.center,
    radius: result.radius,
  };
}

export function applySketchFillet(sketch, lineAId, lineBId, radius) {
  const result = computeFillet(sketch, lineAId, lineBId, radius);
  if (!result.ok) {
    throw new Error('Skizze: Eckenverrundung fehlgeschlagen: ' + result.reason);
  }

  const next = structuredClone(sketch);
  const a = next.elements.find((e) => e.id === lineAId);
  const b = next.elements.find((e) => e.id === lineBId);

  // Konturreihenfolge vor dem Trimmen pruefen (danach sind die Ecke-Seiten
  // bereits gekuerzt und nicht mehr an der Ecke).
  const abValid =
    dist(result.corner, a.end) <= JOIN_TOLERANCE &&
    dist(result.corner, b.start) <= JOIN_TOLERANCE;
  const baValid =
    dist(result.corner, b.end) <= JOIN_TOLERANCE &&
    dist(result.corner, a.start) <= JOIN_TOLERANCE;

  // Richtung bestaendig halten: die Ecke wird an der Ecke-Seite beschnitten.
  const cornerOnAStart = dist(result.corner, a.start) <= JOIN_TOLERANCE;
  const cornerOnBStart = dist(result.corner, b.start) <= JOIN_TOLERANCE;
  if (cornerOnAStart) {
    a.start = [...result.trimA];
  } else {
    a.end = [...result.trimA];
  }
  if (cornerOnBStart) {
    b.start = [...result.trimB];
  } else {
    b.end = [...result.trimB];
  }

  const arcId = 'arc-' + crypto.randomUUID();
  let arcStart = result.trimA;
  let arcEnd = result.trimB;
  next.elements.push({
    id: arcId,
    type: 'arc',
    start: [...arcStart],
    through: [...result.arcMid],
    end: [...arcEnd],
    construction: false,
  });

  // Die neue Arc-ID wird in der betroffenen Kontur zwischen den beiden Linien
  // verankert, falls sie dort direkt aufeinander folgen. Die Arc-Richtung
  // passt sich der Kontur-Reihenfolge an, damit die Kontur geschlossen bleibt.
  const loops = next.loops;
  if (Array.isArray(loops)) {
    for (const loop of loops) {
      const ids = loop.elements;
      const iA = ids.indexOf(lineAId);
      const iB = ids.indexOf(lineBId);
      if (iA < 0 || iB < 0 || iA === iB) continue;
      const n = ids.length;
      let abOrder = null;
      if (iB === (iA + 1) % n && abValid) abOrder = true;
      else if (iA === (iB + 1) % n && baValid) abOrder = false;
      else continue;

      const arc = next.elements.find((e) => e.id === arcId);
      if (!abOrder) {
        arcStart = result.trimB;
        arcEnd = result.trimA;
      }
      arc.start = [...arcStart];
      arc.end = [...arcEnd];

      const first = Math.min(iA, iB);
      const nextIds = [];
      for (let i = 0; i < n; i++) {
        if (i === first) {
          nextIds.push(abOrder ? lineAId : lineBId, arcId, abOrder ? lineBId : lineAId);
          continue;
        }
        if (i === iA || i === iB) continue;
        nextIds.push(ids[i]);
      }
      loop.elements = nextIds;
      break;
    }
  }

  return next;
}
