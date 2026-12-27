import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  TABLET_LAYOUT_GRID_STEP, TABLET_LAYOUT_ITEMS, TABLET_LAYOUT_KEY, createTabletLayoutStore,
  defaultTabletLayout, moveTabletLayoutItem, setTabletLayoutHidden, validateTabletLayout,
} from '../src/tablet-layout-data.js';

const expected = {
  header: 'new open ai-open library-open save theme-toggle settings-open'.split(' '),
  toolbar: ('copy paste duplicate delete undo redo show-all visibility-tool group ungroup '
    + 'align-tool align-options mirror-tool place measure drop repair import export').split(' '),
  controls: ('tablet-shapes tablet-tree tablet-joints tablet-properties tablet-view tablet-multi '
    + 'tablet-sketch tablet-sketchbook tablet-templates tablet-gestures tablet-face-sketches '
    + 'tablet-cad-project').split(' '),
  view: 'move rotate tablet-send-part fit top iso part-photo photo-lift'.split(' '),
};
const allKeys = Object.values(expected).flat();

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function keysOf(layout) {
  return Object.values(layout.zones).flat();
}

test('default layout contains every key exactly once in its standard zone', () => {
  const layout = defaultTabletLayout();
  assert.equal(layout.version, 1);
  assert.deepEqual(layout.zones, expected);
  assert.deepEqual(layout.hidden, []);
  assert.deepEqual(layout.grid, {});
  assert.equal(layout.swapSides, false);
  assert.equal(layout.leftWidth, null);
  assert.equal(layout.rightWidth, null);
  assert.equal(layout.gripSize, 18);
  assert.equal(TABLET_LAYOUT_GRID_STEP, 44);
  assert.deepEqual(keysOf(layout).sort(), [...allKeys].sort());
  assert.equal(new Set(keysOf(layout)).size, allKeys.length);

  assert.deepEqual(TABLET_LAYOUT_ITEMS.map(item => item.key), allKeys);
  for (const item of TABLET_LAYOUT_ITEMS) {
    assert.equal(expected[item.zone].includes(item.key), true);
    assert.equal(typeof item.label, 'string');
    assert.ok(item.label.trim().length > 0);
    assert.equal(typeof item.locked, 'boolean');
  }
  assert.deepEqual(
    TABLET_LAYOUT_ITEMS.filter(item => item.locked).map(item => item.key).sort(),
    ['save', 'settings-open', 'undo'],
  );
  assert.equal(new Set(TABLET_LAYOUT_ITEMS.map(item => item.label)).size, TABLET_LAYOUT_ITEMS.length);

  const again = defaultTabletLayout();
  again.zones.header.push('move');
  assert.deepEqual(layout.zones, expected);
});

test('moving keeps every key exactly once and leaves the template untouched', () => {
  const template = defaultTabletLayout();
  const before = JSON.stringify(template);
  const moved = moveTabletLayoutItem(template, 'new', 'view', 2);
  assert.notEqual(moved, template);
  assert.equal(JSON.stringify(template), before);
  assert.deepEqual(template.zones, expected);
  assert.deepEqual(moved.zones.view, ['move', 'rotate', 'new', 'tablet-send-part', 'fit', 'top', 'iso', 'part-photo', 'photo-lift']);
  assert.deepEqual(moved.zones.header, expected.header.slice(1));
  assert.deepEqual(keysOf(moved).sort(), [...allKeys].sort());
  assert.equal(new Set(keysOf(moved)).size, allKeys.length);

  const within = moveTabletLayoutItem(moved, 'undo', 'toolbar', 0);
  assert.equal(within.zones.toolbar[0], 'undo');
  assert.equal(within.zones.toolbar.filter(key => key === 'undo').length, 1);
  assert.equal(keysOf(within).length, allKeys.length);

  const beyond = moveTabletLayoutItem(within, 'iso', 'toolbar', 999);
  assert.equal(beyond.zones.toolbar.at(-1), 'iso');
  assert.deepEqual(keysOf(beyond).sort(), [...allKeys].sort());

  const lockedMove = moveTabletLayoutItem(template, 'save', 'view', 0);
  assert.equal(lockedMove.zones.view[0], 'save');
  assert.equal(lockedMove.zones.header.includes('save'), false);
  assert.deepEqual(keysOf(lockedMove).sort(), [...allKeys].sort());

  assert.throws(() => moveTabletLayoutItem(template, 'gibt-es-nicht', 'view', 0), /Werkzeug/);
  assert.throws(() => moveTabletLayoutItem(template, 'new', 'unbekannt', 0), /zone/i);
  assert.throws(() => moveTabletLayoutItem(template, 'new', 'view', 1.5), /position/i);
});

