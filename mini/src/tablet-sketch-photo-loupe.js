const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const LOUPE_RADIUS = 56;
const LOUPE_GAP = 18;
const LOUPE_ZOOM = 2.6;
const COPY_ATTRIBUTES = ['x', 'y', 'width', 'height', 'preserveAspectRatio', 'transform'];
let clipCount = 0;

function invertMatrix(matrix) {
  const {a, b, c, d, e, f} = matrix;
  const determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || !determinant) return null;
  return {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  };
}

function transformPoint(matrix, x, y) {
  return {
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  };
}

function format(value) {
  return String(Math.round(value * 1000) / 1000 || 0);
}

function clampCenter(value, start, end, radius) {
  if (end - start <= 2 * radius) return (start + end) / 2;
  return Math.max(start + radius, Math.min(end - radius, value));
}

function boardScreenRect(board, matrix) {
  if (typeof board.getBoundingClientRect === 'function') {
    const rect = board.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) return rect;
  }
  const viewBox = board.viewBox?.baseVal;
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    const first = transformPoint(matrix, viewBox.x, viewBox.y);
    const second = transformPoint(matrix, viewBox.x + viewBox.width, viewBox.y + viewBox.height);
    const left = Math.min(first.x, second.x);
    const top = Math.min(first.y, second.y);
    return {left, top, width: Math.abs(second.x - first.x), height: Math.abs(second.y - first.y)};
  }
  return {left: 0, top: 0, width: 0, height: 0};
}

