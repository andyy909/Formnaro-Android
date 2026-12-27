import {parseCadProject} from '../../src/cad-project.js';
import {cadDxfEntities, readCadProfileDxf} from '../../src/cad-profile-dxf-import.js';
import {cadSketchFromExchange} from '../../src/cad-profile-import.js';
import {cadSvgEntities} from '../../src/cad-profile-svg-import.js';
import {readTabletSvgPhoto} from './tablet-sketch-svg-photo.js';

function readOcadSketch(text) {
  const source = JSON.parse(text);
  if (!source || typeof source !== 'object' || Array.isArray(source))
    throw Error('Ungültige OCAD-Skizzendatei.');
  // The project layout can differ between Windows and Android. Only the sketch and its model frame are imported.
  delete source.workspace;
  const {attachedSketch, nodes} = parseCadProject(source);
  if (attachedSketch) {
    const {name, sketch} = attachedSketch;
    return {name, sketch};
  }
  const [node] = nodes;
  if (nodes.length !== 1 || node?.source !== 'native' || node.recipe?.type !== 'sketch')
    throw Error('Eine OCAD-Datei mit genau einem nativen Skizzenkörper auswählen.');
  return {name: node.name, sketch: node.recipe.sketch, frame: node.transform};
}

export function readTabletSketchFile({name, text}) {
  const extension = /\.(ocad|svg|dxf)$/i.exec(name)?.[1].toLowerCase();
  if (!extension) throw Error('Als Skizzendatei OCAD, SVG oder DXF auswählen.');
  text = text.replace(/^\uFEFF/, '');
  if (extension === 'ocad') return readOcadSketch(text);

  const title = name.slice(0, -(extension.length + 1)).trim().slice(0, 160) || 'Importierte Skizze';
  if (extension === 'svg') {
    const {entities, ...reference} = cadSvgEntities(text, {readPhoto: readTabletSvgPhoto});
    return {name: title, sketch: cadSketchFromExchange(entities), ...reference};
  }

  const document = readCadProfileDxf(text);
  const withUnit = (unit) => {
    const {entities, skipped} = cadDxfEntities(document, unit);
    const notes = skipped.length ? 'DXF: Ausgelassene Elemente: ' + skipped.join(', ') : '';
    return {name: title, sketch: cadSketchFromExchange(entities), notes};
  };
  return document.unit ? withUnit(document.unit) : {withUnit};
}

export function tabletDxfUnitControls(onImport) {
  const form = document.createElement('form');
  form.className = 'tablet-sketch-import-unit';
  form.innerHTML = '<label>DXF-Einheit<select id="tablet-dxf-unit" required>' +
    '<option value="">Einheit wählen</option><option value="0.001">Mikrometer</option><option value="1">Millimeter</option>' +
    '<option value="10">Zentimeter</option><option value="1000">Meter</option>' +
    '<option value="25.4">Zoll</option><option value="304.8">Fuß</option><option value="914.4">Yard</option></select></label>' +
    '<button type="submit">DXF öffnen</button><button type="button">Abbrechen</button>';
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const unit = Number(form.querySelector('select').value);
    if (unit > 0) onImport(unit);
  });
  form.querySelector('button[type=button]').onclick = () => form.remove();
  return form;
}