test('validation removes unknown keys, deduplicates and appends missing keys to their default zone', () => {
  const broken = {
    version: 1,
    zones: {
      header: ['new', 'gibt-es-nicht', 'new'],
      toolbar: ['undo', 'undo'],
      controls: [],
      view: [],
    },
    hidden: ['gibt-es-nicht', 'undo', 'new', 'new'],
    grid: {'gibt-es-nicht': [1, 2], new: [300, -1]},
    swapSides: true,
    leftWidth: null,
    rightWidth: 300,
    gripSize: 20,
  };
  const snapshot = JSON.stringify(broken);
  const layout = validateTabletLayout(broken);
  assert.equal(JSON.stringify(broken), snapshot);
  assert.deepEqual(layout.zones.header, expected.header);
  assert.deepEqual(layout.zones.toolbar, ['undo', ...expected.toolbar.filter(key => key !== 'undo')]);
  assert.deepEqual(layout.zones.controls, expected.controls);
  assert.deepEqual(layout.zones.view, expected.view);
  assert.deepEqual(layout.hidden, ['new']);
  assert.deepEqual(layout.grid, {new: [255, 0]});
  assert.deepEqual(keysOf(layout).sort(), [...allKeys].sort());
  assert.equal(new Set(keysOf(layout)).size, allKeys.length);

  const bare = validateTabletLayout({version: 1});
  assert.deepEqual(bare, defaultTabletLayout());
});

test('invalid layout types are rejected instead of repaired silently', () => {
  const layout = defaultTabletLayout();
  for (const value of [
    null, [], 'layout', 42,
    {...layout, version: 2},
    {...layout, version: '1'},
    {...layout, zones: {header: 'new'}},
    {...layout, zones: {header: ['new', 7]}},
    {...layout, hidden: {}},
    {...layout, hidden: ['new', 7]},
    {...layout, grid: []},
    {...layout, grid: {new: [1]}},
    {...layout, grid: {new: ['1', 2]}},
    {...layout, leftWidth: '200'},
    {...layout, rightWidth: Infinity},
    {...layout, gripSize: null},
    {...layout, swapSides: 1},
  ]) {
    assert.throws(() => validateTabletLayout(value));
  }
});

test('widths, grip size and grid positions stay within their limits', () => {
  const layout = validateTabletLayout({
    ...defaultTabletLayout(),
    leftWidth: 100,
    rightWidth: 500,
    gripSize: 5,
    grid: {new: [-3, 300], open: [2.6, 7.2]},
  });
  assert.equal(layout.leftWidth, 140);
  assert.equal(layout.rightWidth, 420);
  assert.equal(layout.gripSize, 12);
  assert.deepEqual(layout.grid, {new: [0, 255], open: [3, 7]});

  const wide = validateTabletLayout({...defaultTabletLayout(), leftWidth: 420, rightWidth: 140, gripSize: 32});
  assert.equal(wide.leftWidth, 420);
  assert.equal(wide.rightWidth, 140);
  assert.equal(wide.gripSize, 32);

  assert.equal(validateTabletLayout({...defaultTabletLayout(), gripSize: 90}).gripSize, 32);
  assert.equal(validateTabletLayout({...defaultTabletLayout(), grid: {new: [255, 0]}}).grid.new[0], 255);
});

