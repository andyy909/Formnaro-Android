import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {createTabletSketch} from '../src/tablet-sketch.js';
import {installTabletNumberPad} from '../src/tablet-number-pad.js';
import {readTabletSketchFile} from '../src/tablet-sketch-import.js';
import {readTabletSketchDraft} from '../src/tablet-sketch-drafts.js';
import {createSketchToolbarLayout, mountSketchToolbarSettings, sketchToolbarDisplayGrid} from '../src/tablet-sketch-toolbar.js';
import sketchCss from '../src/tablet-sketch.css?inline';
import darkCss from '../src/dark-theme.css?inline';
import standardLayout from '../src/tablet-sketch-default-layout.json';

const fixture = (name, text) => ({ok: true, name, text});
const svg = fixture('Plate.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10cm" height="60mm" viewBox="0 0 100 60">' +
  '<g transform="translate(10 10)"><rect width="80" height="40"/><circle cx="25" cy="20" r="5"/><circle cx="55" cy="20" r="5"/></g></svg>');
const unitlessDxf = fixture('Circle.dxf', [0, 'SECTION', 2, 'ENTITIES', 0, 'CIRCLE', 10, 1, 20, 2, 40, 3, 0, 'ENDSEC', 0, 'EOF'].join('\n'));
const circle = {version: 1, kind: 'circle', dimensions: {diameter: '10', height: '3'}, variables: []};
const base = createCadProject();
const ocad = fixture('Circle.ocad', serializeCadProject(createCadProject({
  attachedSketch: {name: 'Circle from OCAD', sketch: circle, workplane: base.workplane},
})));

function assert(condition, message) {
  if (!condition) throw Error(message);
}

export async function checkSketchToolbarPosition(width, height) {
  const name = `Sketch view control stays beside layout settings at ${width} × ${height}`;
  const style = document.createElement('style');
  style.textContent = sketchCss;
  document.head.append(style);
  try {
    assert(innerWidth === width && innerHeight === height, `Unexpected viewport: ${innerWidth} × ${innerHeight}`);
    const storage = {getItem: () => null, setItem() {}};
    const sketch = createTabletSketch({
      bridge: {}, toast() {}, openToolbarSettings() {},
      gestureSettings: {values: {fingerDrawingMode: 'auto', pan: true, zoom: true}},
      toolbarLayout: createSketchToolbarLayout(storage),
    });
    sketch.open();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const header = dialog().querySelector('.tablet-sketch-top').getBoundingClientRect();
    for (const item of dialog().querySelectorAll('.tablet-sketch-floating-tools > *')) {
      if (!item.offsetWidth || item.dataset.sketchToolbarKey === 'close') continue;
      assert(item.getBoundingClientRect().top >= header.bottom, item.dataset.sketchToolbarKey + ' covers the header');
    }
    const view = dialog().querySelector('[data-sketch-toolbar-key="view"]');
    const edit = dialog().querySelector('#tablet-sketch-layout-open');
    const viewBounds = view.getBoundingClientRect();
    const editBounds = edit.getBoundingClientRect();
    assert(viewBounds.width > 0 && editBounds.width > 0 && viewBounds.left >= 0 && editBounds.right <= width,
      'A control is outside the viewport');
    assert(Math.abs(viewBounds.top - editBounds.top) < 1 && Math.abs(editBounds.left - viewBounds.right - 4) < 1,
      'The two controls must be on the same row with the standard button gap');
    assert(dialog().querySelector('.tablet-sketch-bar').contains(view), 'The view control is not in the top toolbar');
    view.click();
    assert(view.getAttribute('aria-pressed') === 'true', 'The view control did not activate pan mode');
    return {name};
  } catch (error) {
    return {name, error: error.stack ?? error.message};
  } finally {
    dialog()?.close();
    style.remove();
  }
}

function rejectSvg(text, pattern) {
  try { readTabletSketchFile(fixture('Rejected.svg', text)); } catch (error) {
    assert(pattern.test(error.message), 'Unexpected SVG message: ' + error.message);
    return;
  }
  throw Error('Invalid SVG was accepted');
}

function dialog() { return document.querySelector('.tablet-sketch-dialog[open]'); }
function button(prefix) {
  const result = [...dialog().querySelectorAll('button')].find(entry => entry.textContent.startsWith(prefix));
  assert(result, 'Missing sketch button: ' + prefix);
  return result;
}
function draft() { return readTabletSketchDraft()?.sketch; }
function serializedDraft() { return JSON.stringify(draft()); }
async function until(predicate, message) {
  const end = performance.now() + 45_000;
  while (performance.now() < end) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(message);
}

