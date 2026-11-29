import test from 'node:test';
import assert from 'node:assert/strict';
import {createTabletCadTree} from '../src/tablet-cad-tree.js';

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.classList = {add() {}, toggle() {}, contains() { return false; }};
    this.style = {setProperty() {}};
    this.textContent = '';
    this.tabIndex = -1;
    this.scrollTop = 0;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  contains(node) { return !!node && this.children.some(child => child === node || child.contains(node)); }
  addEventListener() {}
  querySelectorAll() { return []; }
  getBoundingClientRect() { return {top: 0, bottom: 0}; }
  focus() {}
  remove() {}
}

function mount(node, details) {
  globalThis.document = {activeElement: null, createElement: tag => new FakeElement(tag)};
  const host = new FakeElement('aside');
  const tree = createTabletCadTree(host);
  tree.render({nodes: [node], selectedId: node.id, selectedIds: new Set([node.id]), details});
  return {tree, info: host.children[0].children[1]};
}

function pairs(info) {
  const dl = info.children[0];
  const result = [];
  for (let i = 0; i < dl?.children.length; i += 2) result.push([dl.children[i].textContent, dl.children[i + 1].textContent]);
  return result;
}

test('native recipe dimensions and parameters accompany the current body details', () => {
  const node = {
    id: 'tube', name: 'Rohr', kind: 'cad', selectable: true,
    recipe: {type: 'tube', size: [24, 24, 20], params: {wall: 4}},
  };
  // bodySummary from the real worker carries recipeType, not the recipe; the
  // recipe itself comes from the scene node.
  const {tree, info} = mount(node, {
    id: 'tube', name: 'Rohr', recipeType: 'tube', worldBounds: {size: [24, 24, 20]}, volume: 9000, solids: 2,
  });
  try {
    assert.deepEqual(pairs(info), [
      ['X', '24 mm'],
      ['Y', '24 mm'],
      ['Z', '20 mm'],
      ['Volumen', '9.000 mm³'],
      ['Körper', '2'],
      ['Rezepttyp', 'Rohr'],
      ['Außendurchmesser', '24 mm'],
      ['Höhe Z', '20 mm'],
      ['Wandstärke', '4 mm'],
    ]);
  } finally {
    tree.dispose();
    delete globalThis.document;
  }
});

test('native details fall back to the node type and skip non-finite or non-positive values', () => {
  const node = {
    id: 'cone', name: 'Kegel', kind: 'cad', selectable: true,
    recipe: {type: 'cone', size: [Number.NaN, 0, 20], params: {topDiameter: -2}},
  };
  const {tree, info} = mount(node, {
    id: 'cone', name: 'Kegel', recipeType: null, worldBounds: {size: [0, 0, 20]}, volume: 0, solids: 1,
  });
  try {
    assert.deepEqual(pairs(info), [
      ['X', '0 mm'],
      ['Y', '0 mm'],
      ['Z', '20 mm'],
      ['Volumen', '0 mm³'],
      ['Rezepttyp', 'Kegel'],
      ['Höhe Z', '20 mm'],
    ]);
  } finally {
    tree.dispose();
    delete globalThis.document;
  }
});

test('details stay hidden when the worker summary belongs to another body', () => {
  const node = {id: 'box', name: 'Quader', kind: 'cad', selectable: true, recipe: {type: 'box', size: [40, 30, 10]}};
  const {tree, info} = mount(node, {
    id: 'other', recipeType: 'box', worldBounds: {size: [40, 30, 10]}, volume: 12000, solids: 1,
  });
  try {
    assert.deepEqual(info.children, []);
  } finally {
    tree.dispose();
    delete globalThis.document;
  }
});
