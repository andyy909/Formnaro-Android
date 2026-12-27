const alphaThreshold = 128;
const simplifyTolerance = 0.5;
const top = 0;
const right = 1;
const bottom = 2;
const left = 3;

const edgeMidpoints = [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]];
const acrossEdge = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const exits = [-1, left, top, left, right, -1, top, left, bottom, bottom, -1,
  bottom, right, right, top];

function largestComponent(labels, stride, count) {
  const queue = new Uint32Array(count);
  const offsets = [-1, 1, -stride, stride];
  let largestCount = 0;
  let largestSeed = 0;
  let largestLabel = 0;
  let nextLabel = 2;

  for (let seed = 0; seed < labels.length; seed++) {
    if (labels[seed] !== 1) continue;
    const label = nextLabel++;
    queue[0] = seed;
    labels[seed] = label;
    let size = 1;
    for (let head = 0; head < size; head++) {
      const pixel = queue[head];
      for (const offset of offsets) {
        const neighbor = pixel + offset;
        if (labels[neighbor] !== 1) continue;
        labels[neighbor] = label;
        queue[size++] = neighbor;
      }
    }
    if (size > largestCount) {
      largestCount = size;
      largestSeed = seed;
      largestLabel = label;
    }
  }
  return [largestSeed, largestLabel];
}

function traceOuterContour(labels, stride, seed, label) {
  // Start at the upper-left corner of the first pixel. This edge faces the exterior.
  const startX = seed % stride - 1;
  const startY = Math.floor(seed / stride) - 1;
  const contour = [];
  let x = startX;
  let y = startY;
  let entry = bottom;

  do {
    const [pointX, pointY] = edgeMidpoints[entry];
    contour.push([x + pointX, y + pointY]);
    const cell = y * stride + x;
    const mask = (labels[cell] === label ? 1 : 0)
      | (labels[cell + 1] === label ? 2 : 0)
      | (labels[cell + stride + 1] === label ? 4 : 0)
      | (labels[cell + stride] === label ? 8 : 0);

    // In a diagonal saddle, keep the foreground four-connected, as in the flood fill.
    let exit = exits[mask];
    if (mask === 5) exit = entry === top ? left : right;
    if (mask === 10) exit = entry === right ? top : bottom;
    const [dx, dy] = acrossEdge[exit];
    x += dx;
    y += dy;
    entry = (exit + 2) % 4;
  } while (x !== startX || y !== startY || entry !== bottom);

  return contour;
}

function simplifyContour(contour) {
  // Split the ring at a distant vertex and simplify both arcs in pixel coordinates.
  const [firstX, firstY] = contour[0];
  let split = 1;
  let splitDistance = 0;
  for (let i = 1; i < contour.length; i++) {
    const [x, y] = contour[i];
    const distance = (x - firstX) ** 2 + (y - firstY) ** 2;
    if (distance > splitDistance) {
      splitDistance = distance;
      split = i;
    }
  }

  const keep = new Uint8Array(contour.length);
  keep[0] = 1;
  keep[split] = 1;
  const spans = [[0, split], [split, contour.length]];
  while (spans.length > 0) {
    const [start, end] = spans.pop();
    if (end - start < 2) continue;
    const [ax, ay] = contour[start];
    const [bx, by] = contour[end % contour.length];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    let furthest = -1;
    let furthestDistance = simplifyTolerance ** 2;
    for (let i = start + 1; i < end; i++) {
      const [x, y] = contour[i];
      const projection = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
      const distance = (x - ax - projection * dx) ** 2 + (y - ay - projection * dy) ** 2;
      if (distance > furthestDistance) {
        furthestDistance = distance;
        furthest = i;
      }
    }
    // A marching-squares corner is bevelled by half a pixel. Preserve the
    // endpoints of long straight runs so a horizontal edge stays horizontal.
    if (furthest < 0 && end - start >= 6) {
      const first = contour[start + 1], last = contour[end - 1];
      for (const axis of [0, 1]) {
        if (first[axis] !== last[axis]) continue;
        if (first[axis] !== contour[start][axis]) keep[start + 1] = 1;
        if (last[axis] !== contour[end % contour.length][axis]) keep[end - 1] = 1;
      }
    }
    if (furthest >= 0) {
      keep[furthest] = 1;
      spans.push([start, furthest], [furthest, end]);
    }
  }

  const simplified = contour.filter((_, i) => keep[i]);
  return simplified.length >= 3 ? simplified : contour;
}

/** Returns the largest alpha component's outer contour in normalized image coordinates. */
export function photoSilhouette(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || rgba?.length !== width * height * 4) return [];

  // Padding represents transparent pixels just outside the image.
  const stride = width + 2;
  const labels = new Uint32Array(stride * (height + 2));
  let foregroundCount = 0;
  for (let y = 0; y < height; y++) {
    let alpha = (y * width) * 4 + 3;
    let pixel = (y + 1) * stride + 1;
    for (let x = 0; x < width; x++, pixel++, alpha += 4) {
      if (rgba[alpha] < alphaThreshold) continue;
      labels[pixel] = 1;
      foregroundCount++;
    }
  }
  if (foregroundCount === 0 || foregroundCount === width * height) return [];

  const [seed, label] = largestComponent(labels, stride, foregroundCount);
  const contour = traceOuterContour(labels, stride, seed, label);
  return simplifyContour(contour).map(([x, y]) => [x / width, y / height]);
}
