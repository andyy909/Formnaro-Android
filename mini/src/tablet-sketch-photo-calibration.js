function isFinitePoint(point) {
  return Array.isArray(point) && point.length === 2
    && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

function isValidBounds({x, y, width, height}) {
  return [x, y, width, height, x + width, y + height].every(Number.isFinite)
    && width > 0 && height > 0;
}

function getReferenceSegment(first, second) {
  if (!isFinitePoint(first) || !isFinitePoint(second)) {
    throw new Error('Zwei gültige Referenzpunkte auswählen.');
  }
  const [anchorX, anchorY] = first;
  const dx = second[0] - anchorX;
  const dy = second[1] - anchorY;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance === 0) {
    throw new Error('Zwei unterschiedliche Referenzpunkte mit gültigem Abstand auswählen.');
  }
  return {dx, dy, distance};
}

function requirePositiveLength(millimetres) {
  if (!Number.isFinite(millimetres) || millimetres <= 0)
    throw new Error('Eine positive Länge in Millimetern eingeben.');
}

export function placeSketchPhoto(view, {width, height, metricWidthMm, metricHeightMm}) {
  const markerCamScale = [metricWidthMm, metricHeightMm].every(size => Number.isFinite(size) && size > 0);
  const fit = .8 * Math.min(view.width / width, view.height / height);
  const photoWidth = markerCamScale ? metricWidthMm : width * fit;
  const photoHeight = markerCamScale ? metricHeightMm : height * fit;
  return {markerCamScale, bounds: {
    x: view.x + (view.width - photoWidth) / 2,
    y: view.y + (view.height - photoHeight) / 2,
    width: photoWidth,
    height: photoHeight,
  }};
}

export function sketchPhotoDistance(first, second) {
  return getReferenceSegment(first, second).distance;
}

export function measureSketchPhoto(first, second, expectedMm) {
  requirePositiveLength(expectedMm);
  const measuredMm = sketchPhotoDistance(first, second);
  return {measuredMm, expectedMm, deviationMm: measuredMm - expectedMm};
}

export function calibrateSketchPhoto(bounds, first, second, millimetres) {
  requirePositiveLength(millimetres);
  const {dx, dy, distance} = getReferenceSegment(first, second);
  const [anchorX, anchorY] = first;
  if (!bounds || !isValidBounds(bounds)) {
    throw new Error('Die Fotovorlage hat ungültige Abmessungen.');
  }

  const scale = millimetres / distance;
  const nextSecond = [anchorX + dx * scale, anchorY + dy * scale];
  const result = {
    x: anchorX + (bounds.x - anchorX) * scale,
    y: anchorY + (bounds.y - anchorY) * scale,
    width: bounds.width * scale,
    height: bounds.height * scale,
    points: [[...first], nextSecond],
  };
  const nextDistance = Math.hypot(nextSecond[0] - anchorX, nextSecond[1] - anchorY);
  if (!isValidBounds(result) || !Number.isFinite(nextDistance)
      || Math.abs(nextDistance / millimetres - 1) > 1e-9) {
    throw new Error('Das Foto lässt sich mit dieser Länge nicht maßstäblich darstellen.');
  }
  return result;
}
