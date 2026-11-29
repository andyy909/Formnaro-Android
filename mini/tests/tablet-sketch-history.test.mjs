import assert from 'node:assert/strict';
import test from 'node:test';
import {createSketchHistory} from '../../src/sketch-interaction.js';
import {listTabletFaceSketches, storeTabletFaceSketch} from '../src/tablet-face-sketch-drafts.js';
import {
  emptyTabletSketch, readTabletSketchDraft, TABLET_PC_SKETCH_DRAFT_KEY, TABLET_SKETCH_DRAFT_KEY, writeTabletSketchDraft,
} from '../src/tablet-sketch-drafts.js';

function arcSketch(shift = 0) {
  return {
    ...emptyTabletSketch(),
    elements: [{
      id: 'arc-1', type: 'arc', start: [shift, 0], through: [shift + 10, 8],
      end: [shift + 20, 0], construction: false,
    }],
  };
}

test('a legacy saved arc can be undone to an empty profile without losing the arc', () => {
  const arc = arcSketch();
  const baseline = emptyTabletSketch(arc);
  const history = createSketchHistory(arc, {baseline});

  assert.deepEqual(history.state(), {undo: 1, redo: 0});
  assert.deepEqual(history.undo(), baseline);
  assert.deepEqual(history.redo(), arc);
});

test('writing and reopening an empty draft preserves redo', () => {
  const arc = arcSketch();
  const baseline = emptyTabletSketch(arc);
  const history = createSketchHistory(baseline, {baseline});
  history.record(arc);
  const sketch = history.undo();
  const storage = new Map();

  writeTabletSketchDraft(TABLET_SKETCH_DRAFT_KEY, {sketch, history: history.checkpoint(sketch)}, {
    setItem: (key, value) => storage.set(key, value),
  });
  const saved = JSON.parse(storage.get(TABLET_SKETCH_DRAFT_KEY));
  const reopened = createSketchHistory(saved.sketch, {checkpoint: saved.history, baseline});

  assert.deepEqual(saved.sketch, baseline);
  assert.deepEqual(reopened.state(), {undo: 0, redo: 1});
  assert.deepEqual(reopened.redo(), arc);
});

test('a new edit made after undo discards the old redo branch', () => {
  const baseline = emptyTabletSketch();
  const history = createSketchHistory(baseline, {baseline});
  history.record(arcSketch());
  history.record(arcSketch(5));
  history.undo();
  const replacement = arcSketch(9);
  history.record(replacement);

  assert.deepEqual(history.checkpoint(replacement), {past: [baseline, arcSketch()], future: []});
  assert.deepEqual(history.redo(), replacement);
});

test('the bounded history retains the empty first state after older edits are evicted', () => {
  const baseline = emptyTabletSketch();
  const options = {baseline, limit: 4};
  const history = createSketchHistory(baseline, options);
  for (let shift = 1; shift <= 8; shift++) history.record(arcSketch(shift));

  const current = arcSketch(8);
  const checkpoint = JSON.parse(JSON.stringify(history.checkpoint(current)));
  const reopened = createSketchHistory(current, {...options, checkpoint});
  assert.deepEqual(reopened.state(), {undo: 3, redo: 0});
  assert.deepEqual(reopened.undo(), arcSketch(7));
  assert.deepEqual(reopened.undo(), arcSketch(6));
  assert.deepEqual(reopened.undo(), baseline);
  assert.equal(reopened.state().undo, 0);
});

test('a full storage quota falls back to saving current geometry and PC metadata', () => {
  const sketch = arcSketch();
  const draft = {
    sketch, frame: {origin: [0, 0, 5]}, receipt: {deliveryId: 'delivery-1', sketch},
    photoDraftId: 'photo-1',
  };
  const writes = [];
  const storage = {setItem(key, value) {
    assert.equal(key, TABLET_PC_SKETCH_DRAFT_KEY);
    const parsed = JSON.parse(value);
    writes.push(parsed);
    if (parsed.history) throw new DOMException('Storage full', 'QuotaExceededError');
  }};

  writeTabletSketchDraft(TABLET_PC_SKETCH_DRAFT_KEY, {
    ...draft, history: {past: [emptyTabletSketch(sketch)], future: []},
  }, storage);

  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0].history.past, [emptyTabletSketch(sketch)]);
  assert.deepEqual(writes[1], draft);
});

test('repeated PC delivery preserves edits, holes and unrelated tablet drafts', () => {
  const entries = new Map();
  const storage = {
    get length() { return entries.size; },
    key: index => [...entries.keys()][index],
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
  const original = arcSketch();
  writeTabletSketchDraft(TABLET_SKETCH_DRAFT_KEY, {sketch: original}, storage);
  const contour = {
    ...emptyTabletSketch(),
    elements: [
      {id: 'rim', type: 'circle', center: [0, 0], diameter: 20},
      {id: 'bore', type: 'circle', center: [0, 0], diameter: 3},
    ],
    loops: [
      {id: 'outside', role: 'outer', elements: ['rim']},
      {id: 'hole', role: 'hole', elements: ['bore']},
    ],
  };
  const delivery = {id: '10000000-0000-4000-8000-000000000001', name: 'Flansch', sketch: contour};
  const {key, added} = storeTabletFaceSketch(delivery, storage);
  assert.equal(added, true);
  const draft = readTabletSketchDraft(key, storage);
  assert.deepEqual(draft.sketch.loops.map(loop => loop.role), ['outer', 'hole']);
  draft.sketch.elements[1].diameter = '4';
  writeTabletSketchDraft(key, draft, storage);
  assert.deepEqual(storeTabletFaceSketch(delivery, storage), {key, added: false});
  assert.equal(readTabletSketchDraft(key, storage).sketch.elements[1].diameter, '4');
  assert.deepEqual(readTabletSketchDraft(TABLET_SKETCH_DRAFT_KEY, storage).sketch, original);
  assert.deepEqual(listTabletFaceSketches(storage).map(item => item.name), ['Flansch']);
});