test('locked keys can never be hidden, not even through an import', () => {
  for (const key of ['settings-open', 'save', 'undo']) {
    assert.throws(() => setTabletLayoutHidden(defaultTabletLayout(), key, true), /ausblenden/);
  }
  const base = defaultTabletLayout();
  const hidden = setTabletLayoutHidden(base, 'copy', true);
  assert.deepEqual(hidden.hidden, ['copy']);
  assert.deepEqual(base.hidden, []);
  assert.deepEqual(setTabletLayoutHidden(hidden, 'copy', false).hidden, []);
  assert.throws(() => setTabletLayoutHidden(base, 'gibt-es-nicht', true), /Werkzeug/);

  const imported = {...defaultTabletLayout(), hidden: ['settings-open', 'save', 'undo', 'new', 'new']};
  assert.deepEqual(validateTabletLayout(imported).hidden, ['new']);

  const store = createTabletLayoutStore(memoryStorage());
  store.importText(JSON.stringify(imported));
  assert.deepEqual(store.current().hidden, ['new']);
});

test('broken layout JSON in storage yields the default layout', () => {
  for (const text of [
    '{', 'null', '[]', '42', '"layout"',
    JSON.stringify({version: 2}),
    JSON.stringify({version: 1, zones: {header: 'new'}}),
    JSON.stringify({version: 1, hidden: {}}),
  ]) {
    const store = createTabletLayoutStore(memoryStorage({[TABLET_LAYOUT_KEY]: text}));
    assert.deepEqual(store.current(), defaultTabletLayout());
  }
  const empty = createTabletLayoutStore(memoryStorage());
  assert.deepEqual(empty.current(), defaultTabletLayout());
});

test('a failing setItem reaches the caller and keeps the previous layout', () => {
  const previous = {...defaultTabletLayout(), gripSize: 24};
  const storage = memoryStorage({[TABLET_LAYOUT_KEY]: JSON.stringify(previous)});
  const store = createTabletLayoutStore(storage);
  assert.deepEqual(store.current(), previous);

  storage.setItem = () => {
    throw new Error('Speicher ist voll.');
  };
  const changed = moveTabletLayoutItem(previous, 'new', 'view', 0);
  assert.throws(() => store.set(changed), /Speicher ist voll\./);
  assert.deepEqual(store.current(), previous);
  assert.throws(() => store.reset(), /Speicher ist voll\./);
  assert.deepEqual(store.current(), previous);
  assert.throws(() => store.saveAs('Test'), /Speicher ist voll\./);
});

test('named layouts reject empty names and a 21st layout', () => {
  const store = createTabletLayoutStore(memoryStorage());
  assert.throws(() => store.saveAs(''), /Namen/i);
  assert.throws(() => store.saveAs('   '), /Namen/i);
  assert.throws(() => store.saveAs(7), /Namen/i);
  assert.throws(() => store.saveAs('x'.repeat(61)), /60/);
  assert.equal(store.saveAs('x'.repeat(60)), 'x'.repeat(60));
  assert.equal(store.list().length, 1);
  store.remove('x'.repeat(60));
  assert.deepEqual(store.list(), []);

  for (let index = 1; index <= 20; index++) store.saveAs(`Layout ${index}`);
  assert.equal(store.list().length, 20);
  assert.throws(() => store.saveAs('Layout 21'), /20/);
  assert.equal(store.list().length, 20);

  assert.equal(store.saveAs('Layout 1'), 'Layout 1');
  assert.equal(store.list().length, 20);
});

test('saveAs and load round-trip a named layout without changing the current one unexpectedly', () => {
  const store = createTabletLayoutStore(memoryStorage());
  const custom = moveTabletLayoutItem(defaultTabletLayout(), 'fit', 'header', 0);
  store.set(custom);
  store.saveAs('Eigen');
  const standard = defaultTabletLayout();
  store.set(standard);
  assert.deepEqual(store.current(), standard);
  assert.deepEqual(store.load('Eigen'), store.current());
  assert.equal(store.current().zones.header[0], 'fit');
  assert.throws(() => store.load('Fehlt'), /nicht gefunden/);
  store.remove('Eigen');
  assert.deepEqual(store.list(), []);
});

