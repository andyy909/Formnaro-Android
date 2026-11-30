import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {createTabletSketch} from '../src/tablet-sketch.js';
import {readTabletSketchFile} from '../src/tablet-sketch-import.js';
import {readTabletSketchDraft} from '../src/tablet-sketch-drafts.js';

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
  let selection, photoSelection;
  const accepted = [];
  const sketch = createTabletSketch({
    bridge: {openTabletSketch: async () => selection, openSketchPhoto: async () => photoSelection},
    toast() {},
    gestureSettings: {values: {fingerDrawingMode: 'auto', pan: true, zoom: true}},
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
    canvas.getContext('2d').fillRect(0, 0, 16, 8);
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
  dialog()?.close();
  return results;
}
