import assert from 'node:assert/strict';
import test from 'node:test';
import {createMultiFingerTapDetector} from '../src/tablet-sketch-tap-undo.js';

function tap(detector, events) {
  // events: [{op: 'down'|'move'|'up'|'cancel', id, pointerType, x, y, time}]
  const results = [];
  for (const event of events) {
    if (event.op === 'down') results.push(detector.down(event));
    else if (event.op === 'move') results.push(detector.move(event));
    else if (event.op === 'up') results.push(detector.up(event));
    else if (event.op === 'cancel') results.push(detector.cancel());
  }
  return results;
}

test('zwei kurze Touch-Finger lösen "undo" aus', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 105, y: 102, time: 1005},
      {op: 'move', id: 1, x: 103, y: 101, time: 1010},
      {op: 'up', id: 1, time: 1020},
      {op: 'up', id: 2, time: 1025},
    ]).pop(),
    'undo'
  );
});

test('drei kurze Touch-Finger lösen "redo" aus', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 110, y: 100, time: 1003},
      {op: 'down', id: 3, pointerType: 'touch', x: 100, y: 110, time: 1007},
      {op: 'up', id: 3, time: 1015},
      {op: 'up', id: 2, time: 1018},
      {op: 'up', id: 1, time: 1022},
    ]).pop(),
    'redo'
  );
});

test('ein einzelner Finger wird ignoriert', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'up', id: 1, time: 1050},
    ]).pop(),
    null
  );
});

test('ein zweiter einzelner Tipp nach einem ersten löst nicht aus', () => {
  const detector = createMultiFingerTapDetector();
  const results = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
    {op: 'up', id: 1, time: 1030},
    {op: 'down', id: 2, pointerType: 'touch', x: 200, y: 200, time: 1100},
    {op: 'up', id: 2, time: 1140},
  ]);
  assert.equal(results[1], null);
  assert.equal(results[3], null);
});

test('kleine Bewegungen innerhalb der Grenze sind erlaubt', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1005},
      {op: 'move', id: 1, x: 108, y: 106, time: 1010},
      {op: 'move', id: 2, x: 112, y: 104, time: 1012},
      {op: 'up', id: 2, time: 1020},
      {op: 'up', id: 1, time: 1025},
    ]).pop(),
    'undo'
  );
});

test('Bewegung über maxMovePx verwirft die Geste (Pinch/Pan)', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1003},
      {op: 'move', id: 1, x: 100, y: 120, time: 1008},
      {op: 'up', id: 1, time: 1015},
      {op: 'up', id: 2, time: 1020},
    ]).pop(),
    null
  );
});

test('Bewegung genau bei maxMovePx löst noch aus', () => {
  const detector = createMultiFingerTapDetector({ maxMovePx: 12 });
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 100, y: 100, time: 1002},
      {op: 'move', id: 1, x: 112, y: 100, time: 1006},
      {op: 'up', id: 1, time: 1012},
      {op: 'up', id: 2, time: 1018},
    ]).pop(),
    'undo'
  );
});

test('langer Halt über maxDurationMs verwirft die Geste', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 105, y: 100, time: 1004},
      {op: 'up', id: 1, time: 1270},
      {op: 'up', id: 2, time: 1275},
    ]).pop(),
    null
  );
});

test('Dauer genau bei maxDurationMs löst noch aus', () => {
  const detector = createMultiFingerTapDetector({ maxDurationMs: 260 });
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 100, y: 100, time: 1010},
      {op: 'up', id: 2, time: 1250},
      {op: 'up', id: 1, time: 1260},
    ]).pop(),
    'undo'
  );
});

test('vier gleichzeitige Finger (Handauflage) werden verworfen', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1002},
      {op: 'down', id: 3, pointerType: 'touch', x: 100, y: 120, time: 1004},
      {op: 'down', id: 4, pointerType: 'touch', x: 120, y: 120, time: 1006},
      {op: 'up', id: 4, time: 1012},
      {op: 'up', id: 3, time: 1016},
      {op: 'up', id: 2, time: 1020},
      {op: 'up', id: 1, time: 1024},
    ]).pop(),
    null
  );
});

test('ein vierter Finger nach bereits drei aktiven Fingern verwirft die Geste', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1002},
      {op: 'down', id: 3, pointerType: 'touch', x: 100, y: 120, time: 1004},
      {op: 'down', id: 4, pointerType: 'touch', x: 120, y: 120, time: 1006},
      {op: 'up', id: 3, time: 1010},
      {op: 'up', id: 2, time: 1014},
      {op: 'up', id: 1, time: 1018},
      {op: 'up', id: 4, time: 1022},
    ]).pop(),
    null
  );
});

