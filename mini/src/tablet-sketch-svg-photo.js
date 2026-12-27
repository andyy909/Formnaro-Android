const MAX_IMAGE_DIMENSION = 8192;
const X_LINK = 'http://www.w3.org/1999/xlink';
const IMAGE_UNITS = {px: 1, mm: 96 / 25.4, cm: 960 / 25.4, in: 96, pt: 96 / 72, pc: 16, q: 96 / 101.6};
const UNSUPPORTED = 'SVG-Foto nicht übernommen. Ein eingebettetes PNG oder JPEG ohne Drehung oder Spiegelung verwenden.';

function imageLength(image, name, fallback = NaN) {
  const value = image.getAttribute(name);
  if (value === null) return fallback;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(mm|cm|in|pt|pc|px|q)?$/i.exec(value.trim());
  return match ? Number(match[1]) * IMAGE_UNITS[(match[2] ?? 'px').toLowerCase()] : NaN;
}

function readPngSize(bytes) {
  const h = new DataView(bytes.buffer);
  if (bytes.length < 24 || h.getUint32(0) !== 0x89504e47 || h.getUint32(4) !== 0x0d0a1a0a ||
      h.getUint32(8) !== 13 || h.getUint32(12) !== 0x49484452) return null;
  return [h.getUint32(16), h.getUint32(20)];
}

function readJpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const h = new DataView(bytes.buffer);
  for (let offset = 2; offset + 4 <= bytes.length;) {
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    if (offset + 2 >= bytes.length) return null;
    const type = bytes[offset++];
    if (type === 0xda || type === 0xd9) return null;
    const length = h.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(type)) {
      return length >= 8 ? [h.getUint16(offset + 5), h.getUint16(offset + 3)] : null;
    }
    offset += length;
  }
  return null;
}

function readRaster(image) {
  const url = image.getAttribute('href') ?? image.getAttributeNS(X_LINK, 'href') ?? '';
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i.exec(url.trim());
  if (!match) return null;
  const type = match[1].toLowerCase();
  let bytes;
  try {
    bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
  } catch {
    return null;
  }
  const size = type === 'image/png' ? readPngSize(bytes) : readJpegSize(bytes);
  if (!size || !size.every(value => value > 0 && value <= MAX_IMAGE_DIMENSION) ||
      size[0] * size[1] > 32_000_000) return null;
  return {blob: new Blob([bytes], {type}), size};
}

function visibleImage(image, root) {
  for (let node = image; node && node !== root; node = node.parentElement) {
    if (node !== image && node.localName !== 'g') return false;
    if (node.getAttribute('display') === 'none' || node.getAttribute('visibility') === 'hidden' ||
        node.style?.display === 'none' || node.style?.visibility === 'hidden') return false;
  }
  return true;
}

function transformImage(image, bounds) {
  let {x, y, width, height} = bounds;
  for (let node = image; node; node = node.parentElement) {
    const list = node.transform?.baseVal;
    if (node.style?.transform || (node.hasAttribute('transform') && !list?.numberOfItems)) return null;
    // SVG transform lists are composed in reverse application order. The root
    // transform is included here, like SVGLoader, before the viewport mapping.
    for (let index = (list?.numberOfItems ?? 0) - 1; index >= 0; index--) {
      const {a, b, c, d, e, f} = list.getItem(index).matrix;
      if (Math.abs(b) > 1e-10 || Math.abs(c) > 1e-10 || a <= 0 || d <= 0) return null;
      x = x * a + e;
      y = y * d + f;
      width *= a;
      height *= d;
    }
  }
  return {x, y, width, height};
}

function imageBox(image, [pixelWidth, pixelHeight]) {
  const x = imageLength(image, 'x', 0);
  const y = imageLength(image, 'y', 0);
  const width = imageLength(image, 'width');
  const height = imageLength(image, 'height');
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const aspect = (image.getAttribute('preserveAspectRatio') ?? 'xMidYMid').trim().split(/\s+/);
  if (aspect.join(' ') === 'none') return {x, y, width, height};
  const align = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(aspect[0]);
  if (!align || aspect.length > 2 || (aspect[1] && aspect[1] !== 'meet')) return null;
  const scale = Math.min(width / pixelWidth, height / pixelHeight);
  const fitWidth = pixelWidth * scale;
  const fitHeight = pixelHeight * scale;
  const ratios = {Min: 0, Mid: 0.5, Max: 1};
  return {x: x + (width - fitWidth) * ratios[align[1]], y: y + (height - fitHeight) * ratios[align[2]],
    width: fitWidth, height: fitHeight};
}

/** Uses the viewport already applied to the vector paths, expressed in the board's SVG coordinates. */
export function readTabletSvgPhoto(root, viewport) {
  const images = [...root.querySelectorAll('image')].filter(image => visibleImage(image, root));
  if (images.length === 0) return {};
  if (images.length !== 1) return {notes: 'SVG-Foto nicht übernommen. Die Skizze unterstützt ein Hintergrundfoto.'};
  const image = images[0];
  const raster = readRaster(image);
  const box = raster && imageBox(image, raster.size);
  const placed = box && transformImage(image, box);
  if (!placed) return {notes: UNSUPPORTED};
  const bounds = {
    x: placed.x * viewport.sx + viewport.x,
    y: placed.y * viewport.sy - viewport.y,
    width: placed.width * viewport.sx,
    height: placed.height * viewport.sy,
  };
  if (![bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height]
      .every(value => Number.isFinite(value) && Math.abs(value) <= 100000) ||
      bounds.width <= 0 || bounds.height <= 0) return {notes: UNSUPPORTED};
  // This layer intentionally uses the full fitted rectangle, even for
  // non-uniform SVG viewBox scaling. The original raster remains untouched.
  return {photo: {blob: raster.blob, bounds, opacity: 0.5, visible: true, markerCamScale: true}};
}
