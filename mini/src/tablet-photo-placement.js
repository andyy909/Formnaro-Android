import {alignPhoto, centerOf, degrees, modelOutline, nearestBoundary, photoContains,
  photoOutline, repositionPhoto} from './tablet-photo-geometry.js';
import {photoSilhouette} from './tablet-photo-silhouette.js';
import {openTabletDimensionPad, closeTabletDimensionPad} from './tablet-number-pad.js';

async function readOutline(blob) {
  const image = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.max(1, Math.round(image.width * scale));
    const height = canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(image, 0, 0, width, height);
    return photoSilhouette(ctx.getImageData(0, 0, width, height).data, width, height);
  } finally {
    image.close();
  }
}

export function mountPhotoPlacement({board, top, getSketch, begin, preview, commit, signal}) {
  const tools = document.createElement('div');
  tools.className = 'tablet-photo-placement';
  tools.hidden = true;
  top.append(tools);
  const hint = document.createElement('span');
  hint.setAttribute('role', 'status');
  function button(id, title, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.id = 'tablet-photo-' + id;
    control.textContent = title;
    control.onclick = action;
    tools.append(control);
    return control;
  }
  const edit = button('edit', 'Foto bewegen …', start);
  edit.hidden = true;
  edit.remove();
  const move = button('move', 'Verschieben', () => select('move'));
  const rotate = button('rotate', 'Drehen', () => select('rotate'));
  const angle = button('angle', '0°', enterAngle);
  angle.setAttribute('aria-label', 'Fotowinkel eingeben');
  const align = button('align', 'Ausrichten', () => select('align'));
  const parallel = button('parallel', 'Kanten parallel', () => {
    matchAngle = !matchAngle;
    parallel.setAttribute('aria-pressed', String(matchAngle));
    parallel.textContent = matchAngle ? 'Kanten parallel' : 'Nur Punkte';
  });
  const flip = button('flip', 'Um 180° drehen', () => {
    state = repositionPhoto(state, pivot, pivot, 180);
    paint();
  });
  const lock = button('lock', 'Festsetzen', () => finish(true));
  lock.className = 'primary';
  button('cancel', 'Abbrechen', () => finish(false));
  tools.append(hint);
  const overlay = document.createElementNS(board.namespaceURI, 'g');
  overlay.setAttribute('class', 'tablet-photo-guides');
  overlay.setAttribute('aria-hidden', 'true');
  let original, state, mode, drag, pivot, source, model, outline, matchAngle;
  let cachedBlob, cachedOutline;

  function start() {
    if (state) return;
    const {position, blob} = begin();
    state = original = position;
    board.dataset.photoCalibrating = 'true';
    tools.hidden = false;
    edit.disabled = true;
    matchAngle = true;
    parallel.setAttribute('aria-pressed', 'true');
    parallel.textContent = 'Kanten parallel';
    outline = null;
    select('move');
    if (cachedBlob !== blob) {
      cachedBlob = blob;
      cachedOutline = readOutline(blob).catch(() => []);
    }
    cachedOutline.then(points => {
      if (original !== position) return;
      outline = points;
      if (mode === 'align') select('align');
      else draw();
    });
  }

  function finish(save) {
    if (!state) return false;
    closeTabletDimensionPad(angle);
    const next = save ? state : original;
    original = state = drag = null;
    tools.hidden = true;
    edit.disabled = false;
    delete board.dataset.photoCalibrating;
    overlay.remove();
    preview(next, true);
    if (save) commit();
    return true;
  }

  function select(next) {
    closeTabletDimensionPad(angle);
    mode = next;
    drag = pivot = source = null;
    model = [];
    move.setAttribute('aria-pressed', String(mode === 'move'));
    rotate.setAttribute('aria-pressed', String(mode === 'rotate'));
    align.setAttribute('aria-pressed', String(mode === 'align'));
    parallel.hidden = mode !== 'align';
    if (mode === 'move') hint.textContent = 'Foto ziehen · Zwei Finger für die Ansicht';
    if (mode === 'rotate') hint.textContent = 'Um das Kreuz drehen oder Winkel antippen';
    if (mode === 'align') {
      try { model = modelOutline(getSketch()); } catch { model = []; }
      hint.textContent = !outline ? 'Fotokontur wird ermittelt …'
        : !outline.length ? 'Für die Schnittkante ein freigestelltes PNG mit Transparenz öffnen.'
        : !model.length ? 'Zuerst eine geschlossene Außenkontur zeichnen oder eine Modellfläche öffnen.'
        : '1 · Türkise Schnittkante am Foto antippen';
    }
    paint();
  }

  function enterAngle() {
    const current = original;
    openTabletDimensionPad({
      anchor: angle, caption: 'Fotowinkel im Uhrzeigersinn (°)', signed: true,
      value: String(Number(state.angle.toFixed(5))).replace('.', ','),
      accept(value) {
        if (original !== current || !state) return;
        const center = pivot ?? centerOf(state.bounds);
        state = repositionPhoto(state, center, center, value - state.angle);
        source = null;
        if (!pivot) select('rotate');
        else paint();
      },
    });
  }

  function paint() {
    angle.textContent = Number(state.angle.toFixed(2)).toLocaleString('de-DE') + '°';
    flip.hidden = !pivot;
    preview(state);
  }

  function draw() {
    if (!state) return;
    overlay.replaceChildren();
    function add(tag, attrs) {
      const node = document.createElementNS(board.namespaceURI, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      overlay.append(node);
    }
    const matrix = board.getScreenCTM();
    const unit = matrix ? 1 / Math.hypot(matrix.a, matrix.b) : 1;
    if (outline?.length) add('polygon', {points: photoOutline(state, outline).join(' '), stroke: '#00bfa8'});
    if (model.length) add('polygon', {points: model.join(' '), stroke: '#ff9800', 'stroke-dasharray': '7 4'});
    const mark = source?.point ?? pivot ?? (mode === 'rotate' && centerOf(state.bounds));
    if (mark) {
      const [x, y] = mark, r = unit * 9;
      add('circle', {cx: x, cy: y, r, stroke: '#192630', fill: '#fff'});
      add('path', {d: 'M' + (x-r) + ' ' + y + 'h' + 2*r + 'M' + x + ' ' + (y-r) + 'v' + 2*r, stroke: '#192630'});
    }
    board.append(overlay);
  }

  function pick(point, tolerance) {
    if (!model.length || !outline?.length) return;
    if (!source) {
      source = nearestBoundary(photoOutline(state, outline), point, tolerance);
      if (!source) { hint.textContent = 'Näher an die türkise Schnittkante tippen'; return; }
      pivot = null;
      hint.textContent = '2 · Orange Außenkante am Modell antippen';
    } else {
      const target = nearestBoundary(model, point, tolerance);
      if (!target) { hint.textContent = 'Näher an die orange Außenkante tippen'; return; }
      state = alignPhoto(state, source, target, matchAngle);
      pivot = target.point;
      source = null;
      hint.textContent = 'Ausgerichtet · Festsetzen oder erneut eine Fotokante wählen';
    }
    paint();
  }

  function pointer(event) {
    if (!state) return;
    const touch = event.pointerType === 'touch';
    // Let the sketch's existing two-finger camera controller see touch events.
    if (!touch) event.stopImmediatePropagation();
    if (event.type === 'pointerdown') {
      event.preventDefault();
      if (drag || !event.isPrimary || event.button !== 0) {
        if (drag) { state = drag.initial; drag = null; paint(); }
        return;
      }
      const matrix = board.getScreenCTM();
      if (!matrix) return;
      const inverse = matrix.inverse();
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
      const start = [p.x, p.y];
      if (mode === 'move' && !photoContains(state, start)) return;
      const unit = Math.hypot(inverse.a, inverse.b);
      const center = centerOf(state.bounds);
      if (mode === 'rotate' && Math.hypot(p.x - center[0], p.y - center[1]) < 8 * unit) return;
      drag = {id: event.pointerId, initial: state, start, center, inverse, unit};
      board.setPointerCapture?.(event.pointerId);
      return;
    }
    if (event.pointerId !== drag?.id) return;
    const {initial, start, center, inverse, unit} = drag;
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      drag = null;
      state = initial;
      paint();
      return;
    }
    const end = event.type === 'pointerup';
    const {x, y} = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    if (mode === 'align') {
      if (end && Math.hypot(start[0]-x, start[1]-y) <= 8 * unit) pick([x, y], (touch ? 24 : 14) * unit);
    } else {
      if (mode === 'move') state = repositionPhoto(initial, start, [x, y]);
      else {
        const a = Math.atan2(start[1] - center[1], start[0] - center[0]);
        const b = Math.atan2(y - center[1], x - center[0]);
        state = repositionPhoto(initial, center, center, degrees(b - a));
      }
      paint();
    }
    if (end) drag = null;
  }

  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
    board.addEventListener(type, pointer, {capture: true, signal});
  }
  return {
    edit, draw, cancel: () => finish(false),
    clear() {
      finish(false);
      cachedBlob = cachedOutline = outline = null;
      edit.hidden = true;
    },
  };
}
