import {calibrateSketchPhoto, measureSketchPhoto, placeSketchPhoto, sketchPhotoDistance} from './tablet-sketch-photo-calibration.js';
import {mountPhotoPlacement} from './tablet-photo-placement.js';
import {centerOf, photoContains} from './tablet-photo-geometry.js';
import {connectPhotoPicking} from './tablet-sketch-photo-picking.js';
import {mountTabletSketchPhotoLoupe} from './tablet-sketch-photo-loupe.js';
import {openTabletDimensionPad, closeTabletDimensionPad} from './tablet-number-pad.js';

const format = new Intl.NumberFormat('de-DE', {maximumSignificantDigits: 21});
const measuredFormat = new Intl.NumberFormat('de-DE', {maximumFractionDigits: 2});
const deviationFormat = new Intl.NumberFormat('de-DE', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});
const tapTolerance = 4;
const defaultOpacity = 62;

export function mountTabletSketchPhoto(board, {pick, launchCutout, markerCamTools, openInNewSketch, showStatus, hideDetails, top, onChange, getSketch, isThreePointCircle}) {
  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'tablet-sketch-photo-open';
  open.textContent = 'Foto oder PDF als Vorlage …';
  const cutout = document.createElement('button');
  cutout.type = 'button';
  cutout.id = 'tablet-sketch-photo-cutout';
  cutout.textContent = 'Formnaro Cutout öffnen';
  cutout.hidden = !launchCutout;
  const receiveSetup = document.createElement('button');
  receiveSetup.type = 'button';
  receiveSetup.id = 'tablet-sketch-marker-cam-receive';
  receiveSetup.textContent = 'MarkerCam öffnen';
  receiveSetup.hidden = !markerCamTools;
  receiveSetup.setAttribute('aria-haspopup', 'dialog');
  receiveSetup.onclick = async () => {
    try {
      const result = await markerCamTools();
      if (!result.ok) throw Error(result.error || 'MarkerCam konnte nicht geöffnet werden.');
    } catch (error) {
      showStatus(error.message);
    }
  };
  const acceptShared = document.createElement('button');
  acceptShared.type = 'button';
  acceptShared.id = 'tablet-sketch-photo-accept-shared';
  acceptShared.textContent = 'Foto durch geteiltes PNG ersetzen';
  acceptShared.hidden = true;
  const openNew = document.createElement('button');
  openNew.type = 'button';
  openNew.id = 'tablet-sketch-photo-open-new';
  openNew.textContent = 'In neuer Skizze öffnen';
  openNew.hidden = true;
  const dismissShared = document.createElement('button');
  dismissShared.type = 'button';
  dismissShared.textContent = 'Geteiltes PNG verwerfen';
  dismissShared.hidden = true;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'tablet-sketch-photo-toggle';
  toggle.textContent = 'Foto ausblenden';
  toggle.hidden = true;
  const opacityControl = document.createElement('label');
  opacityControl.className = 'tablet-sketch-photo-opacity';
  opacityControl.hidden = true;
  const opacityRange = document.createElement('input');
  opacityRange.type = 'range';
  opacityRange.min = '0';
  opacityRange.max = '100';
  opacityRange.setAttribute('aria-label', 'Foto-Deckkraft');
  const opacityText = document.createElement('span');
  opacityControl.append(opacityText, opacityRange);
  const loupeControl = document.createElement('label');
  loupeControl.className = 'tablet-sketch-photo-opacity';
  loupeControl.hidden = true;
  const loupeToggle = document.createElement('input');
  loupeToggle.type = 'checkbox';
  loupeToggle.checked = true;
  loupeControl.append(loupeToggle, 'Lupe');
  const loupe = mountTabletSketchPhotoLoupe(board);
  const listeners = new AbortController();
  const capture = {capture: true, signal: listeners.signal};
  let loupeFrame = 0;
  let loupePoint;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.id = 'tablet-sketch-photo-remove';
  remove.textContent = 'Foto entfernen';
  remove.hidden = true;
  const calibrate = document.createElement('button');
  calibrate.type = 'button';
  calibrate.id = 'tablet-sketch-photo-calibrate';
  calibrate.textContent = 'Foto-Maßstab setzen …';
  calibrate.hidden = true;
  const measure = document.createElement('button');
  measure.type = 'button';
  measure.id = 'tablet-sketch-photo-measure';
  measure.textContent = 'Im Foto messen …';
  measure.hidden = true;
  const check = document.createElement('button');
  check.type = 'button';
  check.textContent = 'Zweites Maß prüfen …';
  check.hidden = true;

  const controls = document.createElement('div');
  controls.className = 'tablet-sketch-photo-calibration';
  controls.hidden = true;
  const status = document.createElement('span');
  status.id = 'tablet-sketch-photo-calibration-status';
  status.setAttribute('role', 'status');
  const distance = document.createElement('button');
  distance.type = 'button';
  distance.textContent = 'Abstand eingeben …';
  distance.hidden = true;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.id = 'tablet-sketch-photo-calibration-cancel';
  cancel.textContent = 'Abbrechen';
  controls.append(status, distance, cancel);
  const measurementStatus = document.createElement('p');
  measurementStatus.id = 'tablet-sketch-photo-measurement-status';
  measurementStatus.setAttribute('role', 'status');
  measurementStatus.hidden = true;
  top.append(controls, measurementStatus);

  const createMarker = className => {
    const group = document.createElementNS(board.namespaceURI, 'g');
    group.classList.add(className);
    group.setAttribute('aria-hidden', 'true');
    return group;
  };
  const referenceLayer = createMarker('tablet-sketch-photo-reference');
  const measurementLayer = createMarker('tablet-sketch-photo-measurement');
  let url;
  let blob;
  let layer;
  let bounds;
  let angle = 0;
  let beforePlacement;
  let reference;
  let markerCamScale = false;
  let measurement;
  let visible = true;
  let opacity = defaultOpacity;
  let pending;
  let disposed = false;
  let edited = false;
  let incomingPhoto;
  const picking = connectPhotoPicking({
    board,
    active: () => !!pending,
    tap: pickPoint,
    tapTolerance,
  });

  const position = () => ({bounds, angle, reference, measurement});
  const placement = mountPhotoPlacement({
    board, top, getSketch, signal: listeners.signal,
    begin() {
      stopPicking();
      hideDetails();
      beforePlacement = position();
      return {position: beforePlacement, blob};
    },
    preview(next, finished = false) {
      ({angle, reference, measurement} = next);
      setBounds(next.bounds);
      if (finished) beforePlacement = null;
      draw();
    },
    commit: persist,
  });

  function clearShareOffer() {
    incomingPhoto = null;
    acceptShared.hidden = dismissShared.hidden = openNew.hidden = true;
  }

  function persist() {
    edited = true;
    onChange(layer ? {blob, ...(beforePlacement ?? position()), markerCamScale, visible, opacity} : null);
  }

  function svg(group, tag, attributes) {
    const element = document.createElementNS(board.namespaceURI, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    group.append(element);
    return element;
  }

  function drawMarker(group, points, labelText, unit, after) {
    group.remove();
    group.replaceChildren();
    if (!points?.length) return after;
    const [first, second] = points;
    if (second) svg(group, 'line', {x1: first[0], y1: first[1], x2: second[0], y2: second[1]});
    for (const [x, y] of points) svg(group, 'circle', {cx: x, cy: y, r: 4 * unit});
    if (second && labelText) {
      const label = svg(group, 'text', {
        x: (first[0] + second[0]) / 2,
        y: (first[1] + second[1]) / 2 - 8 * unit,
        'font-size': 13 * unit,
        'text-anchor': 'middle',
      });
      label.textContent = labelText;
    }
    after.after(group);
    return group;
  }

  function draw(canvas = board) {
    if (!layer || !visible) {
      layer?.remove();
      referenceLayer.remove();
      measurementLayer.remove();
      return;
    }
    // The photo, its guides and the CAD paths share the sketch SVG viewBox.
    if (canvas.firstElementChild !== layer) canvas.prepend(layer);
    const matrix = canvas.getScreenCTM();
    const unit = matrix ? 1 / Math.hypot(matrix.a, matrix.b) : 1;
    const scaleLine = pending?.mode === 'scale' ? pending : reference;
    const checkLine = pending?.mode === 'scale' ? null : (pending ?? measurement);
    const last = drawMarker(referenceLayer, scaleLine?.points,
      scaleLine?.mm && format.format(scaleLine.mm) + ' mm', unit, layer);
    drawMarker(measurementLayer, checkLine?.points,
      checkLine?.measuredMm && measuredFormat.format(checkLine.measuredMm) + ' mm', unit, last);
    placement.draw();
  }

  function showMeasurement() {
    measurementStatus.hidden = !measurement || !!pending;
    let text = measurement ? 'Gemessen: ' + measuredFormat.format(measurement.measuredMm) + ' mm' : '';
    if (measurement?.expectedMm !== undefined) {
      text += ' · Soll ' + format.format(measurement.expectedMm) + ' mm · Abweichung '
        + deviationFormat.format(measurement.deviationMm) + ' mm';
    }
    measurementStatus.textContent = text;
  }

  function stopPicking() {
    picking.reset();
    pending = null;
    controls.hidden = true;
    delete board.dataset.photoCalibrating;
    hideLoupe();
    closeTabletDimensionPad(distance);
    showMeasurement();
  }

  function clear() {
    placement.clear();
    angle = 0;
    measurement = null;
    stopPicking();
    layer?.remove();
    layer = null;
    referenceLayer.remove();
    measurementLayer.remove();
    reference = null;
    markerCamScale = false;
    bounds = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    blob = null;
    visible = true;
    toggle.hidden = true;
    toggle.textContent = 'Foto ausblenden';
    remove.hidden = true;
    calibrate.hidden = true;
    measure.hidden = true;
    check.hidden = true;
    calibrate.textContent = 'Foto-Maßstab setzen …';
  }

  function setBounds(next) {
    bounds = {x: next.x, y: next.y, width: next.width, height: next.height};
    for (const [key, value] of Object.entries(bounds)) layer.setAttribute(key, value);
    if (angle) layer.setAttribute('transform', 'rotate(' + angle + ' ' + centerOf(bounds).join(' ') + ')');
    else layer.removeAttribute('transform');
  }

  function updatePhotoControls() {
    toggle.textContent = visible ? 'Foto ausblenden' : 'Foto einblenden';
    opacityControl.hidden = !layer || !visible;
    loupeControl.hidden = opacityControl.hidden;
    placement.edit.hidden = opacityControl.hidden;
    calibrate.hidden = !visible;
    const calibrated = reference || markerCamScale;
    measure.hidden = !visible || !calibrated;
    check.hidden = measure.hidden;
    calibrate.textContent = calibrated ? 'Vorlagenmaßstab ändern …' : 'Vorlagenmaßstab setzen …';
  }

  function setOpacity(value) {
    opacity = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : defaultOpacity;
    opacityRange.value = String(opacity);
    opacityRange.setAttribute('aria-valuetext', opacity + ' Prozent');
    opacityText.textContent = opacity + ' %';
    layer?.style.setProperty('opacity', opacity / 100);
  }
  opacityRange.oninput = () => setOpacity(opacityRange.valueAsNumber);
  opacityRange.onchange = () => { if (layer) persist(); };

  toggle.onclick = () => {
    if (!layer) return;
    placement.cancel();
    visible = !visible;
    updatePhotoControls();
    if (pending) stopPicking();
    draw();
    persist();
  };

  function enterDistance() {
    const selection = pending;
    const checking = selection.mode === 'check';
    openTabletDimensionPad({
      anchor: distance,
      value: '',
      caption: checking ? 'Sollmaß (mm)' : 'Bekannter Abstand (mm)',
      accept(mm) {
        if (pending !== selection) return;
        const {points} = selection;
        if (checking) {
          measurement = {...measureSketchPhoto(...points, mm), points};
        } else {
          const next = calibrateSketchPhoto(bounds, ...points, mm);
          setBounds(next);
          reference = {points: next.points, mm};
          measurement = null;
          updatePhotoControls();
          showStatus('Vorlagenmaßstab gesetzt · ' + format.format(mm) + ' mm');
        }
        stopPicking();
        draw();
        persist();
      },
    });
  }

  function pickPoint(event) {
    if (!pending || pending.points.length >= 2) return;
    const matrix = board.getScreenCTM();
    if (!matrix) return;
    const screen = new DOMPoint(event.clientX, event.clientY);
    const {x, y} = screen.matrixTransform(matrix.inverse());
    if (!photoContains(position(), [x, y])) {
      status.textContent = 'Bitte einen Punkt im Foto antippen.';
      return;
    }
    const {points, mode} = pending;
    const first = points[0];
    if (first) {
      const anchor = new DOMPoint(...first).matrixTransform(matrix);
      if (Math.hypot(screen.x - anchor.x, screen.y - anchor.y) < tapTolerance) {
        status.textContent = 'Bitte einen anderen zweiten Punkt antippen.';
        return;
      }
    }
    points.push([x, y]);
    if (points.length === 1) status.textContent = 'Zweiten Punkt im Foto antippen.';
    else if (mode === 'measure') {
      measurement = {measuredMm: sketchPhotoDistance(...points), points};
      stopPicking();
      persist();
    } else {
      status.textContent = mode === 'check' ? 'Sollmaß der Kontrollstrecke in Millimetern eingeben.'
        : 'Bekannten Abstand zwischen den Punkten in Millimetern eingeben.';
      distance.hidden = false;
      enterDistance();
    }
    draw();
  }

  function startPicking(mode) {
    placement.cancel();
    picking.reset();
    pending = {mode, points: []};
    distance.hidden = true;
    controls.hidden = false;
    status.textContent = mode === 'scale' ? 'Ersten Punkt einer bekannten Strecke im Foto antippen.'
      : 'Ersten Punkt der Strecke im Foto antippen.';
    board.dataset.photoCalibrating = 'true';
    showMeasurement();
    hideDetails();
    draw();
  }
  calibrate.onclick = () => startPicking('scale');
  measure.onclick = () => startPicking('measure');
  check.onclick = () => startPicking('check');
  distance.onclick = enterDistance;
  function cancelPicking() {
    if (!pending) return false;
    stopPicking();
    draw();
    return true;
  }
  cancel.onclick = cancelPicking;

  function hideLoupe() {
    cancelAnimationFrame(loupeFrame);
    loupeFrame = 0;
    loupe.hide();
  }
  function updateLoupe(event) {
    if (!layer || !visible || !loupeToggle.checked || event.pointerType === 'touch' ||
        !(pending?.points.length < 2 || isThreePointCircle?.())) {
      hideLoupe();
      return;
    }
    loupePoint = {clientX: event.clientX, clientY: event.clientY};
    if (loupeFrame) return;
    loupeFrame = requestAnimationFrame(() => {
      loupeFrame = 0;
      const {clientX, clientY} = loupePoint;
      const matrix = board.getScreenCTM();
      if (!matrix || !bounds) return;
      const {x, y} = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
      if (photoContains(position(), [x, y]))
        loupe.show(layer, loupePoint);
      else loupe.hide();
    });
  }
  loupeToggle.onchange = hideLoupe;
  board.addEventListener('pointermove', updateLoupe, capture);
  board.addEventListener('pointerleave', hideLoupe, capture);
  board.addEventListener('pointercancel', hideLoupe, capture);

  function attachPhoto(saved) {
    const image = document.createElementNS(board.namespaceURI, 'image');
    image.classList.add('tablet-sketch-photo');
    image.setAttribute('aria-hidden', 'true');
    const nextUrl = URL.createObjectURL(saved.blob);
    image.setAttribute('href', nextUrl);
    clear();
    url = nextUrl;
    blob = saved.blob;
    layer = image;
    setOpacity(saved.opacity);
    angle = Number.isFinite(saved.angle) ? saved.angle : 0;
    setBounds(saved.bounds);
    reference = saved.reference ?? null;
    markerCamScale = saved.markerCamScale === true;
    // The resized Android bitmap may have rounded dimensions. Use the original metric aspect ratio.
    if (markerCamScale) image.setAttribute('preserveAspectRatio', 'none');
    measurement = saved.measurement ?? null;
    visible = saved.visible !== false;
    toggle.hidden = false;
    remove.hidden = false;
    updatePhotoControls();
    showMeasurement();
    showStatus(reference ? 'Foto-Referenz: ' + format.format(reference.mm) + ' mm'
      : markerCamScale ? 'MarkerCam-Maßstab übernommen.' : '');
    draw();
  }

  function usePhoto(result) {
    clearShareOffer();
    attachPhoto({blob: result.blob, ...placeSketchPhoto(board.viewBox.baseVal, result)});
    persist();
  }

  function useSharedPhoto(result) {
    usePhoto(result);
    if (!markerCamScale) showStatus(result.markerCamRemote
      ? 'MarkerCam-Foto empfangen. Maßstab noch nicht kalibriert.'
      : 'Geteiltes PNG als Fotovorlage übernommen.');
  }
  acceptShared.onclick = () => { if (incomingPhoto) useSharedPhoto(incomingPhoto); };
  openNew.onclick = () => { if (incomingPhoto) openInNewSketch(incomingPhoto); };
  dismissShared.onclick = () => {
    clearShareOffer();
    showStatus('Geteiltes PNG verworfen.');
  };
  cutout.onclick = async () => {
    cutout.disabled = true;
    try {
      const result = await launchCutout();
      if (!result.ok) throw Error(result.error);
      if (!disposed) showStatus('In Formnaro Cutout „PNG teilen“ auswählen und Formnaro Mini antippen.');
    } catch (error) {
      if (!disposed) showStatus(error.message);
    } finally {
      cutout.disabled = false;
    }
  };

  open.onclick = async () => {
    open.disabled = true;
    try {
      const result = await pick();
      if (disposed) return;
      if (!result.ok) {
        if (result.error) showStatus(result.error);
        return;
      }
      usePhoto(result);
    } catch (error) {
      if (!disposed) showStatus(error?.message || 'Foto konnte nicht geöffnet werden.');
    } finally {
      open.disabled = false;
    }
  };
  remove.onclick = () => {
    clear();
    opacityControl.hidden = true;
    loupeControl.hidden = true;
    showStatus('');
    persist();
  };
  return {
    open,
    cutout,
    receiveSetup,
    acceptShared,
    openNew,
    dismissShared,
    toggle,
    surface: () => layer ? {blob, visible, ...(beforePlacement ?? position())} : null,
    edit: placement.edit,
    opacityControl,
    loupeControl,
    remove,
    calibrate,
    measure,
    check,
    cancelPicking: () => placement.cancel() || cancelPicking(),
    draw,
    receive(result) {
      if (!layer) {
        useSharedPhoto(result);
        return false;
      }
      incomingPhoto = result;
      acceptShared.hidden = dismissShared.hidden = false;
      openNew.hidden = !result.markerCamRemote;
      showStatus(result.markerCamRemote ? 'MarkerCam-Vorlage empfangen. Wähle eine Skizze für das Foto.'
        : 'Ein PNG wurde geteilt. Du kannst damit die aktuelle Fotovorlage ersetzen.');
      return true;
    },
    importLayer(saved) {
      clearShareOffer();
      attachPhoto({...saved, opacity: 50, markerCamScale: true});
      persist();
      showStatus('Kontur und maßstäbliches Foto importiert.');
    },
    restore(saved) {
      if (!disposed && !edited && saved) attachPhoto(saved);
    },
    dispose() {
      disposed = true;
      clearShareOffer();
      picking.dispose();
      listeners.abort();
      hideLoupe();
      loupe.dispose();
      clear();
      controls.remove();
      measurementStatus.remove();
    },
  };
}