export function mountTabletSketchPhotoLoupe(board) {
  if (!board) throw Error('Skizzenfläche fehlt.');
  const document = board.ownerDocument ?? globalThis.document;
  if (!document?.createElementNS) throw Error('SVG-Dokument fehlt.');

  const namespace = board.namespaceURI || SVG_NAMESPACE;
  const clipId = 'tablet-sketch-photo-loupe-clip-' + (++clipCount);
  let overlay;
  let clipCircle;
  let backdrop;
  let content;
  let magnify;
  let magnified;
  let border;
  let horizontal;
  let vertical;
  let centerDot;
  let disposed = false;

  function element(tag, attributes = {}) {
    const node = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  function build() {
    overlay = element('g', {
      class: 'tablet-sketch-photo-loupe',
      'aria-hidden': 'true',
      'pointer-events': 'none',
      style: 'pointer-events:none',
    });
    const defs = element('defs');
    const clip = element('clipPath', {id: clipId, clipPathUnits: 'userSpaceOnUse'});
    clipCircle = element('circle', {cx: 0, cy: 0, r: 1});
    clip.append(clipCircle);
    defs.append(clip);

    backdrop = element('circle', {
      class: 'tablet-sketch-photo-loupe-backdrop',
      fill: '#192630',
      'fill-opacity': '.94',
      'pointer-events': 'none',
    });
    content = element('g', {
      class: 'tablet-sketch-photo-loupe-content',
      'clip-path': 'url(#' + clipId + ')',
      'pointer-events': 'none',
    });
    magnify = element('g', {class: 'tablet-sketch-photo-loupe-magnify'});
    magnified = element('image', {
      class: 'tablet-sketch-photo-loupe-image',
      'image-rendering': 'pixelated',
      style: 'image-rendering:pixelated',
      'pointer-events': 'none',
    });
    magnify.append(magnified);
    content.append(magnify);

    border = element('circle', {
      class: 'tablet-sketch-photo-loupe-border',
      fill: 'none',
      stroke: '#d9edf6',
      'stroke-width': 1.5,
      'vector-effect': 'non-scaling-stroke',
      'pointer-events': 'none',
    });
    const crosshair = element('g', {
      class: 'tablet-sketch-photo-loupe-crosshair',
      stroke: '#ffdd77',
      'stroke-width': 1,
      'vector-effect': 'non-scaling-stroke',
      'pointer-events': 'none',
    });
    horizontal = element('line', {'vector-effect': 'non-scaling-stroke'});
    vertical = element('line', {'vector-effect': 'non-scaling-stroke'});
    centerDot = element('circle', {r: 1.5, fill: '#ffdd77', stroke: 'none'});
    crosshair.append(horizontal, vertical, centerDot);
    overlay.append(defs, backdrop, content, border, crosshair);
    board.appendChild(overlay);
  }

  function sourceOf(image) {
    return image.getAttribute('href')
      || image.getAttribute('xlink:href')
      || image.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href')
      || image.href?.baseVal
      || '';
  }

  function copySource(image) {
    const href = sourceOf(image);
    if (!href) return false;
    if (magnified.getAttribute('href') !== href) magnified.setAttribute('href', href);
    for (const name of COPY_ATTRIBUTES) {
      const value = image.getAttribute(name);
      if (value !== magnified.getAttribute(name)) {
        if (value === null) magnified.removeAttribute(name);
        else magnified.setAttribute(name, value);
      }
    }
    return true;
  }

  function show(image, {clientX, clientY} = {}) {
    if (disposed || !image) return;
    const x = Number(clientX);
    const y = Number(clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const matrix = board.getScreenCTM?.();
    const inverse = matrix && invertMatrix(matrix);
    if (!inverse) return;
    if (!overlay) build();
    if (!copySource(image)) {
      hide();
      return;
    }

    const rect = boardScreenRect(board, matrix);
    const leftFits = x - LOUPE_GAP - LOUPE_RADIUS >= rect.left;
    const topFits = y - LOUPE_GAP - LOUPE_RADIUS >= rect.top;
    let centerX = x + (leftFits ? -1 : 1) * (LOUPE_RADIUS + LOUPE_GAP);
    let centerY = y + (topFits ? -1 : 1) * (LOUPE_RADIUS + LOUPE_GAP);
    if (rect.width > 0 && rect.height > 0) {
      centerX = clampCenter(centerX, rect.left, rect.left + rect.width, LOUPE_RADIUS);
      centerY = clampCenter(centerY, rect.top, rect.top + rect.height, LOUPE_RADIUS);
    }

    const spot = transformPoint(inverse, x, y);
    const center = transformPoint(inverse, centerX, centerY);
    const scale = (Math.hypot(matrix.a, matrix.b) + Math.hypot(matrix.c, matrix.d)) / 2 || 1;
    const radius = LOUPE_RADIUS / scale;
    const centerText = format(center.x) + ' ' + format(center.y);

    clipCircle.setAttribute('cx', format(center.x));
    clipCircle.setAttribute('cy', format(center.y));
    clipCircle.setAttribute('r', format(radius));
    for (const circle of [backdrop, border]) {
      circle.setAttribute('cx', format(center.x));
      circle.setAttribute('cy', format(center.y));
      circle.setAttribute('r', format(radius));
    }
    magnify.setAttribute('transform', 'translate(' + centerText + ') scale(' + LOUPE_ZOOM
      + ') translate(' + format(-spot.x) + ' ' + format(-spot.y) + ')');
    horizontal.setAttribute('x1', format(center.x - radius));
    horizontal.setAttribute('y1', format(center.y));
    horizontal.setAttribute('x2', format(center.x + radius));
    horizontal.setAttribute('y2', format(center.y));
    vertical.setAttribute('x1', format(center.x));
    vertical.setAttribute('y1', format(center.y - radius));
    vertical.setAttribute('x2', format(center.x));
    vertical.setAttribute('y2', format(center.y + radius));
    centerDot.setAttribute('cx', format(center.x));
    centerDot.setAttribute('cy', format(center.y));
    centerDot.setAttribute('r', format(1.5 / scale));

    // Keep the magnifier as the topmost drawing layer even after the photo redraws.
    board.appendChild(overlay);
  }

  function hide() {
    if (!overlay) return;
    if (typeof overlay.remove === 'function') overlay.remove();
    else overlay.parentNode?.removeChild(overlay);
  }

  function dispose() {
    if (disposed) return;
    hide();
    disposed = true;
    overlay = null;
  }

  return {show, hide, dispose};
}
