import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINGER_CROSSHAIR_HOLD_MS, FINGER_CROSSHAIR_OFFSET_PX, FINGER_CROSSHAIR_TOLERANCE_PX,
  createFingerCrosshair, fingerCrosshairShift,
} from '../src/tablet-sketch-crosshair.js';
import {connectTabletSketchInput} from '../src/tablet-sketch-input.js';

function fakeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimer(callback, delay) {
      const id = nextId++;
      timers.set(id, {callback, due: time + delay});
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.due > time) continue;
        timers.delete(id);
        timer.callback();
      }
    },
    pending: () => timers.size,
  };
}

function fixture() {
  const clock = fakeClock();
  let changes = 0;
  const crosshair = createFingerCrosshair({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onChange: () => { changes++; },
  });
  return {clock, crosshair, changes: () => changes};
}

test('finger crosshair activates exactly after the hold time', () => {
  const {clock, crosshair} = fixture();
  crosshair.down(120, 240);
  assert.deepEqual(crosshair.state(), {active: false, finger: [120, 240], aim: [120, 184]});

  clock.advance(FINGER_CROSSHAIR_HOLD_MS - 1);
  assert.equal(crosshair.state().active, false);

  clock.advance(1);
  assert.equal(crosshair.state().active, true);
  assert.deepEqual(crosshair.state().aim, [120, 240 - FINGER_CROSSHAIR_OFFSET_PX]);
  assert.equal(clock.pending(), 0);
});

test('finger crosshair tolerates small wobble but a 9 px move before the hold prevents activation', () => {
  const {clock, crosshair} = fixture();
  crosshair.down(100, 300);
  crosshair.move(100 + FINGER_CROSSHAIR_TOLERANCE_PX, 300);
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  assert.equal(crosshair.state().active, true);

  crosshair.up();
  crosshair.down(40, 40);
  crosshair.move(40, 40 + FINGER_CROSSHAIR_TOLERANCE_PX + 1);
  assert.deepEqual(crosshair.state(), {active: false, finger: null, aim: null});
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  assert.equal(crosshair.state().active, false);
  assert.equal(clock.pending(), 0);
});

test('active crosshair follows the finger and keeps the aim inside the board', () => {
  const {clock, crosshair} = fixture();
  crosshair.down(80, 200);
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  crosshair.move(160, 260);
  assert.deepEqual(crosshair.state(), {
    active: true,
    finger: [160, 260],
    aim: [160, 260 - FINGER_CROSSHAIR_OFFSET_PX],
  });

  crosshair.move(160, 10);
  assert.deepEqual(crosshair.state().aim, [160, 0]);
});

test('finger shift stays identical to the displayed aim after activation near the top edge', () => {
  assert.deepEqual(fingerCrosshairShift([0, 30]), [0, -30]);
  assert.deepEqual(fingerCrosshairShift([0, 200]), [0, -FINGER_CROSSHAIR_OFFSET_PX]);
  assert.deepEqual(fingerCrosshairShift([0, 10]), [0, -10]);

  const {clock, crosshair} = fixture();
  crosshair.down(50, 30);
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  assert.deepEqual(crosshair.state().aim, [50, 0]);

  crosshair.move(50, 200);
  let state = crosshair.state();
  let [dx, dy] = fingerCrosshairShift(state.finger);
  assert.deepEqual([state.finger[0] + dx, state.finger[1] + dy], state.aim);
  assert.deepEqual(state.aim, [50, 200 - FINGER_CROSSHAIR_OFFSET_PX]);

  crosshair.move(50, 10);
  state = crosshair.state();
  [dx, dy] = fingerCrosshairShift(state.finger);
  assert.deepEqual([state.finger[0] + dx, state.finger[1] + dy], [50, 0]);
  assert.deepEqual(state.aim, [50, 0]);
});

