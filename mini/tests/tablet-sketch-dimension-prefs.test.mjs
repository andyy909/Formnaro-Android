import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STORAGE_KEYS,
  createSketchDimensionPrefs,
  filterSketchDimensionEntries,
} from '../src/tablet-sketch-dimension-prefs.js';

function recordingStorage() {
  const store = {};
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      store[key] = String(value);
    },
  };
}

function throwingStorage() {
  return {
    getItem() {
      throw new Error('localStorage blockiert');
    },
    setItem() {
      throw new Error('localStorage blockiert');
    },
  };
}

test('STORAGE_KEYS nutzt die bestehenden Schlüssel aus tablet-sketch-draw-dimensions.js', () => {
  assert.equal(STORAGE_KEYS.showDimensions, 'formnaro-tablet-sketch-show-dimensions');
  assert.equal(STORAGE_KEYS.showRadius, 'formnaro-tablet-sketch-show-radius');
});

test('Standardwerte ohne Speicher: showDimensions an, showRadius aus', () => {
  const prefs = createSketchDimensionPrefs(undefined);
  assert.equal(prefs.values.showDimensions, true);
  assert.equal(prefs.values.showRadius, false);
});

test('Persistenz: geschriebene Werte landen als 1/0 im Speicher', () => {
  const storage = recordingStorage();
  const prefs = createSketchDimensionPrefs(storage);
  prefs.set('showDimensions', false);
  prefs.set('showRadius', true);
  assert.equal(storage.getItem(STORAGE_KEYS.showDimensions), '0');
  assert.equal(storage.getItem(STORAGE_KEYS.showRadius), '1');
});

test('Lese vorhandene Speicherwerte beim Erstellen', () => {
  const storage = recordingStorage();
  storage.setItem(STORAGE_KEYS.showDimensions, '0');
  storage.setItem(STORAGE_KEYS.showRadius, '1');
  const prefs = createSketchDimensionPrefs(storage);
  assert.equal(prefs.values.showDimensions, false);
  assert.equal(prefs.values.showRadius, true);
});

test('fehlerhafter localStorage wirft nicht und nutzt Standardwerte', () => {
  const prefs = createSketchDimensionPrefs(throwingStorage());
  assert.equal(prefs.values.showDimensions, true);
  assert.equal(prefs.values.showRadius, false);
  assert.doesNotThrow(() => prefs.set('showDimensions', false));
  assert.doesNotThrow(() => prefs.set('showRadius', true));
  assert.equal(prefs.values.showDimensions, false);
  assert.equal(prefs.values.showRadius, true);
});

test('subscribe benachrichtigt Listener bei Änderungen mit aktuellen Werten', () => {
  const prefs = createSketchDimensionPrefs();
  const calls = [];
  const unsubscribe = prefs.subscribe((values) => calls.push({ ...values }));

  prefs.set('showRadius', true);
  assert.deepEqual(calls, [{ showDimensions: true, showRadius: true }]);

  prefs.set('showDimensions', false);
  assert.deepEqual(calls, [
    { showDimensions: true, showRadius: true },
    { showDimensions: false, showRadius: true },
  ]);

  unsubscribe();
  prefs.set('showRadius', false);
  assert.equal(calls.length, 2, 'nach Unsubscribe erfolgt keine Benachrichtigung mehr');
});

test('mehrere Listener werden alle benachrichtigt, ein werfender Listener bricht nicht ab', () => {
  const prefs = createSketchDimensionPrefs();
  const callsA = [];
  const callsB = [];
  prefs.subscribe((values) => callsA.push(values.showRadius));
  prefs.subscribe(() => {
    throw new Error('listener kaputt');
  });
  prefs.subscribe((values) => callsB.push(values.showRadius));

  prefs.set('showRadius', true);
  assert.deepEqual(callsA, [true]);
  assert.deepEqual(callsB, [true]);
});

test('filterSketchDimensionEntries liefert {} ohne prefs/showDimensions/valuesObj', () => {
  const values = { x: 10, y: 20, length: 30, diameter: 40, dx: 1, dy: 2, radius: 5 };
  assert.deepEqual(filterSketchDimensionEntries(values, undefined), {});
  assert.deepEqual(filterSketchDimensionEntries(values, { showDimensions: false }), {});
  assert.deepEqual(filterSketchDimensionEntries(values, { showDimensions: false, showRadius: true }), {});
  assert.deepEqual(filterSketchDimensionEntries(null, { showDimensions: true }), {});
  assert.deepEqual(filterSketchDimensionEntries(undefined, { showDimensions: true }), {});
});

test('filterSketchDimensionEntries entfernt radius bei showRadius false, behält übrigen', () => {
  const prefs = { showDimensions: true, showRadius: false };
  const values = { x: 10, y: 20, length: 30, diameter: 40, dx: 1, dy: 2, radius: 5 };
  assert.deepEqual(filterSketchDimensionEntries(values, prefs), {
    x: 10,
    y: 20,
    length: 30,
    diameter: 40,
    dx: 1,
    dy: 2,
  });
});

test('filterSketchDimensionEntries behält radius bei showRadius true', () => {
  const prefs = { showDimensions: true, showRadius: true };
  const values = { x: 10, radius: 5, length: 30 };
  assert.deepEqual(filterSketchDimensionEntries(values, prefs), {
    x: 10,
    radius: 5,
    length: 30,
  });
});
