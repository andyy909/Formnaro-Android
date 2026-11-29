import assert from 'node:assert/strict';
import test from 'node:test';
import {connectTabletSketchInput} from '../src/tablet-sketch-input.js';
import {connectPhotoPicking, createPhotoPointPicker} from '../src/tablet-sketch-photo-picking.js';

function pointer(pointerId, clientX, clientY, extra = {}) {
  return {pointerId, clientX, clientY, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, ...extra};
}

class FakeBoard {
  constructor() {
    this.dataset = {};
    this.namespaceURI = 'http://www.w3.org/2000/svg';
    this.listeners = new Map();
    this.captured = [];
  }

  addEventListener(type, listener, options = {}) {
    const capture = typeof options === 'boolean' ? options : !!options.capture;
    const entry = {listener, capture};
    const list = this.listeners.get(type) ?? [];
    list.push(entry);
    this.listeners.set(type, list);
    const signal = typeof options === 'object' ? options.signal : undefined;
    signal?.addEventListener('abort', () => {
      const index = list.indexOf(entry);
      if (index >= 0) list.splice(index, 1);
    });
  }

  setPointerCapture(pointerId) { this.captured.push(pointerId); }
  querySelector() { return null; }
  append() {}
  focus() {}
  closest() { return null; }

  emit(type, init) {
    const event = new Event(type, {cancelable: true});
    Object.assign(event, init);
    let immediate = false;
    const stop = event.stopImmediatePropagation.bind(event);
    event.stopImmediatePropagation = () => { immediate = true; stop(); };
    for (const entry of [...(this.listeners.get(type) ?? [])].filter(entry => entry.capture)) {
      entry.listener(event);
      if (immediate) return event;
    }
    const handler = this['on' + type];
    if (!immediate && typeof handler === 'function') handler(event);
    return event;
  }
}

test('the photo picker accepts a still tap and rejects movement or a second finger', () => {
  const picker = createPhotoPointPicker({tapTolerance: 4});
  assert.equal(picker.start(pointer(1, 10, 10)), true);
  assert.deepEqual(picker.finish(pointer(1, 13, 12)), {clientX: 13, clientY: 12});

  assert.equal(picker.start(pointer(2, 10, 10)), true);
  assert.equal(picker.finish(pointer(2, 30, 10)), null);

  assert.equal(picker.start(pointer(3, 10, 10)), true);
  assert.equal(picker.start(pointer(4, 80, 10, {isPrimary: false})), false);
  assert.equal(picker.finish(pointer(3, 10, 10)), null);
  assert.equal(picker.finish(pointer(4, 80, 10)), null);
});

test('calibration lets two fingers pinch and pan without a photo point or editor stroke', () => {
  const previous = {window: globalThis.window, ResizeObserver: globalThis.ResizeObserver};
  globalThis.window = new EventTarget();
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  try {
    const board = new FakeBoard();
    const picked = [];
    const pan = [];
    const zoom = [];
    let strokes = 0;
    let draws = 0;
    board.onpointerdown = () => { strokes++; };
    board.onpointermove = () => {};
    board.onpointerup = () => {};
    board.onpointercancel = () => {};
    board.dataset.photoCalibrating = 'true';
    const picking = connectPhotoPicking({
      board, active: () => true, tap: point => picked.push(point), tapTolerance: 4,
    });
    const dispose = connectTabletSketchInput({
      board,
      point: event => [event.clientX, event.clientY],
      camera: {pan: (x, y) => pan.push([x, y]), zoom: (factor, centre) => zoom.push([factor, centre])},
      draw: () => { draws++; },
      snap: point => point,
      toolControl: undefined,
      acceptPenShape: () => true,
      undo: undefined,
      fingerDrawing: () => true,
      gestureSettings: () => ({pan: true, zoom: true}),
    });

    board.emit('pointerdown', pointer(1, 100, 100));
    board.emit('pointerdown', pointer(2, 200, 100, {isPrimary: false}));
    board.emit('pointermove', pointer(1, 60, 100));
    board.emit('pointermove', pointer(2, 240, 100));
    assert.ok(pan.length > 0, 'pinch pans the sketch surface');
    assert.ok(zoom.length > 0, 'pinch zooms the sketch surface');
    assert.ok(draws > 0, 'the gesture redraws the sketch surface');

    board.emit('pointerup', pointer(1, 60, 100));
    board.emit('pointerup', pointer(2, 240, 100, {isPrimary: false, buttons: 0}));
    assert.deepEqual(picked, []);
    assert.equal(strokes, 0);

    board.emit('pointerdown', pointer(3, 300, 120));
    board.emit('pointerup', pointer(3, 300, 120, {buttons: 0}));
    assert.deepEqual(picked, [{clientX: 300, clientY: 120}]);
    assert.equal(strokes, 0);
    picking.dispose();

    delete board.dataset.photoCalibrating;
    board.emit('pointerdown', pointer(4, 50, 50));
    assert.equal(strokes, 1, 'finger drawing resumes after calibration');
    board.emit('pointerup', pointer(4, 50, 50, {buttons: 0}));

    dispose();
  } finally {
    globalThis.window = previous.window;
    globalThis.ResizeObserver = previous.ResizeObserver;
  }
});
