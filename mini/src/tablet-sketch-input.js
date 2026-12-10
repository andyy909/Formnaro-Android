import {recognizeTabletSketchCircle} from './tablet-sketch-circle.js';
import {recognizeTabletSketchLine, tabletPenLineDirection} from './tablet-sketch-line.js';
import {recognizeTabletSketchSlot} from './tablet-sketch-slot.js';
import {createFingerCrosshair, fingerCrosshairShift} from './tablet-sketch-crosshair.js';

const recognitionTool = 'recognize-pen';
const penHoldMilliseconds = 300;
const penHoldTolerance = 4;
const penLiftTolerance = 7;

export function connectTabletSketchInput({board, point, camera, draw, snap, snapTarget, toolControl, acceptPenShape, undo, fingerDrawing, gestureSettings = () => ({pan: true, zoom: true})}) {
  const down = board.onpointerdown;
  const move = board.onpointermove;
  const up = board.onpointerup;
  const originalCancel = board.onpointercancel;
  const dispose = new AbortController();
  const options = {signal: dispose.signal};
  const touches = new Map();
  let drawing = null;
  let hover = null;
  let penStroke = null;
  let directTrace = null;
  let penFeedback = null;
  let penDirection = null;
  let penOfferRevision = 0;
  let updateFeedback = () => {};
  const fingerTools = new Set(['draw', 'select', 'move', 'scale']);
  const fingerCrosshair = createFingerCrosshair({onChange: fingerCrosshairChanged});
  let crosshairPointerId = null;
  let crosshairOverlay = null;
  let crosshairHorizontal = null;
  let crosshairVertical = null;
  let crosshairRing = null;
  let crosshairLabel = null;

  function mark() {
    board.querySelector('.tablet-pen-cursor')?.remove();
    board.querySelector('.tablet-pen-snap-label')?.remove();
    if (!hover || drawing !== null || board.dataset.photoCalibrating === 'true') return;
    const raw = point(hover);
    const target = snapTarget?.(raw);
    const [x, y] = target?.point ?? snap(raw);
    const dot = document.createElementNS(board.namespaceURI, 'circle');
    const radius = Math.abs(point({clientX: hover.clientX + 5, clientY: hover.clientY})[0] - point(hover)[0]);
    for (const [name, value] of Object.entries({cx: x, cy: -y, r: radius, class: 'tablet-pen-cursor'})) {
      dot.setAttribute(name, value);
    }
    board.append(dot);
    const caption = { endpoint: 'Endpunkt', midpoint: 'Mittelpunkt der Linie', center: 'Kreismittelpunkt' }[target?.kind];
    if (caption) {
      const bounds = board.getBoundingClientRect();
      const left = bounds.right - hover.clientX < 135;
      const text = document.createElementNS(board.namespaceURI, 'text');
      text.classList.add('tablet-pen-snap-label');
      text.setAttribute('x', x + radius * (left ? -2.5 : 2.5));
      text.setAttribute('y', -y + radius * (hover.clientY - bounds.top < 24 ? 4 : -2));
      text.setAttribute('font-size', radius * 2.6);
      text.setAttribute('text-anchor', left ? 'end' : 'start');
      text.textContent = caption;
      board.append(text);
    }
  }

  function fingerCrosshairAllowed(event) {
    return event.pointerType === 'touch'
      && touches.size === 1
      && fingerTools.has(toolControl?.value)
      && fingerDrawing()
      && board.dataset.photoCalibrating !== 'true';
  }

  function startFingerCrosshair(event) {
    if (!fingerCrosshairAllowed(event)) return;
    const bounds = board.getBoundingClientRect();
    crosshairPointerId = event.pointerId;
    fingerCrosshair.down(event.clientX - bounds.left, event.clientY - bounds.top);
  }

  function stopFingerCrosshair(event) {
    const pointerId = crosshairPointerId;
    crosshairPointerId = null;
    // The stroke was started on the shifted aim. Without the crosshair it must
    // not continue at unshifted coordinates and leave a bent half stroke.
    const cancelsDrawing = pointerId !== null
      && drawing?.pointerId === pointerId && drawing.fingerCrosshair;
    fingerCrosshair.cancel();
    if (cancelsDrawing) cancelDrawing(event);
    paintFingerCrosshair();
  }

  function moveFingerCrosshair(event) {
    if (event.pointerId !== crosshairPointerId) return;
    const bounds = board.getBoundingClientRect();
    fingerCrosshair.move(event.clientX - bounds.left, event.clientY - bounds.top);
  }

  function shiftedPoint(event, [dx, dy]) {
    return {clientX: event.clientX + dx, clientY: event.clientY + dy};
  }

  function shiftedTarget(clientX, clientY) {
    const document = board.ownerDocument ?? globalThis.document;
    const element = document?.elementFromPoint?.(clientX, clientY);
    return element && (element === board || board.contains(element)) ? element : board;
  }

  function shiftedPointer(event, [dx, dy]) {
    const shifted = shiftedPoint(event, [dx, dy]);
    return {
      ...shifted,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      isPrimary: event.isPrimary,
      button: event.button,
      buttons: event.buttons,
      pressure: event.pressure,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      target: shiftedTarget(shifted.clientX, shifted.clientY),
      preventDefault: () => event.preventDefault?.(),
      stopPropagation: () => event.stopPropagation?.(),
      getCoalescedEvents: () => (event.getCoalescedEvents?.() ?? []).map(sample => ({
        ...shiftedPoint(sample, [dx, dy]),
      })),
    };
  }

  function currentFingerShift() {
    const {active, finger, aim} = fingerCrosshair.state();
    if (!active || !finger || !aim) return [0, 0];
    return [aim[0] - finger[0], aim[1] - finger[1]];
  }

  function fingerShiftAt(clientY, bounds) {
    return fingerCrosshairShift([0, clientY - bounds.top]);
  }

  function fingerCrosshairChanged() {
    const state = fingerCrosshair.state();
    if (state.active && crosshairPointerId !== null
        && drawing?.pointerId === crosshairPointerId && !drawing.fingerCrosshair) {
      beginFingerCrosshairDrawing();
    }
    paintFingerCrosshair();
  }

  function beginFingerCrosshairDrawing() {
    const {active, finger, aim} = fingerCrosshair.state();
    if (!active || !finger || !aim || crosshairPointerId === null) return;
    const event = touches.get(crosshairPointerId);
    if (!event || drawing?.pointerId !== crosshairPointerId || !fingerCrosshairAllowed(event)) {
      stopFingerCrosshair(event);
      return;
    }
    const shifted = shiftedPointer(event, [aim[0] - finger[0], aim[1] - finger[1]]);
    shifted.fingerCrosshair = true;
    cancelDrawing(shifted);
    drawing = shifted;
    hover = null;
    down.call(board, shifted);
    if (toolControl?.value === 'draw') {
      directTrace = createTrace('tablet-direct-trace');
      appendTracePoint(directTrace, shifted);
      board.append(directTrace);
    }
  }

  function paintFingerCrosshair() {
    const {active, finger, aim} = fingerCrosshair.state();
    if (!active || !finger || !aim || !board.getScreenCTM?.()) {
      crosshairOverlay?.remove();
      crosshairOverlay = null;
      crosshairHorizontal = crosshairVertical = crosshairRing = crosshairLabel = null;
      return;
    }
    const bounds = board.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    if (!crosshairOverlay) {
      crosshairOverlay = document.createElementNS(board.namespaceURI, 'g');
      crosshairOverlay.classList.add('tablet-finger-crosshair');
      crosshairOverlay.setAttribute('aria-hidden', 'true');
      crosshairOverlay.setAttribute('pointer-events', 'none');
      crosshairHorizontal = document.createElementNS(board.namespaceURI, 'line');
      crosshairVertical = document.createElementNS(board.namespaceURI, 'line');
      crosshairRing = document.createElementNS(board.namespaceURI, 'circle');
      for (const element of [crosshairHorizontal, crosshairVertical, crosshairRing]) {
        element.setAttribute('pointer-events', 'none');
        element.setAttribute('vector-effect', 'non-scaling-stroke');
      }
      crosshairOverlay.append(crosshairHorizontal, crosshairVertical, crosshairRing);
    }

    const inverse = board.getScreenCTM().inverse();
    const userPoint = (clientX, clientY) => {
      const element = board.createSVGPoint();
      element.x = clientX;
      element.y = clientY;
      return element.matrixTransform(inverse);
    };
    const corner = userPoint(bounds.left, bounds.top);
    const opposite = userPoint(bounds.right, bounds.bottom);
    const left = Math.min(corner.x, opposite.x);
    const right = Math.max(corner.x, opposite.x);
    const top = Math.min(corner.y, opposite.y);
    const bottom = Math.max(corner.y, opposite.y);
    const aimX = bounds.left + aim[0];
    const aimY = bounds.top + aim[1];
    const cross = userPoint(aimX, aimY);
    crosshairHorizontal.setAttribute('x1', left);
    crosshairHorizontal.setAttribute('y1', cross.y);
    crosshairHorizontal.setAttribute('x2', right);
    crosshairHorizontal.setAttribute('y2', cross.y);
    crosshairVertical.setAttribute('x1', cross.x);
    crosshairVertical.setAttribute('y1', top);
    crosshairVertical.setAttribute('x2', cross.x);
    crosshairVertical.setAttribute('y2', bottom);

    const raw = point({clientX: aimX, clientY: aimY});
    const target = snapTarget?.(raw);
    const [x, y] = target?.point ?? snap(raw);
    const [edgeX] = point({clientX: aimX + 5, clientY: aimY});
    const radius = Math.abs(edgeX - raw[0]);
    crosshairRing.setAttribute('cx', x);
    crosshairRing.setAttribute('cy', -y);
    crosshairRing.setAttribute('r', radius);

    const caption = {endpoint: 'Endpunkt', midpoint: 'Mittelpunkt der Linie', center: 'Kreismittelpunkt'}[target?.kind];
    if (caption) {
      if (!crosshairLabel) {
        crosshairLabel = document.createElementNS(board.namespaceURI, 'text');
        crosshairLabel.classList.add('tablet-finger-snap-label');
        crosshairOverlay.append(crosshairLabel);
      }
      const onLeft = bounds.right - aimX < 135;
      crosshairLabel.setAttribute('x', x + radius * (onLeft ? -2.5 : 2.5));
      crosshairLabel.setAttribute('y', -y + radius * (aimY - bounds.top < 24 ? 4 : -2));
      crosshairLabel.setAttribute('font-size', radius * 2.6);
      crosshairLabel.setAttribute('text-anchor', onLeft ? 'end' : 'start');
      crosshairLabel.textContent = caption;
    } else if (crosshairLabel) {
      crosshairLabel.remove();
      crosshairLabel = null;
    }
    if (crosshairOverlay.parentNode !== board) board.append(crosshairOverlay);
  }

  function twoFingers() {
    if (touches.size !== 2) return null;
    const [a, b] = touches.values();
    return {
      clientX: (a.clientX + b.clientX) / 2,
      clientY: (a.clientY + b.clientY) / 2,
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    };
  }

  function clearDirectTrace() {
    directTrace?.remove();
    directTrace = null;
  }

  function cancelDrawing(event) {
    if (drawing === null) return;
    clearDirectTrace();
    if (penStroke) {
      clearTimeout(penStroke.holdTimer);
      penStroke.line.remove();
      penStroke.preview?.element.remove();
      penStroke = null;
    } else {
      originalCancel.call(board, event);
    }
    drawing = null;
  }

  function closeTo([x, y], [anchorX, anchorY], tolerance) {
    return Math.hypot(x - anchorX, y - anchorY) <= tolerance;
  }

  function clearPenFeedback() {
    penFeedback?.stroke.line.remove();
    penFeedback?.proposal?.element.remove();
    penFeedback = null;
    updateFeedback();
  }

  function clearPenDirection() {
    penOfferRevision++;
    penDirection = null;
    updateFeedback();
  }

  function acceptShape(shape) {
    const revision = ++penOfferRevision;
    return acceptPenShape(shape, offer => {
      if (revision !== penOfferRevision || dispose.signal.aborted) return;
      const direction = tabletPenLineDirection(offer.line);
      if (!direction || !offer.isCurrent()) return;
      penDirection = {...offer, direction};
      updateFeedback();
    });
  }

  function finishPenStroke(event, commit) {
    const stroke = penStroke;
    const {preview, holdAnchor} = stroke;
    cancelDrawing(event);
    if (commit && preview && closeTo([event.clientX, event.clientY], holdAnchor, penLiftTolerance)
        && acceptShape(preview.shape)) return;
    if (stroke.points.length < 2) return;
    const proposal = preview ?? (commit ? recognizePenShape(stroke) : null);
    stroke.line.classList.add('tablet-pen-retained');
    penFeedback = {stroke, proposal};
    restorePenOverlays();
    updateFeedback();
  }

  function schedulePenPreview(stroke, screenPoint) {
    const anchor = stroke.holdAnchor;
    if (anchor && closeTo(screenPoint, anchor, penHoldTolerance)) return;
    stroke.holdAnchor = screenPoint;
    clearTimeout(stroke.holdTimer);
    stroke.preview?.element.remove();
    stroke.preview = null;
    stroke.holdTimer = setTimeout(() => {
      if (penStroke !== stroke) return;
      stroke.preview = recognizePenShape(stroke);
      if (stroke.preview) board.append(stroke.preview.element);
    }, penHoldMilliseconds);
  }

  function sketchPoint([clientX, clientY]) {
    return point({clientX, clientY});
  }

  function penPreview(shape, attributes) {
    const element = document.createElementNS(board.namespaceURI, shape.type === 'slot' ? 'path' : shape.type);
    element.classList.add('tablet-pen-preview');
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return {element, shape};
  }

  function recognizePenShape({points, pointerType}) {
    const line = recognizeTabletSketchLine(points);
    if (line) {
      const start = snap(sketchPoint(line.start), [], pointerType);
      const end = snap(sketchPoint(line.end), [], pointerType);
      const [x1, y1] = start;
      const [x2, y2] = end;
      if (Math.hypot(x2 - x1, y2 - y1) <= 1e-8) return null;
      return penPreview({type: 'line', start, end}, {x1, y1: -y1, x2, y2: -y2});
    }

    const slot = recognizeTabletSketchSlot(points);
    if (slot) {
      const a = sketchPoint(slot.start), b = sketchPoint(slot.end);
      const edge = sketchPoint([slot.start[0] + slot.radius, slot.start[1]]);
      const radius = Math.hypot(edge[0] - a[0], edge[1] - a[1]);
      const start = snap(a, [], pointerType), end = snap(b, [], pointerType);
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) > 1e-8) {
        const [x1, y1] = start, [x2, y2] = end;
        const length = Math.hypot(x2 - x1, y2 - y1);
        const nx = (y1 - y2) * radius / length, ny = (x1 - x2) * radius / length;
        const a = `${x1 + nx} ${-y1 + ny}`, b = `${x2 + nx} ${-y2 + ny}`;
        const c = `${x2 - nx} ${-y2 - ny}`, d = `${x1 - nx} ${-y1 - ny}`;
        return penPreview({type: 'slot', start, end, radius}, {
          d: `M ${a} L ${b} A ${radius} ${radius} 0 0 1 ${c} L ${d} A ${radius} ${radius} 0 0 1 ${a} Z`,
        });
      }
    }

    const circle = recognizeTabletSketchCircle(points);
    if (!circle) return null;
    const originalCenter = sketchPoint(circle.center);
    const edge = sketchPoint([circle.center[0] + circle.radius, circle.center[1]]);
    const radius = Math.hypot(edge[0] - originalCenter[0], edge[1] - originalCenter[1]);
    const center = snap(originalCenter, [], pointerType);
    return penPreview({type: 'circle', center, radius}, {cx: center[0], cy: -center[1], r: radius});
  }

  function createTrace(className) {
    const line = document.createElementNS(board.namespaceURI, 'polyline');
    line.classList.add(className);
    return line;
  }

  function appendTracePoint(line, event) {
    const [x, y] = point(event);
    const vertex = board.createSVGPoint();
    vertex.x = x;
    vertex.y = -y;
    line.points.appendItem(vertex);
  }

  function appendPenPoint(event) {
    const {clientX, clientY} = event;
    const previous = penStroke.points.at(-1);
    if (previous?.[0] === clientX && previous[1] === clientY) return;
    const screenPoint = [clientX, clientY];
    penStroke.points.push(screenPoint);
    appendTracePoint(penStroke.line, event);
    schedulePenPreview(penStroke, screenPoint);
  }

  function restorePenOverlays() {
    if (directTrace && directTrace.parentNode !== board) board.append(directTrace);
    if (crosshairOverlay && crosshairOverlay.parentNode !== board) board.append(crosshairOverlay);
    const stroke = penStroke ?? penFeedback?.stroke;
    if (!stroke) return;
    if (stroke.line.parentNode !== board) board.append(stroke.line);
    const element = (penStroke?.preview ?? penFeedback?.proposal)?.element;
    if (element && element.parentNode !== board) board.append(element);
  }

  if (undo) {
    const activeBoard = () => !board.dataset.photoCalibrating
      && board.closest('dialog:modal') && document.querySelectorAll('dialog:modal').length === 1;
    window.addEventListener('mini-sketch-pen-undo', () => {
      if (drawing === null && activeBoard()) undo();
    }, options);
    window.addEventListener('mini-sketch-pen-drag', ({detail: [action, x, y]}) => {
      const event = {pointerType: 'pen', clientX: x * innerWidth, clientY: y * innerHeight, button: 0, preventDefault() {}};
      if (action === 0) {
        if (!activeBoard()) return;
        cancelDrawing(event);
        drawing = {...event, nativeDrag: true};
        hover = null;
        mark();
        down.call(board, event, true);
      } else if (drawing?.nativeDrag) {
        if (action === 2) move.call(board, event);
        else if (action === 1) {
          drawing = null;
          up.call(board, event);
        } else if (action === 3) cancelDrawing(event);
      }
    }, options);
  }

  if (toolControl) {
    toolControl.add(new Option('Stift erkennen', recognitionTool));
    const hint = document.createElement('p');
    hint.className = 'small-note tablet-pen-hint';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const action = document.createElement('button');
    action.type = 'button';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.textContent = 'Überspringen';
    skip.addEventListener('click', clearPenDirection, options);
    hint.append(status, action, skip);
    hint.hidden = true;
    board.before(hint);
    updateFeedback = () => {
      const type = penFeedback?.proposal?.shape.type;
      status.textContent = type ? 'Stiftvorschlag bereit.'
        : penFeedback ? 'Freihandspur bleibt zur Orientierung sichtbar. Zeichne erneut.'
        : penDirection ? 'Ausrichtung der Linie festlegen?'
        : 'Linie, Kreis oder Langloch zeichnen. Für die Vorschau kurz halten und zum Übernehmen abheben.';
      action.hidden = !penFeedback && !penDirection;
      skip.hidden = !penDirection || !!penFeedback;
      if (penFeedback) action.textContent = type === 'line' ? 'Linie übernehmen'
        : type === 'circle' ? 'Kreis übernehmen' : type === 'slot' ? 'Langloch übernehmen' : 'Spur ausblenden';
      else if (penDirection) action.textContent = penDirection.direction === 'horizontal'
        ? 'Waagerecht setzen' : 'Senkrecht setzen';
    };
    updateFeedback();
    action.addEventListener('click', () => {
      if (!penFeedback && penDirection) {
        const offer = penDirection;
        clearPenDirection();
        if (offer.isCurrent()) void offer.apply(offer.direction);
        return;
      }
      const proposal = penFeedback?.proposal;
      if (!proposal || acceptShape(proposal.shape)) {
        clearPenFeedback();
      } else {
        proposal.element.remove();
        penFeedback.proposal = null;
        updateFeedback();
      }
    }, options);
    toolControl.addEventListener('change', () => {
      if (crosshairPointerId !== null) stopFingerCrosshair();
      touches.clear();
      const recognizing = toolControl.value === recognitionTool;
      if (drawing !== null) cancelDrawing();
      if (!recognizing) {
        clearPenFeedback();
        clearPenDirection();
      }
      hint.hidden = !recognizing;
    }, options);
    const redraw = new MutationObserver(() => {
      restorePenOverlays();
      if (penDirection && !penDirection.isCurrent()) clearPenDirection();
    });
    redraw.observe(board, {childList: true});
    dispose.signal.addEventListener('abort', () => {
      redraw.disconnect();
      hint.remove();
    });
  }

  board.onpointerdown = event => {
    if (event.pointerType === 'touch') {
      event.preventDefault();
      const viewing = toolControl?.value === 'pan';
      const drawingWithFinger = !viewing && fingerDrawing();
      if (drawing?.pointerType === 'pen') return;
      touches.set(event.pointerId, event);
      board.setPointerCapture(event.pointerId);
      if (touches.size > 1) {
        if (crosshairPointerId !== null) stopFingerCrosshair(event);
        if (drawing?.pointerType === 'touch') cancelDrawing(event);
        return;
      }
      if (board.dataset.photoCalibrating === 'true' || (!drawingWithFinger && !(viewing && gestureSettings().pan))) return;
    }
    if (event.pointerType === 'pen' && crosshairPointerId !== null) stopFingerCrosshair(event);
    if (drawing !== null) return;
    const pointDrag = !!toolControl && event.pointerType === 'pen'
      && (event.altKey || (event.buttons & 2) !== 0) && (event.button === 0 || event.pressure > 0);
    if (!pointDrag && event.button !== 0 && event.button !== 1) return;
    const recognize = !pointDrag && event.button === 0 && toolControl?.value === recognitionTool;
    if (recognize && event.pointerType === 'mouse') return;
    drawing = event;
    hover = null;
    mark();
    if (recognize) {
      clearPenFeedback();
      clearPenDirection();
      event.preventDefault();
      board.focus({preventScroll: true});
      board.setPointerCapture(event.pointerId);
      const line = createTrace('tablet-pen-stroke');
      penStroke = {line, points: [], pointerType: event.pointerType};
      appendPenPoint(event);
      board.append(line);
    } else {
      down.call(board, event, pointDrag);
      if (!pointDrag && event.button === 0 && toolControl?.value === 'draw') {
        directTrace = createTrace('tablet-direct-trace');
        appendTracePoint(directTrace, event);
        board.append(directTrace);
      }
    }
    if (event.pointerType === 'touch') startFingerCrosshair(event);
  };

  board.onpointermove = event => {
    if (event.pointerId === drawing?.pointerId) {
      if (touches.has(event.pointerId)) touches.set(event.pointerId, event);
      moveFingerCrosshair(event);
      const shift = drawing.fingerCrosshair ? currentFingerShift() : null;
      const gesture = shift ? shiftedPointer(event, shift) : event;
      if (penStroke) {
        for (const sample of event.getCoalescedEvents?.() ?? []) appendPenPoint(sample);
        appendPenPoint(event);
        restorePenOverlays();
      } else {
        move.call(board, gesture);
        if (directTrace) {
          const bounds = shift ? board.getBoundingClientRect() : null;
          for (const sample of event.getCoalescedEvents?.() ?? []) {
            appendTracePoint(directTrace, shift ? shiftedPoint(sample, fingerShiftAt(sample.clientY, bounds)) : sample);
          }
          appendTracePoint(directTrace, gesture);
          restorePenOverlays();
        }
        if (shift) paintFingerCrosshair();
      }
    } else if (touches.has(event.pointerId)) {
      const previous = twoFingers();
      touches.set(event.pointerId, event);
      const next = twoFingers();
      if (drawing === null && previous?.distance > 4 && next?.distance > 4) {
        const a = point(previous);
        const b = point(next);
        const settings = gestureSettings();
        if (settings.pan) camera.pan(a[0] - b[0], b[1] - a[1]);
        if (settings.zoom) {
          camera.zoom(previous.distance / next.distance, [a[0], -a[1]]);
        }
        if (settings.pan || settings.zoom) draw();
      }
    } else if (event.pointerType === 'pen' && drawing === null && event.buttons === 0) {
      hover = event;
      if (toolControl?.value === 'draw') move.call(board, event);
      mark();
    }
  };

  board.onpointerup = event => {
    touches.delete(event.pointerId);
    let shift = null;
    if (event.pointerId === crosshairPointerId) {
      const bounds = board.getBoundingClientRect();
      fingerCrosshair.move(event.clientX - bounds.left, event.clientY - bounds.top);
      shift = currentFingerShift();
      crosshairPointerId = null;
      fingerCrosshair.up();
    }
    if (event.pointerId !== drawing?.pointerId) return;
    const gesture = drawing.fingerCrosshair ? shiftedPointer(event, shift ?? currentFingerShift()) : event;
    if (penStroke) {
      finishPenStroke(gesture, true);
      return;
    }
    drawing = null;
    clearDirectTrace();
    up.call(board, gesture);
  };

  function interruptPointer(event) {
    touches.delete(event.pointerId);
    if (event.pointerId === crosshairPointerId) {
      crosshairPointerId = null;
      fingerCrosshair.cancel();
    }
    if (event.pointerId !== drawing?.pointerId) return;
    if (penStroke) finishPenStroke(event, false);
    else cancelDrawing(event);
  }
  board.onpointercancel = interruptPointer;
  board.addEventListener('contextmenu', event => {
    if (toolControl && event.pointerType === 'pen') event.preventDefault();
  }, options);
  board.addEventListener('lostpointercapture', interruptPointer, options);
  board.addEventListener('pointerleave', event => {
    if (event.pointerId === crosshairPointerId) stopFingerCrosshair(event);
    hover = null;
    mark();
  }, options);

  const resize = new ResizeObserver(() => {
    if (!board.isConnected || !board.clientWidth || !board.clientHeight) return;
    draw();
    restorePenOverlays();
  });
  resize.observe(board);

  return () => {
    resize.disconnect();
    crosshairPointerId = null;
    fingerCrosshair.cancel();
    crosshairOverlay?.remove();
    crosshairOverlay = null;
    cancelDrawing();
    clearPenFeedback();
    dispose.abort();
    board.onpointerdown = down;
    board.onpointermove = move;
    board.onpointerup = up;
    board.onpointercancel = originalCancel;
  };
}
