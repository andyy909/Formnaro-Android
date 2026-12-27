import { createTabletAlignMarkers } from '../src/tablet-align-markers.js';
import { bindSketchPenButton } from '../../src/sketch-alignment-guides.js';

export function runTabletAlignMarkerTests() {
  const name = '3D alignment offers three side rails and actionable bottom, centre and top points';
  const viewport = document.createElement('div');
  Object.assign(viewport.style, { position: 'relative', width: '640px', height: '500px' });
  document.body.append(viewport);
  const {left, top} = viewport.getBoundingClientRect();
  const applied = [];
  const markers = createTabletAlignMarkers({
    viewport,
    projectPoint: ([x, y, z]) => ({ x: left + 300 + 4 * x - 2 * y, y: top + 240 + 2 * x + 2 * y - 4 * z, z: 0 }),
    onAlign: (axis, mode) => applied.push([axis, mode]),
  });
  try {
    markers.set({ min: [0, 0, 0], max: [24, 21, 17] });
    const rails = [...viewport.querySelectorAll('.cad-align-rail')];
    if (rails.length !== 3 || rails.some(rail => !/^M .+ L .+ L .+$/.test(rail.getAttribute('d'))))
      throw Error('Each axis must connect three alignment points');
    const vertical = [...viewport.querySelectorAll('.cad-align-marker[data-align-axis="2"]')];
    if (!['Unten', 'Mitte', 'Oben'].every((label, index) => vertical[index]?.getAttribute('aria-label').includes(label)))
      throw Error('Vertical alignment points lack clear labels');
    vertical.forEach(button => button.click());
    if (JSON.stringify(applied) !== '[[2,"min"],[2,"center"],[2,"max"]]')
      throw Error('Alignment points selected the wrong axis or mode');
    const guide = document.createElement('button');
    let calls = 0;
    bindSketchPenButton(guide, () => { calls++; });
    const send = type => guide.dispatchEvent(new PointerEvent(type, {pointerType: 'pen', pointerId: 7, button: 0}));
    send('pointerdown');
    send('pointerup');
    guide.dispatchEvent(new MouseEvent('click', {detail: 1}));
    send('pointerdown');
    send('pointercancel');
    send('pointerup');
    guide.click();
    if (calls !== 2) throw Error('A pen lift or accessible activation must apply exactly once, and cancel must do nothing');
    return [{ name }];
  } catch (error) {
    return [{ name, error: error.stack }];
  } finally {
    markers.dispose();
    viewport.remove();
  }
}
