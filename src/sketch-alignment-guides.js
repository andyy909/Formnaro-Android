import { sketchGuideBounds } from './sketch-align.js';

const modes = ['min', 'center', 'max'];
const labels = [['X links', 'X Mitte', 'X rechts'], ['Y unten', 'Y Mitte', 'Y oben']];

export function bindSketchPenButton(button, action) {
  let pressed, lastPenUp = -Infinity;
  button.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'pen' || event.button !== 0 || button.disabled) return;
    pressed = event.pointerId;
    event.preventDefault();
  });
  for (const type of ['pointerleave', 'pointercancel']) button.addEventListener(type, event => {
    if (pressed === event.pointerId) pressed = undefined;
  });
  button.addEventListener('pointerup', event => {
    if (event.pointerType !== 'pen' || pressed !== event.pointerId) return;
    pressed = undefined;
    if (button.disabled) return;
    lastPenUp = performance.now();
    event.preventDefault();
    action();
  });
  button.onclick = event => {
    if (!button.disabled && (event.detail === 0 || performance.now() - lastPenUp > 400)) action();
  };
}

export function createSketchAlignmentGuides(board, apply) {
  const root = document.createElement('div');
  root.className = 'sketch-alignment-guides';
  root.hidden = true;
  const svg = document.createElementNS(board.namespaceURI, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  root.append(svg);
  const buttons = labels.map((axisLabels, axis) => axisLabels.map((label, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.dataset.axis = ['x', 'y'][axis];
    button.dataset.edge = modes[index];
    bindSketchPenButton(button, () => apply(axis, modes[index]));
    root.append(button);
    return button;
  }));
  board.after(root);

  function draw(targets, referenceId) {
    const matrix = board.getScreenCTM();
    const rect = board.getBoundingClientRect();
    root.hidden = !matrix || !rect.width || targets.length < 2;
    if (root.hidden) return;
    const host = root.getBoundingClientRect();
    const project = ([x, y]) => {
      const point = new DOMPoint(x, -y).matrixTransform(matrix);
      return [point.x - host.left, point.y - host.top];
    };
    const { min, max } = sketchGuideBounds(targets);
    const [left, top] = project([min[0], max[1]]);
    const [right, bottom] = project([max[0], min[1]]);
    const margin = 24, separation = 44, gap = 35;
    const clamp = (value, limit) => Math.max(margin, Math.min(Math.max(margin, limit - margin), value));
    const railY = clamp(bottom + gap <= host.height - margin ? bottom + gap : top - gap, host.height);
    const railX = clamp(left - gap >= margin ? left - gap : right + gap, host.width);

    function slots(low, high, size) {
      const length = Math.min(Math.max(high - low, separation * 2), Math.max(0, size - margin * 2));
      const start = Math.min(Math.max((low + high - length) / 2, margin), Math.max(margin, size - margin - length));
      return [start, start + length / 2, start + length];
    }
    const xs = slots(left, right, host.width);
    const ys = slots(top, bottom, host.height).reverse();
    const fixed = targets.find(target => target.members.includes(referenceId));
    const anchorBounds = fixed ?? { min, max };
    const [anchorLeft, anchorTop] = project([anchorBounds.min[0], anchorBounds.max[1]]);
    const [anchorRight, anchorBottom] = project([anchorBounds.max[0], anchorBounds.min[1]]);
    const paths = [
      ['outline', `M${left},${top}H${right}V${bottom}H${left}Z`],
      ['rail', `M${xs[0]},${railY}H${xs[2]} M${railX},${ys[0]}V${ys[2]}`],
    ];
    if (fixed) {
      paths.push(['reference', `M${anchorLeft},${anchorTop}H${anchorRight}V${anchorBottom}H${anchorLeft}Z`]);
    }
    for (let index = 0; index < 3; index++) {
      const x = [anchorLeft, (anchorLeft + anchorRight) / 2, anchorRight][index];
      const y = [anchorBottom, (anchorTop + anchorBottom) / 2, anchorTop][index];
      paths.push(['leader', `M${xs[index]},${railY}L${x},${bottom}V${top}`]);
      paths.push(['leader', `M${railX},${ys[index]}L${left},${y}H${right}`]);
      for (let axis = 0; axis < 2; axis++) {
        const button = buttons[axis][index];
        button.style.left = `${axis === 0 ? xs[index] : railX}px`;
        button.style.top = `${axis === 0 ? railY : ys[index]}px`;
        const edge = modes[index];
        const coordinate = target => edge === 'center'
          ? (target.min[axis] + target.max[axis]) / 2 : target[edge][axis];
        button.disabled = !targets.some(target => target !== fixed && Math.abs(coordinate(target) - coordinate(anchorBounds)) > 1e-8);
      }
    }
    svg.replaceChildren(...paths.map(([kind, d]) => {
      const path = document.createElementNS(board.namespaceURI, 'path');
      path.setAttribute('class', `sketch-guide-${kind}`);
      path.setAttribute('d', d);
      return path;
    }));
  }
  return { draw, close: () => root.remove() };
}
