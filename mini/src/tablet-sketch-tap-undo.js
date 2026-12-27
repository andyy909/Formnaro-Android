/**
 * Streng geschützte Zustandsmaschine für optionales 2-Finger-Undo und
 * 3-Finger-Redo auf Tablet-Touch-Gesten.
 *
 * Eine Geste beginnt mit dem ersten Finger ab (`down`) und endet, wenn alle
 * aktiven Pointer wieder oben sind (`up`). Sie löst erst dann aus und sonst
 * nie sofort:
 *  - 'undo': genau 2 Touch-Finger, kurz angetippt, alle wieder oben
 *  - 'redo': genau 3 Touch-Finger, kurz angetippt, alle wieder oben
 *
 * Jeglicher Stift- oder Mauskontakt, ein vierter gleichzeitiger Finger
 * (Handauflage), Bewegung eines Fingers über `maxMovePx` oder eine
 * Gesamtdauer über `maxDurationMs` invalidiert die laufende Geste; sie liefert
 * erst bei der letzten `up` wieder `null` und resetet dann sauber.
 */
export function createMultiFingerTapDetector({ maxDurationMs = 260, maxMovePx = 12 } = {}) {
  let active = new Map();   // id -> { x0, y0, x, y, t0 }
  let invalid = false;      // Stift/Maus, Handauflage, Bewegung, Dauer, cancel()
  let started = 0;          // Zeit des ersten Fingers der aktuellen Geste
  let peak = 0;             // max. gleichzeitig aktive Finger der Geste

  function reset() {
    active.clear();
    invalid = false;
    started = 0;
    peak = 0;
  }

  function moveTooFar(entry, x, y) {
    return Math.hypot(x - entry.x0, y - entry.y0) > maxMovePx;
  }

  function evaluate(time) {
    if (invalid) return null;
    if (time - started > maxDurationMs) return null;
    if (peak === 2) return 'undo';
    if (peak === 3) return 'redo';
    return null; // 1 Finger oder andere Zählungen werden ignoriert
  }

  return {
    down({ id, pointerType, x, y, time }) {
      if (active.size === 0) reset();
      if (started === 0) started = time;

      if (pointerType !== 'touch') {
        // Stift oder Maus brechen die laufende Geste sofort ab.
        invalid = true;
        return null;
      }

      if (active.size >= 3) invalid = true; // vierter Finger = Handauflage

      active.set(id, { x0: x, y0: y, x, y, t0: time });
      peak = Math.max(peak, active.size);
      return null;
    },

    move({ id, x, y }) {
      const entry = active.get(id);
      if (!entry) return null;
      entry.x = x;
      entry.y = y;
      if (moveTooFar(entry, x, y)) invalid = true; // Pinch/Pan
      return null;
    },

    up({ id, time }) {
      const had = active.delete(id);
      if (active.size > 0) return null; // Geste läuft weiter
      if (!had && started === 0) return null; // kein zugehöriger Pointer war aktiv

      const result = evaluate(time);
      reset();
      return result;
    },

    cancel() {
      // Sofortige Invalidierung; die Geste löst nicht mehr aus. Auswertung
      // (immer null) erfolgt erst, wenn alle Pointer dieser Geste oben sind.
      invalid = true;
      return null;
    },
  };
}