test('up, cancel and a new down clear the timer without leaving a stale crosshair', () => {
  const {clock, crosshair} = fixture();
  crosshair.down(10, 10);
  assert.equal(clock.pending(), 1);
  crosshair.up();
  assert.equal(clock.pending(), 0);
  assert.deepEqual(crosshair.state(), {active: false, finger: null, aim: null});

  crosshair.down(20, 20);
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  assert.equal(crosshair.state().active, true);
  crosshair.cancel();
  assert.deepEqual(crosshair.state(), {active: false, finger: null, aim: null});
  assert.equal(clock.pending(), 0);

  crosshair.down(30, 30);
  assert.equal(clock.pending(), 1);
  crosshair.down(50, 60);
  assert.equal(clock.pending(), 1);
  clock.advance(FINGER_CROSSHAIR_HOLD_MS);
  assert.deepEqual(crosshair.state().finger, [50, 60]);
  assert.equal(crosshair.state().active, true);
  assert.equal(clock.pending(), 0);
});

class FakeSvgElement {
  constructor(namespaceURI, tagName) {
    this.namespaceURI = namespaceURI;
    this.tagName = tagName;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = new Map();
    this.textContent = '';
    this.points = {appendItem() {}};
    this.classList = {values: new Set(), add(...names) { for (const name of names) this.values.add(name); }};
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }
  before(node) {
    node.parentNode = this.parentNode;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  querySelector() {
    return null;
  }
  addEventListener() {}
  setPointerCapture() {}
  focus() {}
  contains(node) {
    return this === node || this.children.some(child => child.contains(node));
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300};
  }
  createSVGPoint() {
    return {x: 0, y: 0, matrixTransform() { return this; }};
  }
}

function boardEvent(pointerType, pointerId, clientX, clientY) {
  return {
    pointerType, pointerId, clientX, clientY,
    button: 0, buttons: 1, pressure: pointerType === 'pen' ? .5 : 0,
    isPrimary: true, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    preventDefault() {}, stopPropagation() {},
  };
}

test('a pen cancels the shifted finger stroke instead of leaving a bent half stroke', async () => {
  const previous = {
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    Option: globalThis.Option,
  };
  const board = new FakeSvgElement('http://www.w3.org/2000/svg', 'svg');
  const document = {
    createElementNS: (namespaceURI, tagName) => new FakeSvgElement(namespaceURI, tagName),
    createElement: tagName => new FakeSvgElement('http://www.w3.org/1999/xhtml', tagName),
    elementFromPoint: () => board,
  };
  board.ownerDocument = document;
  globalThis.document = document;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };

  const calls = {down: [], move: [], up: [], cancel: []};
  board.onpointerdown = event => calls.down.push(event);
  board.onpointermove = event => calls.move.push(event);
  board.onpointerup = event => calls.up.push(event);
  board.onpointercancel = event => calls.cancel.push(event);
  const toolControl = {value: 'draw', add() {}, addEventListener() {}};
  let dispose = () => {};
  try {
    dispose = connectTabletSketchInput({
      board,
      point: event => [event.clientX / 10, event.clientY / 10],
      camera: {pan() {}, zoom() {}},
      draw() {},
      snap: p => p,
      snapTarget: () => null,
      toolControl,
      fingerDrawing: () => true,
      gestureSettings: () => ({pan: true, zoom: true}),
    });

    board.onpointerdown(boardEvent('touch', 1, 100, 200));
    assert.equal(calls.down.length, 1);
    assert.equal(calls.cancel.length, 0);

    await new Promise(resolve => setTimeout(resolve, FINGER_CROSSHAIR_HOLD_MS + 30));
    assert.equal(calls.down.length, 2, 'the held finger restarts the stroke');
    assert.equal(calls.down[1].clientY, 200 - FINGER_CROSSHAIR_OFFSET_PX);
    assert.equal(calls.cancel.length, 1, 'the unshifted stroke was discarded');

    board.onpointerdown(boardEvent('pen', 2, 100, 200));
    assert.equal(calls.cancel.length, 2, 'the pen discards the shifted finger stroke');
    assert.equal(calls.down.length, 3, 'the pen starts its own stroke');
  } finally {
    dispose();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});
