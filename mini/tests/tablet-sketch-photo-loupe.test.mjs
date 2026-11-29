import assert from 'node:assert/strict';
import test from 'node:test';
import {mountTabletSketchPhotoLoupe} from '../src/tablet-sketch-photo-loupe.js';

const SVG = 'http://www.w3.org/2000/svg';

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.namespaceURI = SVG;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  appendChild(node) {
    node.remove?.();
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.childNodes.indexOf(this);
    if (index >= 0) this.parentNode.childNodes.splice(index, 1);
    this.parentNode = null;
  }
}

function descendants(node, result = []) {
  for (const child of node.childNodes) {
    result.push(child);
    descendants(child, result);
  }
  return result;
}

function find(node, className) {
  return descendants(node).find(child => child.getAttribute('class')?.split(' ').includes(className));
}

function setup() {
  const document = {createElementNS: (namespace, tag) => new FakeElement(tag)};
  const board = new FakeElement('svg');
  board.ownerDocument = document;
  // 2× scale with the SVG origin at 100/50 client pixels.
  board.getScreenCTM = () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50});
  board.getBoundingClientRect = () => ({left: 100, top: 50, width: 800, height: 600});
  const image = new FakeElement('image');
  image.setAttribute('href', 'blob:sketch-photo');
  image.setAttribute('x', '20');
  image.setAttribute('y', '30');
  image.setAttribute('width', '400');
  image.setAttribute('height', '300');
  image.setAttribute('preserveAspectRatio', 'none');
  board.appendChild(image);
  return {board, image};
}

test('shows a magnified excerpt from the same photo source without catching pointers', () => {
  const {board, image} = setup();
  const original = new Map(image.attributes);
  const loupe = mountTabletSketchPhotoLoupe(board);

  loupe.show(image, {clientX: 500, clientY: 350});

  const overlay = board.childNodes.at(-1);
  assert.equal(overlay.getAttribute('class'), 'tablet-sketch-photo-loupe');
  assert.equal(overlay.getAttribute('aria-hidden'), 'true');
  assert.equal(overlay.getAttribute('pointer-events'), 'none');
  assert.match(overlay.getAttribute('style'), /pointer-events:\s*none/);

  const content = find(overlay, 'tablet-sketch-photo-loupe-content');
  const magnify = find(overlay, 'tablet-sketch-photo-loupe-magnify');
  const magnified = find(overlay, 'tablet-sketch-photo-loupe-image');
  assert.equal(magnified.getAttribute('href'), 'blob:sketch-photo');
  for (const name of ['x', 'y', 'width', 'height', 'preserveAspectRatio']) {
    assert.equal(magnified.getAttribute(name), image.getAttribute(name));
  }
  assert.equal(magnified.getAttribute('image-rendering'), 'pixelated');
  assert.equal(magnified.getAttribute('pointer-events'), 'none');
  assert.match(magnified.getAttribute('style'), /pixelated/);

  // Client (500,350) is board point (200,150). With room above and left,
  // the 56 px radius plus 18 px gap puts the centre at client (426,276).
  assert.equal(content.getAttribute('clip-path'), 'url(#tablet-sketch-photo-loupe-clip-1)');
  assert.equal(magnify.getAttribute('transform'),
    'translate(163 113) scale(2.6) translate(-200 -150)');
  const clipCircle = descendants(overlay).find(node => node.parentNode?.tagName === 'clipPath');
  assert.equal(clipCircle.getAttribute('cx'), '163');
  assert.equal(clipCircle.getAttribute('cy'), '113');
  assert.equal(clipCircle.getAttribute('r'), '28');

  const crosshair = find(overlay, 'tablet-sketch-photo-loupe-crosshair');
  const lines = crosshair.childNodes.filter(node => node.tagName === 'line');
  assert.deepEqual(lines.map(line => [
    line.getAttribute('x1'), line.getAttribute('y1'),
    line.getAttribute('x2'), line.getAttribute('y2'),
  ]), [['135', '113', '191', '113'], ['163', '85', '163', '141']]);
  assert.equal(descendants(overlay).some(node => node.tagName === 'text'), false);
  assert.deepEqual([...image.attributes], [...original]);
  loupe.dispose();
});

test('prefers above and left but moves to the free side near board edges', () => {
  const {board, image} = setup();
  const loupe = mountTabletSketchPhotoLoupe(board);

  loupe.show(image, {clientX: 110, clientY: 70});
  let overlay = board.childNodes.at(-1);
  let magnify = find(overlay, 'tablet-sketch-photo-loupe-magnify');
  // Both preferred sides are too close to the edge, so the loupe moves right and down.
  assert.equal(magnify.getAttribute('transform'),
    'translate(42 47) scale(2.6) translate(-5 -10)');

  loupe.show(image, {clientX: 500, clientY: 60});
  overlay = board.childNodes.at(-1);
  magnify = find(overlay, 'tablet-sketch-photo-loupe-magnify');
  // There is room above, but not to the left of the point near the top edge.
  assert.equal(magnify.getAttribute('transform'),
    'translate(163 42) scale(2.6) translate(-200 -5)');
  loupe.dispose();
});

test('hide detaches the overlay and dispose stays final', () => {
  const {board, image} = setup();
  const loupe = mountTabletSketchPhotoLoupe(board);
  loupe.show(image, {clientX: 500, clientY: 350});
  const overlay = board.childNodes.at(-1);

  loupe.hide();
  assert.equal(board.childNodes.includes(overlay), false);
  loupe.hide();

  loupe.show(image, {clientX: 500, clientY: 350});
  assert.equal(board.childNodes.at(-1), overlay);

  loupe.dispose();
  assert.equal(board.childNodes.includes(overlay), false);
  loupe.show(image, {clientX: 500, clientY: 350});
  assert.equal(board.childNodes.includes(overlay), false);
  loupe.dispose();
});
