const MIN_RADIUS = 12;
const SAMPLE_COUNT = 64;
const TURN = 2 * Math.PI;

// Even spacing prevents a slow section of the pen stroke from dominating the fit.
function resampleStroke(points) {
    const distances = [0];
    for (let index = 1; index < points.length; index += 1) {
        const [x, y] = points[index];
        const [previousX, previousY] = points[index - 1];
        distances.push(distances[index - 1] + Math.hypot(x - previousX, y - previousY));
    }

    const length = distances.at(-1);
    if (!Number.isFinite(length) || length < 5 * MIN_RADIUS) return [];

    const samples = [points[0]];
    let index = 1;
    for (let sample = 1; sample < SAMPLE_COUNT; sample += 1) {
        const distance = length * sample / SAMPLE_COUNT;
        while (distances[index] <= distance) index += 1;
        const [x, y] = points[index - 1];
        const [nextX, nextY] = points[index];
        const fraction = (distance - distances[index - 1]) / (distances[index] - distances[index - 1]);
        samples.push([x + fraction * (nextX - x), y + fraction * (nextY - y)]);
    }
    samples.push(points.at(-1));
    return samples;
}

// Subtract the centroid so the algebraic circle fit only needs a 2×2 solve.
function fitCircle(points) {
    let meanX = 0;
    let meanY = 0;
    for (const [x, y] of points) {
        meanX += x / points.length;
        meanY += y / points.length;
    }

    let xx = 0;
    let xy = 0;
    let yy = 0;
    let xs = 0;
    let ys = 0;
    for (const [pointX, pointY] of points) {
        const x = pointX - meanX;
        const y = pointY - meanY;
        const squared = x * x + y * y;
        xx += x * x;
        xy += x * y;
        yy += y * y;
        xs += x * squared / 2;
        ys += y * squared / 2;
    }

    const determinant = xx * yy - xy * xy;
    if (!Number.isFinite(determinant) || determinant <= 1e-6 * (xx + yy) ** 2) return null;

    const center = [
        meanX + (xs * yy - ys * xy) / determinant,
        meanY + (ys * xx - xs * xy) / determinant,
    ];
    const radius = points.reduce(
        (sum, [x, y]) => sum + Math.hypot(x - center[0], y - center[1]) / points.length,
        0,
    );
    return { center, radius };
}

function hasLongStraightSections(samples, radius) {
    let straight = 0;
    for (let index = 2; index < samples.length - 2; index += 1) {
        const [firstX, firstY] = samples[index - 2];
        const [lastX, lastY] = samples[index + 2];
        const dx = lastX - firstX;
        const dy = lastY - firstY;
        const tolerance = 0.002 * radius * Math.hypot(dx, dy);
        let fitsLine = true;
        for (let offset = -1; offset <= 1; offset += 1) {
            const [x, y] = samples[index + offset];
            if (Math.abs((x - firstX) * dy - (y - firstY) * dx) > tolerance) fitsLine = false;
        }
        if (fitsLine) straight += 1;
    }
    return straight >= 0.3 * (samples.length - 4);
}

function smoothSamples(samples) {
    return samples.map((point, index) => {
        if (index === 0 || index === samples.length - 1) return point;
        return point.map((value, axis) => (samples[index - 1][axis] + 2 * value + samples[index + 1][axis]) / 4);
    });
}

function hasRoundProportions(samples) {
    let shortest = Infinity;
    let longest = 0;
    for (let direction = 0; direction < 12; direction++) {
        const angle = direction * Math.PI / 12;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const projection = samples.map(([x, y]) => x * dx + y * dy);
        const width = Math.max(...projection) - Math.min(...projection);
        shortest = Math.min(shortest, width);
        longest = Math.max(longest, width);
    }
    return shortest >= 0.78 * longest;
}

function makesOneTurn(points, [centerX, centerY], radius, peakError) {
    let previousAngle = Math.atan2(points[0][1] - centerY, points[0][0] - centerX);
    let travel = 0;
    let minimum = 0;
    let maximum = 0;
    let reverseForward = 0;
    let reverseBackward = 0;
    for (const [x, y] of points) {
        if (Math.abs(Math.hypot(x - centerX, y - centerY) - radius) > 1.35 * peakError) return false;
        const angle = Math.atan2(y - centerY, x - centerX);
        let delta = angle - previousAngle;
        if (delta > Math.PI) delta -= TURN;
        if (delta < -Math.PI) delta += TURN;
        if (Math.abs(delta) > Math.PI / 3) return false;
        travel += delta;
        minimum = Math.min(minimum, travel);
        maximum = Math.max(maximum, travel);
        reverseForward = Math.max(reverseForward, maximum - travel);
        reverseBackward = Math.max(reverseBackward, travel - minimum);
        previousAngle = angle;
    }
    // Bound the largest reversal. Small tremors while holding the pen can oscillate many times.
    const reverse = travel >= 0 ? reverseForward : reverseBackward;
    return Math.abs(travel) >= TURN - 0.6 && Math.abs(travel) <= TURN + 0.55 && reverse <= 0.54;
}

export function recognizeTabletSketchCircle(points) {
    if (!Array.isArray(points) || points.length < 9) return null;
    for (const point of points) {
        if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
    }

    const samples = resampleStroke(points);
    if (!samples.length) return null;
    const smoothed = smoothSamples(samples);
    const circle = fitCircle(smoothed);
    if (!circle || !Number.isFinite(circle.radius) || circle.radius < MIN_RADIUS) return null;

    const { center: [centerX, centerY], radius } = circle;
    const [startX, startY] = points[0];
    const [endX, endY] = points.at(-1);
    const closureLimit = Math.min(0.68 * radius, 0.40 * radius + 5);
    if (Math.hypot(endX - startX, endY - startY) > closureLimit) return null;

    const peakError = Math.min(0.30 * radius, Math.max(5.5, 0.18 * radius));
    const typicalError = Math.min(0.12 * radius, Math.max(2.8, 0.088 * radius));
    let squaredError = 0;
    let squareCos = 0;
    let squareSin = 0;
    for (const [x, y] of smoothed) {
        const error = Math.hypot(x - centerX, y - centerY) - radius;
        if (Math.abs(error) > peakError) return null;
        squaredError += error * error;
        // A rounded square has four persistent radial lobes even when its corners are smooth.
        const angle = 4 * Math.atan2(y - centerY, x - centerX);
        squareCos += error * Math.cos(angle);
        squareSin += error * Math.sin(angle);
    }
    if (Math.sqrt(squaredError / smoothed.length) > typicalError) return null;
    if (2 * Math.hypot(squareCos, squareSin) / smoothed.length > 0.075 * radius) return null;
    if (!hasRoundProportions(smoothed) || hasLongStraightSections(samples, radius)) return null;
    if (!makesOneTurn(points, circle.center, radius, peakError)) return null;

    return circle;
}