test('Stiftkontakt bricht die laufende Geste ab', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1003},
      {op: 'down', id: 9, pointerType: 'pen', x: 150, y: 150, time: 1006},
      {op: 'up', id: 9, time: 1010},
      {op: 'up', id: 1, time: 1014},
      {op: 'up', id: 2, time: 1018},
    ]).pop(),
    null
  );
});

test('ein isolierter Stift-Tipp löst nichts aus', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 9, pointerType: 'pen', x: 150, y: 150, time: 1000},
      {op: 'up', id: 9, time: 1020},
    ]).pop(),
    null
  );
});

test('ein Mauskontakt bricht die laufende Geste ab', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1003},
      {op: 'down', id: 9, pointerType: 'mouse', x: 150, y: 150, time: 1006},
      {op: 'up', id: 9, time: 1010},
      {op: 'up', id: 1, time: 1014},
      {op: 'up', id: 2, time: 1018},
    ]).pop(),
    null
  );
});

test('cancel() invalidiert die Geste, nachfolgende ups liefern null', () => {
  const detector = createMultiFingerTapDetector();
  const results = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
    {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1002},
    {op: 'cancel'},
    {op: 'up', id: 1, time: 1010},
    {op: 'up', id: 2, time: 1014},
  ]);
  assert.equal(results[2], null);
  assert.equal(results[3], null);
  assert.equal(results[4], null);
});

test('sauberes Zurücksetzen: nächster Tipp nach gültigem Undo funktioniert erneut', () => {
  const detector = createMultiFingerTapDetector();
  const first = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
    {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1002},
    {op: 'up', id: 1, time: 1010},
    {op: 'up', id: 2, time: 1014},
  ]);
  const second = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 300, y: 300, time: 2000},
    {op: 'down', id: 2, pointerType: 'touch', x: 320, y: 300, time: 2002},
    {op: 'up', id: 2, time: 2010},
    {op: 'up', id: 1, time: 2014},
  ]);
  assert.equal(first.pop(), 'undo');
  assert.equal(second.pop(), 'undo');
});

test('sauberes Zurücksetzen: nächster Tipp nach verworfener Geste funktioniert erneut', () => {
  const detector = createMultiFingerTapDetector();
  const first = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
    {op: 'down', id: 2, pointerType: 'touch', x: 120, y: 100, time: 1002},
    {op: 'move', id: 1, x: 100, y: 200, time: 1008},
    {op: 'up', id: 1, time: 1015},
    {op: 'up', id: 2, time: 1020},
  ]);
  const second = tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 300, y: 300, time: 2000},
    {op: 'down', id: 2, pointerType: 'touch', x: 320, y: 300, time: 2002},
    {op: 'up', id: 1, time: 2010},
    {op: 'up', id: 2, time: 2014},
  ]);
  assert.equal(first.pop(), null);
  assert.equal(second.pop(), 'undo');
});

test('sauberes Zurücksetzen nach cancel() erlaubt einen neuen Undo-Tipp', () => {
  const detector = createMultiFingerTapDetector();
  tap(detector, [
    {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
    {op: 'cancel'},
    {op: 'up', id: 1, time: 1010},
  ]);
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 400, y: 400, time: 2000},
      {op: 'down', id: 2, pointerType: 'touch', x: 420, y: 400, time: 2002},
      {op: 'up', id: 2, time: 2010},
      {op: 'up', id: 1, time: 2014},
    ]).pop(),
    'undo'
  );
});

test('Standardwerte sind maxDurationMs = 260 und maxMovePx = 12', () => {
  const detector = createMultiFingerTapDetector();
  // 250 ms und 11 px bewegen sich noch innerhalb der Vorgaben.
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 100, y: 100, time: 1005},
      {op: 'move', id: 2, x: 106, y: 106, time: 1010},
      {op: 'up', id: 2, time: 1240},
      {op: 'up', id: 1, time: 1250},
    ]).pop(),
    'undo'
  );
});

test('261 ms überschreiten die Standard-Dauer und werden verworfen', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 100, y: 100, time: 1005},
      {op: 'up', id: 2, time: 1255},
      {op: 'up', id: 1, time: 1261},
    ]).pop(),
    null
  );
});

test('13 px überschreiten die Standard-Bewegung und werden verworfen', () => {
  const detector = createMultiFingerTapDetector();
  assert.equal(
    tap(detector, [
      {op: 'down', id: 1, pointerType: 'touch', x: 100, y: 100, time: 1000},
      {op: 'down', id: 2, pointerType: 'touch', x: 100, y: 100, time: 1005},
      {op: 'move', id: 2, x: 100, y: 113, time: 1010},
      {op: 'up', id: 1, time: 1020},
      {op: 'up', id: 2, time: 1025},
    ]).pop(),
    null
  );
});