export async function runSketchTests() {
  installTabletNumberPad();
  let selection, photoSelection;
  const accepted = [];
  const layoutStorage = new Map();
  const storage = {getItem: key => layoutStorage.get(key), setItem: (key, value) => layoutStorage.set(key, value)};
  const toolbarLayout = createSketchToolbarLayout(storage);
  let layoutRequests = 0;
  const sketch = createTabletSketch({
    bridge: {openTabletSketch: async () => selection, openSketchPhoto: async () => photoSelection},
    toast() {},
    gestureSettings: {values: {fingerDrawingMode: 'auto', pan: true, zoom: true}},
    toolbarLayout,
    openToolbarSettings: () => { layoutRequests++; },
    addTo3D: async result => { accepted.push(result); },
  });
  async function openFile(file) {
    selection = file;
    await button('Skizze öffnen').onclick();
  }

  const results = [];
  const test = async (name, run) => {
    try { await run(); results.push({name}); } catch (error) {
      results.push({name, error: error.stack ?? error.message});
    }
  };

  await test('SVG physical size, translated geometry and two interior circles', () => {
    const {sketch: profile} = readTabletSketchFile(svg);
    const lines = profile.elements.filter(edge => edge.type === 'line');
    const circles = profile.elements.filter(edge => edge.type === 'circle');
    const xs = lines.flatMap(edge => [edge.start[0], edge.end[0]]);
    const ys = lines.flatMap(edge => [edge.start[1], edge.end[1]]);
    assert(lines.length === 4 && Math.min(...xs) === 10 && Math.max(...xs) === 90, 'SVG X scale or translation changed');
    assert(Math.min(...ys) === 10 && Math.max(...ys) === 50, 'SVG Y scale or translation changed');
    assert(circles.length === 2 && circles.every(edge => edge.diameter === 10), 'Analytic SVG circles changed');
    assert(profile.loops.filter(loop => loop.role === 'hole').length === 2, 'SVG hole roles changed');
  });
  await test('SVG circular arcs remain circular after viewport conversion', () => {
    const {sketch: profile} = readTabletSketchFile(fixture('Arc.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 0 20 20"><path d="M2 10 A5 5 0 0 1 12 10"/></svg>'));
    const [edge] = profile.elements;
    const [left, right] = [edge.start[0], edge.end[0]].sort((a, b) => a - b);
    assert(edge.type === 'arc' && Math.abs(left - 2) < 1e-8 && Math.abs(right - 12) < 1e-8,
      'SVG arc was flattened or rescaled: ' + JSON.stringify(edge));
    assert(Math.abs(edge.through[1] - 15) < 1e-8, 'SVG arc midpoint moved');
  });
  await test('Unsupported SVG curves and references reject with actionable messages', () => {
    const wrap = content => '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm">' + content + '</svg>';
    rejectSvg(wrap('<path d="M0 0 C1 1 2 2 3 3"/>'), /Linien, Kreise und Kreisbögen/);
    rejectSvg(wrap('<use href="#unknown"/>'), /nicht unterstützte SVG-Referenz/);
    rejectSvg('<!DOCTYPE svg>' + wrap('<circle r="2"/>'), /Dokumenttyp/);
  });
  await test('A reopened sketch selects only the pen and exposes its layout settings', async () => {
    sketch.open();
    const tools = () => [...dialog().querySelectorAll('[data-sketch-toolbar-key][aria-pressed="true"]')]
      .map(control => control.dataset.sketchToolbarKey).filter(key => key !== 'dimensions');
    assert(tools().join() === 'pen', 'The pen must be the only active tool on entry');
    dialog().querySelector('[data-sketch-toolbar-key="circle"]').click();
    assert(tools().join() === 'circle', 'The circle tool did not activate');
    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    sketch.open();
    assert(tools().join() === 'pen', 'Reopening restores the wrong active tool');
    const layout = dialog().querySelector('#tablet-sketch-layout-open');
    assert(layout.textContent.trim() === 'Leiste anpassen', 'Layout settings lack a visible label');
    for (const type of ['pointerdown', 'pointerup']) {
      layout.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerId: 7, pointerType: 'pen'}));
    }
    assert(layoutRequests === 1, 'The layout button did not open settings on pen lift');
  });
  await test('Cancel and malformed import keep the current SVG draft', async () => {
    sketch.open();
    await openFile(svg);
    const previous = serializedDraft();
    assert(draft()?.elements.length === 6, 'SVG failed to become the active draft');
    await openFile({ok: false, canceled: true});
    assert(serializedDraft() === previous, 'Cancel changed the draft');
    await openFile(fixture('broken.dxf', 'broken file'));
    assert(serializedDraft() === previous, 'Invalid DXF changed the draft');
  });
  await test('DXF unit selection is required, cancellable and changes the geometry scale', async () => {
    const previous = serializedDraft();
    await openFile(unitlessDxf);
    const form = dialog().querySelector('.tablet-sketch-import-unit');
    assert(form && serializedDraft() === previous, 'Unitless DXF replaced the draft before confirmation');
    form.querySelector('[type=button]').click();
    assert(!form.isConnected && serializedDraft() === previous, 'Unit dialog cancel changed the draft');
    await openFile(unitlessDxf);
    const unit = dialog().querySelector('#tablet-dxf-unit');
    unit.value = '25.4';
    unit.form.requestSubmit();
    assert(Math.abs(draft()?.elements[0]?.diameter - 152.4) < 1e-8, 'Inch selection did not scale the DXF');
  });
  await test('Imported OCAD runs the real CAD worker and reaches 3D transfer', async () => {
    await openFile(ocad);
    assert(draft()?.dimensions.diameter === '10', 'OCAD diameter did not reach the editor');
    const transfer = dialog().querySelector('#tablet-sketch-to-3d');
    transfer.click();
    await until(() => !transfer.disabled, 'Timed out calculating native OCAD geometry');
    const error = dialog()?.querySelector('#sketch-message')?.textContent;
    assert(accepted.length === 1, '3D transfer failed: ' + error);
    const [result] = accepted;
    assert(result.name === 'Circle from OCAD' && result.body?.recipe?.type === 'sketch', 'Transfer did not keep the named sketch recipe');
    assert(result.meshes?.length > 0, 'Transfer has no native CAD mesh');
    assert(!dialog(), 'Successful transfer did not close the sketch dialog');
  });
  await test('SVG with two holes makes a native 80 × 40 × 3 mm sketch body', async () => {
    sketch.open();
    await openFile(svg);
    const transfer = dialog().querySelector('#tablet-sketch-to-3d');
    const previous = accepted.length;
    transfer.click();
    await until(() => !transfer.disabled, 'Timed out calculating native SVG geometry');
    const error = dialog()?.querySelector('#sketch-message')?.textContent;
    assert(accepted.length === previous + 1, 'SVG transfer failed: ' + error);
    const {body, meshes} = accepted.at(-1);
    assert(body.recipe.size.every((v, i) => Math.abs(v - [80, 40, 3][i]) < 1e-8), 'Extrusion extents changed');
    assert(body.recipe.sketch.loops.filter(loop => loop.role === 'hole').length === 2, 'Extrusion recipe lost holes');
    assert(meshes.length > 0, 'Extrusion produced no native mesh');
  });
  await test('Template image delivered by the bridge persists across a sketch reopen', async () => {
    sketch.open();
    await openFile(svg);
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 8;
    canvas.getContext('2d').fillRect(2, 1, 12, 6);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    photoSelection = {ok: true, blob, width: 16, height: 8};
    await button('Foto oder PDF').onclick();
    const photo = dialog().querySelector('.tablet-sketch-photo');
    assert(photo?.getAttribute('href')?.startsWith('blob:'), 'Rendered page image did not attach');
    const geometry = ['x', 'y', 'width', 'height'].map(name => photo.getAttribute(name)).join(',');
    const previous = serializedDraft();
    dialog().close();
    sketch.open();
    await until(() => Boolean(dialog().querySelector('.tablet-sketch-photo')), 'Rendered page image did not restore');
    const restored = dialog().querySelector('.tablet-sketch-photo');
    assert(['x', 'y', 'width', 'height'].map(name => restored.getAttribute(name)).join(',') === geometry, 'Restored image bounds changed');
    assert(serializedDraft() === previous, 'Restoring the template changed the sketch');
  });
  await test('Cancelled or rejected template selection preserves the existing layer', async () => {
    const photo = dialog().querySelector('.tablet-sketch-photo');
    assert(photo, 'Expected an existing template image');
    for (const result of [{ok: false, canceled: true}, {ok: false, error: 'Template cannot be read'}]) {
      photoSelection = result;
      await button('Foto oder PDF').onclick();
      assert(dialog().querySelector('.tablet-sketch-photo') === photo, 'Selecting no replacement changed the template');
    }
  });
  await test('Measure a calibrated PNG, then accept an arc by holding and lifting the pen and undo it', async () => {
    const board = dialog().querySelector('#sketch-board');
    const photo = board.querySelector('.tablet-sketch-photo');
    const previous = serializedDraft();
    const x = Number(photo.getAttribute('x'));
    const y = Number(photo.getAttribute('y'));
    const width = Number(photo.getAttribute('width'));
    const height = Number(photo.getAttribute('height'));
    const screen = (sx, sy) => new DOMPoint(sx, sy).matrixTransform(board.getScreenCTM());

    const opacity = dialog().querySelector('[aria-label="Foto-Deckkraft"]');
    opacity.value = '35';
    opacity.dispatchEvent(new Event('input'));
    assert(photo.style.opacity === '0.35', 'PNG opacity did not change');

    function pen(type, clientX, clientY) {
      const capture = board.setPointerCapture;
      board.setPointerCapture = () => {}; // Synthetic pointers have no native capture.
      try {
        board.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', isPrimary: true,
          buttons: type === 'pointerup' ? 0 : 1, clientX, clientY,
        }));
      } finally {
        board.setPointerCapture = capture;
      }
    }
    dialog().querySelector('#tablet-sketch-photo-calibrate').click();
    for (const sx of [x + width / 4, x + width * 3 / 4]) {
      const {x: clientX, y: clientY} = screen(sx, y + height / 2);
      pen('pointerdown', clientX, clientY);
      pen('pointerup', clientX, clientY);
    }
    for (const key of ['4', '0', 'Enter']) {
      document.querySelector(`.tablet-number-pad [data-key="${key}"]`).click();
    }
    assert(Math.abs(Number(photo.getAttribute('width')) - 80) < 1e-4, 'PNG reference did not scale to 40 mm');
    assert(serializedDraft() === previous, 'PNG calibration changed existing geometry');

    dialog().querySelector('#tablet-sketch-photo-measure').click();
    const photoX = Number(photo.getAttribute('x'));
    const photoY = Number(photo.getAttribute('y'));
    for (const sx of [photoX + 30, photoX + 50]) {
      const {x: clientX, y: clientY} = screen(sx, photoY + 10);
      pen('pointerdown', clientX, clientY);
      pen('pointerup', clientX, clientY);
    }
    const measurement = dialog().querySelector('#tablet-sketch-photo-measurement-status');
    assert(!measurement.hidden && measurement.textContent === 'Gemessen: 20 mm', 'Photo distance was not shown in millimetres');
    assert(!board.dataset.photoCalibrating, 'Measuring did not return to drawing');

    const tool = dialog().querySelector('#sketch-tool');
    tool.value = 'recognize-pen';
    tool.dispatchEvent(new Event('change'));
    const center = screen(photoX + 40, photoY + 20);
    for (let i = 0; i <= 16; i++) {
      const angle = Math.PI * i / 16;
      pen(i ? 'pointermove' : 'pointerdown', center.x + 45 * Math.cos(angle), center.y - 45 * Math.sin(angle));
    }
    await new Promise(resolve => setTimeout(resolve, 350));
    assert(board.querySelector('.tablet-pen-preview'), 'Holding the endpoint did not show an arc preview');
    pen('pointermove', center.x - 54, center.y);
    pen('pointerup', center.x - 55, center.y);
    const arc = draft()?.elements.at(-1);
    assert(arc?.type === 'arc' && arc.through[1] > arc.start[1], 'Lifting the pen after a held arc preview must store the arc directly');
    assert(dialog().querySelector('.tablet-pen-hint button').hidden, 'The accepted arc still asks for manual confirmation');
    assert(board.contains(photo) && photo.style.opacity === '0.35', 'Drawing changed the background');
    dialog().querySelector('#sketch-undo').click();
    assert(serializedDraft() === previous, 'One undo did not remove the accepted arc');
  });
  await test('All shown S Pen shapes commit on lift without a confirmation button', async () => {
    const board = dialog().querySelector('#sketch-board');
    dialog().querySelector('#sketch-clear').click();
    const edit = dialog().querySelector('#sketch-tool');
    edit.value = 'draw';
    edit.dispatchEvent(new Event('change'));
    const shape = dialog().querySelector('#sketch-profile-shape');
    shape.value = 'rectangle';
    shape.dispatchEvent(new Event('change'));
    dialog().querySelector('#sketch-profile-role').value = 'outer';
    const before = serializedDraft();
    const {left, top, width, height} = board.getBoundingClientRect();
    const center = [left + width / 2, top + height / 2];
    const capture = board.setPointerCapture;
    board.setPointerCapture = () => {};
    function pen(type, [x, y]) {
      const down = type === 'pointerdown' || type === 'pointermove';
      board.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 2, pointerType: 'pen', isPrimary: true,
        buttons: down ? 1 : 0, clientX: center[0] + x, clientY: center[1] + y,
      }));
    }
    const arc = (cx, cy, r, from, to) => Array.from({length: 17}, (_, i) => {
      const angle = from + (to - from) * i / 16;
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    });
    const slot = [...arc(38, 0, 14, -Math.PI / 2, Math.PI / 2),
      ...arc(-38, 0, 14, Math.PI / 2, Math.PI * 1.5), [38, -14]];
    const strokes = [
      ['line', [[-36, -21], [-18, -10.5], [0, 0], [18, 10.5], [36, 21]], ['line']],
      ['circle', arc(0, 0, 31, 0, 2 * Math.PI), ['circle']],
      ['path', arc(0, 0, 32, Math.PI, 2 * Math.PI), ['arc']],
      ['path', slot, ['arc', 'arc', 'line', 'line']],
    ];
    try {
      pen('pointerdown', [-50, -30]);
      pen('pointermove', [50, -30]);
      pen('pointerup', [50, -30]);
      assert(serializedDraft() === before, 'A collapsed rectangle poisoned the draft');
      pen('pointerdown', [-50, -30]);
      pen('pointermove', [50, 30]);
      pen('pointerup', [50, 30]);
      assert(draft()?.elements.map(entity => entity.type).join(',') === 'line,line,line,line', 'The dragged rectangle did not survive lift');
      dialog().querySelector('#sketch-undo').click();
      assert(serializedDraft() === before, 'One undo did not remove the rectangle');
      edit.value = 'recognize-pen';
      edit.dispatchEvent(new Event('change'));
      for (const [preview, points, types] of strokes) {
        for (const [i, point] of points.entries()) pen(i ? 'pointermove' : 'pointerdown', point);
        await until(() => board.querySelector('.tablet-pen-preview')?.localName === preview, 'Missing ' + types.join('/') + ' preview');
        const [x, y] = points.at(-1);
        pen('pointerup', [x + 18, y]);
        const actual = draft()?.elements.map(entity => entity.type).sort().join(',');
        assert(actual === types.join(','), 'The visible ' + types.join('/') + ' preview was not accepted on lift');
        assert(![...dialog().querySelectorAll('.tablet-pen-hint button')].some(button =>
          !button.hidden && button.textContent.includes('übernehmen')), 'The accepted shape asks for manual confirmation');
        dialog().querySelector('#sketch-undo').click();
        assert(serializedDraft() === before, 'One undo did not remove the recognized shape');
      }
      for (const [i, point] of slot.entries()) pen(i ? 'pointermove' : 'pointerdown', point);
      await until(() => board.querySelector('.tablet-pen-preview'), 'Missing slot preview before cancel');
      pen('pointercancel', slot.at(-1));
      assert(serializedDraft() === before, 'A cancelled stylus stroke committed geometry');
      for (const [i, point] of slot.entries()) pen(i ? 'pointermove' : 'pointerdown', point);
      pen('pointerup', slot.at(-1));
      assert(draft()?.elements.filter(entity => entity.type === 'arc').length === 2, 'A valid slot on pen-up still needs a second confirmation');
      dialog().querySelector('#sketch-undo').click();
      assert(serializedDraft() === before, 'One undo did not remove the slot');
    } finally {
      board.setPointerCapture = capture;
    }
  });
  await test('Tablet sketch copy and paste preserve the original contour, renew IDs and undo in one step', async () => {
    await openFile(svg);
    const original = serializedDraft();
    const originalSketch = draft();
    const circle = originalSketch.elements.find(element => element.type === 'circle');
    const edit = dialog().querySelector('#sketch-tool');
    edit.value = 'select';
    edit.dispatchEvent(new Event('change'));
    const list = dialog().querySelector('#sketch-profile-element');
    list.value = circle.id;
    list.dispatchEvent(new Event('change'));
    const copy = dialog().querySelector('#tablet-sketch-copy');
    const paste = dialog().querySelector('#tablet-sketch-paste');
    assert(copy.querySelector('svg') && paste.querySelector('svg') && paste.disabled, 'Clipboard controls are not ready');
    copy.click();
    assert(!paste.disabled && serializedDraft() === original, 'Copy changed the original sketch');
    paste.click();
    const appended = draft();
    const pasted = appended.elements.at(-1);
    assert(pasted.type === 'circle' && pasted.id !== circle.id && Number(pasted.diameter) === Number(circle.diameter), 'Paste did not create an independent circle');
    assert(pasted.center.every((coordinate, axis) => Number(coordinate) === Number(circle.center[axis]) + 10), 'Paste did not offset the circle');
    assert(JSON.stringify(appended.elements.slice(0, -1)) === JSON.stringify(originalSketch.elements), 'Paste changed existing geometry');
    assert(appended.loops.at(-1).elements[0] === pasted.id && appended.loops.at(-1).role === 'hole', 'Paste did not add the circle as a separate contour');
    dialog().querySelector('#sketch-undo').click();
    assert(serializedDraft() === original, 'One undo did not remove the pasted contour');
    dialog().querySelector('#sketch-clear').click();
    paste.click();
    assert(draft().loops.length === 1 && draft().loops[0].role === 'outer', 'Paste into an empty sketch did not create its outer contour');
  });
  await test('S Pen double tap selects two whole contours, then moves and aligns them together', async () => {
    await openFile(fixture('Group.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="60mm" viewBox="0 0 100 60">' +
      '<rect x="1" y="1" width="98" height="58"/><circle cx="25" cy="30" r="5"/>' +
      '<circle cx="50" cy="30" r="5"/><circle cx="68" cy="30" r="7"/></svg>'));
    const board = dialog().querySelector('#sketch-board');
    dialog().querySelector('#sketch-grid').dataset.gridSnap = 'false';
    const tool = dialog().querySelector('#sketch-tool');
    const switchTool = mode => {tool.value = mode; tool.dispatchEvent(new Event('change'));};
    switchTool('select');
    const circles = () => draft().elements.filter(element => element.type === 'circle').map(element => element.center.map(Number));
    const before = circles();
    const original = serializedDraft();
    const screen = ([x, y]) => new DOMPoint(x, -y).matrixTransform(board.getScreenCTM());
    const capture = board.setPointerCapture;
    board.setPointerCapture = () => {};
    function pen(type, point) {
      const {x, y} = screen(point);
      board.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 3, pointerType: 'pen', isPrimary: true,
        buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
      }));
    }
    const tap = point => {pen('pointerdown', point); pen('pointerup', point);};
    const start = [before[0][0] - 8, before[0][1] + 8];
    const end = [before[2][0] + 1, before[0][1] - 8];
    function box(detached) {
      tap(start);
      if (detached) {
        tap(start);
        assert(board.dataset.frameArmed === 'true', 'Double tap did not arm a separate drag');
      }
      pen('pointerdown', start);
      pen('pointermove', end);
      assert(board.querySelector('.tablet-sketch-frame'), 'S Pen drag did not show a frame');
      pen('pointerup', end);
      assert(!board.querySelector('.tablet-sketch-frame'), 'Frame remained on the sketch');
      assert(board.querySelectorAll('.selected[data-point-index]').length === 2, 'Frame did not include exactly the complete circles');
      assert(serializedDraft() === original, 'Selection changed geometry');
    }
    function samePoint(a, b) { return a.every((value, axis) => Math.abs(value - b[axis]) < 1e-6); }
    try {
      box(false);
      switchTool('move');
      const destination = [before[0][0] + 7, before[0][1] - 9];
      pen('pointerdown', before[0]);
      pen('pointermove', destination);
      pen('pointerup', destination);
      const moved = circles();
      const delta = moved[0].map((value, axis) => value - before[0][axis]);
      assert(!samePoint(moved[0], before[0]) && samePoint(moved[1], before[1].map((value, axis) => value + delta[axis])) &&
        samePoint(moved[2], before[2]), 'Dragging a selected circle did not move the group together');
      dialog().querySelector('#sketch-undo').click();
      assert(serializedDraft() === original, 'Group move required more than one undo');
      switchTool('select');
      box(true);
      switchTool('align');
      dialog().querySelector('.sketch-align-tools select').value = 'x';
      tap(before[1]);
      tap(before[2]);
      const aligned = circles();
      const shift = before[2][0] - before[1][0];
      assert(samePoint(aligned[0], [before[0][0] + shift, before[0][1]]) &&
        samePoint(aligned[1], [before[2][0], before[1][1]]) && samePoint(aligned[2], before[2]),
      'Align did not use both selected contours and preserve its reference');
      dialog().querySelector('#sketch-undo').click();
      assert(serializedDraft() === original, 'Group align required more than one undo');
    } finally { board.setPointerCapture = capture; }
  });
  await test('Sketch toolbar settings move real buttons, save ordering, and restore the default', () => {
    const panel = document.createElement('div');
    const unmount = mountSketchToolbarSettings(panel, toolbarLayout);
    const copy = dialog().querySelector('#tablet-sketch-copy');
    const select = panel.querySelector('[data-sketch-layout-key="copy"] select');
    try {
      assert(!layoutStorage.size && JSON.stringify(toolbarLayout.current()) === JSON.stringify(standardLayout),
        'An empty profile did not start with the bundled tablet layout');
      const previousStandard = structuredClone(standardLayout);
      previousStandard.actions = previousStandard.actions.filter(key => key !== 'view');
      previousStandard.tools.splice(previousStandard.tools.indexOf('ungroup') + 1, 0, 'view');
      previousStandard.grid.view = [0.6896551724137931, 0.18591549295774648];
      previousStandard.grid.layout = [1, 0.061971830985915494];
      const reopen = value => createSketchToolbarLayout({getItem: () => JSON.stringify(value)}).current();
      assert(JSON.stringify(reopen(previousStandard)) === JSON.stringify(standardLayout),
        'The previously saved standard layout did not receive the new view position');
      previousStandard.grid.view = [0.25, 0.5];
      assert(reopen(previousStandard).grid.view.join() === '0.25,0.5', 'A custom view position was replaced');
      const changedGrid = {...standardLayout.grid, copy: [0.5, 0.5]};
      assert(Object.keys(sketchToolbarDisplayGrid(standardLayout.grid, true)).length === 0 &&
        JSON.stringify(sketchToolbarDisplayGrid(changedGrid, true)) === JSON.stringify({copy: [0.5, 0.5]}),
        'Narrow screens must dock overlapping preset controls while preserving independent placements');
      assert(copy.closest('.tablet-sketch-floating-tools') && select.value === 'grid', 'Copy lost its default free-grid position');
      select.value = 'tools';
      select.dispatchEvent(new Event('change'));
      assert(dialog().querySelector('#tablet-sketch-copy') === copy && copy.closest('.tablet-sketch-tools'), 'Layout replaced or failed to move the copy button');
      panel.querySelector('[data-sketch-layout-key="copy"] button').click();
      const saved = createSketchToolbarLayout(storage).current();
      assert(saved.tools.includes('copy') && saved.tools.at(-1) !== 'copy' && !saved.actions.includes('copy'), 'The chosen position was not persisted');
      assert(!saved.grid.copy && saved.grid.paste.join() === standardLayout.grid.paste.join(),
        'A saved layout did not override the preset or changed another saved position');
      panel.querySelector('button[aria-label*="Standard-Anordnung"]').click();
      assert(copy.closest('.tablet-sketch-floating-tools') && JSON.stringify(createSketchToolbarLayout(storage).current()) === JSON.stringify(standardLayout),
        'Reset did not restore the captured tablet layout');
    } finally { unmount(); }
  });
  await test('Visual sketch layout places each toolbar control and saves or discards drag edits', async () => {
    const style = document.createElement('style');
    style.textContent = sketchCss + darkCss;
    document.head.append(style);
    const themeBefore = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'dark');
    const currentSketch = serializedDraft();
    const layoutItem = key => dialog().querySelector(`[data-sketch-toolbar-key="${key}"]`);
    const relative = () => createSketchToolbarLayout(storage).current().grid;
    function drag(key, to) {
      const handle = dialog().querySelector(`[data-sketch-layout-handle="${key}"]`);
      assert(handle && !handle.hidden, 'No drag handle for ' + key);
      const rect = handle.getBoundingClientRect();
      const start = [rect.x + rect.width / 2, rect.y + rect.height / 2];
      for (const [type, [clientX, clientY]] of [['pointerdown', start], ['pointermove', to], ['pointerup', to]]) {
        handle.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerId: 11,
          pointerType: 'pen', clientX, clientY, buttons: type === 'pointerup' ? 0 : 1}));
        if (type === 'pointermove') {
          const ghost = dialog().querySelector('.tablet-sketch-layout-ghost:not([hidden])');
          assert(ghost?.querySelector('svg'), 'Dragging shows no copy of the tool symbol');
        }
      }
    }
    const action = text => [...dialog().querySelectorAll('.tablet-sketch-layout-edit-actions button')].find(button => button.textContent === text);
    try {
      toolbarLayout.move('close', 'actions');
      const penBefore = layoutItem('pen').getBoundingClientRect().toJSON();
      const panelBefore = dialog().querySelector('#tablet-sketch-panel').hidden;
      assert(sketch.startLayoutEditing(), 'The current sketch did not enter layout editing');
      const penHandle = dialog().querySelector('[data-sketch-layout-handle="pen"]');
      assert(getComputedStyle(penHandle).backgroundColor === 'rgba(0, 0, 0, 0)', 'The dark theme covers the symbol');
      assert(JSON.stringify(layoutItem('pen').getBoundingClientRect().toJSON()) === JSON.stringify(penBefore),
        'The pen changed position without being dragged');
      assert(dialog().querySelector('#tablet-sketch-panel').hidden === panelBefore, 'Entering edit mode changed the panel state');
      for (const key of ['pen', 'close', 'layout', 'details', 'contour', 'finger', 'transfer', 'paste', 'import', 'photo']) {
        assert(layoutItem(key) && dialog().querySelector(`[data-sketch-layout-handle="${key}"]`), 'Missing placement control for ' + key);
      }
      const alignBefore = layoutItem('align').getBoundingClientRect().toJSON();
      drag('align', [penBefore.x + penBefore.width / 2, penBefore.y + penBefore.height / 2]);
      assert(JSON.stringify(layoutItem('align').getBoundingClientRect().toJSON()) === JSON.stringify(alignBefore),
        'The editor allowed a floating control to cover another one');
      assert(dialog().querySelector('.tablet-sketch-layout-edit-actions [role="status"]').textContent.includes('belegt'),
        'The editor did not explain why it rejected the occupied position');
      drag('close', [innerWidth / 3, innerHeight * 0.6]);
      assert(layoutItem('close').closest('.tablet-sketch-floating-tools') && !relative().close, 'Dragging committed the draft immediately');
      action('Abbrechen').click();
      assert(layoutItem('close').closest('.tablet-sketch-actions'), 'Cancel did not restore the close button');
      assert(sketch.startLayoutEditing(), 'Could not edit again');
      drag('details', [innerWidth / 3, innerHeight * 0.6]);
      action('Speichern').click();
      assert(relative().details?.length === 2, 'The free grid position did not survive reloading settings');
      dialog().close();
      await new Promise(resolve => setTimeout(resolve, 0));
      sketch.open();
      assert(layoutItem('details').closest('.tablet-sketch-floating-tools') && layoutItem('details').style.left !== '',
        'The floating control was not restored after reopening');
      layoutItem('details').click();
      assert(!dialog().querySelector('#tablet-sketch-panel').hidden, 'The moved details button lost its action');
      toolbarLayout.move('details', 'files');
      assert(dialog().classList.contains('tablet-sketch-details-in-panel'), 'The details grip must remain available if its button is placed in the panel');
      assert(serializedDraft() === currentSketch, 'Editing the toolbar changed sketch geometry');
    } finally {
      action('Abbrechen')?.click();
      toolbarLayout.reset();
      style.remove();
      if (themeBefore === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', themeBefore);
    }
  });
  await test('Six 2D guides align contours and centre a piece on a fixed group', async () => {
    await openFile(fixture('Guide workflow.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="80mm" viewBox="0 0 120 80">' +
      '<rect x="1" y="1" width="118" height="78"/><circle cx="25" cy="27" r="4"/>' +
      '<circle cx="85" cy="40" r="6"/><circle cx="52" cy="65" r="3"/></svg>'));
    const board = dialog().querySelector('#sketch-board');
    const tool = dialog().querySelector('#sketch-tool');
    const switchTool = mode => {tool.value = mode; tool.dispatchEvent(new Event('change'));};
    const centers = () => draft().elements.filter(element => element.type === 'circle').map(element => element.center.map(Number));
    const screen = ([x, y]) => new DOMPoint(x, -y).matrixTransform(board.getScreenCTM());
    const capture = board.setPointerCapture;
    board.setPointerCapture = () => {};
    function pen(type, point) {
      const {x, y} = screen(point);
      board.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: 7,
        pointerType: 'pen', isPrimary: true, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y}));
    }
    const tap = point => {pen('pointerdown', point); pen('pointerup', point);};
    const align = (axis, edge) => dialog().querySelector(`.sketch-alignment-guides button[data-axis="${axis}"][data-edge="${edge}"]`).click();
    const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) < 1e-6);
    function frame(points) {
      switchTool('select');
      const a = [Math.min(...points.map(p => p[0])) - 8, Math.max(...points.map(p => p[1])) + 8];
      const b = [Math.max(...points.map(p => p[0])) + 8, Math.min(...points.map(p => p[1])) - 8];
      tap(a);
      pen('pointerdown', a);
      pen('pointermove', b);
      pen('pointerup', b);
    }
    try {
      const before = centers();
      const original = serializedDraft();
      frame(before.slice(0, 2));
      switchTool('align');
      const overlay = dialog().querySelector('.sketch-alignment-guides');
      assert(!overlay.hidden && overlay.querySelectorAll('button').length === 6 && !overlay.querySelector('[data-axis="z"]'), 'The 2D guides did not offer exactly six X/Y controls');
      align('y', 'max');
      let aligned = centers();
      assert(Math.abs(aligned[0][1] + 4 - aligned[1][1] - 6) < 1e-6 && aligned[0][0] === before[0][0] &&
        aligned[1][0] === before[1][0] && same(aligned[2], before[2]), 'Y top changed the wrong contours');
      dialog().querySelector('#sketch-undo').click();
      assert(serializedDraft() === original, 'The guide click did not undo atomically');

      frame(before.slice(0, 2));
      switchTool('align');
      align('y', 'center');
      aligned = centers();
      assert(Math.abs(aligned[0][1] - aligned[1][1]) < 1e-6, 'The outside pieces were not on a common centreline');
      dialog().querySelector('[aria-label="Gruppieren"]').click();
      assert(readTabletSketchDraft().groups?.length === 1, 'Grouping was not saved with the draft');
      dialog().close();
      await new Promise(resolve => setTimeout(resolve, 0));
      sketch.open();
      assert(!!dialog() && readTabletSketchDraft().groups?.length === 1, 'Reopening lost the group');
      // Reopening reconstructs the canvas and its event handlers.
    } finally { board.setPointerCapture = capture; }
    const reopenedBoard = dialog().querySelector('#sketch-board');
    const reopenedCapture = reopenedBoard.setPointerCapture;
    reopenedBoard.setPointerCapture = () => {};
    const reopenedTool = dialog().querySelector('#sketch-tool');
    const mode = value => {reopenedTool.value = value; reopenedTool.dispatchEvent(new Event('change'));};
    function stroke(type, [x, y]) {
      const p = new DOMPoint(x, -y).matrixTransform(reopenedBoard.getScreenCTM());
      reopenedBoard.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: 8,
        pointerType: 'pen', isPrimary: true, buttons: type === 'pointerup' ? 0 : 1, clientX: p.x, clientY: p.y}));
    }
    try {
      const before = centers();
      mode('select');
      const a = [before[0][0] - 8, before[0][1] + 8], b = [before[1][0] + 8, before[2][1] - 8];
      stroke('pointerdown', a); stroke('pointerup', a);
      stroke('pointerdown', a); stroke('pointermove', b); stroke('pointerup', b);
      mode('align');
      dialog().querySelector('.sketch-align-tools button').click();
      stroke('pointerdown', before[0]); stroke('pointerup', before[0]);
      assert(dialog().querySelector('.sketch-guide-reference'), 'The outside group could not be fixed as reference');
      align('x', 'center');
      align('y', 'center');
      const result = centers();
      const groupCenter = [(before[0][0] - 4 + before[1][0] + 6) / 2, before[0][1]];
      assert(same(result[0], before[0]) && same(result[1], before[1]), 'The fixed group moved');
      assert(same(result[2], groupCenter), 'The third piece did not go to the common centre of the fixed group');
      dialog().querySelector('[aria-label="Gruppe lösen"]').click();
      assert(!readTabletSketchDraft().groups?.length && circlesEqual(result, centers()), 'Dissolving the group changed its geometry');
    } finally { reopenedBoard.setPointerCapture = reopenedCapture; }
    function circlesEqual(a, b) { return a.every((point, index) => same(point, b[index])); }
  });
  await test('MarkerCam keeps the scale on local import, share and restore', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 8;
    const shared = {ok: true, blob: await new Promise(resolve => canvas.toBlob(resolve, 'image/png')),
      width: 16, height: 8, metricWidthMm: 240, metricHeightMm: 120};
    const previousSketch = serializedDraft();
    const photo = () => dialog().querySelector('.tablet-sketch-photo');
    const check = () => {
      assert(Number(photo()?.getAttribute('width')) === 240, 'MarkerCam width changed');
      assert(Number(photo()?.getAttribute('height')) === 120, 'MarkerCam height changed');
      assert(!dialog().querySelector('#tablet-sketch-photo-measure').hidden, 'MarkerCam photo is not measurable');
      assert(serializedDraft() === previousSketch, 'Photo import changed existing sketch geometry');
    };
    photoSelection = {...shared, metricWidthMm: 80, metricHeightMm: 40};
    await button('Foto oder PDF').onclick();
    assert(Number(photo()?.getAttribute('width')) === 80, 'Local import lost MarkerCam width');
    assert(await sketch.receiveSharedPhoto(shared), 'Shared MarkerCam photo was rejected');
    assert(Number(photo()?.getAttribute('width')) === 80, 'Sharing replaced the photo before confirmation');
    dialog().querySelector('#tablet-sketch-photo-accept-shared').click();
    check();
    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    sketch.open();
    await until(() => Boolean(photo()), 'MarkerCam photo was not restored');
    check();

    const remote = {...shared, markerCamRemote: true, metricWidthMm: 52, metricHeightMm: 44};
    assert(await sketch.receiveSharedPhoto(remote), 'Remote MarkerCam photo was rejected');
    check();
    const openNew = dialog().querySelector('#tablet-sketch-photo-open-new');
    assert(!openNew.hidden, 'No separate sketch offered for a remote photo');
    openNew.click();
    assert(Number(photo()?.getAttribute('width')) === 52, 'Remote photo missing in the new sketch');
    assert(serializedDraft() === previousSketch, 'Opening a separate sketch changed the default geometry');

    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    const second = {...remote, metricWidthMm: 61};
    assert(await sketch.receiveSharedPhoto(second), 'Remote photo could not open a fresh sketch from the main view');
    assert(Number(photo()?.getAttribute('width')) === 61, 'Restored photo intercepted the remote delivery');
    const drafts = dialog().querySelector('[aria-label="MarkerCam-Skizzen öffnen"]');
    const firstDraft = [...drafts.options].find(option => option.value.includes('markercam-sketch-'));
    assert(firstDraft, 'Previous remote sketch is no longer accessible');
    drafts.value = firstDraft.value;
    drafts.dispatchEvent(new Event('change'));
    await until(() => Number(photo()?.getAttribute('width')) === 52, 'Previous remote photo could not be restored');

    const automatic = {...remote, markerCamAutoOpen: true, metricWidthMm: 31.8, metricHeightMm: 23.9};
    assert(await sketch.receiveSharedPhoto(automatic), 'Plate delivery did not open a fresh sketch');
    assert(Number(photo()?.getAttribute('width')) === 31.8, 'Plate delivery changed the calibrated width');
    assert(Number(photo()?.getAttribute('height')) === 23.9, 'Plate delivery changed the calibrated height');
    assert(serializedDraft() === previousSketch, 'Plate delivery replaced the default draft');

    const camera = {...shared, markerCamAutoOpen: true, metricWidthMm: 35, metricHeightMm: 28};
    assert(await sketch.receiveSharedPhoto(camera), 'The integrated camera could not open a new sketch');
    assert(Number(photo()?.getAttribute('width')) === 35, 'The integrated camera lost the calibrated scale');
    assert(serializedDraft() === previousSketch, 'The integrated camera replaced the default draft');

    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    sketch.open();
    await until(() => Boolean(photo()), 'Default photo was not restored');
    check();
  });
  await test('SVG contour and embedded PNG open together at 50 percent and reopen in a separate draft', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 10;
    const image = canvas.toDataURL('image/png');
    const before = serializedDraft();
    await openFile(fixture('Foto und Kontur.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">' +
      '<image x="10" y="12" width="40" height="20" href="' + image + '"/>' +
      '<path d="M10 12 H50 V32 H10 Z"/></svg>'));
    const photo = () => dialog().querySelector('.tablet-sketch-photo');
    const verify = () => {
      const current = photo();
      assert(current, 'SVG photo missing');
      const actual = ['x','y','width','height'].map(key => Number(current.getAttribute(key)));
      assert(JSON.stringify(actual) === JSON.stringify([10,-38,40,20]), 'SVG photo frame changed: ' + actual);
      assert(current.style.opacity === '0.5', 'SVG photo is not half transparent');
      assert(current.parentElement.firstElementChild === current, 'Photo is not behind sketch geometry');
      assert(serializedDraft() === before, 'Existing sketch was overwritten');
    };
    verify();
    const key = Object.keys(localStorage).find(key => key.startsWith('formnaro-tablet-svg-photo-sketch-'));
    assert(readTabletSketchDraft(key)?.sketch.elements.length === 4, 'Editable SVG contour missing');
    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    sketch.open(readTabletSketchDraft(key), key);
    await until(() => Boolean(photo()), 'SVG photo was not restored');
    verify();
  });
  await test('Move, rotate, align a cutout on a model face and reopen the locked draft', async () => {
    const before = serializedDraft();
    sketch.openModelPhoto({sketch: readTabletSketchFile(svg).sketch, frame: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]});
    const key = Object.keys(localStorage).find(key => key.startsWith('formnaro-tablet-model-photo-'));
    const unedited = JSON.stringify(readTabletSketchDraft(key).sketch);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    canvas.getContext('2d').fillRect(50, 25, 300, 150);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    photoSelection = {ok: true, blob, width: 400, height: 200, metricWidthMm: 40, metricHeightMm: 20};
    await button('Foto oder PDF').onclick();
    const board = dialog().querySelector('#sketch-board');
    const photo = board.querySelector('.tablet-sketch-photo');
    const control = id => dialog().querySelector('#tablet-photo-' + id);
    const pos = () => ['x', 'y'].map(key => Number(photo.getAttribute(key)));
    const [x, y] = pos();
    function pointer(type, px, py, pointerType = 'pen') {
      const capture = board.setPointerCapture;
      board.setPointerCapture = () => {};
      try {
        const {x: clientX, y: clientY} = new DOMPoint(px, py).matrixTransform(board.getScreenCTM());
        board.dispatchEvent(new PointerEvent(type, {clientX, clientY, pointerType, pointerId: 1,
          isPrimary: true, cancelable: true, bubbles: true, buttons: type === 'pointerup' ? 0 : 1}));
      } finally { board.setPointerCapture = capture; }
    }
    const tap = (px, py) => { pointer('pointerdown', px, py); pointer('pointerup', px, py); };
    assert(!control('edit').hidden && !board.dataset.photoCalibrating, 'New photo must start fixed');
    control('edit').click();
    pointer('pointerdown', x+20, y+10, 'touch');
    pointer('pointermove', x+24, y+8, 'touch');
    pointer('pointerup', x+24, y+8, 'touch');
    assert(Math.abs(pos()[0]-x-4) < 1e-4 && Math.abs(pos()[1]-y+2) < 1e-4, 'Finger move failed');
    control('rotate').click();
    pointer('pointerdown', x+34, y+8);
    pointer('pointerup', x+24, y+18);
    assert(Math.abs(photo.transform.baseVal.getItem(0).angle - 90) < 0.01, 'Pen rotation failed');
    control('cancel').click();
    assert(!photo.hasAttribute('transform') && pos()[0] === x, 'Cancel did not restore original');
    control('edit').click();
    control('align').click();
    await until(() => board.querySelectorAll('.tablet-photo-guides polygon').length === 2, 'Missing outlines');
    tap(x+20, y+2.5);
    assert(board.querySelector('.tablet-photo-guides circle'), 'Photo anchor missing');
    tap(90, -30);
    assert(!control('flip').hidden, 'No model edge selected');
    assert(Math.abs(Math.abs(photo.transform.baseVal.getItem(0).angle) - 90) < 1e-5, 'Straight edge is tilted');
    const aligned = board.querySelector('.tablet-photo-guides polygon').points;
    assert([...aligned].filter(p => Math.abs(p.x-90)<0.001).length === 2, 'Cutout did not snap to actual model edge');
    control('lock').click();
    assert(!board.dataset.photoCalibrating && !board.querySelector('.tablet-photo-guides'), 'Photo lock failed');
    const transform = photo.getAttribute('transform');
    assert(transform && photo.getAttribute('width') === '40', 'Rotation or metric scale lost');
    dialog().close();
    await new Promise(resolve => setTimeout(resolve, 0));
    sketch.open(readTabletSketchDraft(key), key);
    await until(() => !!dialog().querySelector('.tablet-sketch-photo'), 'Photo did not reopen');
    const restored = dialog().querySelector('.tablet-sketch-photo');
    assert(restored.getAttribute('transform') === transform && !control('edit').disabled, 'Pose did not persist');
    assert(serializedDraft() === before && JSON.stringify(readTabletSketchDraft(key).sketch) === unedited,
      'Placement modified a sketch');
  });
  dialog()?.close();
  await test('Practice opens and returns to the original sketch without replacing the draft', async () => {
    const before = serializedDraft();
    sketch.open();
    const start = dialog().querySelector('[data-sketch-toolbar-key="practice"]');
    start.onclick({detail: 0});
    const header = dialog().querySelector('.tablet-sketch-practice-header');
    assert(header?.textContent.includes('Rechteck'), 'Practice did not start');
    header.querySelector('button').click();
    assert(!dialog().querySelector('.tablet-sketch-practice-header'), 'Failed to leave practice');
    assert(dialog().querySelector('[data-sketch-toolbar-key="practice"]'), 'Original toolbar missing');
    assert(serializedDraft() === before, 'Practice changed the original draft');
  });
  dialog()?.close();
  await test('Attached face sketch opens separately and can display its hidden edges', async () => {
    const before = serializedDraft();
    sketch.openAttached({
      attachment: {name: 'QA-Fläche', sketch: circle, workplane: base.workplane},
      loadHiddenEdges: async () => ({paths: ['M0 0 L10 10']}),
      save: async () => {},
    });
    const toggle = dialog().querySelector('#tablet-sketch-hidden-edges');
    assert(toggle && dialog().querySelector('#tablet-sketch-title').textContent === 'QA-Fläche', 'Missing face editor');
    await toggle.onclick();
    assert(toggle.getAttribute('aria-pressed') === 'true', 'Hidden edges did not activate');
    assert(serializedDraft() === before, 'Attached sketch overwrote the local draft');
  });
  dialog()?.close();
  return results;
}
