import { cadPoint } from './cad-affine.js';

// Nine persistent DOM controls follow native bounds in the chosen CAD frame.
// Screen-space leaders keep the targets usable at every camera zoom.
export function createCadAlignMarkers({ viewport, projectPoint, getPreferences, onAlign, onPreview, onClearPreview, navigate,
  targetSize = 32, margins = { side: 30, top: 104, bottom: 78 }, id,
}) {
  const ns = 'http://www.w3.org/2000/svg',
    root = document.createElement('div'),
    svg = document.createElementNS(ns, 'svg');
  root.className = 'cad-align-markers';
  if (id) root.id = id;
  root.hidden = true;
  root.append(svg);
  viewport.append(root);
  if (navigate) {
    root.addEventListener('wheel', navigate, { passive: false });
    root.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  let state = null,
    lastDraw = null;
  const box = document.createElementNS(ns, 'path');
  box.classList.add('cad-align-box');
  svg.append(box);
  const rails = Array.from({ length: 3 }, (_, axis) => {
    const rail = document.createElementNS(ns, 'path');
    rail.classList.add('cad-align-rail');
    rail.dataset.guideAxis = String(axis);
    svg.append(rail);
    return rail;
  });
  const rows = [];
  for (let axis = 0; axis < 3; axis++)
    for (const mode of ['min', 'center', 'max']) {
      const line = document.createElementNS(ns, 'path'),
        button = document.createElement('button');
      button.className = 'cad-align-marker';
      button.type = 'button';
      button.dataset.alignAxis = String(axis);
      button.dataset.alignMode = mode;
      button.innerHTML = '<span class="cad-align-dot"></span>';
      line.classList.add('cad-align-leader');
      svg.append(line);
      root.append(button);
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 && navigate) navigate(event);
        else event.stopPropagation();
      });
      button.onclick = () => onAlign(axis, mode);
      button.onpointerenter = button.onfocus = () => {
        if (!button.disabled) onPreview(axis, mode);
      };
      button.onpointerleave = button.onblur = () => onClearPreview();
      rows.push({ axis, mode, line, button });
    }
  function draw() {
    if (!state) return;
    const rect = viewport.getBoundingClientRect(),
      { bounds, frame, axisNames, plans } = state;
    const corners = Array.from({ length: 8 }, (_, n) =>
      projectPoint(
        cadPoint(
          frame,
          [0, 1, 2].map((k) => (n & (1 << k) ? bounds.max[k] : bounds.min[k])),
        ),
      ),
    );
    const signature = JSON.stringify([
      corners,
      rect.left,
      rect.top,
      rect.width,
      rect.height,
      axisNames,
      plans,
      getPreferences().language,
    ]);
    if (signature === lastDraw) return;
    lastDraw = signature;
    root.hidden = !rect.width || !rect.height || corners.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.z < -1 || p.z > 1);
    if (root.hidden) return;
    const origin = { x: corners.reduce((s, p) => s + p.x, 0) / 8, y: corners.reduce((s, p) => s + p.y, 0) / 8 },
      occupied = [];
    const left = margins.side, right = rect.width - margins.side, top = margins.top, bottom = rect.height - margins.bottom;
    const clampX = (x) => Math.max(left, Math.min(right, x));
    const clampY = (y) => Math.max(top, Math.min(bottom, y));
    const gap = targetSize + 3;
    const overlaps = (x, y) => occupied.some((p) => Math.hypot(x - p.x, y - p.y) < gap);
    const edgePaths = [];
    for (let n = 0; n < 8; n++)
      for (let k = 0; k < 3; k++)
        if (!(n & (1 << k))) {
          const a = corners[n],
            b = corners[n | (1 << k)];
          edgePaths.push(`M ${a.x - rect.left} ${a.y - rect.top} L ${b.x - rect.left} ${b.y - rect.top}`);
        }
    box.setAttribute('d', edgePaths.join(' '));
    for (let axis = 0; axis < 3; axis++) {
      const positions = [];
      // Choose the outermost projected parallel edge, away from the part centre.
      const edges = corners
        .flatMap((a, n) => {
          if (n & (1 << axis)) return [];
          const b = corners[n | (1 << axis)],
            dx = b.x - a.x,
            dy = b.y - a.y,
            length = Math.hypot(dx, dy),
            mx = (a.x + b.x) / 2,
            my = (a.y + b.y) / 2;
          let nx = length > 2 ? -dy / length : axis === 2 ? 1 : -1,
            ny = length > 2 ? dx / length : 0;
          if (nx * (mx - origin.x) + ny * (my - origin.y) < 0) {
            nx = -nx;
            ny = -ny;
          }
          return [
            {
              a,
              b,
              length,
              nx,
              ny,
              mx,
              my,
              score: axis === 0 ? my - origin.y : axis === 1 ? origin.x - mx : mx - origin.x,
            },
          ];
        })
        .sort((a, b) => b.score - a.score);
      const edge = edges[0];
      for (let index = 0; index < 3; index++) {
        const row = rows[axis * 3 + index],
          t = index / 2,
          a = { x: edge.a.x + (edge.b.x - edge.a.x) * t, y: edge.a.y + (edge.b.y - edge.a.y) * t };
        let x = a.x + edge.nx * 62 - rect.left,
          y = a.y + edge.ny * 62 - rect.top;
        const spacing = targetSize + 8;
        if (edge.length < spacing * 2) {
          const ux = edge.length > 3 ? (edge.b.x - edge.a.x) / edge.length : 0,
            uy = edge.length > 3 ? (edge.b.y - edge.a.y) / edge.length : -1;
          x = edge.mx + edge.nx * 62 - rect.left + (index - 1) * spacing * ux;
          y = edge.my + edge.ny * 62 - rect.top + (index - 1) * spacing * uy;
        }
        x = clampX(x);
        y = clampY(y);
        for (let tries = 0; tries < 16 && overlaps(x, y); tries++) {
          const nextX = clampX(x + edge.nx * (targetSize + 4)), nextY = clampY(y + (edge.ny || -1) * (targetSize + 4));
          if (nextX === x && nextY === y) break;
          x = nextX;
          y = nextY;
        }
        if (targetSize > 32 && overlaps(x, y)) {
          // At the viewport boundary, find the nearest unused position inside it.
          let best = null;
          for (let py = top; py <= bottom; py += gap / 2)
            for (let px = left; px <= right; px += gap / 2) {
              const distance = Math.hypot(x - px, y - py);
              if ((!best || distance < best.distance) && !overlaps(px, py)) best = { x: px, y: py, distance };
            }
          if (best) ({ x, y } = best);
        }
        occupied.push({ x, y });
        positions.push(`${x} ${y}`);
        row.button.style.left = x + 'px';
        row.button.style.top = y + 'px';
        row.line.setAttribute('d', `M ${a.x - rect.left} ${a.y - rect.top} L ${x} ${y}`);
        const english = getPreferences().language === 'en',
          worldLabels = english
            ? [['Left', 'Centre', 'Right'], ['Front', 'Centre', 'Back'], ['Bottom', 'Centre', 'Top']]
            : [['Links', 'Mitte', 'Rechts'], ['Vorne', 'Mitte', 'Hinten'], ['Unten', 'Mitte', 'Oben']],
          edges = axisNames[axis] === 'XYZ'[axis] ? worldLabels[axis]
            : english ? ['Minimum', 'Centre', 'Maximum'] : ['Minimum', 'Mitte', 'Maximum'],
          label =
            axisNames[axis] +
            ': ' +
            edges[index] +
            (english ? ' align' : ' ausrichten');
        row.button.title = label;
        row.button.setAttribute('aria-label', label);
        row.button.classList.toggle('already-aligned', !plans[axis][row.mode].length);
        row.button.disabled = !plans[axis][row.mode].length;
      }
      rails[axis].setAttribute('d', `M ${positions.join(' L ')}`);
    }
  }
  return {
    set(value) {
      onClearPreview();
      state = value;
      lastDraw = null;
      root.hidden = !value;
      if (value) draw();
    },
    draw,
    hide() {
      state = null;
      lastDraw = null;
      root.hidden = true;
      onClearPreview();
    },
    dispose() {
      root.remove();
      onClearPreview();
    },
  };
}
