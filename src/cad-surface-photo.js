// Calibrated planar photo in the sketch's local frame, millimetres. Never load a remote URL.
export function validateSurfacePhoto(p) {
  const pair = (a, min) =>
    Array.isArray(a) && a.length === 2 && a.every((x) => Number.isFinite(x) && x >= min && x <= 200000);
  const bad = () => {
    throw Error('Ungültige Fotooberfläche am CAD-Teil.');
  };
  if (
    !p ||
    Object.keys(p).sort().join(',') !== 'angle,extent,offset,size,url,visible' ||
    !pair(p.offset, -200000) ||
    !pair(p.size, 0.01) ||
    !pair(p.extent, 0.01) ||
    !Number.isFinite(p.angle) ||
    typeof p.visible !== 'boolean' ||
    typeof p.url !== 'string' ||
    p.url.length > 6000000 ||
    !/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+={0,2}$/.test(p.url)
  )
    bad();
  const raw = atob(p.url.slice(23, 23 + 40));
  if (raw.slice(8, 12) !== 'WEBP') bad();
  const u = (i) => raw.charCodeAt(i),
    short = (i) => u(i) + 256 * u(i + 1),
    long = (i) => short(i) + 65536 * u(i + 2);
  const format = raw.slice(12, 16);
  const [w, h] =
    format === 'VP8X'
      ? [1 + long(24), 1 + long(27)]
      : format === 'VP8 '
        ? [short(26) & 16383, short(28) & 16383]
        : format === 'VP8L'
          ? [1 + (short(21) & 16383), 1 + ((long(22) >> 6) & 16383)]
          : [];
  if (!w || !h || w > 4096 || h > 4096 || (format === 'VP8X' && u(20) & 2)) bad();
  return { ...p, size: [...p.size], offset: [...p.offset], extent: [...p.extent] };
}

export function surfaceCoordinates(positions, indices, photo) {
  const min = [Infinity, Infinity, Infinity],
    max = min.map((x) => -x);
  for (let i = 0; i < positions.length; i++) {
    const k = i % 3;
    min[k] = Math.min(min[k], positions[i]);
    max[k] = Math.max(max[k], positions[i]);
  }
  const uv = [],
    photoFaces = [],
    angle = (photo.angle * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const metric = (i, k) => photo.size[k] * ((positions[i + k] - min[k]) / (max[k] - min[k]) - 0.5);
  for (let i = 0; i < positions.length; i += 3) {
    const x = metric(i, 0) + photo.offset[0],
      y = -metric(i, 1) + photo.offset[1];
    uv.push(0.5 + (x * c + y * s) / photo.extent[0], 0.5 + (x * s - y * c) / photo.extent[1]);
  }
  const top = (i) => Math.abs(positions[i * 3 + 2] - max[2]) < Math.min(0.0001, (max[2] - min[2]) / 4);
  for (let i = 0; i < indices.length; i += 3)
    photoFaces.push(top(indices[i]) && top(indices[i + 1]) && top(indices[i + 2]));
  return { uv, photoFaces, min, max };
}
