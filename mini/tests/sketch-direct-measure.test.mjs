import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { parseSketchDirectMeasure } from '../../src/sketch-direct-measure.js';

// sk-stylesheet im Node-Test leeren, damit der Canvas-Maßfilter-Import geladen werden kann.
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.endsWith('.css')) return {url: 'data:text/javascript,export default {}', shortCircuit: true};
  return next(specifier, context);
}
`));

import { applySketchFillet } from '../../src/sketch-fillet.js';
import { createSketchHistory } from '../../src/sketch-interaction.js';

const { createSketchCanvasDimensions } = await import('../../src/sketch-canvas-dimensions.js');

test('a plain number is the exact target value with sign, dot or comma', () => {
  assert.equal(parseSketchDirectMeasure(12), 12);
  assert.equal(parseSketchDirectMeasure(-2.5), -2.5);
  assert.equal(parseSketchDirectMeasure('12'), 12);
  assert.equal(parseSketchDirectMeasure('1,5'), 1.5);
  assert.equal(parseSketchDirectMeasure('1.5'), 1.5);
  assert.equal(parseSketchDirectMeasure(' -2,5 '), -2.5);
  assert.equal(parseSketchDirectMeasure('−2,5'), -2.5);
  assert.equal(parseSketchDirectMeasure('.5'), 0.5);
});

test('a leading * / or + uses the current value', () => {
  assert.equal(parseSketchDirectMeasure('/2', 24), 12);
  assert.equal(parseSketchDirectMeasure('*1,5', 40), 60);
  assert.equal(parseSketchDirectMeasure('* 2', 3), 6);
  assert.equal(parseSketchDirectMeasure('+5', 10), 15);
  assert.equal(parseSketchDirectMeasure('-2,5', 10), -2.5);
  assert.equal(parseSketchDirectMeasure('*2', 1e-7), 2e-7);
  assert.equal(parseSketchDirectMeasure('/10', 1e21), 1e20);
});

test('basic arithmetic keeps point before dash and supports a leading sign', () => {
  assert.equal(parseSketchDirectMeasure('20-2'), 18);
  assert.equal(parseSketchDirectMeasure('2+3*4'), 14);
  assert.equal(parseSketchDirectMeasure('20-2*3'), 14);
  assert.equal(parseSketchDirectMeasure('10/2+3'), 8);
  assert.equal(parseSketchDirectMeasure('-2,5*2'), -5);
  assert.equal(parseSketchDirectMeasure('-2+5'), 3);
  assert.equal(parseSketchDirectMeasure('2*-3'), -6);
  assert.equal(parseSketchDirectMeasure('10/4'), 2.5);
  assert.equal(parseSketchDirectMeasure('/2*3+1', 10), 16);
});

test('invalid, non-finite and dividing by zero inputs are rejected', () => {
  for (const input of ['', '   ', 'abc', '2x', '2+', '1/0', '1..2', '1,2,3', '2 3', '(2)', '1e3', '2//3'])
    assert.throws(() => parseSketchDirectMeasure(input, 10), undefined, `accepted ${input}`);
  assert.throws(() => parseSketchDirectMeasure('*2'));
  assert.throws(() => parseSketchDirectMeasure(Infinity));
  assert.throws(() => parseSketchDirectMeasure(NaN));
  assert.throws(() => parseSketchDirectMeasure(null));
});

class FakeElement {
  constructor(tag, document) {
    this.tagName = tag;
    this.ownerDocument = document;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.textContent = '';
    this.classList = { add() {} };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, force) { if (force) this.setAttribute(name, ''); else this.removeAttribute(name); }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((node) => node !== this);
    this.parentNode = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatch(type) {
    const event = { key: 'Enter', preventDefault() {}, stopPropagation() {} };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  getComputedTextLength() { return 40; }
}

function fakeBoard() {
  const document = {
    documentElement: { lang: 'de' },
    createElementNS(namespace, tag) { return new FakeElement(tag, document); },
  };
  const matrix = {
    a: 1, b: 0, c: 0, d: -1, e: 0, f: 0,
    inverse() { return this; },
    translate() { return this; },
  };
  const board = new FakeElement('svg', document);
  board.getScreenCTM = () => matrix;
  board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 200 });
  return board;
}

function renderedDimensions(board) {
  const layer = board.children[0];
  if (!layer) return [];
  return layer.children.map((group) => group.children[2]).filter((anchor) => anchor.dataset.sketchCanvasDimension);
}

test('filterCanvasDimensions wird an createSketchCanvasDimensions weitergegeben und filtert Maße heraus', () => {
  const board = fakeBoard();
  const dimensions = createSketchCanvasDimensions(board, {
    edit() {},
    filter: (values) => {
      const kept = {};
      for (const key of ['x', 'y', 'length'])
        if (values[key] !== undefined) kept[key] = values[key];
      return kept;
    },
  });
  dimensions.render({
    start: [0, 0], end: [40, 30],
    values: { x: 40, y: 30, radius: 15, length: 50 },
  });
  const keys = renderedDimensions(board).map((label) => label.dataset.sketchCanvasDimension).sort();
  assert.deepEqual(keys, ['length', 'x', 'y']);
});

test('filterCanvasDimensions mit leeren Ergebnis loescht das Canvas-Overlay durch clear()', () => {
  const board = fakeBoard();
  const dimensions = createSketchCanvasDimensions(board, {
    edit() {},
    filter: () => ({}),
  });
  dimensions.render({
    start: [0, 0], end: [40, 30],
    values: { x: 40, y: 30 },
  });
  assert.equal(board.children.length, 0, 'kein Overlay, weil der Filter alle Einträge entfernt hat');
});

test('ohne filterCanvasDimensions bleiben alle Canvas-Maße unverändert', () => {
  const board = fakeBoard();
  const dimensions = createSketchCanvasDimensions(board, { edit() {} });
  dimensions.render({
    start: [0, 0], end: [40, 30],
    values: { x: 40, y: 30, radius: 15, length: 50 },
  });
  const keys = renderedDimensions(board).map((label) => label.dataset.sketchCanvasDimension).sort();
  assert.deepEqual(keys, ['length', 'radius', 'x', 'y']);
});

test('applySketchFillet verrundet eine 90-Grad-Ecke und laesst die Originalskizze unverändert', () => {
  const line = (id, start, end) => ({ id, type: 'line', start: [...start], end: [...end], construction: false });
  const sketch = {
    version: 2, kind: 'profile', variables: [], dimensions: { height: '4' },
    elements: [line('l1', [0, 0], [10, 0]), line('l2', [10, 0], [10, 10])],
    loops: [{ id: 'loop', role: 'outer', elements: ['l1', 'l2'] }],
  };
  const before = structuredClone(sketch);

  const result = applySketchFillet(sketch, 'l1', 'l2', 2);
  assert.notEqual(result, sketch);
  assert.deepEqual(sketch, before);

  const arc = result.elements.find((e) => e.type === 'arc');
  assert.ok(arc);
  assert.deepEqual(result.elements.find((e) => e.id === 'l1').end, [8, 0]);
  assert.deepEqual(result.elements.find((e) => e.id === 'l2').start, [10, 2]);
  assert.deepEqual(result.loops[0].elements, ['l1', arc.id, 'l2']);
});

test('applySketchFillet schreibt genau einen Undo-Eintrag in die Historie', () => {
  const line = (id, start, end) => ({ id, type: 'line', start: [...start], end: [...end], construction: false });
  const sketch = {
    version: 2, kind: 'profile', variables: [], dimensions: { height: '4' },
    elements: [line('l1', [0, 0], [10, 0]), line('l2', [10, 0], [10, 10])],
    loops: [{ id: 'loop', role: 'outer', elements: ['l1', 'l2'] }],
  };
  const history = createSketchHistory(sketch);

  const next = applySketchFillet(sketch, 'l1', 'l2', 2);
  history.record(next, 'fillet');

  assert.deepEqual(history.state(), { undo: 1, redo: 0 });
  // Undo kehrt zur Originalskizze zurueck, Redo stellt die verrunde Skizze wieder her.
  assert.deepEqual(history.undo(), sketch);
  assert.deepEqual(history.state(), { undo: 0, redo: 1 });
  assert.deepEqual(history.redo(), next);
  assert.deepEqual(history.state(), { undo: 1, redo: 0 });
});
