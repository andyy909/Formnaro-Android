import assert from 'node:assert/strict';
import test from 'node:test';
import { recognizeTabletSketchCircle } from '../src/tablet-sketch-circle.js';

function stroke(makePoint, start = 0.7, sweep = 2 * Math.PI, steps = 80) {
    return Array.from({ length: steps + 1 }, (_, index) => makePoint(start + sweep * index / steps));
}

const circlePoint = angle => [100 + 40 * Math.cos(angle), 70 + 40 * Math.sin(angle)];

test('fits a near-closed noisy circle in either direction despite repeated points', () => {
    for (const direction of [-1, 1]) {
        const points = stroke(angle => {
            const radius = 40 + Math.sin(7 * angle) + 0.55 * Math.cos(17 * angle);
            return [100 + radius * Math.cos(angle), 70 + radius * Math.sin(angle)];
        }, 2.8, direction * 6.02);
        points.splice(20, 0, points[20], points[20], points[20]);

        const result = recognizeTabletSketchCircle(points);
        assert.ok(result);
        assert.ok(Math.hypot(result.center[0] - 100, result.center[1] - 70) < 1);
        assert.ok(Math.abs(result.radius - 40) < 1);
    }
});

test('rejects arcs, ellipses and rounded squares', () => {
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint, 0.7, Math.PI)), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint, 0.7, 5.7)), null);

    assert.equal(recognizeTabletSketchCircle(stroke(angle => [
        55 * Math.cos(angle),
        39 * Math.sin(angle),
    ])), null);

    assert.equal(recognizeTabletSketchCircle(stroke(angle => {
        const x = Math.cos(angle);
        const y = Math.sin(angle);
        const radius = 40 / (Math.abs(x) ** 4 + Math.abs(y) ** 4) ** 0.25;
        return [radius * x, radius * y];
    })), null);
});

test('rejects closure by a chord, backtracking and multiple laps', () => {
    const incomplete = stroke(circlePoint, 0.7, 5.2);
    assert.equal(recognizeTabletSketchCircle([...incomplete, incomplete[0]]), null);

    const points = stroke(circlePoint);
    const reversal = points.slice(11, 21).reverse();
    assert.equal(recognizeTabletSketchCircle([...points.slice(0, 21), ...reversal, ...points.slice(12)]), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint, 0.7, 4 * Math.PI)), null);
});

test('rejects tiny strokes, insufficient samples and invalid coordinates', () => {
    assert.equal(recognizeTabletSketchCircle(stroke(angle => [5 * Math.cos(angle), 5 * Math.sin(angle)])), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint, 0, 2 * Math.PI, 5)), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint).with(12, [100, NaN])), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint).with(12, ['100', 70])), null);
    assert.equal(recognizeTabletSketchCircle(stroke(circlePoint).with(12, null)), null);
});

test('rejects a closed near-round polygon with long straight sections', () => {
    const octagon = stroke(circlePoint, 0.7, 2 * Math.PI, 8);
    assert.equal(recognizeTabletSketchCircle(octagon), null);

    const bevelled = [];
    for (let index = 0; index < 8; index += 1) {
        const [x, y] = octagon[index];
        for (const adjacent of [(index + 7) % 8, index + 1]) {
            const [nextX, nextY] = octagon[adjacent];
            bevelled.push([x + 0.09 * (nextX - x), y + 0.09 * (nextY - y)]);
        }
    }
    assert.equal(recognizeTabletSketchCircle([...bevelled, bevelled[0]]), null);
});

test('fits a small wobbly circle with a slight closure gap and a small reverse correction', () => {
    const points = stroke(angle => {
        const radius = 22 + 2.6 * Math.sin(3 * angle) + 1.4 * Math.cos(7 * angle);
        return [70 + radius * Math.cos(angle), 40 + radius * Math.sin(angle)];
    }, 0.1, 5.93, 96);
    points.splice(68, 0, points[68], points[67], points[66]);
    const result = recognizeTabletSketchCircle(points);
    assert.ok(result);
    assert.ok(Math.hypot(result.center[0] - 70, result.center[1] - 40) < 2);
    assert.ok(Math.abs(result.radius - 22) < 2);
});
