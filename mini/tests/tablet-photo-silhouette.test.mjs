import assert from 'node:assert/strict';
import test from 'node:test';
import {photoSilhouette} from '../src/tablet-photo-silhouette.js';

function image(width, height, alphaAt) {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba[(y * width + x) * 4 + 3] = alphaAt(x, y);
  }
  return rgba;
}

function contains(contour, x, y) {
  let inside = false;
  for (let i = 0; i < contour.length; i++) {
    const [ax, ay] = contour[i];
    const [bx, by] = contour[(i + 1) % contour.length];
    if ((ay > y) !== (by > y) && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) {
      inside = !inside;
    }
  }
  return inside;
}

test('rejects opaque and transparent images, even with nonzero RGB', () => {
  assert.deepEqual(photoSilhouette(image(8, 6, () => 255), 8, 6), []);
  assert.deepEqual(photoSilhouette(image(8, 6, () => 0), 8, 6), []);
  assert.deepEqual(photoSilhouette(new Uint8ClampedArray(0), 0, 0), []);
});

test('follows a concave outline and returns only the largest component without holes', () => {
  const width = 64;
  const height = 48;
  const rgba = image(width, height, (x, y) => {
    if (x >= 45 && x < 60 && y >= 4 && y < 16) return 255;
    const body = x >= 5 && x < 37 && y >= 8 && y < 42;
    const notch = x >= 18 && y < 26;
    const hole = x >= 8 && x < 14 && y >= 28 && y < 35;
    return body && !notch && !hole ? 255 : 0;
  });

  const contour = photoSilhouette(rgba, width, height);
  assert.ok(contour.length >= 6 && contour.length <= 18);
  assert.notDeepEqual(contour[0], contour.at(-1));
  assert.equal(new Set(contour.map(point => point.join(','))).size, contour.length);
  const xs = contour.map(([x]) => x * width);
  const ys = contour.map(([, y]) => y * height);
  assert.ok(Math.abs(Math.min(...xs) - 5) <= 0.5);
  assert.ok(Math.abs(Math.max(...xs) - 37) <= 0.5);
  assert.ok(Math.abs(Math.min(...ys) - 8) <= 0.5);
  assert.ok(Math.abs(Math.max(...ys) - 42) <= 0.5);
  assert.ok(contains(contour, 25 / width, 34 / height));
  assert.ok(contains(contour, 11 / width, 31 / height));
  assert.ok(!contains(contour, 25 / width, 16 / height));
  assert.ok(!contains(contour, 50 / width, 10 / height));
});

test('traces along the image boundary and ignores diagonal specks and faint alpha', () => {
  const rgba = image(8, 8, (x, y) => {
    if ((x < 3 && y < 3) || (x === 3 && y === 3)) return 255;
    return 40;
  });
  const contour = photoSilhouette(rgba, 8, 8);
  assert.ok(contour.every(([x, y]) => x >= 0 && x <= 3 / 8 && y >= 0 && y <= 3 / 8));
  assert.ok(contour.some(([x]) => x === 0));
  assert.ok(contour.some(([, y]) => y === 0));
  assert.ok(contains(contour, 1 / 8, 1 / 8));
});

test('simplifies the staircase of a slanted edge while retaining its location', () => {
  const rgba = image(128, 128, (x, y) => x >= 6 && y >= 8 && y < 108
    && x < 110 - Math.floor((y - 8) / 2) ? 255 : 0);
  const contour = photoSilhouette(rgba, 128, 128);
  assert.ok(contour.length < 20);
  assert.ok(contains(contour, 78 / 128, 64 / 128));
  assert.ok(!contains(contour, 86 / 128, 64 / 128));
});