test('export and import round-trip the same layout', () => {
  let custom = moveTabletLayoutItem(defaultTabletLayout(), 'fit', 'header', 0);
  custom = setTabletLayoutHidden(custom, 'copy', true);
  custom = {
    ...custom,
    grid: {new: [2, 5], undo: [0, 255]},
    swapSides: true,
    leftWidth: 200,
    rightWidth: 320,
    gripSize: 24,
  };
  const source = createTabletLayoutStore(memoryStorage());
  source.set(custom);
  const text = source.exportText();
  assert.equal(typeof text, 'string');

  const target = createTabletLayoutStore(memoryStorage());
  const imported = target.importText(text);
  assert.deepEqual(imported, source.current());
  assert.deepEqual(target.current(), source.current());
});

test('import rejects invalid JSON and anything above 64 KiB', () => {
  const store = createTabletLayoutStore(memoryStorage());
  assert.throws(() => store.importText('{'), /JSON/);
  assert.throws(() => store.importText(''), /JSON/);
  assert.throws(() => store.importText('x'.repeat(64 * 1024 + 1)), /64 KiB/);
  assert.throws(() => store.importText(null), /Text/);
});

test('import measures the limit in UTF-8 bytes and accepts exactly 64 KiB', () => {
  const store = createTabletLayoutStore(memoryStorage());
  const text = store.exportText();
  const limit = 64 * 1024;
  const padded = text + ' '.repeat(limit - new TextEncoder().encode(text).length);
  assert.equal(new TextEncoder().encode(padded).length, limit);
  assert.deepEqual(store.importText(padded), store.current());
  assert.throws(() => store.importText(padded + ' '), /64 KiB/);
  assert.throws(() => store.importText('ü'.repeat(Math.ceil(limit / 2) + 1)), /64 KiB/);
});

test('a failing setItem reaches the caller for import, load and remove too', () => {
  const previous = {...defaultTabletLayout(), gripSize: 26};
  const storage = memoryStorage({[TABLET_LAYOUT_KEY]: JSON.stringify(previous)});
  const store = createTabletLayoutStore(storage);
  store.saveAs('Sicher');
  storage.setItem = () => {
    throw new Error('Speicher ist voll.');
  };

  const imported = JSON.stringify({...previous, gripSize: 30});
  assert.throws(() => store.importText(imported), /Speicher ist voll\./);
  assert.deepEqual(store.current(), previous);
  assert.throws(() => store.load('Sicher'), /Speicher ist voll\./);
  assert.deepEqual(store.current(), previous);
  assert.throws(() => store.remove('Sicher'), /Speicher ist voll\./);
  assert.deepEqual(store.list(), ['Sicher']);
  assert.deepEqual(store.current(), previous);
});

test('current returns a fresh copy instead of exposing stored arrays', () => {
  const store = createTabletLayoutStore(memoryStorage());
  const first = store.current();
  first.zones.header.push('move');
  first.hidden.push('copy');
  first.grid.new = [1, 2];
  assert.deepEqual(store.current(), defaultTabletLayout());
});

test('moving keeps hidden entries and grid positions unchanged', () => {
  const layout = validateTabletLayout({
    ...defaultTabletLayout(),
    hidden: ['copy'],
    grid: {new: [1, 2]},
  });
  const moved = moveTabletLayoutItem(layout, 'fit', 'header', 0);
  assert.deepEqual(moved.hidden, ['copy']);
  assert.deepEqual(moved.grid, {new: [1, 2]});
  assert.deepEqual(layout.hidden, ['copy']);
  assert.deepEqual(layout.grid, {new: [1, 2]});
});
